// Voice mode: dictate a question and watch it fill in as you speak.  The browser streams the microphone straight to a
// Gemini Live model (an ephemeral token from /api/voice/session; the server never sees audio or messages), which never
// speaks: it calls functions (update_question, command, suggest_changes) and the page applies them to the question in
// the editor.  Typed or tapped changes go back to the model as "[Editor]" notes, so both always agree.
import { api } from "./api.js";
import { btn, clear, copyText, dialog, fail, h, icon, seg } from "./dom.js";
import { state } from "./app.js";
import { LETTERS, SHORT, SUBJECTS, convertText, emptyPart, hasContent, label, numbers, renderText, subjectFor } from "./text.js";
import { unfinished, wordDiff } from "./editor.js";

const FIELDS = ["type", "subject", "subcategory", "kind", "stem", "options", "answer", "accept", "reject", "notes"];
const KINDS = [{ value: "SA", label: "SA" }, { value: "MC", label: "MC" }, { value: "IDENTIFY", icon: "list-check", label: "Identify" },
  { value: "ORDER", icon: "arrow-down-1-9", label: "Order" }, { value: "VISUAL", icon: "image", label: "Visual" }];
const small = () => matchMedia("(max-width: 700px)").matches;   // phones: icons only for the longer formats
const SOFT_LIMIT = 15 * 60 * 1000;   // after this long, the session ends once the current question is finished

// the microphone as 16 kHz 16-bit mono PCM in 100 ms chunks (resampled from whatever rate the device runs at)
const WORKLET = `
class Pcm16 extends AudioWorkletProcessor {
  constructor(o) { super(); this.rate = o.processorOptions.rate; this.step = this.rate / 16000; this.pos = 0; this.buf = new Int16Array(1600); this.n = 0; this.peak = 0; this.sq = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (; this.pos < ch.length; this.pos += this.step) {
      const s = Math.max(-1, Math.min(1, ch[Math.floor(this.pos)]));
      this.peak = Math.max(this.peak, Math.abs(s));
      this.sq += s * s;
      this.buf[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.n === this.buf.length) {
        this.port.postMessage({ pcm: this.buf.buffer, level: this.peak, rms: Math.sqrt(this.sq / this.n) }, [this.buf.buffer]);
        this.buf = new Int16Array(1600); this.n = 0; this.peak = 0; this.sq = 0;
      }
    }
    this.pos -= ch.length;
    return true;
  }
}
registerProcessor("pcm16", Pcm16);`;

const b64 = (buf) => {
  const u = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
};

/** Voice mode over the editor `ed`: the current question fills the screen.  The microphone is asked for first: without
 *  it nothing changes, and a window says so. */
export async function voiceMode(ed) {
  if (document.querySelector(".voice")) return;
  let stream;
  try { stream = await getMic(); } catch {
    const d = dialog(h("h2", icon("microphone-slash")), h("p", "Please allow microphone"), h("div.actions", btn("btn", "xmark", "Cancel", null, () => d.close())));
    return;
  }
  const v = new Voice(ed, stream);
  v.open();
  return v;
}

const getMic = () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });

class Voice {
  constructor(ed, stream) {
    this.ed = ed;
    this.stream = stream;
    this.log = [];        // transcript and events (the Transcript panel; sent to the server's logs every few seconds)
    this.unsent = [];
    this.typed = {};      // field -> when the person last typed in it (the model doesn't overwrite a field being typed in)
    this.focus = null;
    this.status = "off";
    this.started = 0;
    this.settled = new Set();   // questions already written: a different type, category or format starts a new one
    this.closed = new Set();    // questions finished here: any new question text goes to the next question
    const q0 = ed.q();
    if (q0 && hasContent(q0)) this.settled.add(q0.id);
  }

  // ------------------------------------------------------------------ the screen
  open() {
    const ed = this.ed;
    this.oldMain = ed.main;
    this.statusPill = h("span.pill.vstatus");
    this.timer = h("span.soft.mono.vtimer");
    this.level = h("span.vlevel", h("i"));
    this.heard = h("div.vheard");
    this.sugBox = h("div.vsug", { hidden: true });
    this.head = h("div.vhead");
    this.cardHost = h("div.vcard");
    this.actions = h("div.vactions");
    this.belt = h("div.vbelt");
    this.logBox = h("table.vlog");
    this.logWrap = h("div.vlogwrap", { hidden: true },
      h("div.row", h("span.grow"), btn("btn sm icon", "copy", null, "Copy", () => copyText(this.log.map((l) => l.join("\t")).join("\n")))), this.logBox);
    this.root = h("div.voice",
      h("div.vtop", this.level, this.statusPill, this.timer, h("span.grow"),
        btn("btn icon flat", "closed-captioning", null, "Transcript", () => { this.logWrap.hidden = !this.logWrap.hidden; this.drawLog(); }),
        btn("btn icon", "xmark", null, "Close", () => this.close())),
      this.head, this.cardHost, this.heard, this.sugBox, this.logWrap, this.actions, this.belt);
    document.body.append(this.root);
    document.body.classList.add("voicing");
    ed.main = this.cardHost;
    ed.voice = this;
    this.oldPreview = ed.preview;
    ed.preview = true;   // the question typeset under the boxes (math as math)
    window.shareVoice = this;   // for debugging from the console
    // typing and tapping in the question: noted per field, and told to the model a moment later
    this.cardHost.addEventListener("input", (e) => { const f = fieldOf(e.target); if (f) { this.typed[f] = Date.now(); this.closed.delete(this.ed.cur); this.tellSoon(); } }, true);
    this.cardHost.addEventListener("change", () => this.tellSoon(), true);
    this.cardHost.addEventListener("focusin", (e) => { const f = fieldOf(e.target); if (f && f !== this.focus) { this.setFocus(f); this.note(`The person selected the ${f}.`); } });
    this.keys = (e) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) { e.stopPropagation(); this.close(); } };
    document.addEventListener("keydown", this.keys, true);
    this.draw();
    this.tick = setInterval(() => this.drawTimer(), 1000);
    this.flush = setInterval(() => this.sendLog(), 8000);
    this.start();
  }

  q() { return this.ed.q(); }

  /** Header (type, subject, subcategory, format), the question card, actions and the question belt. */
  draw() {
    const q = this.q();
    if (!q) return;
    const ed = this.ed;
    const sel = h("select.box.vsubj", { title: "Category", onchange: (e) => { q.subject = e.target.value; ed.changed(true); this.redraw(); this.tellSoon(); } },
      [...SUBJECTS, ...(SUBJECTS.includes(q.subject) ? [] : [q.subject])].map((s) => h("option", { value: s, selected: s === q.subject }, s)));
    const subs = (state.me.subcategories || {})[q.subject] || [];
    const sub = h("select.box.vsubcat", { title: "Subcategory", onchange: (e) => { q.subcategory = e.target.value; ed.changed(true); this.tellSoon(); } },
      h("option", { value: "" }, "Subcategory"), [...subs, ...(q.subcategory && !subs.includes(q.subcategory) ? [q.subcategory] : [])]
        .map((x) => h("option", { value: x, selected: x === q.subcategory }, x)));
    clear(this.head,
      seg([{ value: "TOSS-UP", label: "TU", cls: "tu" }, { value: "BONUS", label: "B", cls: "b" }], q.type, (t) => { q.type = t; ed.changed(true); this.redraw(); this.tellSoon(); }),
      sel, sub,
      seg(KINDS.map((k) => ({ ...k, ...(small() && k.icon ? { label: null, title: k.label } : {}), disabled: k.value === "VISUAL" && q.type !== "BONUS" })), q.kind, (k) => { this.setKind(q, k); ed.changed(true); this.redraw(); this.tellSoon(); }));
    for (const [f, el] of [["type", this.head.children[0]], ["subject", sel], ["subcategory", sub], ["kind", this.head.children[3]]]) el.dataset.vfield = f;
    ed.drawCard();
    this.drawActions();
    this.drawBelt();
    this.setFocus(this.focus);
  }

  /** Redraws the card, keeping the caret where the person is typing. */
  redraw() {
    const a = document.activeElement, path = a?.dataset?.path, s = a?.selectionStart, e = a?.selectionEnd;
    this.draw();
    if (path) {
      const el = this.cardHost.querySelector(`[data-path='${path}']`);
      if (el) { el.focus(); try { el.setSelectionRange(s, e); } catch { /* not a text field */ } }
    }
  }

  drawActions() {
    const live = ["listening", "processing"].includes(this.status);
    const w = (label, fn, cls = "") => btn("btn vword" + (cls ? " " + cls : ""), null, label, null, fn);
    clear(this.actions,
      this.status === "paused" ? w("Resume", () => this.resume(), "solid") : live ? w("Pause", () => this.pause()) : null,
      this.status === "off" || this.status === "ended" ? w("Reconnect", () => this.start(), "solid") : null,
      w("New question", () => this.newQuestion()),
      w("Feed to AI", () => this.feed()),
      this.countdown != null ? w(`Disconnect ${this.countdown}`, () => this.disconnect(), "solid")
        : w("Finish", () => this.finish(), "solid" + (this.nudge ? " hint" : "")));
  }

  drawBelt() {
    const ed = this.ed, nums = numbers(ed.qs);
    clear(this.belt, ed.qs.map((q, i) => h("button.pill" + (q.type === "TOSS-UP" ? ".tu" : ".b") + (q.id === ed.cur ? ".on" : "") + (hasContent(q) ? "" : ".ghost"),
      { type: "button", title: q.subject, onclick: () => this.goTo(q.id) }, label(q, nums[i]))));
    this.belt.querySelector(".on")?.scrollIntoView({ inline: "center", block: "nearest" });
  }

  drawTimer() {
    if (!this.started) { this.timer.textContent = ""; return; }
    const s = Math.floor(((this.stopped || Date.now()) - this.started) / 1000);   // stopped when disconnected
    this.timer.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  setStatus(s) {
    this.status = s;
    const look = { connecting: ["Connecting", "spin"], listening: ["Listening", "live"], processing: ["Listening", "busy"], paused: ["Paused", ""],
      reconnecting: ["Reconnecting", "spin"], off: ["Off", ""], ended: ["Off", ""] }[s] || [s, ""];
    clear(this.statusPill, look[1] === "spin" ? icon("spinner") : look[1] === "busy" ? h("span.pulse.ai") : look[1] === "live" ? icon("microphone") : icon("microphone-slash"), " ", look[0]);
    this.statusPill.className = "pill vstatus " + (look[1] || "");
    this.root.classList.toggle("vlive", s === "listening" || s === "processing");
    this.drawActions();
  }

  /** The outline on the part being dictated (or picked). */
  setFocus(f) {
    this.focus = f;
    this.root.querySelectorAll(".vfocus").forEach((x) => x.classList.remove("vfocus"));
    const el = f && this.elementFor(f);
    if (el) { el.classList.add("vfocus"); if (!el.contains(document.activeElement)) el.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
  }

  elementFor(f) {
    const c = this.cardHost;
    if (["type", "subject", "subcategory", "kind"].includes(f)) return this.head.querySelector(`[data-vfield="${f}"]`);
    if (f === "options") return c.querySelector(".items");
    if (f === "accept" || f === "reject") return c.querySelector(`.chips.${f}`)?.closest(".answer-row") || c.querySelector(".extras");
    if (f === "answer") return c.querySelector(`[data-path='["answer"]']`) || c.querySelector(".items");
    return c.querySelector(`[data-path='["${f}"]']`);
  }

  /** Everything heard for this question so far (so a misheard word can be found), the latest piece still coming in. */
  /** Like captions: the words wrap, the newest line at the bottom, at most three lines (older lines move up and out). */
  heardText(piece = "") {
    const t = [this.heardAll || "", piece].filter(Boolean).join(" ");
    clear(this.heard, h("span", t));
    this.heard.classList.toggle("on", !!t);
  }

  addLog(kind, text) {
    const row = [new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" }), kind, text];
    this.log.push(row);
    this.unsent.push(row.join(" "));
    if (this.log.length > 400) this.log.shift();
    if (!this.logWrap.hidden) this.drawLog();
  }
  /** What was heard and done, as a table (time, what, details); Copy gives it as tab-separated text. */
  drawLog() {
    clear(this.logBox, h("tbody", this.log.slice(-150).map(([t, k, x]) => h("tr." + k, h("td.mono.soft.nw", t), h("td.nw", h("b", k)), h("td", x)))));
    this.logWrap.scrollTop = this.logWrap.scrollHeight;
  }
  sendLog() {
    if (!this.unsent.length) return;
    const lines = this.unsent.splice(0, 200);
    api.post("/api/voice/log", { lines }).catch(() => {});
  }

  // ------------------------------------------------------------------ the microphone
  async mic() {
    if (this.ctx) return;
    if (!this.stream || this.stream.getTracks().every((t) => t.readyState === "ended")) this.stream = await getMic();
    this.ctx = new AudioContext();
    await this.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" })));
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, "pcm16", { processorOptions: { rate: this.ctx.sampleRate } });
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    src.connect(this.node).connect(mute).connect(this.ctx.destination);   // pulled by the graph, heard by nobody
    this.node.port.onmessage = (e) => this.chunk(e.data);
  }

  chunk({ pcm, level, rms = level / 3 }) {
    this.level.firstChild.style.transform = `scaleY(${Math.min(1, 0.15 + level * 2.5)})`;
    if (this.status === "paused") {   // nothing goes out, except a moment of silence now and then so the session stays open
      if (Date.now() - (this.lastSent || 0) > 30000 && this.ws?.readyState === 1 && this.ready) {
        this.ws.send(JSON.stringify({ realtimeInput: { audio: { data: b64(new Int16Array(1600).buffer), mimeType: "audio/pcm;rate=16000" } } }));
        this.lastSent = Date.now();
      }
      return;
    }
    if (this.status === "off" || this.status === "ended") return;
    this.lastSent = Date.now();
    if (level > 0.06) { this.lastVoice = Date.now(); if (this.nudge) { this.nudge = false; this.drawActions(); } }
    const msg = JSON.stringify({ realtimeInput: { audio: { data: b64(pcm), mimeType: "audio/pcm;rate=16000" } } });
    if (this.ws?.readyState === 1 && this.ready) { this.turns(rms, true); this.ws.send(msg); this.turns(rms, false); }
    else if (this.status === "reconnecting" || this.status === "connecting") {   // nothing said while reconnecting is lost
      (this.held ||= []).push(msg);
      if (this.held.length > 600) this.held.shift();   // at most a minute
    }
    // a pause after something was said: Finish lights up
    const q = this.q();
    if (!this.nudge && this.countdown == null && q && hasContent(q) && this.lastVoice && Date.now() - this.lastVoice > 4000 && this.lastCall && Date.now() - this.lastCall > 2500) {
      this.nudge = true; this.drawActions();
    }
  }

  /** The page marks the turns: one starts when the person starts speaking, and ends at a pause (0.4 s), or at the first
   *  dip between words after 2.5 s (at most 5 s), so the model fills fields in while the person is still talking. */
  turns(rms, before) {
    this.floor ??= 0.006;
    const thr = Math.max(0.012, this.floor * 3), speech = rms > thr, now = Date.now();
    if (!speech) this.floor = 0.9 * this.floor + 0.1 * rms;
    if (before) {
      if (!this.active && speech) { this.ws.send('{"realtimeInput":{"activityStart":{}}}'); this.active = true; this.turnAt = now; this.quiet = 0; }
      return;
    }
    if (!this.active) return;
    this.quiet = speech ? 0 : this.quiet + 100;
    const long = now - this.turnAt;
    if (this.quiet >= 400 || (long > 2000 && rms < thr * 2) || long > 4000) {
      this.ws.send('{"realtimeInput":{"activityEnd":{}}}');
      this.active = false;
      this.addLog("turn", `${(long / 1000).toFixed(1)} s`);
      if (this.status === "listening") this.setStatus("processing");
    }
  }

  // ------------------------------------------------------------------ the session
  async start() {
    this.ended = false;
    this.setStatus("connecting");
    try { await this.mic(); } catch (e) {
      this.setStatus("off"); this.addLog("error", String(e));
      const d = dialog(h("h2", icon("microphone-slash")), h("p", "Please allow microphone"), h("div.actions", btn("btn", "xmark", "Cancel", null, () => d.close())));
      return;
    }
    this.started = Date.now(); this.stopped = null;   // the clock counts this connection
    await this.connect();
  }

  async connect(handle = null) {
    let s;
    try { s = await api.post("/api/voice/session", { handle }); } catch (e) {
      this.addLog("error", e.code || String(e));
      if (handle) return this.retry();
      this.setStatus("off"); fail(e); return;
    }
    this.model = s.model;
    this.ready = false;
    this.active = false;
    const ws = new WebSocket(s.url);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ setup: { model: `models/${s.model}` } }));
    ws.onmessage = async (e) => {
      let m;
      try { m = JSON.parse(typeof e.data === "string" ? e.data : await e.data.text()); } catch { return; }
      if (ws === this.ws) this.onMessage(m);
    };
    ws.onclose = (e) => {
      if (ws !== this.ws) return;
      this.ready = false;
      this.addLog("closed", `${e.code} ${e.reason || ""}`);
      if (this.ended) { this.setStatus("ended"); return; }
      // the session can't be resumed (it ended with the connection): a fresh one, told where things stand
      if (e.code === 1008 || /not found|resum/i.test(e.reason || "")) this.handle = null;
      this.ed.save();   // whatever is there is kept
      this.retry();
    };
  }

  /** The connection dropped (or Google asked to move): a new one, resuming the same session when it can. */
  async retry() {
    if (this.ended) return;
    this.tries = (this.tries || 0) + 1;
    if (this.tries > 6) { this.setStatus("off"); return; }
    this.setStatus("reconnecting");
    await new Promise((r) => setTimeout(r, Math.min(8000, 500 * 2 ** (this.tries - 1))));
    if (!this.ended) this.connect(this.handle || null);
  }

  onMessage(m) {
    if (m.setupComplete) {
      this.ready = true; this.tries = 0;
      this.setStatus("listening");
      this.addLog("ready", this.model);
      this.context(this.resumed ? "Back after a reconnect." : "Voice mode started.");
      this.resumed = true;
      for (const x of this.held || []) this.ws.send(x);
      this.held = [];
      return;
    }
    if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) this.handle = m.sessionResumptionUpdate.newHandle;
    if (m.goAway) { this.addLog("goaway", m.goAway.timeLeft || ""); const old = this.ws; this.ws = null; old?.close(); this.connect(this.handle); return; }
    if (m.voiceActivity?.type === "ACTIVITY_END" && this.status === "listening") this.setStatus("processing");

    const sc = m.serverContent;
    if (sc) {
      if (sc.inputTranscription?.text) { this.heardBuf = (this.heardBuf || "") + sc.inputTranscription.text; this.heardText(this.heardBuf); }
      if (sc.turnComplete || sc.generationComplete) {
        if (this.heardBuf) { this.addLog("heard", this.heardBuf); this.heardAll = [this.heardAll, this.heardBuf.trim()].filter(Boolean).join(" "); }
        this.heardBuf = "";
        this.heardText();
        if (this.status === "processing") this.setStatus("listening");
      }
    }
    if (m.toolCall) {
      const res = [];
      for (const fc of m.toolCall.functionCalls || []) {
        this.addLog("call", `${fc.name} ${JSON.stringify(fc.args || {})}`);
        try { this.call(fc.name, fc.args || {}); } catch (e) { this.addLog("error", String(e)); }
        res.push({ id: fc.id, name: fc.name, response: { result: "ok", question: this.snapshot() }, scheduling: "SILENT" });
      }
      this.lastCall = Date.now();
      if (this.status === "processing") this.setStatus("listening");
      this.send({ toolResponse: { functionResponses: res } });
    }
  }

  send(o) { if (this.ws?.readyState === 1 && this.ready) this.ws.send(JSON.stringify(o)); }

  /** A note from the editor (not the person), with the question as it now is; `go`: the model should act on it now. */
  note(text, go = false) {
    this.send({ clientContent: { turns: [{ role: "user", parts: [{ text: `[Editor] ${text}` }] }], turnComplete: go } });
    this.addLog("editor", text);
  }
  context(why) {
    const q = this.q(), nums = numbers(this.ed.qs);
    this.note(`${why} Now editing ${q ? label(q, nums[this.ed.qs.indexOf(q)]) : "nothing"}: ${JSON.stringify(this.snapshot())}`);
  }
  tellSoon() {
    clearTimeout(this.tellTimer);
    this.tellTimer = setTimeout(() => this.note(`The person changed the question by hand. It is now: ${JSON.stringify(this.snapshot())}`), 1200);
  }
  snapshot() {
    const q = this.q();
    if (!q) return {};
    const o = {};
    for (const k of FIELDS) o[k] = q[k];
    if (q.kind === "VISUAL") o.parts = q.parts.map((p) => ({ label: p.label, kind: p.kind, stem: p.stem, options: p.options, answer: p.answer }));
    return o;
  }

  // ------------------------------------------------------------------ what the model calls
  call(name, a) {
    if (name === "update_question") this.update(a);
    else if (name === "command") {
      const c = a.name;
      if (c === "finish") this.finish();
      else if (c === "new_question") this.newQuestion();
      else if (c === "accept") this.acceptSuggestion();
      else if (c === "feed_to_ai") this.feed();
      else if (c === "pause") this.pause();
    } else if (name === "suggest_changes") this.suggest(a);
  }

  /** Puts fields the model heard into the question (a field typed in during the last two seconds is left alone). */
  update(a, force = false) {
    let q = this.q();
    if (!q) return;
    // a question already written (there when voice mode opened or moved to, or finished) whose type, category or format
    // is now said differently: that's a new question, in the next empty slot
    const subj = a.subject ? subjectFor(a.subject) || String(a.subject).trim() : null;
    // ... and a finished question gets no new text at all: dictating on after Finish starts the next question
    const starts = a.stem != null || a.type || a.subject || a.kind || Array.isArray(a.options);
    if (!force && hasContent(q) && ((this.closed.has(q.id) && starts) ||
        (this.settled.has(q.id) && ((a.type && a.type !== q.type) || (subj && subj !== q.subject) || (a.kind && a.kind !== q.kind))))) {
      this.blank();
      q = this.q();
      this.addLog("editor", "New question (type, category or format differs)");
    }
    const fresh = (f) => !force && Date.now() - (this.typed[f] || 0) < 2000;
    const text = (s) => convertText(String(s ?? "")).text;
    const caps = (s) => (/[$\\]/.test(s) ? s : s.toUpperCase());
    if (a.type && !fresh("type") && ["TOSS-UP", "BONUS"].includes(a.type) && q.kind !== "VISUAL") q.type = a.type;
    if (a.subject && !fresh("subject")) q.subject = subjectFor(a.subject) || text(a.subject).trim();
    if (a.subcategory != null && !fresh("subcategory")) {
      // one of the category's subcategories (its own spelling), or a short name; never a whole list
      const v = text(a.subcategory).trim(), list = (state.me.subcategories || {})[q.subject] || [];
      const known = list.find((x) => x.toLowerCase() === v.toLowerCase());
      if (known || (v.length <= 40 && !v.includes(","))) q.subcategory = known || v;
    }
    if (a.kind && !fresh("kind") && KINDS.some((k) => k.value === a.kind) && a.kind !== q.kind && !(a.kind === "VISUAL" && q.type !== "BONUS" && !a.type)) {
      if (a.kind === "VISUAL") q.type = "BONUS";
      this.setKind(q, a.kind);
    }
    if (a.stem != null && !fresh("stem")) q.stem = text(a.stem);
    if (Array.isArray(a.options) && !fresh("options")) {
      let o = a.options.map((x) => text(x).trim());
      if (q.kind === "MC") { o = o.slice(0, 4); while (o.length < 4) o.push(""); }
      if (q.kind === "SA" && o.length) this.setKind(q, o.length === 4 && !/order|rank|identify/i.test(q.stem) ? "MC" : /order|rank/i.test(q.stem) ? "ORDER" : "IDENTIFY", o);
      q.options = o;
    }
    if (a.answer != null && !fresh("answer")) {
      const t = text(a.answer).trim();
      if (q.kind === "MC") { const L = t.toUpperCase().match(/[WXYZ]/)?.[0]; if (L) { q.answer = L; q.answer_text = ""; } }
      else if (q.kind === "IDENTIFY" || q.kind === "ORDER") q.answer = listAnswer(t, q.kind);
      else if (q.kind === "SA") q.answer = caps(t);
    }
    for (const f of ["accept", "reject"]) if (Array.isArray(a[f]) && !fresh(f) && q.kind !== "MC") q[f] = a[f].map((x) => caps(text(x).trim())).filter(Boolean);
    if (a.notes != null && !fresh("notes")) q.notes = text(a.notes).trim();
    if (a.focus) this.focus = a.focus;
    this.ed.changed(true);
    this.redraw();
    if (this.countdown != null) this.cancelCountdown();   // still talking about it
  }

  /** The format changes; what the other format had comes back if the question had it before. */
  setKind(q, kind, options = null) {
    if (kind === q.kind) return;
    (q._kinds ||= {})[q.kind] = { options: [...q.options], answer: q.answer, answer_text: q.answer_text };
    const from = q.kind;
    q.kind = kind;
    const back = q._kinds[kind];
    if (back && kind !== "VISUAL" && from !== "VISUAL" && !options) { Object.assign(q, structuredClone(back)); return; }
    if (kind === "SA") { q.options = []; q.answer = from === "SA" ? q.answer : ""; }
    else if (kind === "MC") { q.options = (options || q.options).slice(0, 4); while (q.options.length < 4) q.options.push(""); q.answer = ""; }
    else if (kind === "IDENTIFY" || kind === "ORDER") { q.options = options || (q.options.length ? q.options : ["", "", ""]); q.answer = from === "SA" ? listAnswer(q.answer, kind) : ""; }
    else if (kind === "VISUAL") { q.options = []; q.answer = ""; q.type = "BONUS"; if (!q.parts.length) q.parts = [emptyPart(0)]; }
    q.answer_text = "";
    if (from === "VISUAL" && kind !== "VISUAL") { q.parts = []; q.image = null; }
  }

  suggest(a) {
    const f = a.fields && typeof a.fields === "object" ? a.fields : {};
    const q = this.q();
    // never an answer: the voice AI doesn't solve questions
    const keys = Object.keys(f).filter((k) => ["stem", "options", "subcategory"].includes(k) && JSON.stringify(f[k]) !== JSON.stringify(q?.[k]));
    if (!keys.length || !q) return;
    this.pending = { qid: q.id, fields: Object.fromEntries(keys.map((k) => [k, f[k]])) };
    const NAMES = { stem: "Question", options: "Choices", answer: "Answer", subcategory: "Subcategory", accept: "Accept" };
    // each field: its name in bold on its own line, then the new text with what changed marked (the diff)
    const txt = (v) => (Array.isArray(v) ? v.join("; ") : String(v ?? ""));
    const show = (k, v) => {
      const dd = wordDiff(txt(q[k]), txt(v), renderText);
      return h("div.vsugrow", h("b", NAMES[k] || k), h("div.vsugtext", { html: dd ? dd[1] : renderText(txt(v)) }),
        dd ? h("div.vsugold.soft.sm", { html: dd[0] }) : null);
    };
    clear(this.sugBox, h("div.vsughead", h("span.pill.sm.review.wrap", icon("lightbulb"), " ", a.reason || keys.join(", ")),
      h("div.row.vsugbtns", btn("btn sm", null, "Dismiss", null, () => { this.pending = null; this.sugBox.hidden = true; }),
        btn("btn sm solid", null, "Accept", null, () => this.acceptSuggestion()))),
    keys.map((k) => show(k, f[k])));
    this.sugBox.hidden = false;
  }

  acceptSuggestion() {
    const p = this.pending;
    if (!p || p.qid !== this.ed.cur) return;
    this.pending = null;
    this.sugBox.hidden = true;
    this.update(p.fields, true);
    this.ed.save();
  }

  // ------------------------------------------------------------------ the person's commands
  /** Saved; missing parts outlined; the AI looks it over (suggestions); the session ends in 3 seconds unless they go on. */
  async finish() {
    const q = this.q();
    if (!q) return;
    this.settled.add(q.id);
    this.closed.add(q.id);
    this.nudge = false;
    await this.ed.save();
    this.redraw();
    this.root.querySelectorAll(".vmissing").forEach((x) => x.classList.remove("vmissing"));
    if (unfinished(q)) this.ed.missingFields(q).forEach((el) => el?.classList.add("vmissing"));
    this.note("The person finished this question. If its spelling, grammar, punctuation, LaTeX, read guides or subcategory should change, call suggest_changes once now; otherwise call nothing. Never suggest an answer.", true);
    this.countdown = 3;
    this.drawActions();
    clearInterval(this.cd);
    this.cd = setInterval(() => {
      this.countdown--;
      if (this.countdown <= 0) { this.disconnect(); return; }
      this.drawActions();
    }, 1000);
  }

  cancelCountdown() { clearInterval(this.cd); this.countdown = null; this.drawActions(); }

  disconnect() {
    clearInterval(this.cd);
    this.countdown = null;
    this.ended = true;
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    try { this.send({ realtimeInput: { audioStreamEnd: true } }); } catch { /* closed */ }
    ws?.close(1000);
    this.stopped = Date.now();
    this.drawTimer();
    this.setStatus("ended");
    // the microphone is let go (its light goes off); Reconnect or New question takes it again
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.ctx = null; this.stream = null;
  }

  /** Moves to the next empty question after this one (or adds one), the one left saved in the background. */
  blank() {
    const ed = this.ed, q = this.q();
    if (q && ed.isDirty(q)) ed.save();
    const i = ed.qs.indexOf(q);
    const next = ed.qs.slice(i + 1).find((x) => !hasContent(x));
    if (next) ed.cur = next.id;
    else ed.add([q?.type === "TOSS-UP" ? "BONUS" : "TOSS-UP"]);
    this.heardAll = ""; this.heardText();
    this.pending = null; this.sugBox.hidden = true;
    this.focus = "stem";
  }

  /** The next empty question after this one (or a new one), saved first; listening goes on. */
  async newQuestion() {
    if (this.started && Date.now() - this.started > SOFT_LIMIT && this.countdown != null) { this.disconnect(); return; }
    this.cancelCountdown();
    const q = this.q();
    if (q && this.ed.isDirty(q)) await this.ed.save();
    this.blank();
    this.draw();
    if (this.status === "ended" || this.status === "off") await this.start();
    else this.context("New question.");
  }

  async goTo(id) {
    if (id === this.ed.cur) return;
    this.cancelCountdown();
    this.ed.cur = id;
    this.pending = null; this.sugBox.hidden = true;
    this.heardAll = ""; this.heardText();
    this.closed.delete(id);   // picked on purpose: talking edits it
    if (hasContent(this.q())) this.settled.add(id);
    this.draw();
    this.context("The person moved to another question.");
  }

  /** The site's AI check on this question (saved first). */
  async feed() {
    const ed = this.ed, q = this.q();
    if (!q) return;
    this.cancelCountdown();
    if (ed.isDirty(q)) await ed.save();
    if (ed.isDirty(q)) return;
    ed.startCheck(q);
  }

  pause() { if (this.status === "listening" || this.status === "processing") this.setStatus("paused"); }
  resume() { if (this.status === "paused") this.setStatus(this.ws?.readyState === 1 ? "listening" : "reconnecting"); }

  close() {
    this.disconnect();
    this.sendLog();
    clearInterval(this.tick); clearInterval(this.flush); clearTimeout(this.tellTimer);
    document.removeEventListener("keydown", this.keys, true);
    this.root.remove();
    document.body.classList.remove("voicing");
    this.ed.main = this.oldMain;
    this.ed.voice = null;
    this.ed.preview = this.oldPreview;
    window.shareVoice = null;
    this.ed.draw();
  }
}

/** An IDENTIFY or ORDER answer as the site writes it: "ALL", "NONE" (IDENTIFY only) or item numbers ("all of them" is ALL). */
function listAnswer(t, kind) {
  const u = String(t || "").toUpperCase();
  if (kind === "IDENTIFY" && /\bALL\b/.test(u)) return "ALL";
  if (kind === "IDENTIFY" && /\bNONE\b/.test(u)) return "NONE";
  return u.replace(/\D/g, "");
}

/** Which question field an element of the card belongs to. */
function fieldOf(el) {
  const p = el?.closest?.("[data-path]")?.dataset.path;
  if (p) { try { const a = JSON.parse(p); return a[0] === "parts" ? "stem" : a[0]; } catch { return null; } }
  if (el?.closest?.(".chips.accept")) return "accept";
  if (el?.closest?.(".chips.reject")) return "reject";
  if (el?.closest?.(".items")) return "options";
  return null;
}

void LETTERS; void SHORT;
