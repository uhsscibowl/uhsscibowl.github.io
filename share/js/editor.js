// The packet editor (spec §5): top bar, question rail, question card, saving and the AI check.
import { api, cache, fetchFile, imageBlob, imageURL, stream } from "./api.js";
import { directory, setLeaveGuard, state } from "./app.js";
import { aiSteps, combo, dropdown, message, savedLater, tagEditor } from "./dom.js";
import { ask, btn, clear, closePop, confirm, copyText, debounce, demoRefused, dialog, download, errText, fail, h, hint, hints, icon, picker, placePop, popover, seg, shake, sortable, toast, toggle, offIcon } from "./dom.js";
import { uploadImage } from "./images.js";
import { searchGoogle } from "./markdown.js";
import {
  CHECK_FIELDS, LETTERS, UPPER_SHORT, singlePart, SHORT, SUBJECTS, canon, composeAnswer, convertText, dismiss, emptyPart, emptyQuestion, get, hasContent, isDismissed, label, lint,
  newId, numbers, orderProblems, previewHTML, readPartial, renderMath, renderText, set, sortQuestions, statedCount, subjectFor,
} from "./text.js";

const DIFFS = ["RR", "Early DE", "Mid DE", "Late DE"];
// packet review: what the AI may change (labels at most two words), as in backend/roundshare/prompts.py CAPS
export const CAPS = [["subject", "Category", "shapes"], ["subcategory", "Subcategory", "tag"],
  ["difficulty", "Difficulty", "gauge"], ["format", "Format", "list-check"], ["style", "Typos, formatting", "spell-check"],
  ["clarity", "Clarity", "glasses"], ["giveaway", "Giveaways", "eye-slash"], ["negbait", "neg-bait", "hand"],
  ["guides", "Read guides", "volume-high"], ["major", "Major wording", "pen-fancy"], ["accept", "Accept/Reject", "circle-check"],
  ["choice_order", "Choice order", "shuffle"], ["choice_values", "New choices", "dice"], ["answer", "Answers", "key"],
  ["notes", "Notes", "note-sticky"], ["unusable", "Unusable", "ban"]];
// what the less obvious kinds of change do (tooltips on their rows)
const CAP_TIP = {
  format: "Change question type (e.g., SA → Identify)", style: "Fix spelling, grammar, LaTeX, and house style",
  clarity: "Reword for reading aloud", giveaway: "Remove clues that give answer away", negbait: "Reword to reduce neg-bait",
  guides: "Add or fix pronunciation guides", major: "Rewrite broken or ambiguous questions",
  accept: "Add correct alternatives and common wrong answers", choice_order: "Shuffle choices so answer isn't predictable",
  choice_values: "Change values of numerical choices", answer: "Fix wrong or missing answers", notes: "Add or fix moderator notes",
  unusable: "Set aside unsalvageable questions", difficulty: "Estimate packet/question difficulty",
};
const CAP_LABEL = Object.fromEntries(CAPS.map(([k, l]) => [k, l]));
const CAP_ICON = Object.fromEntries(CAPS.map(([k, , i]) => [k, i]));
const FIELD_LABEL = { stem: "Question", options: "Choices", answer: "Answer", answer_text: "Answer text", accept: "Accept", reject: "Reject",
  notes: "Notes", type: "Type", subject: "Category", subcategory: "Subcategory", kind: "Format", parts: "Parts" };

/** The last packet-review choices of this browser (every kind of change on Suggest at first). */
export function reviewSettings() {
  const saved = JSON.parse(localStorage.getItem("share.review") || "null") || {};
  return { caps: Object.fromEntries(CAPS.map(([k]) => [k, saved.caps?.[k] || "suggest"])), unusable_to: saved.unusable_to || "end",
    blanks: !!saved.blanks, instructions: saved.instructions || "" };
}

/** Packet-review choices: a row per kind of change (Off / Suggest / Apply), and the captain's own instructions.
 *  The element has .all (set every row), .value() and .remember(). */
export function reviewControls(st) {
  const MODES = [{ value: "off", icon: "ban", title: "Off" }, { value: "suggest", icon: "lightbulb", title: "Suggest" }, { value: "apply", icon: "bolt", title: "Apply (without asking)" }];
  const rows = h("div.caps");
  const draw = () => clear(rows, CAPS.map(([k, label, ic]) => {
    const off = k === "choice_values" && st.caps.choice_order === "off";
    const extra = k === "unusable" && st.caps.unusable === "apply" ? h("span.row",
        seg([{ value: "end", icon: "arrow-down", title: "Move to end" }, { value: "packet", icon: "folder-plus", title: "New packet" }], st.unusable_to, (v) => (st.unusable_to = v), "sm"),
        toggle(null, "square-plus", st.blanks, (v) => (st.blanks = v), "Fill gaps with blanks")) : null;
    return h("div.caprow" + (off ? ".off" : ""), h("span.capname", { title: CAP_TIP[k] || null }, icon(ic), label),
      seg(MODES.map((m) => ({ ...m, disabled: off })), off ? "off" : st.caps[k], (v) => { st.caps[k] = v; if (k === "choice_order" || k === "unusable") draw(); }, "sm"), extra);
  }));
  draw();
  const custom = h("textarea.box", { rows: 3, placeholder: "Custom instructions", value: st.instructions, style: { width: "100%" }, oninput: (e) => (st.instructions = e.target.value) });
  const el = h("div.col", rows, custom);
  el.all = seg(MODES, null, (v) => { CAPS.forEach(([k]) => (st.caps[k] = v)); el.all.set(null); draw(); }, "sm");
  el.value = () => ({ ...st, caps: { ...st.caps, choice_values: st.caps.choice_order === "off" ? "off" : st.caps.choice_values } });
  el.remember = () => localStorage.setItem("share.review", JSON.stringify(st));
  return el;
}

/** A row of subject pills to drag into order, remove, or add to (a packet's subject sequence). */
export function subjectStrip(list, onChange) {
  const box = h("div.row");
  const draw = () => {
    const strip = h("div.strip", list.map((x, i) => h("span.pill", { "data-s": x }, SHORT[x] || x,
      h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { list.splice(i, 1); onChange(list); draw(); } }, icon("xmark")))));
    clear(box, strip, h("select.box", { title: "Add", onchange: (e) => { if (e.target.value) { list.push(e.target.value); onChange(list); draw(); } } },
      h("option", { value: "" }, "+"), SUBJECTS.map((x) => h("option", { value: x }, SHORT[x]))));
    sortable(strip, { draggable: ".pill", onEnd: () => { list.splice(0, list.length, ...[...strip.querySelectorAll(".pill")].map((p) => p.dataset.s)); onChange(list); } });
  };
  draw();
  return box;
}
const VERDICT = { Verified: ["verified", "✓", "ok"], "Minor Issues": ["minor", "!", "warn"], "Major Issues": ["major", "!!", "bad"] };
const KIND_OPTS = [
  { value: "SA", label: "SA", title: "Short Answer" }, { value: "MC", label: "MC", title: "Multiple Choice" },
  { value: "IDENTIFY", icon: "list-check", label: "Identify", title: "Identify" }, { value: "ORDER", icon: "arrow-down-1-9", label: "Order", title: "Order" },
];

export async function editorScreen(panel, args) {
  if (String(args[0]).startsWith("off-")) {   // an offline packet (this browser only)
    const { OfflineEditor } = await import("./offline.js");
    await new OfflineEditor(panel, args[0], null).load();
    return;
  }
  const pid = Number(args[0]);
  const ed = new Editor(panel, pid, args[1] === "q" ? args[2] : null);
  panel.refresh = () => ed.freshen();
  await ed.load();
}

export class Editor {
  constructor(panel, pid, focusId) {
    this.panel = panel; this.pid = pid; this.focusId = focusId;
    this.sel = new Set(); this.cur = null; this.preview = false; this.removedFlag = new Set();
    this.force = new Set(); this.streams = {};
    this.onKey = this.onKey.bind(this);
    this.beforeUnload = (e) => { if (this.dirty()) { e.preventDefault(); e.returnValue = ""; } };
  }

  // ------------------------------------------------------------------ loading & state
  async load() {
    const p = await api.get(`/api/packets/${this.pid}`);
    this.p = p;
    this.qs = p.questions.map((q) => this.local(q));
    this.lastState = null; this.hist = []; this.redo = [];   // Ctrl+Z starts from this load
    this.loadedOrder = this.qs.map((q) => q.id).join(",");
    this.cur = this.qs.find((q) => q.id === this.focusId)?.id || this.qs.find((q) => q.id === this.cur)?.id || this.qs[0]?.id || null;
    if (!this.mounted) {
      this.mounted = true;
      document.addEventListener("keydown", this.onKey);
      window.addEventListener("beforeunload", this.beforeUnload);
      // the rail fits the window below wherever it starts, so its buttons are never below the fold
      // the rail has one fixed height: from where it starts on the page (not where it is after scrolling) to the bottom
      // of the window, so it never makes the page scroll and its foot (Move, Delete) stays in view
      this.fitRail = () => {
        const box = this.rail?.closest(".rail");
        if (!box || !box.isConnected) return;
        if (getComputedStyle(box).position !== "sticky") { box.style.height = box.style.maxHeight = ""; return; }
        const r = box.getBoundingClientRect(), col = box.parentElement, ed = col.parentElement;
        const top = r.top + window.scrollY;
        // what the page has below the rail (the drawer, paddings), measured while the rail's column is the tallest
        if (col.getBoundingClientRect().height >= ed.getBoundingClientRect().height - 1)
          this.railBelow = Math.max(0, (box.closest(".shell") || document.body).getBoundingClientRect().bottom - r.bottom);
        const hgt = `${Math.max(240, window.innerHeight - top - (this.railBelow ?? 90))}px`;
        // at most that tall: a short list leaves no empty space under it
        if (box.style.maxHeight !== hgt) { box.style.height = ""; box.style.maxHeight = hgt; }
      };
      window.addEventListener("resize", this.fitRail);
      // nothing unsaved: refresh quietly every 5 minutes, and when coming back to the tab after 5 minutes
      this.lastPoll = Date.now();
      this.pollTimer = setInterval(() => { if (Date.now() - (this.lastPoll || 0) >= 5 * 60e3) this.poll(); }, 30e3);
      this.onVisible = () => { if (!document.hidden && Date.now() - (this.lastPoll || 0) >= 5 * 60e3) this.poll(); };
      document.addEventListener("visibilitychange", this.onVisible);
      this.railRO = new ResizeObserver(() => this.fitRail());   // the review box above it opening or closing
      this.railRO.observe(document.body);
      this.railRO.observe(this.panel);   // the body keeps the window's height when the page is shorter
      setLeaveGuard(async () => {
        if (this.dirty() && !(await this.leaveDialog())) return false;
        document.removeEventListener("keydown", this.onKey);
        window.removeEventListener("beforeunload", this.beforeUnload);
        window.removeEventListener("resize", this.fitRail);
        clearInterval(this.pollTimer);
        document.removeEventListener("visibilitychange", this.onVisible);
        this.railRO?.disconnect();
        Object.values(this.streams).forEach((a) => a.abort());
        return true;
      });
    }
    this.takeMerge();
    this.draw();
    this.qs.filter((q) => q.checking).forEach((q) => this.watchCheck(q, "GET"));
    if (p.review?.status === "running") this.pollReview();
    if (this.mergeSort) { this.mergeSort = false; this.sortDialog(); }
  }

  /** The fresh answers are in (after opening from the last visit's, or back online): the packet again, in place, with the
   *  same question open and the list where it was.  Unsaved changes stay (only what can be edited is redrawn). */
  async freshen() {
    const top = this.rail?.scrollTop, y = window.scrollY;
    this.targetsP = null; this.focusId = null;
    if (this.dirty()) this.draw(); else await this.load();
    if (this.rail) this.rail.scrollTop = top || 0;
    window.scrollTo(0, y);
  }

  local(q) {
    const x = structuredClone(q);
    x._orig = canon(x);
    x._saved = q;   // as loaded, for "Discard changes"
    x._checked = x.check && !x.check.stale ? canon(x, CHECK_FIELDS) : null;
    return x;
  }

  isDirty(q) { return q.version == null || canon(q) !== q._orig; }
  dirty() { return this.qs.some((q) => this.isDirty(q)) || this.qs.map((q) => q.id).join(",") !== this.loadedOrder; }
  q() { return this.qs.find((q) => q.id === this.cur); }
  stale(q) { return !q.check || q._checked === null || canon(q, CHECK_FIELDS) !== q._checked; }
  get editable() { return this.p.can_edit && !cache.stale; }   // read-only while the site is still loading
  /** Lints, question statuses and AI feedback: hidden on a published packet except from its school's captains. */
  get advice() { return !this.p.published_at || (state.me.person?.role === "captain" && state.me.person.school_id === this.p.school_id); }
  locked(q) { return !this.editable || q._locked || !!this.streams[q.id]; }

  // ------------------------------------------------------------------ layout
  draw() {
    if (this.voice) { this.voice.draw(); return; }   // voice mode has the screen: it draws the question its own way
    const p = this.p;
    hints.off = !!state.me.admin || !this.editable;
    this.saveBtn = btn("btn solid", "floppy-disk", "Save", "Save (Ctrl+S)", () => this.save());
    this.unsaved = h("span.pill.warn.sm.nw", { hidden: true }, "Unsaved changes");
    this.discardBtn = btn("btn icon flat sm", "rotate-left", null, "Discard changes", () => this.discardDialog(), { hidden: true });
    this.rail = h("ol");
    this.main = h("div");
    this.reviewBox = h("div");
    clear(this.panel, this.topbar(), this.reviewBox, h("div.editor", h("div", this.railBox()), this.main),
      // on a phone, voice mode is the big microphone at the bottom
      this.editable && !this.demo && p.kind !== "deleted" ? h("button.voicefab", { type: "button", title: "Voice mode", onclick: () => this.openVoice() }, icon("microphone")) : null);
    this.drawReview();
    this.drawRail();
    this.drawCard();
    this.status();
    requestAnimationFrame(() => this.fitRail?.());
  }

  topbar() {
    const p = this.p, m = p.can_manage;
    // the name as plain text; a manager's click opens the name window (rename, or official: detail and date)
    const heap = p.kind === "dump" || p.kind === "deleted";
    const name = m && !heap && !p.community
      ? h("button.pname.plain", { type: "button", title: "Rename", onclick: () => this.nameDialog() }, p.official ? h("span.pill.sm.official", icon("award"), p.official_number ? `#${p.official_number}` : "") : null, p.name)
      : h("b.pname", { title: p.name.length > 24 ? p.name : null }, p.official ? h("span.pill.sm.official", icon("award"), p.official_number ? `#${p.official_number}` : "") : null, p.name);
    const level = m && !p.published_at
      ? seg([{ value: "HS", label: "HS" }, { value: "MS", label: "MS" }], p.level, (v) => this.patch({ level: v }), "sm")
      : h("span.pill.sm." + (p.level === "HS" ? "b" : "tu"), p.level);
    const diff = m
      ? seg(DIFFS.map((d) => ({ value: d, label: d })), p.difficulty, (v) => this.patch({ difficulty: v }), "sm", { none: true, title: "Set difficulty" })
      : (p.difficulty ? h("span.pill.sm", p.difficulty) : null);
    // the Dump and the Deleted packet (a school's deleted questions) are heaps, not packets to share or publish
    const bin = p.kind === "deleted", dump = p.kind === "dump" || bin;
    const tags = h("span.row", p.tags.map((t) => h("span.pill.sm.tint", "#" + t)));
    const review = this.reviewButton();
    const pending = this.pendingIds().length;
    const items = [
      btn("btn icon flat", "arrow-left", null, "Packets", (e) => { if (this.demo) demoRefused(e.currentTarget); else location.hash = state.me.admin ? "#/all" : "#/packets"; }),
      dump ? h("span.pill", icon(bin ? "trash-can" : "box-archive")) : null,
      name, dump ? null : diff, tags,
      m ? btn("btn icon", "hashtag", null, "Tags", (e) => this.tagsPop(e.currentTarget)) : null,
      h("span.sep"),
      m && !p.community && !dump ? btn("btn icon", "user-group", null, "Share", () => this.shareDialog()) : null,
      // official roundshare packet (or not, before publishing)
      m && !dump ? btn("btn icon" + (p.published_at ? " purple" : ""), "bullhorn", null, p.published_at ? `Audience (published ${publishedOn(p)})` : "Publish", () => this.publishDialog()) : null,
      // who can't manage it has no such button: the date itself
      p.published_at && (!m || dump) ? h("span.pill.sm", { title: `Published ${publishedOn(p)}` }, icon("lock")) : null,
      // its web version: open it, or copy its link
      p.published_at ? h("a.btn.icon", { href: `#/read/${p.id}`, title: "Web version" }, icon("globe")) : null,
      // another school's published packet: its captain can let people of their own school read it
      p.published_at && state.me.person?.role === "captain" && state.me.person.school_id && state.me.person.school_id !== p.school_id
        ? btn("btn icon" + ((p.released || []).length ? " purple" : ""), "share-from-square", null, "Release", () => this.releaseDialog()) : null,
      p.published_at ? btn("btn icon", "link", null, "Copy link", async () => copyText((await import("./reader.js")).readLink(p.id))) : null,
      p.published_at && !this.demo ? h("button.btn.icon", { type: "button", title: "Discord", onclick: async () => (await import("./discord.js")).discuss(p.id) }, icon("discord")) : null,
      review,
      review ? btn("btn icon", "paste", null, "Import feedback", () => this.importFeedback()) : null,
      pending ? hint(btn("btn icon purple" + (this.walk ? " solid" : ""), "forward", String(pending), "Go through all AI suggestions", () => this.toggleWalk()), "walk") : null,
      this.editable && m && !dump ? hint(btn("btn icon", "arrow-down-wide-short", null, "Sort", () => this.sortDialog()), "sort") : null,
      this.editable && !dump ? btn("btn icon", "hand", null, "Rate neg-bait", () => this.rateNegbait()) : null,
      m && !p.community && !dump ? btn("btn icon", "clone", null, "Duplicate template", () => this.template()) : null,
      this.editable && !bin ? btn("btn icon", "file-import", null, "Import", async () => (await import("./importer.js")).importDialog({ packetId: p.id, onDone: () => this.reloadAll() })) : null,
      btn("btn icon", "download", null, "Export", async () => (await import("./exportdlg.js")).exportDialog([p], this.dirty())),
      btn("btn icon", "chart-simple", null, "Statistics", () => this.statsDialog()),
      btn("btn icon", "filter", null, "Filter", () => this.filterDialog()),
      this.editable && !this.demo && !bin ? btn("btn icon", "microphone", null, "Voice mode", () => this.openVoice()) : null,
      m && !p.published_at && !dump ? btn("btn icon", "trash", null, "Delete packet", () => this.deletePacket()) : null,
      h("span.grow"),
      this.editable ? this.discardBtn : null,
      this.editable ? this.unsaved : null,
      this.editable ? this.saveBtn : null,
    ];
    return h("div.topbar", items);
  }

  /** The name window: rename an ordinary packet, or make it official; an official one's name is its school, a detail in
   *  parentheses and its roundshare date ("Wayzata (A:1) 1/4/2027"), and it can stop being official (after asking). */
  async nameDialog() {
    const p = this.p;
    if (!Editor.officialDates) {
      try {
        const r = await api.get("/api/official");
        Editor.officialDates = r.seasons.slice().reverse().flatMap((se) => {
          const all = [];
          for (let d = new Date(se.start + "T12:00:00Z"); d.toISOString().slice(0, 10) <= se.end; d.setUTCDate(d.getUTCDate() + 14)) all.push(d.toISOString().slice(0, 10));
          return all.map((x, i) => ({ date: x, number: i + 1 }));
        });
        Editor.nextDate = r.next;
      } catch { Editor.officialDates = []; }
    }
    let off = !!p.official, date = p.official_date || Editor.nextDate;
    const nm = h("input.box", { value: p.name, style: { width: "100%" } });
    const detail = h("input.box", { value: p.name_detail || "", placeholder: "…", size: 14 });
    const dates = dropdown(() => Editor.officialDates.map((d) => ({ key: d.date, label: `${fmtUS(d.date)} (#${d.number})` })), date, (o) => { date = o.key; }, "Date");
    const offRow = h("div.row.oname", h("b", p.school_name), "(", detail, ")", dates);
    const plain = h("div", nm);
    const sw = p.published_at ? null : toggle("Official", "award", off, (v) => { off = v; offRow.hidden = !v; plain.hidden = v; });
    offRow.hidden = !off; plain.hidden = off;
    const d = dialog(h("h2", icon("pen")), sw ? h("div.row", sw) : null, plain, offRow,
      h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()),
        btn("btn solid icon", "check", null, "Save", async () => {
          if (p.official && !off) {   // no longer official: ask first
            if (!(await confirm(null, h("div.row", h("span.pill.official", icon("award")), icon("arrow-right"), h("span.pill", icon("ban")))))) return;
            await this.setOfficial(false);
            if (nm.value.trim() && nm.value.trim() !== p.name) await this.rename(nm.value.trim());
          } else if (off) await this.setOfficial(true, { detail: detail.value, date });
          else if (nm.value.trim() !== p.name) await this.rename(nm.value.trim());
          d.close();
        })));
    setTimeout(() => (off ? detail : nm).focus(), 0);
  }

  async rename(name) {
    try { await api.patch(`/api/packets/${this.p.id}`, { name }); this.p.name = name; this.topbarRefresh(); } catch (e) { fail(e); }
  }

  async setOfficial(on, extra = {}) {
    const p = this.p;
    try {
      const r = await api.put(`/api/packets/${p.id}/official`, { official: on, detail: p.name_detail || "", ...extra });
      if (on) Object.assign(p, { official: true, name: r.name, official_date: r.date, name_detail: r.detail, official_number: r.number });
      else p.official = false;
      // several official packets for one date and some without a name: ask for names, so they can be told apart
      if (on && r.unnamed?.length) message("Name needed", { kind: "warn", detail: r.unnamed.join(", ") });
      this.topbarRefresh();
    } catch (e) { fail(e); this.topbarRefresh(); }
  }

  reviewButton() {
    const p = this.p, me = state.me;
    if (!(me.person?.role === "captain" && me.person.school_id && (p.can_manage || p.is_editor)) || p.published_at) return null;
    const running = p.review?.status === "running";
    const st = me.review;
    const title = running ? "Packet review" : st === "site" ? "Reviews resume at midnight" : st === "mine" ? "AI budget resets at midnight" : "Packet review";
    const b = btn("btn icon", running ? null : "list-check", running ? null : st ? null : String(me.reviews_left ?? ""),
      running ? "Leave anytime" : st ? title : `${me.reviews_left ?? 0} advanced AI calls left today`, () => this.reviewDialog(),
      { "aria-disabled": String(!!st || running), disabled: !!st || running });
    if (running) b.append(h("span.pulse.ai"));   // AI at work: a pulsing purple dot
    return hint(b, "review");
  }

  async patch(body) {
    try { await api.patch(`/api/packets/${this.p.id}`, body); Object.assign(this.p, body); } catch (e) { fail(e); }
  }

  status() {
    this.noteChange();
    const d = this.dirty();
    if (this.saveBtn) this.saveBtn.disabled = this.saveBtn._want = !d;
    if (this.unsaved) this.unsaved.hidden = !d;
    if (this.discardBtn) this.discardBtn.hidden = !d;
  }

  // ------------------------------------------------------------------ rail
  railBox() {
    this.drawerBox();
    const bin = this.p.kind === "deleted", dump = this.p.kind === "dump" || bin;
    const foot = this.editable ? h("div.foot",
      bin ? null : btn("btn sm", null, "+TU", "Add toss-up", () => this.add(["TOSS-UP"])),
      bin ? null : btn("btn sm", null, "+B", "Add bonus", () => this.add(["BONUS"])),
      dump ? null : btn("btn sm", null, "+TU/B", "Add pair", () => this.add(["TOSS-UP", "BONUS"])),
      bin ? null : btn("btn sm icon", "file-import", null, "Paste questions (any format)", () => this.dumpDialog()),
      h("span.grow"),
      this.drawerToggle,
      this.p.kind === "dump" || this.p.community || !this.p.id ? null : btn("btn sm icon", "box-archive", null, "Move to Dump", () => this.toDump()),
      btn("btn sm icon", "trash", null, "Delete", () => this.deleteSelected())) : null;
    // the packets to drag questions into open inside the rail, above its foot, so the toggle never scrolls away
    // select mode (a long press on a touchscreen): how many are picked, and a way out
    this.selBar = h("div.selbar", { hidden: true });
    this.filterBar = h("div.filterbar", { hidden: true });
    this.railEl = h("div.rail", this.filterBar, this.selBar, this.rail, this.drawer, foot);
    return this.railEl;
  }

  /** Touchscreens: a long press on a question in the rail turns on select mode (taps then pick questions, a hold drags
   *  them), instead of selecting text. */
  watchLongPress() {
    const rail = this.rail;
    if (rail._lp) return;
    rail._lp = true;
    let timer = null, start = null;
    rail.addEventListener("pointerdown", (e) => {
      // in select mode a hold drags (Sortable), so the long press doesn't redraw the rail under the finger
      if (e.pointerType !== "touch" || this.selMode) return;
      const li = e.target.closest("li[data-id]");
      if (!li) return;
      start = [e.clientX, e.clientY];
      timer = setTimeout(() => {
        timer = null;
        this.selMode = true; this.longPressed = true;
        this.sel.add(li.dataset.id);
        navigator.vibrate?.(20);
        this.drawRail();
      }, 500);
    });
    const stop = () => { clearTimeout(timer); timer = null; };
    rail.addEventListener("pointermove", (e) => { if (timer && start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 8) stop(); });
    rail.addEventListener("pointerup", stop);
    rail.addEventListener("pointercancel", stop);
    rail.addEventListener("contextmenu", (e) => { if (e.pointerType === "touch" || this.selMode) e.preventDefault(); });
  }

  /** Out of this packet into the school's Dump packet (kept, unordered). */
  async toDump() {
    const ids = this.selection();
    if (!ids.length) return;
    const qs = ids.map((id) => this.qs.find((q) => q.id === id));
    if (qs.some((q) => this.isDirty(q))) { toast("Save first", "warn"); return; }
    try {
      await api.post("/api/questions/dump", { ids });
      this.qs = this.qs.filter((q) => !ids.includes(q.id));
      this.loadedOrder = this.qs.filter((q) => q.version != null).map((q) => q.id).join(",");
      this.sel.clear();
      if (ids.includes(this.cur)) this.cur = this.qs[0]?.id || null;
      toast("Moved to Dump", "ok");
      this.drawRail(); this.drawCard(); this.status();
    } catch (e) { fail(e); }
  }

  drawerBox() {
    if (!this.editable) return null;
    this.drawer = h("div.drawer", { hidden: true });
    this.drawerToggle = btn("btn sm icon", "layer-group", null, "Move", () => this.showDrawer(this.drawer.hidden));
    return this.drawer;
  }

  async showDrawer(on) {
    this.drawer.hidden = !on;
    this.drawerToggle.classList.toggle("solid", on);
    if (on && !this.drawer.dataset.filled) await this.fillDrawer();
  }

  targets() {
    this.targetsP ||= api.get("/api/packets").then(({ packets }) => packets.filter((x) => x.can_edit && x.id !== this.p.id))
      .catch((e) => { this.targetsP = null; throw e; });
    return this.targetsP;
  }

  async fillDrawer() {
    const targets = await this.targets();
    this.drawer.dataset.filled = "1";
    clear(this.drawer, btn("btn sm", "arrow-right-to-bracket", "Move to", null, () => { const ids = this.selection(); if (ids.length) this.moveDialog(ids); }),
      targets.map((t) => {
      // drop questions on it, or click it: the selected ones (else the open one) move there
      const zone = h("ul.target", { "data-id": t.id, title: t.school_name, role: "button", tabindex: 0,
        onclick: () => { const ids = this.selection(); if (ids.length) this.moveTo(t.id, ids, t.name); },
        onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } } }, t.name);
      sortable(zone, { group: { name: "q", pull: false, put: true }, onAdd: (ev) => { ev.item.remove(); if (this.dragCancel) return; this.moveTo(t.id, this.dragIds(ev.item.dataset.id), t.name); } });
      return zone;
    }));
  }

  /** While a rail question is dragged: inside the rail it slides in place; outside it floats with the
   *  pointer and the move drawer opens (closing again if it opened by itself and the pointer returns). */
  dragWatch(on) {
    // Escape cancels a drag: everything goes back where it was
    if (on) {
      this.dragEsc = (e) => {
        if (e.key !== "Escape") return;
        e.preventDefault(); e.stopPropagation();
        this.dragCancel = true;
        document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        if (window.Sortable?.dragged) document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      };
      document.addEventListener("keydown", this.dragEsc, true);
    } else if (this.dragEsc) { document.removeEventListener("keydown", this.dragEsc, true); this.dragEsc = null; }
    if (!on) {
      document.removeEventListener("pointermove", this.dragMove, true);
      document.removeEventListener("mousemove", this.dragMove, true);
      document.body.classList.remove("drag-out");
      if (this.dragAuto && this.drawer) this.showDrawer(false);
      this.dragAuto = false;
      return;
    }
    if (this.drawer) this.targets().catch(() => {});
    this.dragMove = (e) => {
      const r = this.rail.getBoundingClientRect();
      const out = e.clientX < r.left - 8 || e.clientX > r.right + 8 || e.clientY < r.top - 8 || e.clientY > r.bottom + 8;
      document.body.classList.toggle("drag-out", out);
      if (!this.drawer) return;
      const r2 = this.drawer.getBoundingClientRect();
      const inDrawer = !this.drawer.hidden && e.clientX >= r2.left && e.clientX <= r2.right && e.clientY >= r2.top && e.clientY <= r2.bottom;
      if (out && this.drawer.hidden) { this.dragAuto = true; this.showDrawer(true); }
      else if (!out && !inDrawer && this.dragAuto && !this.drawer.hidden) { this.dragAuto = false; this.showDrawer(false); }
    };
    document.addEventListener("pointermove", this.dragMove, true);
    document.addEventListener("mousemove", this.dragMove, true);
  }

  /** The questions a drag carries: the whole selection if the dragged one is in it (shift- or ctrl-click). */
  dragIds(id) {
    return this.sel.has(id) && this.sel.size > 1 ? this.qs.filter((q) => this.sel.has(q.id)).map((q) => q.id) : [id];
  }

  drawRail() {
    const bin = this.p.kind === "deleted", dump = this.p.kind === "dump" || bin;
    // a Dump packet has no order: toss-ups, then bonuses, each by subject; the Deleted packet: the latest deleted first
    if (bin) this.qs.sort((a, b) => (b.deleted_at || "").localeCompare(a.deleted_at || ""));
    else if (dump) this.qs.sort((a, b) => (a.type === b.type ? 0 : a.type === "TOSS-UP" ? -1 : 1) || a.subject.localeCompare(b.subject));
    const probs = dump ? {} : orderProblems(this.qs, this.p.ignored || []);
    const nums = numbers(this.qs);
    const pend = new Set(this.pendingIds());
    const auto = new Set((this.rv()?.result.applied || []).map((a) => a.qid));
    // questions that went away (discarded, deleted, moved) leave the selection; nothing left selected: no select mode
    for (const id of [...this.sel]) if (!this.qs.some((q) => q.id === id)) this.sel.delete(id);
    if (this.selBar) {
      if (this.selMode && !this.sel.size) this.selMode = false;
      this.selBar.hidden = !this.selMode;
      clear(this.selBar, this.selMode ? [h("span.pill.sm", { title: `${this.sel.size} questions` }, icon("check-double"), " ", this.sel.size), h("span.grow"),
        btn("btn sm icon", "xmark", null, "Done", () => { this.selMode = false; this.sel.clear(); this.drawRail(); })] : null);
    }
    if (!this.qs.length) { clear(this.rail, h("li.empty-rail", { style: { display: "block" } }, "No questions yet")); return; }
    const F = this.filter;
    this.railEl?.classList.toggle("filtered", !!F);
    if (this.filterBar) {
      this.filterBar.hidden = !F;
      clear(this.filterBar, F ? [h("button.btn.sm.flat", { type: "button", onclick: () => this.filterDialog() }, icon("filter"), " ", filterSummary(F)), h("span.grow"),
        btn("btn sm icon flat", "xmark", null, "Remove filter", () => { this.filter = null; this.drawRail(); })] : null);
    }
    const lis = this.qs.map((q, i) => {
      const badge = this.advice ? this.badge(q) : h("span");
      // unsaved changes: an amber dot inside the status circle
      if (this.isDirty(q) && !(q._conflict || q._locked)) { badge.classList.add("dirty"); if (badge.textContent) badge.classList.add("marked"); badge.append(h("span.dot")); badge.title = "Unsaved"; }
      return h("li" + (q.type === "BONUS" ? ".bonus" : "") + (q.id === this.cur ? ".on" : "") + (this.sel.has(q.id) ? ".sel" : "") ,
        { "data-id": q.id, onclick: (e) => {
          if (this.longPressed) { this.longPressed = false; return; }   // the click that ends a long press
          if (this.selMode) { this.sel.has(q.id) ? this.sel.delete(q.id) : this.sel.add(q.id); if (!this.sel.size) this.selMode = false; this.drawRail(); return; }
          this.pick(q.id, e);
        },
          // right-click: the question's menu, with Delete
          oncontextmenu: (e) => {
            e.preventDefault();
            const inSel = this.sel.size ? this.sel.has(q.id) : q.id === this.cur;
            if (!inSel) this.pick(q.id);
            // pick() redraws the rail: anchor the menu to the new row, under the question
            const li = this.rail.querySelector(`li[data-id="${q.id}"]`) || e.currentTarget;
            this.moreMenu(li, this.qs.find((x) => x.id === q.id), true, inSel ? this.selection() : [q.id]);
          } },
        h("span.pill.sm." + (q.type === "TOSS-UP" ? "tu" : "b"), { title: q.subject }, q.type === "TOSS-UP" ? "TU" : q.kind === "VISUAL" ? "VB" : "B"),
        bin ? h("span.num.when", { title: q.deleted_at ? ptTime(q.deleted_at) : null }, q.deleted_at ? ago(q.deleted_at) : "")
          : h("span.num" + (dump ? ".subj" : ""), { title: dump ? q.subject : null }, dump ? SHORT[q.subject] || q.subject : nums[i],
          // a packet-order problem: a red star with the problem as its tooltip; a click offers fixes
          probs[i] ? h("button.star", { type: "button", title: probs[i].map((p) => p.text).join("\n"),
            onclick: (e) => { e.stopPropagation(); this.orderPop(e.currentTarget, probs[i]); } }, icon("star")) : null),
        h("span.snipwrap",
          // the subject's letter (Energy is N; a custom subject's first letter in lowercase), not in the Dump (it shows the name)
          this.p.kind === "dump" ? null : h("span.cat", { title: q.subject + (q.subcategory ? `: ${q.subcategory}` : "") }, catLetter(q.subject)),
          q.stem.trim() ? h("span.snip", pend.has(q.id) ? icon("bolt") : null, auto.has(q.id) && this.walk ? h("span.robot", { title: "AI-edited" }, icon("robot")) : null, q.stem.replace(/\$([A-Za-z])\$/g, "$1").replace(/\$[^$]*\$/g, "…").slice(0, 60)) : h("span.snip.empty")),
        badge,
        q._conflict || q._locked ? h("span", { title: "Problem", style: { color: "var(--red)" } }, icon("circle-exclamation"))
          : h("span"));
    });
    if (F) {   // filtered: the others fold into dashed rows, "(3 questions hidden)"
      const out = [];
      let run = 0;
      const fold = () => { if (run) out.push(h("li.hidden-run", h("span", `(${run} question${run === 1 ? "" : "s"} hidden)`))); run = 0; };
      this.qs.forEach((q, i) => { if (matchFilter(q, F) || q.id === this.cur) { fold(); out.push(lis[i]); } else run++; });
      fold();
      clear(this.rail, out);
    } else clear(this.rail, lis);
    this.sortable?.option?.("disabled", !!F);   // no reordering while some are hidden
    this.sortable?.option?.("delay", this.selMode ? 200 : 600);   // touch: in select mode a short hold drags
    if (this.editable && window.Sortable && this.sortable?.el !== this.rail) {
      this.sortable?.destroy();
      this.watchLongPress();
      this.sortable = sortable(this.rail, {
        group: { name: "q", pull: true, put: false }, filter: ".empty-rail",
        // on a touchscreen a drag needs a hold (a swipe scrolls); a long press first turns on select mode
        delay: 600, delayOnTouchOnly: true, touchStartThreshold: 8,
        onStart: (ev) => {
          this.dragCancel = false;
          // several selected questions travel as one stack: the others fold into the dragged one, which shows how many
          const moving = this.dragIds(ev.item.dataset.id);
          if (moving.length > 1) {
            for (const li of this.rail.children) if (li !== ev.item && moving.includes(li.dataset.id)) li.classList.add("drag-hidden");
            this.stackRow(ev.item, moving);
          }
          this.dragWatch(true);
        },
        onEnd: (ev) => {
          this.dragWatch(false);
          if (this.dragCancel) { this.dragCancel = false; this.drawRail(); return; }
          if (ev.to !== this.rail) return;
          if (this.p.kind === "dump" || this.p.kind === "deleted") { this.drawRail(); return; }
          let ids = [...this.rail.children].map((li) => li.dataset.id).filter(Boolean);
          const moving = this.dragIds(ev.item.dataset.id);
          if (moving.length > 1) {   // the rest of the selection follows the dragged question, in order
            const others = moving.filter((x) => x !== ev.item.dataset.id);
            ids = ids.filter((x) => !others.includes(x));
            const at = ids.indexOf(ev.item.dataset.id);
            const before = moving.slice(0, moving.indexOf(ev.item.dataset.id)), after = moving.slice(moving.indexOf(ev.item.dataset.id) + 1);
            ids.splice(at, 1, ...before, ev.item.dataset.id, ...after);
          }
          this.qs = ids.map((id) => this.qs.find((q) => q.id === id));
          this.drawRail(); this.status();
        },
      });
    }
  }

  /** The dragged row of a multi-question drag: the count in the number's place, first ↔ last, and the least-ready status.
   *  The floating copy (made by Sortable, sometimes before this runs) gets the same content. */
  stackRow(li, ids) {
    const nums = numbers(this.qs);
    const qs = ids.map((id) => this.qs.find((q) => q.id === id)).filter(Boolean);
    const short = (q) => `${q.type === "TOSS-UP" ? "TU" : "B"}${nums[this.qs.indexOf(q)]}`;
    const rank = (q) => unfinished(q) ? 0 : !q.check?.verdict || this.stale(q) ? 2 : q.check.override ? 4
      : { "Major Issues": 1, "Minor Issues": 3, Verified: 4 }[q.check.verdict] ?? 2;
    const worst = qs.reduce((a, b) => (rank(b) < rank(a) ? b : a));
    const badge = this.badge(worst);
    badge.classList.remove("click"); badge.onclick = null;
    const types = new Set(qs.map((q) => q.type));
    const kids = () => [
      h("span.pill.sm." + (types.size > 1 || types.has("TOSS-UP") ? "tu" : "b"), types.size > 1 ? "TU/B" : types.has("TOSS-UP") ? "TU" : "B"),
      h("span.num", h("span.stackn", { title: `${qs.length} questions` }, String(qs.length))),
      h("span.snip", `${short(qs[0])} ↔ ${short(qs[qs.length - 1])}`),
      badge.cloneNode(true), h("span")];
    li.classList.add("drag-stack");
    li.replaceChildren(...kids());
    const fix = () => { const fb = document.querySelector("li.sortable-fallback"); if (fb && !fb.dataset.stack) { fb.dataset.stack = "1"; fb.classList.add("drag-stack"); fb.replaceChildren(...kids()); } };
    fix(); requestAnimationFrame(fix); setTimeout(fix, 60);
  }

  /** Rate every toss-up for neg-bait at once (the Decisions API); the numbers show on each toss-up. */
  async rateNegbait() {
    if (this.dirty()) { toast("Save first", "warn"); return; }
    try {
      const r = await api.post(`/api/packets/${this.p.id}/negbait`);
      for (const [id, v] of Object.entries(r.rated)) {
        const q = this.qs.find((x) => x.id === id);
        if (q) q.check = q.check ? { ...q.check, neg_bait: v } : { verdict: null, feedback: "", also_accept: [], neg_bait: v, stale: false };
      }
      toast(`${Object.keys(r.rated).length} rated`, "ok");
      this.drawCard();
    } catch (e) { fail(e); }
  }

  /** Clear a question's AI feedback and suggestions; its verdict (and neg-bait, round) stay. */
  async clearAI(q) {
    try {
      const old = q.check;
      const r = await api.post(`/api/questions/${q.id}/clear-ai`); q.check = r.check; q._live = null; q._checked = null; this.drawAI(q); this.drawRail();
      // Ctrl+Z brings it back (the server kept what it erased for a while)
      this.pushServerStep(async () => { q.check = (await api.post(`/api/questions/${q.id}/restore-ai`)).check || old; this.drawAI(q); this.drawRail(); });
    } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ Ctrl+Z
  // The page keeps the last 60 states of the packet (its questions' fields and order), kept in this browser only: any
  // change (typing, a click, a sort, an accepted suggestion) is a step, a run of typing within a second one step.
  // Things done on the server (closing an AI check, deleting questions) are steps that call the server back.
  undoState() {
    for (const q of this.qs) (this.qcache ||= new Map()).set(q.id, q);
    return JSON.stringify(this.qs.map((q) => [q.id, ...FIELDS_UNDO.map((k) => q[k] ?? null)]));
  }

  /** After a change: the state before it becomes a step (a fresh load or a reload just becomes the starting point). */
  noteChange(own = false, reset = false) {
    if (this.undoing || !this.qs) return;
    const now = this.undoState();
    if (reset || this.lastState == null) { this.lastState = now; if (reset) { this.hist = []; this.redo = []; } return; }
    if (now === this.lastState) return;
    const t = Date.now(), typing = document.activeElement?.closest?.(".qcard textarea, .qcard input");
    this.hist ||= [];
    if (own || !(typing && t - (this.lastStep || 0) < 1000 && this.hist.length)) {
      this.hist.push({ state: this.lastState });
      if (this.hist.length > 60) this.hist.shift();
      this.redo = [];
    }
    this.lastStep = t;
    this.lastEditAt = t;
    this.lastState = now;
  }

  pushServerStep(undo) {
    this.noteChange();
    (this.hist ||= []).push({ server: undo });
    this.redo = [];
  }

  undoStep() {
    const step = this.hist?.pop();
    if (!step) return;
    if (step.server) { step.server().catch((e) => fail(e)); return; }
    (this.redo ||= []).push({ state: this.undoState() });
    this.applyState(step.state);
  }

  redoStep() {
    const step = this.redo?.pop();
    if (!step) return;
    (this.hist ||= []).push({ state: this.undoState() });
    this.applyState(step.state);
  }

  /** Puts the packet back as it was in a step: fields and order; a saved question since deleted comes back (Save restores it). */
  applyState(str) {
    const focus = document.activeElement?.dataset?.path;
    const before = new Map(this.qs.map((q) => [q.id, structuredClone(FIELDS_UNDO.map((k) => q[k] ?? null))]));
    this.undoing = true;
    let spot = null;   // where the step changed something: that question, and the text field (cursor or selection there)
    try {
      const rows = JSON.parse(str), here = new Set(this.qs.map((q) => q.id));
      for (const [id, ...vals] of rows) {
        const old = before.get(id);
        if (old && JSON.stringify(old) === JSON.stringify(vals)) continue;
        spot = { id, ...(old ? textChange(old, vals) : {}) };
        break;
      }
      this.qs = rows.map(([id, ...vals]) => {
        const q = this.qcache.get(id);
        FIELDS_UNDO.forEach((k, i) => (q[k] = structuredClone(vals[i])));
        if (!here.has(id) && q.version != null) { q._restore = { author_id: q.author?.id || null, contributors: (q.contributors || []).map((c) => c.id) }; q.version = null; }
        return q;
      });
      if (spot && this.qs.some((q) => q.id === spot.id)) this.cur = spot.id;
      if (!this.qs.some((q) => q.id === this.cur)) this.cur = this.qs[0]?.id || null;
      this.lastState = str;
    } finally { this.undoing = false; }
    this.drawRail(); this.drawCard(); this.status();
    const el = spot?.path ? this.cardEl?.querySelector(`[data-path='${JSON.stringify(spot.path)}']`) : null;
    if (el) {
      el.focus();
      try { el.setSelectionRange(spot.from, spot.to); } catch { /* not a text box */ }
      el.scrollIntoView?.({ block: "nearest" });
    } else if (focus) this.cardEl?.querySelector(`[data-path='${focus}']`)?.focus();
  }

  /** The fixes for a packet-order problem: change a subject, add the missing question, or ignore it (once, or every
   *  problem of that kind in this packet). */
  orderPop(anchor, list) {
    const ro = !this.editable;
    const blank = (type, subject) => { const q = emptyQuestion(type, subject); q._orig = null; q._checked = null; q.contributors = []; return q; };
    const done = () => { closePop(); this.changed(true); this.drawRail(); this.drawCard(); };
    const ignore = async (key) => {
      closePop();
      const next = [...new Set([...(this.p.ignored || []), key])];
      try { this.p.ignored = (await api.put(`/api/packets/${this.p.id}/ignored`, { ignored: next })).ignored; } catch (e) { fail(e); }
      this.drawRail();
    };
    const fixes = (p) => {
      const i = this.qs.findIndex((q) => q.id === p.key.split(":")[1]);
      const q = this.qs[i];
      if (p.code === "no_bonus") return [btn("btn sm", "plus", "Add bonus", null, () => { this.qs.splice(i + 1, 0, blank("BONUS", q.subject)); done(); })];
      if (p.code === "no_tossup") {
        // a bonus right before its toss-up: swapping the two fixes both
        const nx = this.qs[i + 1];
        return [nx && nx.type === "TOSS-UP" ? btn("btn sm", "right-left", "Swap", null, () => { this.qs.splice(i, 2, nx, q); done(); }) : null,
          btn("btn sm", "plus", "Add toss-up", null, () => { this.qs.splice(i, 0, blank("TOSS-UP", q.subject)); done(); })];
      }
      return [btn("btn sm", "pen", `Make TU${p.n} ${p.b.subject}`, null, () => { p.tu.subject = p.b.subject; done(); }),
        btn("btn sm", "pen", `Make B${p.n} ${p.tu.subject}`, null, () => { p.b.subject = p.tu.subject; done(); })];
    };
    popover(anchor, h("div.col.orderpop", list.map((p) => h("div.col",
      h("div.row", h("span.star.on", icon("star")), h("b", p.text)),
      ro ? null : h("div.row", fixes(p), btn("btn sm flat", "eye-slash", "Ignore", null, () => ignore(p.key)),
        btn("btn sm flat", "eye-slash", "Ignore in this packet", null, () => ignore(p.code)))))));
  }

  badge(q) {
    if (this.streams[q.id] || q.checking) return h("span.badge.spin", { title: "Checking" });
    if (unfinished(q)) return h("span.badge.major", { title: "Unfinished" }, "–");
    if (!q.check || !q.check.verdict || this.stale(q)) return h("span.badge", { title: "Unchecked" });
    if (q.check.override) return h("span.badge.verified", { title: `${q.check.verdict} (Overridden)` });
    const [cls, mark] = VERDICT[q.check.verdict];
    const can = q.check.verdict !== "Verified" && this.editable && !this.isDirty(q) && q.version != null;
    return h("span.badge." + cls + (can ? ".click" : ""), { title: q.check.verdict, onclick: can ? (e) => { e.stopPropagation(); this.override(q); } : null }, mark);
  }

  /** Turn a checked question green even though the AI found issues (green without the check mark). */
  async override(q, undo = false) {
    if (!undo && !(await confirm("Override AI result?"))) return;
    try {
      await api.post(`/api/questions/${q.id}/override`, undo ? { undo: true } : {});
      q.check = { ...q.check, override: !undo };
      this.drawRail(); if (q.id === this.cur) this.drawAI(q);
    } catch (e) { fail(e); }
  }

  pick(id, e) {
    if (e?.shiftKey && this.cur) {
      const a = this.qs.findIndex((q) => q.id === this.cur), b = this.qs.findIndex((q) => q.id === id);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      this.qs.slice(lo, hi + 1).forEach((q) => this.sel.add(q.id));
    } else if (e?.ctrlKey || e?.metaKey) {
      this.sel.has(id) ? this.sel.delete(id) : this.sel.add(id);
    } else {
      this.sel.clear();
      this.cur = id;
      if (!this.demo) history.replaceState(null, "", `#/p/${this.p.id}/q/${id}`);
      this.drawCard();
    }
    this.drawRail();
  }

  add(types) {
    const i = this.cur ? this.qs.findIndex((q) => q.id === this.cur) : this.qs.length - 1;
    const above = this.qs[i] || this.qs[this.qs.length - 1];
    const subject = above?.subject || "Biology";
    const fresh = types.map((t) => { const q = emptyQuestion(t, subject); q._orig = null; q._checked = null; q.contributors = []; return q; });
    this.qs.splice(i + 1, 0, ...fresh);
    this.cur = fresh[0].id;
    this.drawRail(); this.drawCard(); this.status();
  }

  selection() { return this.sel.size ? [...this.sel] : this.cur ? [this.cur] : []; }

  async moveTo(target, ids, name) {
    if (ids.some((id) => { const q = this.qs.find((x) => x.id === id); return !q || this.isDirty(q); })) { toast("Save first", "warn"); this.drawRail(); return; }
    try {
      const pf = state.me.prefs || {};
      await api.post("/api/questions/move", { ids, packet_id: target, replace_blanks: pf.move_blanks !== false, split: pf.move_split !== false });
      this.qs = this.qs.filter((q) => !ids.includes(q.id));
      this.loadedOrder = this.qs.filter((q) => q.version != null).map((q) => q.id).join(",");
      this.sel.clear();
      if (ids.includes(this.cur)) this.cur = this.qs[0]?.id || null;
      toast(`Moved to ${name || "packet"}`, "ok");
      this.drawRail(); this.drawCard(); this.status();
    } catch (e) { fail(e); this.drawRail(); }
  }

  async deleteSelected() {
    const ids = this.selection();
    if (!ids.length) return;
    const qs = ids.map((id) => this.qs.find((q) => q.id === id));
    const saved = qs.filter((q) => q.version != null);
    const filled = saved.filter((q) => hasContent(q));
    // "Export first?" with every format on the same line
    const ex = (f, ic, lab, title) => btn("btn sm", ic, lab, title, () => (f === "md" ? this.copyMarkdown(saved) : this.exportQuestions(saved.map((q) => q.id), f)));
    const extra = filled.length ? h("div.row.exportfirst", h("span.soft", "Export first?"),
      ex("csv", "file-csv", "CSV", "CSV"), ex("zip", "file-zipper", "ZIP", "ZIP (Overleaf)"), ex("plaintex", "file-lines", "TeX", "Plain TeX"),
      ex("md", "paragraph", "MD", "Markdown"), ex("json", "code", "JSON", "JSON")) : null;
    const nums = numbers(this.qs);
    const labels = h("div.row", qs.map((q) => h("span.pill.sm", label(q, nums[this.qs.indexOf(q)]))));
    // from the Deleted packet a question goes for good; from anywhere else it waits in the school's Deleted packet
    if (!(await confirm(this.p.kind === "deleted" ? "Delete permanently?" : null, h("div.col", labels, extra), "purple"))) return;
    try {
      if (saved.length) await api.post("/api/questions/delete", { ids: saved.map((q) => q.id) });
      this.qs = this.qs.filter((q) => !ids.includes(q.id));
      this.loadedOrder = this.loadedOrder.split(",").filter((x) => !ids.includes(x)).join(",");
      this.sel.clear();
      this.cur = this.qs[0]?.id || null;
      this.drawRail(); this.drawCard(); this.status();
    } catch (e) { fail(e); }
  }

  /** These questions as one Markdown file (made here, like the export window's Markdown). */
  async copyMarkdown(qs) {
    const { questionMarkdown } = await import("./markdown.js");
    const nums = numbers(this.qs);
    download(new Blob([qs.map((q) => questionMarkdown(q, nums[this.qs.indexOf(q)] || 1)).join("\n---\n\n")], { type: "text/markdown" }), `questions.md`);
  }

  async exportQuestions(ids, format) {
    try { const { blob, name } = await fetchFile("/api/export/questions", { ids, format }); download(blob, name); } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ the card
  drawCard() {
    const q = this.q();
    if (!q) { clear(this.main); return; }
    const card = h("div.qcard." + (q.type === "TOSS-UP" ? "tu" : "b") + (this.locked(q) ? ".locked" : "") + (this.streams[q.id] ? ".streaming" : ""));
    this.cardEl = card;
    const ro = !this.editable || q._locked;
    const wrap = (...k) => h("div.editable", ...k);

    const typeSeg = seg([{ value: "TOSS-UP", label: "TU", cls: "tu", title: "Toss-up", disabled: q.kind === "VISUAL" }, { value: "BONUS", label: "B", cls: "b", title: "Bonus" }],
      q.type, (v) => { q.type = v; this.changed(true); });
    const custom = !SUBJECTS.includes(q.subject);
    const customInp = h("input.box.custom.sm", { value: custom ? q.subject : "", placeholder: "✎", title: "Custom category",
      oninput: (e) => { if (e.target.value.trim()) { q.subject = e.target.value.trim(); this.changed(); } },
      onchange: (e) => {   // a name of one of the six subjects ("m", "Maths", "nrg"): that subject's pill, and the box empties
        const known = subjectFor(e.target.value);
        if (known) { e.target.value = ""; q.subject = known; subjSeg.set(known); this.changed(true); }
      } });
    const subjSeg = seg(SUBJECTS.map((s) => ({ value: s, label: SHORT[s], title: s })), custom ? null : q.subject, (v) => { q.subject = v; customInp.value = ""; this.changed(true); }, "sm");
    const phone = matchMedia("(max-width: 700px)").matches;
    // on a phone: the category and subcategory as dropdowns, and only icons for Identify, Order and Visual
    const subjects = phone
      ? h("select.box", { title: "Category", onchange: (e) => { q.subject = e.target.value; this.changed(true); this.drawCard(); } },
        [...SUBJECTS, ...(custom ? [q.subject] : [])].map((x) => h("option", { value: x, selected: x === q.subject }, x)))
      : h("div.row.subjects", subjSeg, customInp);
    const subsNow = () => (state.me.subcategories || {})[q.subject] || [], subList = subsNow();   // the category can change under the open card
    const subcat = phone
      ? h("select.box", { title: "Subcategory", onchange: (e) => { q.subcategory = e.target.value; this.changed(); } },
        h("option", { value: "" }, "Subcategory"), [...subList, ...(q.subcategory && !subList.includes(q.subcategory) ? [q.subcategory] : [])]
          .map((x) => h("option", { value: x, selected: x === q.subcategory }, x)))
      : combo(h("input.box", { value: q.subcategory, placeholder: "Subcategory", size: 24,
        oninput: (e) => { q.subcategory = e.target.value; this.changed(); } }), subsNow);
    const kindOpts = [...KIND_OPTS, ...(q.type === "BONUS" ? [{ value: "VISUAL", icon: "image", label: "Visual", title: "Visual bonus" }] : [])]
      .map((o) => (phone && o.icon ? { ...o, label: null, title: o.title || o.label } : o));
    const kinds = seg(kindOpts, q.kind, (v) => this.switchKind(q, v));
    this.kindSeg = kinds;

    const ex = this.extras(q, [], true);
    [
      h("div.row", wrap(h("div.row", typeSeg, subjects, subcat))),
      h("div.row.kindrow", wrap(q.kind === "VISUAL" ? h("div.row", kinds, this.singleBox(q)) : kinds), this.corner(q)),
      this.conflictBox(q),
      q.kind === "VISUAL" ? wrap(this.imageBox(q)) : null,
      wrap(this.stemBox(q, ["stem"])),
      wrap(this.kindArea(q, [])),
      wrap(ex),
      this.lintBox = h("div.lint"),
      this.previewBox = h("div.preview", { hidden: !this.preview }),
      h("div.cardfoot",
        ex.bar.children.length ? wrap(ex.bar) : null,
        h("span.grow"),
        this.authorBits(q),
        btn("btn icon" + (this.preview ? " solid" : ""), "eye", null, "Preview", (e) => { this.preview = !this.preview; e.currentTarget.classList.toggle("solid"); this.previewBox.hidden = !this.preview; this.refresh(); }),
        btn("btn icon", "ellipsis", null, "More", (e) => this.moreMenu(e.currentTarget, q)),
        this.editable ? this.checkButton(q) : null),
      this.aiBox = h("div"),
      this.reviewPills(q)].forEach((k) => k && card.append(k));
    // read-only: text stays selectable and scrollable (readOnly), controls are disabled
    if (ro) card.querySelectorAll(".editable input, .editable textarea, .editable button, .editable select").forEach((x) => {
      if (x.tagName === "TEXTAREA" || (x.tagName === "INPUT" && !["checkbox", "radio", "button", "file", "color"].includes(x.type))) x.readOnly = true;
      else x.disabled = true;
    });
    // a redraw of the same question (a save, a lint fix) keeps the heights someone dragged its boxes to
    const heights = this.shownId === q.id ? [...this.main.querySelectorAll("textarea[data-path]")].filter((t) => t.style.height)
      .map((t) => [t.dataset.path, t.style.height]) : [];
    clear(this.main, card);
    for (const [path, ht] of heights) { const t = card.querySelector(`textarea[data-path='${path}']`); if (t && !t.classList.contains("itembox")) t.style.height = ht; }
    this.shownId = q.id;
    this.drawAI(q);
    this.refresh();
    this.sortables(card, q);
  }

  corner(q) {
    const c = q.check && !this.stale(q) ? q.check : (q.check || null);
    if (!c) return null;
    return h("div.corner",
      q.type === "TOSS-UP" && c.neg_bait != null ? h("span.mono", { title: "neg-bait: Probability of interrupting incorrectly due to atypical question wording" },
        c.neg_bait.toFixed(2), " ", icon("circle-info")) : null,
      c.difficulty ? h("span.pill.sm", { title: "Estimated round" }, c.difficulty, " ", icon("circle-info")) : null);
  }

  conflictBox(q) {
    if (q._locked) return h("div.conflict", h("span.pill.bad", icon("lock"), "No access"),
      btn("btn sm", "copy", "Copy", "Copy TeX", () => this.copyTex(q)),
      btn("btn sm", "file-csv", "CSV", "Unsaved CSV", () => this.unsavedCSV()));
    if (!q._conflict) return null;
    const { status, by } = q._conflict;
    // the choice itself is in the conflicts window (Save my changes / Discard my changes)
    return h("div.conflict", h("button.pill.bad.wrap", { type: "button", onclick: () => this.conflictDialog() },
      status === "deleted" ? `${by || "?"} deleted this question` : `${by || "?"} made edits first`));
  }

  /** What differs between two versions of a question, field by field: [[label, theirs, mine]]. */
  diffFields(a, b) {
    const show = (q, k) => {
      if (!q) return "";
      const v = q[k];
      if (k === "options") return (v || []).map((o, i) => `${q.kind === "MC" ? LETTERS[i] + ")" : i + 1 + ")"} ${o}`).join("\n");
      if (k === "accept" || k === "reject") return (v || []).join("; ");
      if (k === "parts") return (v || []).map((p) => `${p.label}) ${p.stem}  [${composeAnswer(p)}]`).join("\n");
      if (k === "answer") return composeAnswer(q);
      return v == null ? "" : String(v);
    };
    return ["type", "subject", "subcategory", "kind", "stem", "options", "answer", "accept", "reject", "notes", "parts", "image"]
      .map((k) => [FIELD_LABEL[k] || k, show(a, k), show(b, k)]).filter(([, x, y]) => x !== y);
  }

  diffTable(theirs, mine, heads) {
    return h("table.grid.difftable", h("thead", h("tr", h("th"), h("th", heads[0]), h("th", heads[1]))),
      h("tbody", this.diffFields(theirs, mine).map(([k, x, y]) => h("tr", h("td.soft", k),
        h("td", { html: renderText(x) || "<span class='soft'>–</span>" }), h("td", { html: renderText(y) || "<span class='soft'>–</span>" })))));
  }

  /** Conflicts after a save: for each question someone else changed (or deleted) first, the server's version and mine side
   *  by side, with Save my changes / Discard my changes (and both for all).  It stays open until every one is settled;
   *  saving again can turn up more conflicts, which then show here too. */
  async conflictDialog(more = false) {
    const fresh = await api.get(`/api/packets/${this.p.id}`).catch(() => null);
    const server = new Map((fresh?.questions || []).map((x) => [x.id, x]));
    const list = this.qs.filter((q) => q._conflict);
    if (!list.length) return;
    const nums = numbers(this.qs);
    const keep = new Set(), drop = new Set();
    const body = h("div.col.conflicts");
    const done = async () => {
      d.close();
      for (const q of list) {
        if (drop.has(q.id)) {
          const sv = server.get(q.id), i = this.qs.indexOf(q);
          if (sv) this.qs[i] = this.local(sv); else this.qs.splice(i, 1);
        } else if (keep.has(q.id)) {
          if (q._conflict.status === "deleted") { q._restore = { author_id: q.author?.id || null, contributors: (q.contributors || []).map((c) => c.id) }; q.version = null; }
          else { this.force.add(q.id); if (server.get(q.id)) q.version = server.get(q.id).version; }
          delete q._conflict;
        }
      }
      if (!this.qs.some((x) => x.id === this.cur)) this.cur = this.qs[0]?.id || null;
      this.drawRail(); this.drawCard(); this.status();
      if (keep.size) await this.save();
    };
    const draw = () => {
      clear(body, more ? h("p.pill.warn", "More conflicts arose") : null, list.map((q) => {
        const sv = server.get(q.id), chosen = keep.has(q.id) ? "keep" : drop.has(q.id) ? "drop" : null;
        return h("div.conflictq" + (chosen ? ".settled" : ""),
          h("div.row", h("span.pill.sm" + (q.type === "BONUS" ? ".b" : ".tu"), label(q, nums[this.qs.indexOf(q)])),
            h("span.soft", q._conflict.status === "deleted" ? `${q._conflict.by || "?"} deleted this question` : `${q._conflict.by || "?"} made edits first`)),
          sv ? this.diffTable(sv, q, ["Server's version", "My version"]) : null,
          h("div.row", btn("btn sm" + (chosen === "keep" ? " solid" : ""), "floppy-disk", "Save my changes", null, () => { keep.add(q.id); drop.delete(q.id); next(); }),
            btn("btn sm" + (chosen === "drop" ? " solid purple" : ""), "rotate-left", "Discard my changes", null, () => { drop.add(q.id); keep.delete(q.id); next(); })));
      }));
    };
    const next = () => { if (list.every((q) => keep.has(q.id) || drop.has(q.id))) done(); else draw(); };
    const d = dialog({ class: "wide" }, h("h2", icon("code-merge"), " Conflicts"), body,
      h("div.actions", btn("btn", "rotate-left", "Discard my changes", null, () => { list.forEach((q) => drop.add(q.id)); done(); }),
        btn("btn solid", "floppy-disk", "Save my changes", null, () => { list.forEach((q) => keep.add(q.id)); done(); })));
    d.dataset.sticky = "1";   // only its buttons close it: every conflict must be settled
    draw();
  }

  /** While nothing is unsaved: the packet as it is on the server now, quietly (every 5 minutes, and on coming back to
   *  the tab after 5 minutes away). */
  async poll() {
    if (this.dirty() || this.saving || this.demo || !this.panel?.isConnected || document.hidden) return;
    this.lastPoll = Date.now();
    let p;
    try { p = await api.get(`/api/packets/${this.pid}`); } catch { return; }
    if (this.dirty() || !this.panel?.isConnected) return;   // edits started meanwhile: leave them alone
    const before = this.qs.map((q) => q.id + canon(q)).join("|");
    const after = p.questions.map((q) => q.id + canon(q)).join("|");
    Object.assign(this.p, p);
    if (before === after) return;
    this.qs = p.questions.map((q) => this.local(q));
    this.loadedOrder = this.qs.map((q) => q.id).join(",");
    if (!this.qs.some((q) => q.id === this.cur)) this.cur = this.qs[0]?.id || null;
    this.noteChange(false, true);
    this.drawRail(); this.drawCard(); this.status();
  }

  // text fields --------------------------------------------------------
  bindText(el, x, path, after, base = []) {
    el.dataset.path = JSON.stringify([...base, ...path]);
    el.addEventListener("focus", () => (this.lastField = el));
    el.addEventListener("keydown", (e) => this.textKeys(e, el));
    el.addEventListener("input", () => {
      const { text, removed } = convertText(el.value);
      if (removed) this.removedFlag.add(this.cur);
      if (text !== el.value) {
        const fromEnd = el.value.length - el.selectionEnd;
        el.value = text;
        const pos = Math.max(0, text.length - fromEnd);
        el.setSelectionRange(pos, pos);
      }
      set(x, path, el.value);
      if (after) after(el.value);
      this.changed();
    });
    return el;
  }

  textKeys(e, el) {
    const v = el.value, a = el.selectionStart, b = el.selectionEnd;
    const inMath = ((v.slice(0, a).match(/(?<!\\)\$/g) || []).length % 2) === 1;
    const solid = (c) => c !== undefined && c !== "$" && !/\s/.test(c);
    if (e.key === "$" && !e.ctrlKey && v[a - 1] !== "\\" && el.dataset.math !== "off") {
      // next to a word (not a space or another $) a single $ is typed, e.g. to wrap an existing variable
      if (a === b && v[a - 1] !== "$" && v[a] !== "$" && (solid(v[a - 1]) || solid(v[a]))) return;
      e.preventDefault();
      if (a === b && inMath && v[a] === "$") { el.setSelectionRange(a + 1, a + 1); return; }
      this.insert(el, "$" + v.slice(a, b) + "$", a === b ? 1 : b - a + 2);
    } else if (inMath && e.key === "*" && /\d$/.test(v.slice(0, a))) {
      e.preventDefault(); this.insert(el, "\\times ", 7);
    } else if (inMath && e.key === "(" && /sqrt$/.test(v.slice(0, a)) && !/\\sqrt$/.test(v.slice(0, a))) {
      e.preventDefault();
      el.setSelectionRange(a - 4, b);
      this.insert(el, "\\sqrt{}", 6);
    }
  }

  insert(el, text, caret) {
    const a = el.selectionStart;
    el.focus();
    // execCommand keeps the change on the undo stack (Ctrl+Z); setRangeText is the fallback
    if (!document.execCommand?.("insertText", false, text)) {
      el.setRangeText(text, a, el.selectionEnd, "end");
      el.dispatchEvent(new Event("input"));
    }
    el.setSelectionRange(a + caret, a + caret);
  }

  stemBox(x, path) {
    const ta = this.bindText(h("textarea", { value: get(x, path), rows: 4 }), x, path);
    return h("div.stemwrap", ta, this.mathbar(ta));
  }

  mathbar(target) {
    const field = () => (this.lastField && this.cardEl.contains(this.lastField) ? this.lastField : target);
    const B = (ic, title, fn) => h("button", { type: "button", title, onmousedown: (e) => e.preventDefault(), onclick: (e) => { fn(e.currentTarget, field()); } }, icon(ic));
    return h("div.mathbar",
      B("square-root-variable", "Math", (a, el) => this.texPop(a, el, false)),
      B("flask", "Chemistry", (a, el) => this.texPop(a, el, true)),
      B("volume-high", "Pronunciation", (a, el) => this.guide(el)));
  }

  /** Math or chemistry with a live preview; Enter inserts it as $...$ (or $\ce{...}$). */
  texPop(anchor, el, chem) {
    const v = el.value, a = el.selectionStart, b = el.selectionEnd;
    let sel = v.slice(a, b).replace(/^\$|\$$/g, "");
    if (chem) sel = sel.replace(/^\\ce\{|\}$/g, "");
    const inMath = ((v.slice(0, a).match(/(?<!\\)\$/g) || []).length % 2) === 1;
    const prev = h("div.preview.texprev");
    const inp = h("input.box.mono", { value: sel, placeholder: chem ? "H2SO4" : "\\frac{1}{9}", style: { flex: "1" }, "aria-label": chem ? "Chemistry" : "Math" });
    const body = (v = inp.value) => (chem ? `\\ce{${v}}` : v);
    const draw = () => {
      inp.size = Math.min(80, Math.max(20, inp.value.length + 2));
      // a backslash just typed waits for its command (it would escape what closes the expression)
      const v = inp.value.replace(/(^|[^\\])((?:\\\\)*)\\$/, "$1$2");
      prev.innerHTML = v.trim() ? renderMath(body(v)) : "";
      placePop();
    };
    const go = () => {
      if (!inp.value.trim()) { closePop(); return; }
      const text = inMath ? body() : `$${body()}$`;
      closePop();
      el.focus();
      el.setSelectionRange(a, b);
      this.insert(el, text, text.length);
    };
    inp.addEventListener("input", draw);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } if (e.key === "Escape") closePop(); });
    popover(anchor, h("div.col.texpop",
      h("div.row", { style: { flexWrap: "nowrap" } }, inp, h("a.btn.icon.flat", { href: chem ? "https://mhchem.github.io/MathJax-mhchem/" : "https://katex.org/docs/supported.html",
        target: "_blank", rel: "noopener", title: chem ? "mhchem" : "KaTeX" }, icon("arrow-up-right-from-square")),
      btn("btn icon solid", "check", null, "Insert", go)), prev));
    draw();
    setTimeout(() => inp.focus(), 0);
  }

  template(el, tpl, math) {
    const v = el.value, a = el.selectionStart, b = el.selectionEnd, sel = v.slice(a, b);
    const inMath = ((v.slice(0, a).match(/(?<!\\)\$/g) || []).length % 2) === 1;
    let text = tpl.replace("§", sel);
    let caret = sel ? text.indexOf("{}") >= 0 ? text.indexOf("{}") + 1 : text.length : tpl.indexOf("§") >= 0 ? tpl.indexOf("§") : text.length;
    if (math && !inMath) { text = "$" + text + "$"; caret += 1; if (!sel && tpl.indexOf("§") < 0) caret = text.length; }
    this.insert(el, text, caret);
  }

  guide(el) {
    const b = el.selectionEnd;
    el.setSelectionRange(b, b);
    this.insert(el, " (read: )", 8);
  }

  // kind-specific areas ----------------------------------------------------
  kindArea(x, base) {
    if (x.kind === "MC") return this.mcArea(x, base);
    if (x.kind === "IDENTIFY") return this.listArea(x, base, false);
    if (x.kind === "ORDER") return this.listArea(x, base, true);
    if (x.kind === "VISUAL") return this.partsArea(x);
    return null;
  }

  /** A choice or list item: one line that wraps (and grows) instead of running out of the box. */
  itemBox(value, onEnter, placeholder = null) {
    // Enter makes a new item in lists; in notes (no onEnter) it is a line break
    const ta = h("textarea.box.itembox", { rows: 1, value, placeholder, style: placeholder ? { width: "100%" } : null,
      onkeydown: (e) => { if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(e); } } });
    // hidden (a notes panel not open yet) it has no height to measure: keep the CSS height (one line) until shown
    const grow = () => { if (!ta.offsetParent) { ta.style.height = ""; return; } ta.style.height = "auto"; ta.style.height = ta.scrollHeight + 2 + "px"; };
    ta.addEventListener("input", grow);
    ta.addEventListener("focus", grow);
    requestAnimationFrame(grow);
    return ta;
  }

  mcArea(x, base) {
    while (x.options.length < 4) x.options.push("");
    const box = h("div.col");
    const draw = () => {
      const name = "mc-" + this.cur + base.join("-") + "-" + Math.random().toString(36).slice(2, 6);
      const pillEl = h("button.pill.wrap", { type: "button", title: "Edit answer text (if autocapitalization fails)", onclick: async () => {
        const bare = (t) => (t || "").replace(/^\s*[WXYZ][).]\s*/i, "");
        const v = await ask(null, bare(composeAnswer({ ...x, answer_text: "" })) || "–", bare(x.answer_text));
        if (v !== null) {
          const t = bare(convertText(v).text.trim());
          x.answer_text = t && x.answer ? `${x.answer}) ${t}` : t;
          this.changed(); pillEl.replaceChildren(icon("check"), h("span", { html: renderText(composeAnswer(x) || "–") }));
        }
      } }, icon("check"), h("span", { html: renderText(composeAnswer(x) || "–") }));
      const rows = LETTERS.map((L, i) => h("div.item", { "data-i": i },
        h("span.handle", { title: "Drag" }, icon("grip-vertical")), h("span.lab", L),
        this.bindText(this.itemBox(x.options[i]), x, ["options", i], () => {
          if (x.answer === L) x.answer_text = "";
          pillEl.replaceChildren(icon("check"), h("span", { html: renderText(composeAnswer(x) || "–") }));
        }, base),
        h("input", { type: "radio", name, checked: x.answer === L, title: "Correct",
          onclick: (e) => {   // the chosen choice clicked again: no answer
            if (x.answer === L) { e.target.checked = false; x.answer = ""; x.answer_text = ""; this.changed(); pillEl.replaceChildren(icon("check"), h("span", "–")); }
          },
          onchange: () => { x.answer = L; x.answer_text = ""; this.changed(); pillEl.replaceChildren(icon("check"), h("span", { html: renderText(composeAnswer(x) || "–") })); } })));
      const items = h("div.items.sortitems", rows);
      clear(box, items, h("div.row", pillEl));
      // drag a choice to reorder: the answer letter follows its choice
      sortable(items, { handle: ".handle", onEnd: (ev) => {
        if (ev.oldIndex === ev.newIndex) return;
        const perm = [0, 1, 2, 3];
        const [m] = perm.splice(ev.oldIndex, 1);
        perm.splice(ev.newIndex, 0, m);
        const ans = LETTERS.indexOf(x.answer);
        x.options = perm.map((o) => x.options[o]);
        if (ans >= 0) {
          const L = LETTERS[perm.indexOf(ans)];
          x.answer_text = (x.answer_text || "").replace(/^[WXYZ]\)/, L + ")");
          x.answer = L;
        }
        this.changed(true); draw();
      } });
    };
    draw();
    return box;
  }

  listArea(x, base, order) {
    const box = h("div.col");
    const draw = () => {
      const n = x.options.length;
      if (!order && !x.answer) x.answer = "NONE";
      const ticks = x.answer === "ALL" ? new Set([...Array(n).keys()].map((i) => i + 1)) : x.answer === "NONE" ? new Set() : new Set(x.answer.split("").map(Number));
      const setTicks = (t) => { x.answer = t.size === 0 ? "NONE" : t.size === n ? "ALL" : [...t].sort((a, b) => a - b).join(""); };
      const items = h("div.items.sortitems", x.options.map((o, i) => h("div.item", { "data-i": i },
        h("span.handle", { title: "Drag" }, icon("grip-vertical")), h("span.lab", i + 1),
        this.bindText(this.itemBox(o, () => {
          x.options.splice(i + 1, 0, "");
          x.answer = remap(x.answer, (k) => (k > i + 1 ? k + 1 : k), order, x.options.length);
          this.changed(true); draw();
          box.querySelectorAll(".item textarea")[i + 1]?.focus();
        }), x, ["options", i], () => strip && drawStrip(), base),
        order ? btn("btn flat sm icon", "xmark", null, "Remove", () => remove(i))
          : h("span.row", h("input", { type: "checkbox", checked: ticks.has(i + 1), title: "Correct", onchange: (e) => {
            e.target.checked ? ticks.add(i + 1) : ticks.delete(i + 1); setTicks(ticks); this.changed(); pill.textContent = x.answer;
          } }), btn("btn flat sm icon", "xmark", null, "Remove", () => remove(i))))));
      const remove = (i) => {
        x.options.splice(i, 1);
        x.answer = remap(x.answer, (k) => (k === i + 1 ? null : k > i + 1 ? k - 1 : k), order, x.options.length);
        this.changed(true); draw();
      };
      const add = btn("btn icon", "plus", null, "Add item", () => { x.options.push(""); this.changed(); draw(); box.querySelectorAll(".item textarea")[x.options.length - 1]?.focus(); });
      const pill = h("span.pill.ok.wrap", { title: "Answer" }, x.answer || "–");
      let strip = null, digits = null;
      const drawStrip = () => {
        if (!strip) return;
        const ansOrder = x.answer.split("").map(Number).filter((k) => k >= 1 && k <= n);
        const missing = [...Array(n).keys()].map((i) => i + 1).filter((k) => !ansOrder.includes(k));
        // each item typeset (math as math), cut short if long
        const short = (o) => { const t = o || ""; return t.length > 40 && !t.includes("$") ? t.slice(0, 38) + "…" : t; };
        clear(strip, ansOrder.map((k) => h("span.pill", { "data-k": k }, h("b", k), " ", h("span", { html: renderText(short(x.options[k - 1])) }))),
          missing.map((k) => h("span.pill.ghost", { "data-k": k }, h("b", k), " ", h("span", { html: renderText(short(x.options[k - 1])) }))));
      };
      if (order) {
        strip = h("div.strip", { title: "Answer order" });
        digits = h("input.box.mono", { value: x.answer, size: Math.max(4, n + 1), title: "Answer", oninput: (e) => {
          x.answer = e.target.value.replace(/[^0-9]/g, ""); pill.textContent = x.answer || "–"; drawStrip(); this.changed();
        } });
        drawStrip();
        setTimeout(() => sortable(strip, { onEnd: () => {
          x.answer = [...strip.children].map((c) => c.dataset.k).join(""); digits.value = x.answer; pill.textContent = x.answer; drawStrip(); this.changed();
        } }), 0);
      }
      // the answer on the same line as "+", to take less room
      clear(box, items, h("div.row", add, pill), order ? h("div.row", strip, digits) : null);
      sortable(items, { handle: ".handle", onEnd: (ev) => {
        if (ev.oldIndex === ev.newIndex) return;
        const perm = [...Array(n).keys()];
        const [m] = perm.splice(ev.oldIndex, 1);
        perm.splice(ev.newIndex, 0, m);          // perm[newPos] = oldPos
        const opts = perm.map((o) => x.options[o]);
        const newOf = (oldK) => perm.indexOf(oldK - 1) + 1;
        x.options = opts;
        x.answer = remap(x.answer, newOf, order, n);
        this.changed(true); draw();
      } });
    };
    draw();
    // untouched (all blank) items follow the number the question states: "Identify all of the following four ..."
    (this.listFollow ||= new Map()).set(x, () => {
      const said = statedCount(x.stem);
      if (!said || said === x.options.length || x.options.some((o) => o.trim())) return;
      x.options = Array(said).fill("");
      x.answer = order ? "" : "NONE";
      draw();
    });
    return box;
  }

  partsArea(q) {
    const box = h("div.col.parts");
    const one = () => q.parts.length === 1 && q.parts[0].single;
    // "+" on a single question: two parts, the question's text going to the first
    const addPart = () => {
      if (one()) { const p = q.parts[0]; delete p.single; p.stem = q.stem; q.stem = ""; q.parts.push(emptyPart(1)); }
      else q.parts.push(emptyPart(q.parts.length));
      this.changed(true); this.drawCard();
    };
    const draw = () => {
      if (one()) {   // a single question: the part's format, choices and answer, under the question's own text
        const p = q.parts[0];
        p.label = "A";
        clear(box, h("div.col.singlepart",
          seg(KIND_OPTS, p.kind, (v) => this.switchKind(p, v, () => draw()), "sm"),
          this.kindArea(p, ["parts", 0]),
          this.extras(p, ["parts", 0], false),
          h("div.lint.partlint", { "data-part": 0 })),
        btn("btn icon", "plus", null, "Add part", addPart));
        return;
      }
      q.parts.forEach((p, i) => (p.label = String.fromCharCode(65 + i)));
      clear(box, q.parts.map((p, i) => h("div.part", { "data-i": i },
        h("div.row", h("span.handle", { title: "Drag" }, icon("grip-vertical")), h("span.plabel", p.label),
          seg(KIND_OPTS, p.kind, (v) => this.switchKind(p, v, () => draw()), "sm"), h("span.grow"),
          btn("btn flat sm icon", "xmark", null, "Remove part", async () => {
            if (hasContent({ ...p, image: null, parts: [] }) && !(await confirm(null, h("pre.raw", partText(p))))) return;
            q.parts.splice(i, 1); this.changed(true); this.drawCard();
          })),
        this.partStem(q, i),
        this.kindArea(p, ["parts", i]),
        this.extras(p, ["parts", i], false),
        h("div.lint.partlint", { "data-part": i }))),
      btn("btn icon", "plus", null, "Add part", addPart));
      sortable(box, { handle: ".handle", draggable: ".part", onEnd: (ev) => {
        const [m] = q.parts.splice(ev.oldDraggableIndex, 1); q.parts.splice(ev.newDraggableIndex, 0, m); this.changed(true); draw();
      } });
    };
    draw();
    return box;
  }

  /** "Single question?" next to Visual: one part with no text of its own (turning it on keeps the first part; Ctrl+Z
   *  brings the others back).  It pulses while the bonus has no parts or just one. */
  singleBox(q) {
    const on = q.parts.length === 1 && !!q.parts[0].single;
    const box = h("label.row.check.singleq" + (!on && q.parts.length <= 1 ? ".hint" : ""),
      h("input", { type: "checkbox", checked: on, onchange: (e) => {
        if (e.target.checked) {
          const p = q.parts[0] || emptyPart(0);
          if (p.stem?.trim()) q.stem = [q.stem.trim(), p.stem.trim()].filter(Boolean).join(" ");
          q.parts = [{ ...p, label: "A", single: true, stem: "" }];
        } else {
          const p = q.parts[0];
          delete p.single; p.stem = q.stem; q.stem = "";
          q.parts.push(emptyPart(1));
        }
        this.changed(true); this.drawCard();
      } }), "Single question?");
    return box;
  }

  partStem(q, i) {
    const ta = this.bindText(h("textarea", { value: q.parts[i].stem, rows: 2 }), q, ["parts", i, "stem"]);
    return h("div.stemwrap", ta, this.mathbar(ta));
  }

  /** Answer box (short answer), and notes / accept / reject behind small toggles, shown when filled.
   *  Multiple choice has no accept or reject. */
  extras(x, base, withNotes) {
    const bar = h("div.row.extras");
    const panels = h("div.col.panels");
    const toggle = (ic, title, filled, panel, cls = "") => {
      const b = h("button.btn.icon.flat" + cls, { type: "button", title, onclick: () => { panel.hidden = !panel.hidden; if (!panel.hidden) (panel.querySelector("input") || panel.querySelector("textarea"))?.focus(); } },
        icon(ic, filled ? "solid" : "regular"));
      panel.hidden = !filled;
      return b;
    };
    if (x.kind === "SA") {
      panels.append(h("div.answer-row", h("span.label", "Answer"),
        this.bindText(h("input.box.capsph", { value: x.answer, placeholder: "Answer", style: { width: "100%" }, "aria-label": "Answer", "data-math": "on" }), x, ["answer"], null, base)));
    }
    if (withNotes) {
      let nb;
      const note = h("div", this.bindText(this.itemBox(x.notes, null, "Notes"), x, ["notes"], (v) => {
        nb.querySelector("i").className = `fa-${v ? "solid" : "regular"} fa-note-sticky`;
      }));
      nb = toggle("note-sticky", "Notes", !!x.notes, note);
      bar.append(nb);
      panels.append(note);
    }
    if (x.kind !== "MC" && x.kind !== "VISUAL") {
      for (const [field, ic, title, cls, sign] of [["accept", "circle-check", "Accept", "accept", "+"], ["reject", "circle-xmark", "Reject", "reject", "−"]]) {
        let tb;
        const box = this.chips(x, field, cls, sign, (n) => (tb.querySelector("i").className = `fa-${n ? "solid" : "regular"} fa-${ic}`));
        // no label (the box's placeholder says which), like the notes
        const row = h("div", box);
        tb = toggle(ic, title, x[field].length > 0, row, "." + cls);
        bar.append(tb);
        panels.append(row);
      }
    }
    // top level: the toggles go in the card's footer row (out.bar); in a visual part they head its panels
    const out = h("div.col", withNotes || !bar.children.length ? null : bar, panels);
    out.bar = bar;
    return out;
  }

  /** ACCEPT or REJECT answers as chips.  Enter (or leaving the box) adds what's typed; a click selects a chip; with the
   *  box empty, Ctrl+A selects them all, Ctrl+C copies the selected ones ("A; B"), Backspace/Delete removes the
   *  selected ones (or, with none selected, Backspace the last); Ctrl+V adds pasted answers split at ";" or new lines.
   *  Chips drag within a box and between ACCEPT and REJECT. */
  chips(x, field, cls, sign, onCount) {
    const box = h("div.chips." + cls, { "data-field": field });
    const picked = new Set(), sel = { anchor: null, at: null };
    const add = (text) => {
      const vals = String(text).split(/\s*(?:;|\n)\s*/).map((v) => convertText(v.trim()).text).filter(Boolean);
      if (!vals.length) return false;
      x[field].push(...vals);
      this.changed();
      onCount(x[field].length);
      return true;
    };
    const commit = (inp) => { const v = inp.value.trim(); if (!v || !add(v)) return false; inp.value = ""; return true; };
    const draw = () => {
      const inp = h("input.pending.capsph", { placeholder: x[field].length ? "" : field === "accept" ? "Accept" : "Reject", onkeydown: (e) => {
        const mod = e.ctrlKey || e.metaKey, empty = !e.target.value;
        if (e.key === "Enter") { e.preventDefault(); if (commit(e.target)) { draw(); box.querySelector("input").focus(); } }
        else if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight") && empty && x[field].length) {
          // Shift+arrows pick chips from the box's end leftward (and back), like selecting text
          e.preventDefault();
          const n = x[field].length;
          if (sel.anchor == null || !picked.size) { sel.anchor = n; sel.at = n; }
          sel.at = Math.max(0, Math.min(n, sel.at + (e.key === "ArrowLeft" ? -1 : 1)));
          picked.clear();
          for (let i = Math.min(sel.anchor, sel.at); i < Math.max(sel.anchor, sel.at); i++) picked.add(i);
          mark();
        }
        else if (mod && e.key.toLowerCase() === "a" && empty && x[field].length) { e.preventDefault(); x[field].forEach((_, i) => picked.add(i)); mark(); }
        else if (mod && e.key.toLowerCase() === "c" && picked.size) { e.preventDefault(); navigator.clipboard?.writeText([...picked].sort((a, b) => a - b).map((i) => x[field][i]).join("; ")); }
        else if ((e.key === "Backspace" || e.key === "Delete") && empty && (picked.size || (e.key === "Backspace" && x[field].length))) {
          e.preventDefault();
          const gone = picked.size ? [...picked] : [x[field].length - 1];
          x[field] = x[field].filter((_, i) => !gone.includes(i));
          picked.clear(); this.changed(); onCount(x[field].length); draw(); box.querySelector("input").focus();
        } else if (!mod && e.key.length === 1 && picked.size) { picked.clear(); mark(); }
      }, onpaste: (e) => {
        const t = e.clipboardData.getData("text");
        if (!t || (!/[;\n]/.test(t) && e.target.value)) return;   // a plain word into a half-typed answer: the browser's own paste
        e.preventDefault();
        if (add(t)) { draw(); box.querySelector("input").focus(); }
      }, onblur: (e) => { if (commit(e.target)) draw(); else if (picked.size) { picked.clear(); sel.anchor = null; mark(); } } });
      // Save while an answer is still being typed: its pill takes the text's place at once
      inp.commit = () => { const on = document.activeElement === inp; if (!commit(inp)) return; draw(); if (on) box.querySelector("input.pending")?.focus(); };
      clear(box, x[field].map((a, i) => h("span.pill.sm", { "data-i": i, onmousedown: (e) => { if (!e.target.closest("button")) e.preventDefault(); }, onclick: (e) => { if (e.target.closest("button")) return; picked.has(i) ? picked.delete(i) : picked.add(i); mark(); box.querySelector("input").focus(); } },
        h("span", { html: renderText(a) }),
        h("button", { type: "button", title: "Remove", onclick: () => { x[field].splice(i, 1); picked.clear(); this.changed(); onCount(x[field].length); draw(); } }, "×"))), inp);
      mark();
      sortable(box, { draggable: ".pill", group: { name: "chips-" + chipGroup(x) }, onEnd: (ev) => {
        const to = ev.to.dataset.field, from = ev.from.dataset.field;
        const [m] = x[from].splice(ev.oldDraggableIndex, 1);
        x[to].splice(ev.newDraggableIndex, 0, m);
        this.changed();
        if (to !== from) this.drawCard(); else draw();   // between ACCEPT and REJECT: both boxes redraw
      } });
    };
    const mark = () => box.querySelectorAll(".pill").forEach((p) => p.classList.toggle("picked", picked.has(Number(p.dataset.i))));
    draw();
    return box;
  }

  imageBox(q) {
    const area = h("div.drop", { title: "Image" });
    const show = async () => {
      if (q.image) {
        // a spinner in the middle until the picture has arrived and decoded
        clear(area, h("span.bigspin", icon("spinner")));
        try {
          const img = h("img", { src: await imageURL(q.image), alt: "" });
          await img.decode().catch(() => {});
          clear(area, img);
        } catch { clear(area, icon("image")); }
      } else clear(area, icon("image"), icon("upload"));
    };
    const old = q.image;
    const pickFile = () => { const f = h("input", { type: "file", accept: "image/*" }); f.onchange = () => f.files[0] && take(f.files[0]); f.click(); };
    const take = async (file) => {
      const prev = q.image;
      clear(area, h("span.bigspin", icon("spinner")));
      try {
        const r = await uploadImage(file, 1920);
        q.image = r.id;
        this.changed(true);
        show();
        if (prev && prev !== r.id) {
          const nums = numbers(this.qs), n = nums[this.qs.indexOf(q)];
          area.parentElement?.querySelector(".dl-original")?.remove();
          const dl = btn("btn sm dl-original", "download", "Download original", "Download original", async () => {
            const b = await imageBlob(prev);
            download(b, `${this.p.name} B${n} original.${b.type.includes("png") ? "png" : "jpg"}`);
          });
          area.after(dl);
        }
      } catch (e) { fail(e); show(); }
    };
    area.addEventListener("click", pickFile);
    area.addEventListener("dragover", (e) => { e.preventDefault(); area.classList.add("over"); });
    area.addEventListener("dragleave", () => area.classList.remove("over"));
    area.addEventListener("drop", (e) => { e.preventDefault(); area.classList.remove("over"); const f = e.dataTransfer.files[0]; if (f) take(f); });
    show();
    void old;
    return area;
  }

  authorBits(q) {
    return h("span.row",
      // captains click the author to change it
      q.author ? (state.me.person?.role === "captain" && this.p.authors && this.editable && q.version != null
        ? h("button.pill.sm", { type: "button", title: "Author", onclick: (e) => this.authorPop(e.currentTarget, q) }, icon("pen-nib"), q.author.name)
        : h("span.pill.sm", { title: "Author" }, icon("pen-nib"), q.author.name)) : null,
      (q.contributors || []).map((c) => h("span.pill.sm.ghost", { title: "Contributor" }, c.name,
        // captains can take a contributor off
        state.me.person?.role === "captain" && this.editable && q.version != null
          ? h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: async () => {
            try { q.contributors = (await api.put(`/api/questions/${q.id}/author`, { remove_contributor: c.id })).contributors; this.drawCard(); savedLater(); }
            catch (e) { fail(e); }
          } }, "×") : null)));
  }

  moreMenu(anchor, q, withDelete = false, ids = null) {
    // several selected questions: every copy covers all of them, in packet order
    const many = ids && ids.length > 1 ? this.qs.filter((x) => ids.includes(x.id)) : null;
    const list = many || [q];
    const nums = numbers(this.qs);
    const num = (x) => nums[this.qs.indexOf(x)] || 1;
    const item = (ic, text, fn) => h("button", { type: "button", onclick: async () => { closePop(); try { await fn(); } catch (e) { fail(e); } } }, icon(ic), text);
    popover(anchor, h("div.menu",
      many ? h("div.menuhead", h("span.pill.sm", { title: `${many.length} questions` }, icon("layer-group"), " ", String(many.length))) : null,
      item("file-lines", "Copy plain TeX", async () => {
        if (!many) return this.copyTex(q, "plain");
        const { plainTex } = await import("./markdown.js");
        await copyText(list.map((x) => plainTex(x, num(x))).join("\n\n"));
      }),
      item("copy", "Copy fancy TeX", async () => {
        if (!many) return this.copyTex(q);
        const r = await api.post("/api/questions/snippet", { questions: list.map((x) => ({ question: x, num: num(x) })) });
        await copyText(r.tex);
      }),
      item("paragraph", "Copy Markdown", async () => {
        const { questionMarkdown } = await import("./markdown.js");
        await copyText(list.map((x) => questionMarkdown(x, num(x))).join("\n---\n\n"));
      }),
      item("table", many ? "Copy CSV rows" : "Copy CSV row", async () => {
        const r = many ? await api.post("/api/questions/snippet", { questions: list.map((x) => ({ question: x, num: num(x) })) })
          : await api.post("/api/questions/snippet", { question: q });
        await copyText(r.csv);
      }),
      many ? null : item("magnifying-glass", "Plagiarism check", () => this.similarDialog(q)),
      many ? null : item("google", "Search Google", () => searchGoogle(q)),
      item("robot", "Copy AI prompt", async () => {
        await copyText((await api.post("/api/prompt", many ? { kind: "check", questions: list, level: this.p.level } : { kind: "check", question: q, level: this.p.level })).text);
      }),
      // two different things: take back this question's unsaved edits, or empty it
      this.editable && !q._locked && !many && this.isDirty(q) && q.version != null ? item("rotate-left", "Discard changes", () => this.discardOne(q)) : null,
      this.editable && !q._locked && !many ? item("eraser", "Clear question", () => this.resetQuestion(q)) : null,
      this.editable ? item("arrow-right-to-bracket", "Move to", () => this.moveDialog(list.map((x) => x.id))) : null,
      withDelete && this.editable ? item("trash", "Delete", () => this.deleteSelected()) : null));
  }

  /** Move to: a place in this packet (an unsaved reorder, like dragging) or in another packet (moved at once; saved
   *  questions only), or into the Dump.  The place is the start, the end, or (Middle) any gap between two questions. */
  /** Plagiarism check: the questions most like this one, from the outside bank and from packets you can see. */
  async similarDialog(q) {
    const box = h("div.bigspin", icon("spinner"));
    const d0 = dialog(h("div.row", h("h2", { style: { margin: 0 } }, icon("magnifying-glass"), " Plagiarism check"), h("span.grow"),
      btn("btn icon flat", "xmark", null, "Close", () => d0.close())), box);
    let matches;
    try { ({ matches } = await api.post("/api/questions/similar", { question: q })); } catch (e) { d0.close(); fail(e); return; }
    if (!d0.open) return;
    const row = (m) => h("div.simrow",
      h("div.row", h("span.pill.sm" + (m.score >= 0.8 ? ".bad" : m.score >= 0.65 ? ".warn" : ""), `${Math.round(m.score * 100)}%`),
        m.source === "packet" ? h("a", { href: `#/p/${m.packet_id}/q/${m.id}` }, icon("layer-group"), " ", m.where) : h("span.soft", icon("book-open"), " ", m.where),
        h("span.grow"), h("span.soft.sm", `${m.type === "TOSS-UP" ? "TU" : "B"} · ${m.subject}`)),
      h("div.simtext", { html: renderText(m.text) }),
      m.answer ? h("div.sm.soft", { html: `<b>ANSWER:</b> ${renderText(m.answer)}` }) : null);
    box.replaceWith(matches.length ? h("div.col.simlist", matches.map(row)) : h("p.soft", "No questions match"));
  }

  /** Dump: text in any format, parsed by the fast AI into questions added after the current one (unsaved). */
  dumpDialog() {
    const ta = h("textarea.box", { rows: 12, placeholder: "Paste questions (any format)", style: { width: "100%" } });
    const d = dialog(h("h2", icon("file-import")), ta,
      h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()),
        btn("btn solid", "wand-magic-sparkles", "Parse", null, async (e) => {
          const text = ta.value.trim();
          if (!text) { shake(e.currentTarget, ta); return; }
          let rows;
          try { rows = await (await import("./importer.js")).aiImport(text, false); }
          catch (er) { if (er.code !== "cancelled") fail(er); return; }
          const got = (rows || []).map((r) => r.q).filter((x) => x && hasContent(x));
          if (!got.length) { toast("Couldn't parse", "warn"); return; }
          d.close();
          this.insertQuestions(got);
          toast(`${got.length} questions`, "ok", 1500);
        })));
    setTimeout(() => ta.focus(), 0);
  }

  /** New, unsaved questions with this content, after the current one. */
  insertQuestions(list) {
    const i = this.cur ? this.qs.findIndex((q) => q.id === this.cur) : this.qs.length - 1;
    const fresh = list.map((x) => {
      const q = emptyQuestion(x.type === "BONUS" ? "BONUS" : "TOSS-UP", x.subject || "Biology");
      Object.assign(q, { ...x, id: q.id, image: null }, { _orig: null, _checked: null, contributors: [] });
      return q;
    });
    this.qs.splice(i + 1, 0, ...fresh);
    this.cur = fresh[0].id;
    this.noteChange();
    this.drawRail(); this.drawCard(); this.status();
  }

  async moveDialog(ids) {
    const moving = this.qs.filter((q) => ids.includes(q.id));
    if (!moving.length) return;
    let targets = [];
    try { targets = (await this.targets()).filter((t) => t.kind !== "deleted"); } catch (e) { fail(e); }
    const here = { id: this.p.id, name: this.p.name, kind: this.p.kind, school_name: this.p.school_name, here: true };
    // last: a new packet, named here (made when moving)
    const fresh = { fresh: true, name: "", difficulty: null, school_name: state.me.person.school_name || "" };
    const packets = [here, ...targets.filter((t) => t.kind === "dump"), ...targets.filter((t) => t.kind !== "dump"), fresh];
    let target = here, where = "end", gap = null, theirs = [];
    const nums = numbers(this.qs);
    const listBox = h("div.pklist");
    const posBox = h("div.col");
    const drawList = () => clear(listBox, packets.map((t) => h("button.pkrow" + (t === target ? ".on" : ""), { type: "button",
      onclick: async () => { target = t; drawList(); await drawPos(); } },
      t.kind === "dump" ? h("span", { title: "Unused questions" }, icon("box-archive")) : icon(t.fresh ? "folder-plus" : t.here ? "file-pen" : "layer-group"),
      t.fresh ? h("b", "New packet") : [h("b", t.name), h("span.soft", `(${t.school_name})`)])));
    const qsOf = () => (target.here ? this.qs.filter((q) => !ids.includes(q.id)) : theirs);
    const drawPos = async () => {
      gap = null;
      if (target.kind === "dump") { clear(posBox); return; }
      if (target.fresh) {   // its name and difficulty, as in the new-packet window
        const nm = h("input.box", { placeholder: "Name", value: fresh.name, style: { flex: "1", minWidth: "12em" }, oninput: (e) => (fresh.name = e.target.value) });
        clear(posBox, h("div.row.nw", nm, seg([{ value: null, label: "–", title: "No difficulty" }, ...DIFFS.map((x) => ({ value: x, label: x }))],
          fresh.difficulty, (v) => (fresh.difficulty = v), "sm")));
        setTimeout(() => nm.focus(), 0);
        return;
      }
      if (!target.here) {
        clear(posBox, h("span.bigspin.sm", h("i.fa-solid.fa-spinner")));
        try { theirs = (await api.get(`/api/packets/${target.id}`)).questions; } catch (e) { fail(e); theirs = []; }
      }
      const qs = qsOf();
      if (!qs.length) { clear(posBox); return; }
      const n2 = numbers(qs);
      const between = h("ol.gaps", { hidden: where !== "middle" });
      const drawGaps = () => clear(between, qs.flatMap((q, i) => [
        h("li.gap" + (gap === i ? ".on" : ""), { onclick: () => { gap = i; drawGaps(); } }, h("span")),
        h("li.gq", h("span.pill.sm." + (q.type === "TOSS-UP" ? "tu" : "b"), label(q, n2[i])),
          h("span.snip", (q.stem || "").replace(/\$[^$]*\$/g, "…")))]).concat(h("li.gap" + (gap === qs.length ? ".on" : ""), { onclick: () => { gap = qs.length; drawGaps(); } }, h("span"))));
      drawGaps();
      clear(posBox, seg([{ value: "start", label: "Start" }, { value: "middle", label: "Middle" }, { value: "end", label: "End" }], where,
        (v) => { where = v; between.hidden = v !== "middle"; }, "sm"), between);
    };
    const go = btn("btn solid", "arrow-right-to-bracket", "Move", null, async () => {
      if (target.fresh) {
        if (!fresh.name.trim()) { shake(go, posBox.querySelector("input")); return; }
        if (moving.some((q) => this.isDirty(q))) { shake(go); toast("Save first", "warn"); return; }
        try {
          const made = await api.post("/api/packets", { name: fresh.name.trim(), difficulty: fresh.difficulty, preload: { n: 0 } });
          Object.assign(target, { id: made.id, name: fresh.name.trim(), fresh: false });
          theirs = [];
        } catch (e) { fail(e); return; }
      }
      const qs = target.kind === "dump" ? [] : qsOf();
      const at = where === "start" ? 0 : where === "end" || gap == null ? qs.length : gap;
      if (where === "middle" && gap == null && qs.length) { shake(go, posBox.querySelector(".gaps")); return; }
      if (target.here) {
        const rest = [...qs];
        rest.splice(at, 0, ...moving);
        this.qs = rest;
        d.close();
        this.drawRail(); this.status();
        return;
      }
      if (moving.some((q) => this.isDirty(q))) { shake(go); toast("Save first", "warn"); return; }
      const place = !qs.length ? {} : at < qs.length ? { before: qs[at].id } : { after: qs[qs.length - 1].id };
      try {
        await api.post("/api/questions/move", { ids, packet_id: target.id, ...place });
        d.close();
        this.qs = this.qs.filter((q) => !ids.includes(q.id));
        this.loadedOrder = this.qs.filter((q) => q.version != null).map((q) => q.id).join(",");
        this.sel.clear();
        if (ids.includes(this.cur)) this.cur = this.qs[0]?.id || null;
        toast(`Moved to ${target.name}`, "ok");
        this.drawRail(); this.drawCard(); this.status();
      } catch (e) { fail(e); }
    });
    const d = dialog({ class: "roomy" }, h("h2", icon("arrow-right-to-bracket"), " Move to"),
      h("div.row.movepills", moving.map((q) => h("span.pill.sm." + (q.type === "TOSS-UP" ? "tu" : "b"), label(q, nums[this.qs.indexOf(q)])))),
      h("div.col.movedlg", listBox, posBox),
      h("div.actions", h("span.grow"), btn("btn icon", "xmark", null, "Cancel", () => d.close()), go));
    drawList();
    await drawPos();
  }

  /** Empty the question (its type and subject stay); like any edit, it takes effect on Save. */
  async resetQuestion(q) {
    if (!(await confirm("Clear question?"))) return;
    Object.assign(q, { kind: "SA", subcategory: "", stem: "", options: [], answer: "", answer_text: "", accept: [], reject: [], notes: "",
      image: null, parts: [], dismissed: [] });
    this.changed(true); this.drawCard();
  }

  authorPop(anchor, q) {
    popover(anchor, picker("Author", () => this.p.authors.map((a) => ({ key: a.id, label: a.username, icon: "user" })), async (o) => {
      closePop();
      try {
        const r = await api.put(`/api/questions/${q.id}/author`, { person_id: o.key });
        q.author = { id: o.key, name: o.label }; q.contributors = r.contributors || q.contributors;
        this.drawCard(); savedLater();
      } catch (e) { fail(e); }
    }, q.author?.id ?? null));
  }

  async copyTex(q, kind = "tex") {
    const num = numbers(this.qs)[this.qs.indexOf(q)] || 1;
    if (kind === "plain") { await copyText((await import("./markdown.js")).plainTex(q, num)); return; }
    try { const r = await api.post("/api/questions/snippet", { question: q, num }); await navigator.clipboard.writeText(r[kind]); toast("Copied", "ok"); } catch (e) { fail(e); }
  }

  async unsavedCSV() {
    const dirty = this.qs.filter((q) => this.isDirty(q));
    const rows = await Promise.all(dirty.map((q) => api.post("/api/questions/snippet", { question: q }).then((r) => r.csv)));
    const head = "id,set,year,level,round,num,type,subject,format,question,w,x,y,z,answer,accept,reject,notes,subcategory,image";
    download(new Blob([head + "\n" + rows.join("\n") + "\n"], { type: "text/csv" }), `${this.p.name} unsaved.csv`);
  }

  // kind switching ------------------------------------------------------------
  async switchKind(x, kind, redraw) {
    if (kind === x.kind) return;
    const lost = [];
    const items = x.options.filter((o) => o.trim());
    if (kind === "SA" && items.length) lost.push(...items.map((o, i) => `${x.kind === "MC" ? LETTERS[i] : i + 1}) ${o}`));
    if (kind === "MC" && x.options.length > 4) lost.push(...x.options.slice(4).filter((o) => o.trim()).map((o, i) => `${i + 5}) ${o}`));
    if (kind === "VISUAL" && items.length) lost.push(...items.map((o, i) => `${i + 1}) ${o}`));
    if (x.kind === "VISUAL") lost.push(...x.parts.filter((p) => hasContent({ ...p, image: null, parts: [] })).map(partText));
    const img = x.kind === "VISUAL" && x.image ? x.image : null;
    if (lost.length || img) {
      const text = lost.join("\n");
      const ok = await confirm(null, h("div.col",
        text ? h("pre.raw", text) : null,
        h("div.row",
          text ? btn("btn sm", "copy", null, "Copy", () => { navigator.clipboard.writeText(text); toast("Copied", "ok"); }) : null,
          img ? btn("btn sm", "download", null, "Image", async () => { const b = await imageBlob(img); download(b, `${this.p.name} image.${b.type.includes("png") ? "png" : "jpg"}`); }) : null)), "purple");
      if (!ok) { if (redraw) redraw(); else this.drawCard(); return; }
    }
    const from = x.kind;
    (x._kinds ||= {})[from] = { options: [...x.options], answer: x.answer, answer_text: x.answer_text };
    x.kind = kind;
    const back = x._kinds[kind];
    if (back && kind !== "VISUAL" && from !== "VISUAL") {
      Object.assign(x, structuredClone(back));
      this.changed(true);
      if (redraw) redraw(); else this.drawCard();
      return;
    }
    if (kind === "SA") { x.options = []; x.answer = ""; x.answer_text = ""; }
    else if (kind === "MC") { x.options = [...x.options.slice(0, 4)]; while (x.options.length < 4) x.options.push(""); x.answer = ""; x.answer_text = ""; }
    else if (kind === "IDENTIFY" || kind === "ORDER") {
      // three items to start with, or as many as the question already says ("the following four")
      const want = statedCount(x.stem) || 3;
      x.options = from === "MC" ? x.options.filter((o, i) => o.trim() || i < want) : from === "SA" || from === "VISUAL" ? Array(want).fill("") : x.options;
      while (x.options.length < Math.min(want, 2)) x.options.push("");
      x.answer = ""; x.answer_text = "";
    } else if (kind === "VISUAL") { x.options = []; x.answer = ""; x.answer_text = ""; x.type = "BONUS"; if (!x.parts.length) x.parts = [emptyPart(0), emptyPart(1)]; }
    if (from === "VISUAL") { x.parts = []; x.image = null; }
    this.changed(true);
    if (redraw) redraw(); else this.drawCard();
  }

  sortables() { /* list sortables are created inside each area */ }

  // ------------------------------------------------------------------ change tracking
  changed(structural) {
    this.refreshSoon();
    if (structural) { this.drawRail(); this.status(); }
  }

  refreshSoon = debounce(() => this.refresh(), 120);

  refresh() {
    const q = this.q();
    if (!q) return;
    document.querySelectorAll(".lintmark").forEach((m) => m.remove());
    for (const [x, follow] of this.listFollow || []) if (x === q || q.parts?.includes(x)) follow(); else this.listFollow.delete(x);
    this.status();
    const row = this.rail.querySelector(`li[data-id="${q.id}"]`);
    if (row) { this.drawRail(); }
    if (this.lintBox && state.me.prefs?.lint !== false && this.advice) {
      const items = lint(q);
      const ro = !this.editable || q._locked;
      const pill = (it) => {
        const act = !ro && (it.fix || it.apply || it.guide !== undefined);   // read-only (published): just the note
        const p = h("span.pill.warn" + (act ? ".fixpill" : ""), { onclick: act ? () => this.applyLint(q, it) : null, title: act ? "Fix" : null,
          onmouseenter: () => this.markLint(it, true), onmouseleave: () => this.markLint(it, false) },
          act ? icon("bolt") : null, it.text,
          ro ? null : h("button.btn.flat.sm", { type: "button", title: "Dismiss", onclick: (e) => { e.stopPropagation(); dismiss(q, it.k, it.s); this.changed(true); } }, "×"));
        return act && (it.fix || it.apply) ? hint(p, "bolt") : p;
      };
      // a visual bonus's part problems are shown inside that part
      const partBoxes = [...this.cardEl.querySelectorAll(".partlint")];
      partBoxes.forEach((b) => clear(b, items.filter((it) => it.path[0] === "parts" && String(it.path[1]) === b.dataset.part).map(pill)));
      clear(this.lintBox,
        this.removedFlag.has(q.id) ? h("span.pill.warn", { onclick: () => { this.removedFlag.delete(q.id); this.refresh(); } }, "Unsupported character removed") : null,
        items.filter((it) => !(it.path[0] === "parts" && partBoxes.length)).map(pill));
    } else if (this.lintBox) clear(this.lintBox, this.removedFlag.has(q.id) ? h("span.pill.warn", "Unsupported character removed") : null);
    if (this.preview && this.previewBox) this.previewBox.innerHTML = previewHTML(q);
    if (this.kindSeg?.isConnected) {
      const mc = q.kind === "SA" && /(^|\n)\s*[WXYZ][.)]\s/.test(q.stem), list = q.kind === "SA" && /(^|\n)\s*[1-9][.)]\s/.test(q.stem);
      this.kindSeg.querySelectorAll("button").forEach((b, i) => b.classList.toggle("hint", (KIND_OPTS[i]?.value === "MC" && mc) || (KIND_OPTS[i]?.value === "IDENTIFY" && list)));
    }
    if (this.checkBtn) this.updateCheckButton(q);
    if (this.aiBox) this.aiBox.firstChild?.classList.toggle("stale", this.stale(q) && !this.streams[q.id]);
  }

  /** Highlight a lint's text in its field (a copy of the field behind it, with the range marked). */
  markLint(it, on) {
    document.querySelectorAll(".lintmark").forEach((m) => m.remove());
    if (!on) return;
    const el = this.cardEl?.querySelector(`[data-path='${JSON.stringify(it.path)}']`);
    if (!el || el.tagName !== "TEXTAREA" && el.tagName !== "INPUT") return;
    const v = el.value;
    let [a, b] = it.at || [0, 0];
    if (!it.at || a === b) {   // no range (or a point): the whole field, or the word at the point
      if (it.at && a === b) { a = Math.max(0, v.lastIndexOf(" ", a - 2) + 1); } else { a = 0; b = v.length; }
    }
    if (b <= a) return;
    const cs = getComputedStyle(el);
    const m = h("div.lintmark");
    // the font one property at a time (the "font" shorthand reads as "" in some browsers, and the copy then sits lower)
    for (const k of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "fontVariant", "fontStretch", "fontFeatureSettings", "letterSpacing", "lineHeight", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth",
      "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "textAlign", "boxSizing", "wordSpacing", "tabSize"]) m.style[k] = cs[k];
    // relative to the card's padding box: its border (the card's thick colored top) is not part of the offset
    const op = el.offsetParent, r = el.getBoundingClientRect(), pr = op?.getBoundingClientRect() || { left: 0, top: 0 };
    Object.assign(m.style, { left: `${r.left - pr.left - (op?.clientLeft || 0)}px`, top: `${r.top - pr.top - (op?.clientTop || 0)}px`, width: `${r.width}px`, height: `${r.height}px`,
      whiteSpace: el.tagName === "TEXTAREA" ? "pre-wrap" : "pre", borderStyle: "solid", borderColor: "transparent" });
    m.append(document.createTextNode(v.slice(0, a)), h("mark", v.slice(a, b)), document.createTextNode(v.slice(b)));
    el.offsetParent?.append(m);
    m.scrollTop = el.scrollTop; m.scrollLeft = el.scrollLeft;
  }

  applyLint(q, it) {
    if (!this.editable || q._locked) return;
    this.noteChange(true);   // a fix is its own step for Ctrl+Z
    if (it.apply) { it.apply(it.path.length > 1 ? get(q, it.path.slice(0, -1)) : q); this.changed(true); this.drawCard(); return; }
    const el = this.cardEl.querySelector(`[data-path='${JSON.stringify(it.path)}']`);
    if (it.guide !== undefined && el) {
      el.focus(); el.setSelectionRange(it.guide, it.guide); this.insert(el, " (read: )", 8); return;
    }
    if (it.fix) {
      set(q, it.path, it.fix(get(q, it.path)));
      if (el) el.value = get(q, it.path);
      if (it.path[0] === "accept" || it.path[0] === "reject" || it.path.includes("accept") || it.path.includes("reject")) { this.drawCard(); return; }
      this.changed(true);
    }
    if (el) { el.focus(); if (it.at && !it.fix) el.setSelectionRange(it.at[0], it.at[1]); }
  }

  // ------------------------------------------------------------------ save
  positions() {
    // keep stored positions where they still fit the order; give the others midpoints
    const out = new Map();
    let prev = 0;
    this.qs.forEach((q, i) => {
      let next = Infinity;
      for (let j = i + 1; j < this.qs.length; j++) if (this.qs[j].position != null) { next = this.qs[j].position; break; }
      let p = q.position;
      if (p == null || p <= prev || p >= next) p = next === Infinity ? prev + 1024 : (prev + next) / 2;
      out.set(q.id, p);
      prev = p;
    });
    // a big reorder (Sort) can leave no room between kept positions: then number them all afresh
    const vals = this.qs.map((q) => out.get(q.id));
    if (vals.some((v, i) => i && !(v - vals[i - 1] > 1e-6))) this.qs.forEach((q, i) => out.set(q.id, (i + 1) * 1024));
    return out;
  }

  async save() {
    this.cardEl?.querySelectorAll("input.pending").forEach((i) => i.commit && i.commit());
    if (!this.dirty() || this.saving) return;
    this.saving = true;
    const pos = this.positions();
    const send = this.qs.filter((q) => this.isDirty(q) || pos.get(q.id) !== q.position);
    const payload = send.map((q) => {
      const o = Object.fromEntries(["id", "version", "type", "subject", "subcategory", "kind", "stem", "options", "answer", "answer_text", "accept", "reject", "notes", "image", "parts", "dismissed"].map((k) => [k, q[k]]));
      o.position = pos.get(q.id);
      if (q._restore) o.restore = q._restore;
      return o;
    });
    const sent = new Map(send.map((q) => [q.id, canon(q)]));   // what was saved (typing meanwhile stays unsaved)
    const started = Date.now();
    try {
      const r = await api.post(`/api/packets/${this.p.id}/save`, { questions: payload, force: [...this.force] });
      this.force.clear();
      let problems = 0;
      for (const q of send) {
        const res = r.results[q.id];
        if (!res) continue;
        if (res.status === "ok" || res.status === "noop") {
          q.version = res.version;
          if (res.author && !q.author) q.author = { id: res.author, name: res.author === state.me.person.id ? state.me.person.username : "" };
          else if (res.status === "ok" && q.author && q.author.id !== state.me.person.id && !(q.contributors || []).some((c) => c.id === state.me.person.id))
            q.contributors = [...(q.contributors || []), { id: state.me.person.id, name: state.me.person.username }];
          delete q._conflict; delete q._restore;
          q._orig = sent.get(q.id) ?? canon(q);
        } else { q._conflict = res; problems++; }
      }
      for (const q of this.qs) if (r.positions[q.id] != null) q.position = r.positions[q.id];
      this.loadedOrder = this.qs.filter((q) => q.version != null).map((q) => q.id).join(",");
      if (r.removed) toast("Unsupported character removed", "warn");
      // someone typing again before the answer came: no "Saved" popup in their way
      if (!problems && !(this.lastEditAt > started)) toast("Saved", "ok");
      this.lastPoll = Date.now();
      if (problems) setTimeout(() => this.conflictDialog(this.force.size > 0 || this.hadConflicts), 0);
      this.hadConflicts = problems > 0;
      // the offline packet that was merged in: keep it, or throw it away now
      if (this.mergedFrom && !problems) {
        const from = this.mergedFrom;
        this.mergedFrom = null;
        const { offline } = await import("./offlinestore.js");
        const op = offline.get(from);
        if (op && await confirm(null, h("div.row", icon("trash"), offIcon(), h("b", op.name)), "purple")) offline.remove(from);
      }
    } catch (e) {
      if (e.code === "no_access" || e.code === "published") { send.forEach((q) => (q._locked = true)); toast("No access", "bad"); }
      else fail(e);
    }
    this.saving = false;
    this.drawRail(); this.drawCard(); this.status();
  }

  async reloadOne(q) {
    const p = await api.get(`/api/packets/${this.p.id}`);
    const fresh = p.questions.find((x) => x.id === q.id);
    const i = this.qs.indexOf(q);
    if (fresh) this.qs[i] = this.local(fresh); else this.qs.splice(i, 1);
    this.drawRail(); this.drawCard(); this.status();
  }

  restore(q) {
    q._restore = { author_id: q.author?.id || null, contributors: (q.contributors || []).map((c) => c.id) };
    q.version = null;
    delete q._conflict;
    this.save();
  }

  /** An offline packet being merged into this one (offline.js): its questions go in, unsaved — into blank questions of
   *  the same type and subject first if asked, then at the chosen place — and Sort opens if asked. */
  takeMerge() {
    let m;
    try { m = JSON.parse(sessionStorage.getItem("share.merge") || "null"); } catch { m = null; }
    if (!m || m.dest !== this.p.id || !this.editable) return;
    sessionStorage.removeItem("share.merge");
    const fresh = [];
    for (const src of m.questions) {
      const slot = m.replace ? this.qs.find((q) => !hasContent(q) && !q._merged && q.type === src.type && q.subject === src.subject) : null;
      if (slot) { Object.assign(slot, structuredClone({ ...src, id: slot.id })); slot._merged = true; continue; }
      const q = { ...emptyQuestion(src.type, src.subject), ...structuredClone(src), id: newId(), version: null, contributors: [], check: null };
      q._orig = null; q._checked = null;
      fresh.push(q);
    }
    const at = m.after === null ? this.qs.length : m.after === "" ? 0 : this.qs.findIndex((q) => q.id === m.after) + 1;
    this.qs.splice(Math.max(0, at), 0, ...fresh);
    this.mergedFrom = m.from;
    this.mergeSort = !!m.sort;
    this.cur = fresh[0]?.id || this.cur;
  }

  /** Leaving with unsaved changes: which questions, then Save (and leave), Discard (and leave) or stay. */
  leaveDialog() {
    return new Promise((res) => {
      const nums = numbers(this.qs);
      const dirty = this.qs.filter((q) => this.isDirty(q));
      let done = false;
      const end = (v) => { done = true; res(v); d.close(); };
      const d = dialog(h("h2", "Unsaved changes"),
        h("div.row", dirty.length ? dirty.map((q) => h("span.pill.sm" + (q.type === "BONUS" ? ".b" : ".tu"), label(q, nums[this.qs.indexOf(q)])))
          : h("span.pill.sm", icon("arrow-down-1-9"))),
        h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => end(false)),
          btn("btn purple", "rotate-left", "Discard", null, () => end(true)),
          btn("btn solid", "floppy-disk", "Save", null, async () => { await this.save(); if (!this.dirty()) end(true); })));
      d.addEventListener("close", () => { if (!done) res(false); });
    });
  }

  /** The questions with unsaved changes, each with its own discard, and Discard all. */
  discardDialog() {
    const nums = numbers(this.qs);
    const rows = h("div.col");
    const draw = () => {
      const dirty = this.qs.filter((q) => this.isDirty(q));
      if (!this.dirty()) { d.close(); return; }
      // only the order changed: Discard all puts it back
      if (!dirty.length) { clear(rows, h("div.row", h("span.pill.sm", icon("arrow-down-1-9")))); return; }
      // each question with what it was and what it is now, field by field (a new question: everything it has)
      clear(rows, dirty.map((q) => h("div.conflictq",
        h("div.row", h("span.pill.sm" + (q.type === "BONUS" ? ".b" : ".tu"), label(q, nums[this.qs.indexOf(q)])), h("span.grow"),
          btn("btn sm", "rotate-left", "Discard", null, () => { this.discardOne(q); draw(); })),
        this.diffTable(q._saved && q.version != null ? q._saved : null, q, ["Saved", "Now"]))));
    };
    const d = dialog({ class: "wide" }, h("h2", "Discard changes?"), rows,
      h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()),
        btn("btn solid purple", "rotate-left", "Discard all", null, async () => { d.close(); this.qs.forEach((q) => (q._orig = canon(q))); this.loadedOrder = this.qs.map((q) => q.id).join(","); await this.reloadAll(); })));
    draw();
  }

  /** Put one question back as it was loaded (a new one goes away). */
  discardOne(q) {
    const i = this.qs.indexOf(q);
    if (i < 0) return;
    if (q.version == null || !q._saved) this.qs.splice(i, 1);
    else this.qs[i] = this.local(q._saved);
    if (!this.qs.some((x) => x.id === this.cur)) this.cur = this.qs[Math.min(i, this.qs.length - 1)]?.id || null;
    this.drawRail(); this.drawCard(); this.status();
  }

  async reloadAll() {
    if (this.dirty() && !(await confirm("Discard changes?"))) return;
    await this.load();
  }

  // ------------------------------------------------------------------ AI check
  checkButton(q) {
    this.checkBtn = h("button.btn.purple.check-btn", { type: "button", onclick: () => { this.startCheck(q); } });
    this.updateCheckButton(q);
    return q.version != null && hasContent(q) && !q.check ? hint(this.checkBtn, "check") : this.checkBtn;
  }

  updateCheckButton(q) {
    const b = state.me.budget || {};
    let title = "Check (Ctrl+Enter)", disabled = false, ic = icon("wand-magic-sparkles");
    if (this.streams[q.id] || q.checking) { disabled = true; ic = h("span.pulse.ai"); title = "Checking"; }
    else if (this.isDirty(q)) { disabled = true; title = "Save before checking"; }
    else if (unfinished(q)) { title = "Unfinished"; }
    // over budget: Gemma may still answer (it is often busy), so the button stays usable and says so
    else if (b.reason === "budget" && b.gemma) { title = "Try Gemma"; }
    else if (b.reason === "budget") { disabled = true; ic = icon("clock"); title = "AI budget resets at midnight"; }
    else if (b.reason === "minute") {
      disabled = true; title = "Wait";
      // re-enable the moment the minute is up (if the server still says wait, the next try just waits a little longer)
      if (!this.minuteTimer && b.wait) {
        this.minuteTimer = setTimeout(() => {
          this.minuteTimer = null;
          if (state.me.budget?.reason === "minute") state.me.budget = { ...state.me.budget, reason: null, wait: 0 };
          const cur = this.q();
          if (cur && this.checkBtn?.isConnected) this.updateCheckButton(cur);
        }, b.wait * 1000 + 250);
      }
    }
    else if (q.kind === "VISUAL" && b.visual === false) { disabled = true; title = "Not available for visual bonuses"; }
    this.checkBtn.disabled = disabled;
    this.checkBtn.title = title;
    clear(this.checkBtn, ic, ring(b.left ?? 1));
  }

  async startCheck(q) {
    if (this.checkBtn?.disabled) return;
    if (unfinished(q)) { shake(this.checkBtn, this.missingFields(q)); return; }
    this.watchCheck(q, "POST");
  }

  /** The card's fields that keep a question unfinished (empty question, choices, items or answer). */
  missingFields(q) {
    const paths = [];
    const one = (x, base) => {
      if (!x.stem.trim()) paths.push([...base, "stem"]);
      if (x.kind === "SA" && !x.answer.trim()) paths.push([...base, "answer"]);
      if (["MC", "IDENTIFY", "ORDER"].includes(x.kind)) x.options.forEach((o, i) => { if (!o.trim()) paths.push([...base, "options", i]); });
    };
    if (q.kind === "VISUAL") q.parts.forEach((p, i) => one(p, ["parts", i])); else one(q, []);
    if (q.kind === "VISUAL" && !q.stem.trim()) paths.push(["stem"]);
    const els = paths.map((p) => this.main.querySelector(`[data-path='${JSON.stringify(p)}']`)).filter(Boolean);
    if (q.kind === "VISUAL" && !q.image) els.push(this.main.querySelector(".imgbox, .drop"));
    // an MC with no letter chosen, or an empty list: its choices
    if (!els.length) els.push(...this.main.querySelectorAll(".items"));
    return els;
  }

  async watchCheck(q, method) {
    const ctl = new AbortController();
    this.streams[q.id] = ctl;
    q._live = { text: "" };
    if (q.id === this.cur) this.drawCard(); else this.drawRail();
    let last = null;
    try {
      await stream(method, `/api/questions/${q.id}/check`, (ev) => {
        last = ev;
        if (ev.check !== undefined) return;
        q._live = ev;
        if (q.id === this.cur) this.drawAI(q);
      }, ctl.signal);
    } catch (e) { if (e.name !== "AbortError") fail(e); }
    delete this.streams[q.id];
    q.checking = false;
    if (last?.error) toast(errText({ code: last.error }), "bad", 4000);
    // pick up the stored result (verdict, feedback, classification)
    try {
      const fresh = (await api.get(`/api/packets/${this.p.id}`)).questions.find((x) => x.id === q.id);
      if (fresh) { q.check = fresh.check; q._checked = fresh.check && !fresh.check.stale ? canon(fresh, CHECK_FIELDS) : q._checked; }
      state.me.budget = (await api.get("/api/budget")).budget;
    } catch { /* keep what we have */ }
    delete q._live;
    if (q.id === this.cur) this.drawCard(); else this.drawRail();
    if (state.me.budget?.reason === "minute") setTimeout(async () => { state.me.budget = (await api.get("/api/budget")).budget; if (this.q() === q) this.updateCheckButton(q); }, (state.me.budget.wait || 60) * 1000);
  }

  drawAI(q) {
    if (!this.aiBox) return;
    if (!this.advice) { clear(this.aiBox); return; }
    const live = q._live ? readPartial(q._live.text || "") : null;
    // the review's own verdict on a question it couldn't fix shows with its words and choices (flagBox)
    if (!live && this.flagOf(q) && q.check?.verdict && !q.check.feedback && !q.check.override) { clear(this.aiBox); return; }
    const c = live ? { verdict: live.verdict, feedback: live.feedback || "", also_accept: live.complete ? live.also_accept || [] : [],
      model: q._live.model, thoughts: q._live.thoughts || "" } : q.check;
    const cls = live ? q._live.class : q.check;
    if (!c && !cls) { clear(this.aiBox); return; }
    const v = c?.verdict && VERDICT[c.verdict];
    const fb = (c?.feedback || "").split(/\n\s*\n/).filter(Boolean).map((para) => h("p", { html: renderText(para) }));
    const pills = [];
    const ro = !this.editable || q._locked;
    // a suggestion can be dismissed for this question (it comes back if the question changes a lot)
    const fix = (title, k, onclick, ...body) => isDismissed(q, k, q.stem) ? null : hint(h("span.pill.sm.review.fixpill.wrap", { title, onclick: ro ? null : onclick },
      icon("bolt"), ...body, ro ? null : h("button.btn.flat.sm", { type: "button", title: "Dismiss", onclick: (e) => { e.stopPropagation(); dismiss(q, k, q.stem); this.changed(true); this.drawAI(q); } }, "×")), "bolt");
    if (cls && !live) {
      if (cls.type && cls.type !== q.type && q.kind !== "VISUAL") pills.push(fix("Type", "ai:type:" + cls.type, () => { q.type = cls.type; this.changed(true); this.drawCard(); }, `${q.type} → ${cls.type}`));
      if (cls.subject && cls.subject !== q.subject) pills.push(fix("Category", "ai:subject:" + cls.subject, () => { q.subject = cls.subject; this.changed(true); this.drawCard(); }, `${SHORT[q.subject] || q.subject} → ${SHORT[cls.subject] || cls.subject}`));
      if (cls.subcategory && cls.subcategory !== q.subcategory) pills.push(fix("Subcategory", "ai:subcategory:" + cls.subcategory, () => { q.subcategory = cls.subcategory; this.changed(); this.drawCard(); }, cls.subcategory));
    }
    // the answer the check would write (fills a missing answer, or replaces a wrong one)
    const sug = !live && c?.suggested;
    const setAnswer = (x, a) => {
      if (x.kind === "MC") { const L = a.trim().toUpperCase()[0]; if (LETTERS.includes(L)) { x.answer = L; x.answer_text = ""; } }
      else if (x.kind === "SA") x.answer = a;
      else { const t = a.trim().toUpperCase(); x.answer = /^(ALL|NONE)$/.test(t) ? t : t.replace(/\D/g, ""); }
      this.changed(true); this.drawCard();
    };
    const answerPills = !sug ? [] : typeof sug === "string"
      ? (sug !== q.answer ? [fix("Answer", "ai:answer:" + sug, () => setAnswer(q, sug), h("span", { html: renderText(sug) }))] : [])
      : Object.entries(sug).map(([L, a]) => { const part = q.parts.find((x) => x.label === L); return part && part.answer !== a ? fix("Answer", `ai:answer:${L}:${a}`, () => setAnswer(part, a), `${L}: `, h("span", { html: renderText(a) })) : null; }).filter(Boolean);
    const also = (c?.also_accept || []).filter((a) => !q.accept.includes(a) && !isDismissed(q, "ai:accept:" + a, q.stem)).map((a) => h("span.pill.sm.ok.wrap", { title: "Accept", onclick: ro ? null : () => { q.accept.push(a); this.changed(); this.drawCard(); } },
      "+ ", h("span", { html: renderText(a) }), ro ? null : h("button.btn.flat.sm", { type: "button", title: "Dismiss", onclick: (e) => { e.stopPropagation(); dismiss(q, "ai:accept:" + a, q.stem); this.changed(true); this.drawAI(q); } }, "×")));
    const thoughts = c?.thoughts || "";
    const thoughtBox = thoughts && this.showThoughts ? h("div.thoughts", thoughts) : null;
    const copy = c?.verdict ? btn("btn icon flat sm", "copy", null, "Copy", () => copyText([`**${c.verdict}.** ${c.feedback || ""}`.trim(),
      c.also_accept?.length ? "+ " + c.also_accept.join("; ") : ""].filter(Boolean).join("\n\n"))) : null;
    const canOverride = !live && c?.verdict && c.verdict !== "Verified" && !c.override && !this.stale(q) && this.editable && !this.isDirty(q);
    const verdict = v ? [h("span.pill." + v[2] + (canOverride ? ".click" : ""),
      { title: canOverride ? "Override" : null, onclick: canOverride ? () => this.override(q) : null }, c.override ? `${c.verdict} (Overridden)` : c.verdict),
    // overridden: a green mark next to the verdict; clicking it takes the override back
    c.override ? h("button.pill.sm.ok", { type: "button", title: "Override", onclick: this.editable ? () => this.override(q, true) : null }, icon("check")) : null] : null;
    // the model pill opens the exact prompt that was sent
    const model = c?.model ? (c.prompt && !live ? hint(h("button.pill.sm.ghost.mono", { type: "button", title: c.at ? `Prompt (${ptTime(c.at)})` : "Prompt", onclick: () => this.showPrompt(`/api/questions/${q.id}/prompt`) },
      c.model.replace(/^.*\//, ""), " ", icon("robot")), "model") : h("span.pill.sm.ghost.mono", { title: "Model" }, c.model.replace(/^.*\//, ""))) : null;
    // other models solved it on their own because the check called the key wrong; some found the key right
    const dispute = !live && c?.dispute?.length ? h("button.pill.sm.warn", { type: "button", onclick: () => this.showDispute(c.dispute) },
      icon("scale-balanced"), " ", "Key disputed") : null;
    // nothing to show (say, a check with only neg-bait, or classifications that all match): no box at all
    if (!verdict && !live && !dispute && !pills.filter(Boolean).length && !fb.length && !answerPills.length && !also.length) { clear(this.aiBox); return; }
    clear(this.aiBox, h("div.ai" + (!live && this.stale(q) ? ".stale" : ""),
      h("div.row", verdict || (live ? h("span.pill.sm.purple", { title: "Checking" }, h("span.pulse")) : null), dispute, pills,
        h("span.grow"),
        h("span.aitools",
          thoughts ? hint(btn("btn icon flat sm" + (this.showThoughts ? " on" : ""), "brain", null, "Reasoning", () => { this.showThoughts = !this.showThoughts; this.drawAI(q); }), "brain") : null,
          copy, model,
          // closes the check for everyone (it can always be run again)
          !live && this.editable && !q._locked && q.check ? btn("btn icon flat sm", "xmark", null, "Close", () => this.clearAI(q)) : null)),
      thoughtBox,
      fb.length ? h("div.fb", fb) : null,
      answerPills.length || also.length ? h("div.row", answerPills, also) : null));
    if (thoughtBox && live) thoughtBox.scrollTop = thoughtBox.scrollHeight;
  }

  /** The second opinions on a disputed key: each model's verdict on the key, its answer and its working. */
  showDispute(ops) {
    const d = dialog({ class: "wide" }, h("div.row", h("h2", { style: { margin: 0 } }, icon("scale-balanced")), h("span.grow"),
      btn("btn icon flat", "xmark", null, "Close", () => d.close())),
    h("div.col", ops.map((o) => h("div.suggestion",
      h("div.row", h("span.pill.sm" + (o.key_correct ? ".ok" : ".bad"), icon(o.key_correct ? "check" : "xmark")),
        h("span.pill.sm.ghost.mono", o.model.replace(/^.*\//, "")), o.answer ? h("span", { html: renderText(o.answer) }) : null),
      h("div", { html: renderText(o.work || "") })))));
  }

  /** A prompt the site sent (from a model pill), with a copy button. */
  async showPrompt(path) {
    try {
      const { text } = await api.get(path);
      const d = dialog({ class: "wide" }, h("div.row", h("h2", { style: { margin: 0 } }, icon("robot")), h("span.grow"),
        btn("btn icon", "copy", null, "Copy", () => copyText(text)), btn("btn icon flat", "xmark", null, "Close", () => d.close())),
      h("pre.prompt", text));
    } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ packet review
  /** The packet's latest review, if it has the current format (suggestions, packet items, applied changes). */
  rv() { const r = this.p.review; return r?.status === "done" && r.result?.version === 2 ? r : null; }

  /** Questions with suggestions nobody has accepted or rejected yet, in packet order. */
  pendingIds() {
    const r = this.rv();
    if (!r) return [];
    const ids = new Set(r.result.suggestions.filter((x) => x.status === "pending").map((x) => x.qid));
    return (this.qs || []).filter((q) => ids.has(q.id)).map((q) => q.id);
  }

  drawReview() {
    const r = this.p.review;
    if (!r || r.hidden) { clear(this.reviewBox); return; }
    // the review runs on the server: this page can be closed meanwhile
    if (r.status === "running") {
      const p = r.progress || {};
      clear(this.reviewBox, h("div.reviewpanel", h("div.row", h("span.pulse.ai"), h("b", "Packet review"), h("span.soft", "Leave anytime"),
        p.done ? h("span.pill.sm", { title: `${p.done} questions` }, icon("layer-group"), " ", p.total ? `${p.done}/${p.total}` : String(p.done)) : null,
        h("span.grow"), btn("btn icon flat sm", "circle-info", null, "Details", () => this.reviewSteps(r)))));
      return;
    }
    if (r.status === "failed") {
      // what happened (the steps, the busy models, the error code); the × clears it, which brings back an earlier review
      clear(this.reviewBox, h("div.reviewpanel", h("div.row", h("span.pill.bad", "Review failed"), h("span.grow"),
        btn("btn icon flat sm", "circle-info", null, "Details", () => this.reviewSteps(r)),
        this.editable && typeof r.id === "number" ? btn("btn icon flat sm", "xmark", null, "Close", async () => {
          try { await api.del(`/api/reviews/${r.id}`); } catch (e) { fail(e); return; }
          const p = await api.get(`/api/packets/${this.p.id}`).catch(() => null);
          this.p.review = p?.review || null;
          this.topbarRefresh(); this.drawReview(); this.drawRail(); this.drawCard();
        }) : null)));
      return;
    }
    const res = this.rv()?.result;
    if (!res) { clear(this.reviewBox); return; }
    const refOf = Object.fromEntries(Object.entries(res.refs || {}).map(([ref, id]) => [id, ref]));
    const refPill = (qid) => h("button.pill.sm.review", { type: "button", onclick: () => this.pick(qid) }, refOf[qid] || "?");
    const pending = res.suggestions.filter((x) => x.status === "pending").length;
    const decideBtns = (it) => it.status !== "pending" || !this.editable ? h("span.pill.sm" + (it.status === "rejected" ? ".ghost" : ".tint"), icon(it.status === "rejected" ? "xmark" : "check"))
      : h("span.row", btn("btn icon sm", "xmark", null, "Reject", () => this.decide(it, false)), btn("btn icon sm solid", "check", null, "Accept", () => this.decide(it, true)));
    const packetRow = (it) => {
      if (it.kind === "difficulty") return h("div.line", icon("gauge"), h("span.pill.sm", it.value), h("span.grow"), decideBtns(it));
      if (it.kind === "order") return h("div.line", icon("arrow-down-1-9"), h("span", "Question order"), h("span.grow"), decideBtns(it));
      if (it.kind === "unusable") return h("div.line", icon("ban"), h("span.col", { style: { gap: ".2rem" } }, it.qids.map((id) => h("span.row", refPill(id), h("span", { html: renderText(it.reasons?.[id] || "") })))),
        h("span.grow"), h("span.pill.sm.ghost", { title: it.to === "packet" ? "New packet" : "Move to end" }, icon(it.to === "packet" ? "folder-plus" : "arrow-down")), decideBtns(it));
      return null;
    };
    const originals = Object.keys(res.originals || {}).length;
    clear(this.reviewBox, h("div.reviewpanel",
      h("div.row", icon("list-check"),
        res.applied.length ? h("span.pill.sm.tint", { title: `${res.applied.length} applied` }, icon("bolt"), " ", res.applied.length) : null,
        h("span.pill.sm" + (pending ? ".review" : ".ghost"), { title: `${pending} suggestions` }, icon("lightbulb"), " ", pending),
        h("span.grow"),
        res.thoughts ? btn("btn icon flat sm", "brain", null, "Reasoning", () => download(new Blob([res.thoughts], { type: "text/plain" }), `review-${r.id}-reasoning.txt`)) : null,
        originals ? btn("btn sm", "download", "Download original packet", null, async () => {
          try { const { blob, name } = await fetchFile(`/api/reviews/${r.id}/originals`, undefined, "GET"); download(blob, name); } catch (e) { fail(e); }
        }) : null,
        res.model === "external" ? h("span.pill.sm.ghost", { title: "Import feedback" }, icon("paste")) :
          res.model ? h("button.pill.sm.ghost.mono", { type: "button", title: r.at ? `Prompt (${ptTime(r.at)})` : "Prompt", onclick: () => this.showPrompt(`/api/reviews/${r.id}/prompt`) }, res.model, " ", icon("robot")) : null,
        // closes the review for everyone who can edit (it can always be run again); others just hide it
        btn("btn icon flat sm", "xmark", null, "Close", async () => {
          if (this.editable && typeof r.id === "number") {
            try { await api.del(`/api/reviews/${r.id}`); this.p.review = null; } catch (e) { fail(e); return; }
          } else r.hidden = true;
          this.walk = false; this.topbarRefresh(); this.drawReview(); this.drawRail(); this.drawCard();
        })),
      res.summary ? h("div", { html: renderText(res.summary) }) : null,
      res.packet.map(packetRow),
      // what it couldn't fix: only which questions (the words are under each question)
      ["major", "minor"].map((lv) => {
        const ids = this.qs.filter((q) => this.flagOf(q)?.level === lv).map((q) => q.id);
        return ids.length ? h("div.line", h("span.flagicon." + lv, { title: lv === "major" ? "Major Issues" : "Minor Issues" }, icon(lv === "major" ? "ban" : "hand")), ids.map(refPill)) : null;
      }),
      (res.cannot || []).map((c) => h("div.line", icon("hand"), c.ref && res.refs?.[c.ref] ? refPill(res.refs[c.ref]) : null, h("span", { html: renderText(c.note || "") })))));
  }

  /** Voice mode: dictate the current question (or a new one). */
  async openVoice() {
    if (!this.qs.length) this.add(["TOSS-UP"]);
    (await import("./voice.js")).voiceMode(this);
  }

  /** Feedback from a packet review run in any AI chat (the review window's copied prompt): pasted here, it shows like a
   *  review, everything as a suggestion. */
  importFeedback() {
    const ta = h("textarea.box", { rows: 10, placeholder: "Paste", style: { width: "100%" } });
    const go = btn("btn solid icon", "check", null, "Import feedback", async () => {
      if (!ta.value.trim()) { shake(go, ta); return; }
      try {
        await api.post(`/api/packets/${this.p.id}/review/import`, { text: ta.value, settings: reviewSettings() });
        d.close();
        const p = await api.get(`/api/packets/${this.p.id}`);
        this.p.review = p.review;
        if ((p.review?.result?.suggestions || []).some((x) => x.status === "pending")) this.walk = true;
        this.draw();
      } catch (e) {
        if (e.detail?.json_error) { const j = e.detail.json_error; message("Couldn't parse", { kind: "bad", extra: h("div.col", h("span", h("b", `JSON ${j.line}:${j.col}`), " ", j.why), h("pre.raw", j.near)) }); }
        else fail(e);
      }
    });
    const d = dialog({ class: "wide" }, h("div.row", { style: { marginBottom: "10px" } }, h("h2", { style: { margin: 0 } }, icon("paste")), h("span.grow"),
      btn("btn icon", "robot", null, "Copy AI prompt", async () => {
        try { await copyText((await api.post("/api/prompt", { kind: "review", packet_id: this.p.id, settings: reviewSettings() })).text); } catch (e) { fail(e); }
      })),
    ta, h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()), go));
    setTimeout(() => ta.focus(), 0);
  }

  /** The packet in numbers: each subject's questions (and blanks) by subcategory, the top three writers, when it was made. */
  /** Filter the rail: words, categories, subcategories, types, formats, authors, contributors and AI check states, as
   *  choices (the search bar's terms that make sense inside one packet). */
  /** `byKey`: opened with Ctrl+F, so it offers the browser's own search (until told not to). */
  filterDialog(byKey = false) {
    const F = structuredClone(this.filter || {});
    const qs = this.qs;
    const uniq = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b)));
    const group = (key, opts) => {
      F[key] ||= [];
      return h("div.row.wrap", opts.map(([v, l]) => {
        const b = h("button.pill.sm" + (F[key].includes(v) ? ".b" : ".ghost"), { type: "button", onclick: () => {
          const i = F[key].indexOf(v); if (i >= 0) F[key].splice(i, 1); else F[key].push(v);
          b.className = "pill sm " + (F[key].includes(v) ? "b" : "ghost");
        } }, l);
        return b;
      }));
    };
    const words = h("input.box", { placeholder: "Search", value: F.text || "", style: { width: "100%", marginBottom: "12px" }, onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); apply(); } } });
    const subjects = uniq(qs.map((q) => q.subject)).sort((a, b) => (SUBJECTS.indexOf(a) + 99) % 99 - (SUBJECTS.indexOf(b) + 99) % 99);
    const rows = [
      ["Category", group("subjects", subjects.map((x) => [x, SHORT[x] || x]))],
      ["Subcategory", group("subcats", [...uniq(qs.map((q) => q.subcategory)).map((x) => [x, x]), ...(qs.some((q) => !q.subcategory) ? [["", "(unset)"]] : [])])],
      ["Type", group("types", [["TOSS-UP", "TU"], ["BONUS", "B"]])],
      ["Format", group("kinds", [["SA", "SA"], ["MC", "MC"], ["IDENTIFY", "Identify"], ["ORDER", "Order"], ["VISUAL", "Visual"]])],
      ["Author", group("authors", uniq(qs.map((q) => q.author?.name)).map((x) => [x, x]))],
      ["Contributor", group("contribs", uniq(qs.flatMap((q) => (q.contributors || []).map((c) => c.name))).map((x) => [x, x]))],
      ["AI check", group("checks", [["verified", "Verified"], ["minor", "Minor"], ["major", "Major"], ["none", "None"]])],
      ["Written", group("filled", [["yes", "Written"], ["no", "Blank"]])],
    ];
    const apply = () => {
      F.text = words.value.trim();
      const any = F.text || Object.entries(F).some(([k, v]) => Array.isArray(v) && v.length);
      this.filter = any ? F : null;
      d.close();
      const cur = this.q();
      if (this.filter && cur && !matchFilter(cur, this.filter)) {   // the open question is hidden: open the first one shown
        const first = this.qs.find((x) => matchFilter(x, this.filter));
        if (first) { this.cur = first.id; this.drawCard(); }
      }
      this.drawRail();
    };
    const keep = async (find) => {
      try { state.me.prefs = (await api.put("/api/me/prefs", { prefs: { ...state.me.prefs, find } })).prefs; } catch (e) { fail(e); }
    };
    // a page can't open the browser's search itself: the next Ctrl+F goes to it
    const browsers = () => { d.close(); this.browserFind = true; toast("Press Ctrl+F again", "ok", 2500); };
    const askFind = byKey && !state.me.prefs?.find ? h("div.findask", h("span", "Do you want your browser's default find menu?"),
      btn("btn sm", null, "Yes", null, browsers),
      btn("btn sm", null, "Yes, and never show this again", null, () => { browsers(); return keep("browser"); }),
      btn("btn sm", null, "No", null, () => { askFind.remove(); words.focus(); return keep("filter"); })) : null;
    const d = dialog({ class: "wide filterdlg" }, h("h2", icon("filter"), " Filter"), words,
      h("table.kvtable.filtertable", h("tbody", rows.filter(([, el]) => el.children.length).map(([k, el]) => h("tr", h("td.soft", k), h("td", el))))),
      h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()),
        btn("btn solid icon", "check", null, "Apply", apply)), askFind);
    if (byKey) { words.focus(); words.select(); }
  }

  statsDialog() {
    const qs = this.qs, by = {};
    for (const q of qs) {
      const s = (by[q.subject] ||= { n: 0, blank: 0, subs: {} });
      s.n++;
      if (!hasContent(q)) { s.blank++; continue; }
      const k = q.subcategory || "–";
      s.subs[k] = (s.subs[k] || 0) + 1;
    }
    const order = [...SUBJECTS.filter((x) => by[x]), ...Object.keys(by).filter((x) => !SUBJECTS.includes(x)).sort()];
    const people = {};
    for (const q of qs) {
      if (!hasContent(q)) continue;
      if (q.author?.name) people[q.author.name] = (people[q.author.name] || 0) + 1;
    }
    const top = Object.entries(people).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3);
    const d = dialog(h("div.row", h("h2", { style: { margin: 0 } }, icon("chart-simple"), " ", this.p.name), h("span.grow"),
      btn("btn icon flat", "xmark", null, "Close", () => d.close())),
    h("table.grid.stats", h("tbody", order.map((subj) => {
      const s = by[subj];
      return [h("tr.subj", h("td", h("b", subj)), h("td.n", { title: `${s.n} questions` }, h("b", s.n)),
        h("td.n.soft", s.blank ? h("span", { title: `${s.blank} blank` }, icon("square", "regular"), " ", s.blank) : null)),
      // subcategories only where some are set (a category with none is one row)
      ...(Object.keys(s.subs).some((k) => k !== "–") ? Object.entries(s.subs).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) =>
        h("tr", h("td.indent.soft", k), h("td.n", n), h("td"))) : [])];
    }))),
    top.length ? h("div.row", icon("trophy"), top.map(([name, n], i) => h("span.pill.sm", { title: `${n} questions` }, h("b", `${i + 1}`), " ", name, " ", h("span.soft", n)))) : null,
    this.p.created_at ? h("div.row.soft", { title: "Created", style: { marginTop: "10px" } }, icon("calendar"), " ", ptTime(this.p.created_at)) : null);
  }

  /** A packet review's steps: while it runs (redrawn as it goes), or after it failed (with the error and its code). */
  reviewSteps(r) {
    const body = h("div");
    const show = () => {
      const cur = this.p.review?.id === r.id || r.status === "running" ? this.p.review || r : r;
      const failed = cur.status === "failed", res = failed ? cur.result || {} : {};
      clear(body, aiSteps((failed ? res.progress : cur.progress) || {}, failed),
        failed ? h("div.row", h("span.pill.bad", errText({ code: res.error })), res.ref ? h("span.pill.sm.ghost.mono", { title: "Error code" }, res.ref) : null) : null);
      if (cur.status === "done") { clearInterval(timer); d.close(); return; }   // finished: nothing more to watch
      if (cur.status !== "running") clearInterval(timer);
    };
    const timer = setInterval(() => { if (!d.open) clearInterval(timer); else show(); }, 1000);
    const d = dialog({ class: "progress" }, h("h2", icon("list-check")), body, h("div.actions", btn("btn solid icon", "check", null, "Close", () => d.close())));
    show();
  }

  /** The review's pending suggestions for this question, each with a before/after view, and the changes it made. */
  reviewPills(q) {
    const r = this.rv();
    if (!r || !this.advice) return null;
    const mine = r.result.suggestions.filter((x) => x.qid === q.id && x.status === "pending");
    const done = r.result.applied.filter((x) => x.qid === q.id);
    const flag = this.flagBox(q);
    if (!mine.length && !flag && !(done.length && this.walk)) return null;
    return h("div.col.suggestions", flag,
      mine.map((sg) => this.suggestionBox(sg)),
      // what it changed by itself: only while going through the suggestions (that walk is what takes these marks away)
      done.length && this.walk ? h("div.row", done.map((a) => h("button.pill.sm.tint", { type: "button", title: (a.reason || "").replace(/\.\s*$/, "") || null, onclick: (e) => this.appliedPop(e.currentTarget, q, a) },
        icon(this.undone(q, a) ? "rotate-left" : "bolt"), " ", a.kinds.map((k) => CAP_LABEL[k] || k).join(", ")))) : null);
  }

  undone(q, a) { return Object.keys(a.fields).every((k) => JSON.stringify(q[k]) === JSON.stringify(a.before[k])); }

  /** A change the review made by itself: what it changed, with Undo while its fields still hold what it wrote (an edit
   *  like any other, until saved); changed since, or already undone: the original question. */
  appliedPop(anchor, q, a) {
    const keys = Object.keys(a.fields), still = keys.every((k) => JSON.stringify(q[k]) === JSON.stringify(a.fields[k]));
    const orig = this.rv()?.result.originals?.[q.id];
    popover(anchor, h("div.col.appliedpop", still
      ? [keys.map((k) => h("div.diff", h("span.label", FIELD_LABEL[k] || k), this.diffPair(k, a.before[k], a.fields[k], a.before.kind || q.kind, q.kind))),
        this.editable && !q._locked ? h("div.row", h("span.grow"), btn("btn sm", "rotate-left", "Undo", null, () => {
          closePop(); this.noteChange(true);
          Object.assign(q, structuredClone(a.before));
          this.changed(true); this.drawCard();
        })) : null]
      : orig ? [h("span.label", "Original question"), h("div.preview", { html: previewHTML({ ...q, ...orig }) })] : h("span.soft", "–")));
  }

  /** What the review said it can't fix about a question (not ignored, and not emptied since): {level, reasons}. */
  flagOf(q) {
    const f = this.advice ? this.rv()?.result.flags?.[q.id] : null;
    return f && !f.ignored && hasContent(q) ? f : null;
  }

  flagBox(q) {
    const f = this.flagOf(q);
    if (!f) return null;
    const major = f.level === "major", last = this.qs[this.qs.length - 1] === q, heap = !!this.p.kind;
    return h("div.suggestion.flag" + (major ? ".major" : ".minor"),
      h("div.row", h("span.pill.sm." + (major ? "bad" : "warn"), icon(major ? "ban" : "hand"), " ", major ? "Major Issues" : "Minor Issues"), h("span.grow"),
        !this.editable || q._locked ? null : [
          last || heap ? null : btn("btn icon sm", "arrow-down", null, "Move to end", () => {
            this.noteChange(true);
            this.qs = [...this.qs.filter((x) => x !== q), q];
            this.changed(true); this.drawCard();
          }),
          btn("btn icon sm", "trash", null, "Delete question", () => { this.sel.clear(); this.cur = q.id; return this.deleteSelected(); }),
          btn("btn icon sm", "arrows-rotate", null, "Clear question", () => this.resetQuestion(q)),
          typeof this.p.review.id === "number" ? btn("btn icon sm", "xmark", null, "Ignore feedback", () => this.ignoreFlag(q)) : null]),
      f.reasons.map((t) => h("div", { html: renderText(t) })));
  }

  async ignoreFlag(q, ignore = true) {
    try {
      const r = await api.post(`/api/reviews/${this.p.review.id}/flags/${q.id}`, { ignore });
      this.p.review.result = r.result;
      q.check = (await api.get(`/api/packets/${this.p.id}`)).questions.find((x) => x.id === q.id)?.check || null;
      if (ignore) this.pushServerStep(() => this.ignoreFlag(q, false));
    } catch (e) { fail(e); }
    this.drawReview(); this.drawRail(); this.drawCard();
  }

  /** A field before and after, side by side: a small change word by word, a long rewrite whole, a list item by item (a
   *  multiple choice question's choices as W to Z). */
  diffPair(k, a, b, kindA, kindB) {
    const num = (i, kind) => (k === "options" ? (kind === "MC" ? `<b>${LETTERS[i]})</b> ` : `<b>${i + 1})</b> `) : "");
    const show = (v, kind) => {
      if (Array.isArray(v) && k === "parts") return h("div.col", v.map((p) => h("div", { html: `<b>${p.label})</b> ` + renderText(p.stem) + (p.answer ? ` → ${renderText(p.answer)}` : "") })));
      if (Array.isArray(v)) return h("div", v.length ? v.map((x, i) => h("div", { html: num(i, kind) + renderText(x) })) : "–");
      return h("div", { html: renderText(String(v ?? "")) || "–" });
    };
    if (typeof a === "string" && typeof b === "string") {
      const w = wordDiff(a, b, renderText);
      if (w) return [h("div.before.words", { html: w[0] }), h("div.after.words", { html: w[1] })];
    }
    if (Array.isArray(a) && Array.isArray(b) && k !== "parts") {
      const n = Math.max(a.length, b.length);
      const rows = [...Array(n).keys()].map((i) => {
        const x = a[i] == null ? null : String(a[i]), y = b[i] == null ? null : String(b[i]);
        if (x === y) return [renderText(x), renderText(y)];
        return (x != null && y != null && wordDiff(x, y, renderText)) || [x == null ? "" : `<del>${renderText(x)}</del>`, y == null ? "" : `<ins>${renderText(y)}</ins>`];
      });
      return [h("div.before.words", rows.map((r, i) => (a[i] == null ? null : h("div", { html: num(i, kindA) + r[0] })))),
        h("div.after.words", rows.map((r, i) => (b[i] == null ? null : h("div", { html: num(i, kindB) + r[1] }))))];
    }
    return [h("div.before", show(a, kindA)), h("div.after", show(b, kindB))];
  }

  /** One suggestion of the packet review, compared with the question as it is now: fields already changed to what it
   *  suggests are left out (and nothing shows when none is left).  Clicking a row leaves it out of Accept (only the
   *  rows still marked are applied). */
  suggestionBox(sg) {
    const q = this.qs.find((x) => x.id === sg.qid);
    const cur = (k) => (q ? q[k] : sg.before[k]);
    const same = (a, b) => JSON.stringify(a ?? "") === JSON.stringify(b ?? "");
    const keys = Object.keys(sg.fields).filter((k) => !same(cur(k), sg.fields[k]));
    if (!keys.length) return null;
    const key = [...sg.kinds].sort().join(",");
    const like = this.rv().result.suggestions.filter((x) => x.status === "pending" && [...x.kinds].sort().join(",") === key).length;
    const kindNow = q?.kind, kindNew = sg.fields.kind || kindNow;
    const row = (k, ...more) => h("div.diff" + (more.length ? ".rowpick" : ""), h("span.label", FIELD_LABEL[k] || k), ...this.diffPair(k, cur(k), sg.fields[k], kindNow, kindNew), ...more);
    // several rows: each can be accepted on its own (the others stay); ✓ at the top takes them all.  Choices and the
    // answer that goes with them are one row: both or neither
    const linked = ["kind", "options", "answer", "answer_text"].filter((k) => keys.includes(k));
    const bound = linked.includes("options") && linked.includes("answer") ? linked : [];
    const groups = [...(bound.length ? [bound] : []), ...keys.filter((k) => !bound.includes(k)).map((k) => [k])];
    const each = this.editable && groups.length > 1;
    const ok = (ks) => btn("btn icon sm rowok", "check", null, "Accept", () => this.decide(sg, true, ks, true));
    const rows = groups.map((g) => (g.length === 1 ? row(g[0], ...(each ? [ok(g)] : []))
      : h("div.diffs" + (each ? ".pick" : ""), h("div.col", g.map((k) => row(k))), each ? ok(g) : null)));
    // as text, for pasting anywhere: the reason, then each field's new value
    const asText = () => [sg.reason || "", ...keys.map((k) => `${(FIELD_LABEL[k] || k).toUpperCase()}: ${Array.isArray(sg.fields[k]) ? sg.fields[k].map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("; ") : sg.fields[k]}`)].filter(Boolean).join("\n");
    return h("div.suggestion",
      h("div.row", sg.kinds.map((k) => h("span.pill.sm.review", icon(CAP_ICON[k] || "lightbulb"), " ", CAP_LABEL[k] || k)), h("span.grow"),
        btn("btn icon flat sm", "copy", null, "Copy", () => copyText(asText())),
        this.editable && like > 1 ? btn("btn sm", "check-double", "Accept all like this", null, () => this.acceptLike(sg)) : null,
        this.editable ? btn("btn icon sm", "xmark", null, "Reject", () => this.decide(sg, false)) : null,
        this.editable ? btn("btn icon sm solid", "check", null, "Accept", () => this.decide(sg, true, keys)) : null),
      sg.reason ? h("div.soft", { html: renderText(sg.reason) }) : null,
      rows);
  }

  /** Accept (all its fields, or only `keys`) or reject a suggestion (anyone who can edit the packet); the changed
   *  question reloads from the server.  The values shown as current go along, so a change made meanwhile is caught. */
  async decide(it, accept, keys = null, keepRest = false) {
    const q = it.qid ? this.qs.find((x) => x.id === it.qid) : null;
    if ((q && this.isDirty(q)) || (!it.qid && accept && this.dirty())) { toast("Save first", "warn"); return; }
    if (accept && keys && !keys.length) { this.decide(it, false); return; }
    const rid = this.p.review.id;
    try {
      this.noteChange();
      const body = { accept };
      if (accept && q) { body.fields = keys || Object.keys(it.fields); body.seen = Object.fromEntries(body.fields.map((k) => [k, q[k]])); body.keep_rest = keepRest; }
      const r = await api.post(`/api/reviews/${this.p.review.id}/suggestions/${it.id}`, body);
      this.p.review.result = r.result;
      if (accept && it.qid) await this.refetch([it.qid]);
      else if (accept) { await this.load(); return; }
      if (q) this.undecideStep(rid, [it]);
    } catch (e) {
      if (e.code === "stale" && q) await this.refetch([q.id]);
      fail(e);
    }
    this.topbarRefresh(); this.drawReview(); this.drawRail(); this.drawCard();
    if (this.walk) this.nextPending(true);   // stays on this question while it has suggestions left
  }

  /** After suggestions were decided: Ctrl+Z takes it back on the server (the question and the suggestion as before). */
  undecideStep(rid, its) {
    this.lastState = this.undoState();   // what accepting changed isn't a step of its own
    const step = { server: async () => {
      if (its.some((it) => { const q = this.qs.find((x) => x.id === it.qid); return q && this.isDirty(q); })) { this.hist.push(step); toast("Save first", "warn"); return; }
      for (const it of [...its].reverse()) this.p.review.result = (await api.post(`/api/reviews/${rid}/suggestions/${it.id}/undo`)).result;
      await this.refetch(its.map((x) => x.qid));
      this.lastState = this.undoState();
      if (this.qs.some((x) => x.id === its[0].qid)) this.cur = its[0].qid;
      this.topbarRefresh(); this.drawReview(); this.drawRail(); this.drawCard();
    } };
    (this.hist ||= []).push(step);
    this.redo = [];
  }

  /** Accept every pending suggestion of the same kinds as this one (say, all the subcategory changes). */
  async acceptLike(sg) {
    const key = [...sg.kinds].sort().join(",");
    const like = this.rv().result.suggestions.filter((x) => x.status === "pending" && [...x.kinds].sort().join(",") === key);
    if (like.some((x) => { const q = this.qs.find((y) => y.id === x.qid); return q && this.isDirty(q); })) { toast("Save first", "warn"); return; }
    let res = null;
    const rid = this.p.review.id, took = [];
    this.noteChange();
    for (const it of like) {
      try { res = (await api.post(`/api/reviews/${rid}/suggestions/${it.id}`, { accept: true })).result; took.push(it); }
      catch (e) { if (e.code !== "stale" && e.code !== "gone") { fail(e); break; } }
    }
    if (res) this.p.review.result = res;
    await this.refetch(like.map((x) => x.qid));
    if (took.length) this.undecideStep(rid, took);
    this.topbarRefresh(); this.drawReview(); this.drawRail(); this.drawCard();
    if (this.walk) this.nextPending(true);
  }

  /** Replace some questions with their saved versions. */
  async refetch(ids) {
    const p = await api.get(`/api/packets/${this.p.id}`);
    for (const id of ids) {
      const fresh = p.questions.find((x) => x.id === id), i = this.qs.findIndex((x) => x.id === id);
      if (fresh && i >= 0) this.qs[i] = this.local(fresh);
    }
    this.p.review = p.review || this.p.review;
  }

  toggleWalk() {
    this.walk = !this.walk;
    this.topbarRefresh();
    if (this.walk) this.nextPending(true);
  }

  /** "Go through all AI suggestions": the next question with a pending suggestion. */
  nextPending(fromHere) {
    const ids = this.pendingIds();
    if (!ids.length) { this.walk = false; this.topbarRefresh(); return; }
    const order = this.qs.map((q) => q.id), at = order.indexOf(this.cur);
    const next = (fromHere && ids.includes(this.cur)) ? this.cur : ids.find((id) => order.indexOf(id) > at) || ids[0];
    this.pick(next);
    this.cardEl?.querySelector(".suggestions")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  /** The review's choices (Off, Suggest or Apply for each kind of change), then start it. */
  reviewDialog() {
    const st = reviewSettings();
    const ctl = reviewControls(st);
    const d = dialog({ class: "wide" },
      h("div.row", h("h2", { style: { margin: 0 } }, icon("list-check")), h("span.grow"), ctl.all),
      ctl,
      h("div.actions",
        btn("btn icon", "robot", null, "AI prompt", async () => {
          try { await copyText((await api.post("/api/prompt", { kind: "review", packet_id: this.p.id, settings: ctl.value() })).text); } catch (e) { fail(e); }
        }),
        h("span.grow"),
        btn("btn icon", "xmark", null, "Cancel", () => d.close()),
        btn("btn solid", "list-check", state.me.reviews_left != null ? String(state.me.reviews_left) : null, "Packet review", async () => {
          ctl.remember();
          try {
            await api.post(`/api/packets/${this.p.id}/review`, { settings: ctl.value() });
            d.close();
            this.p.review = { status: "running" };
            if (state.me.reviews_left) state.me.reviews_left--;
            this.draw();
            this.pollReview();
          } catch (e) { fail(e); }
        })));
    return d;
  }

  pollReview() {
    clearTimeout(this.reviewTimer);
    this.reviewTimer = setTimeout(async () => {
      if (!document.body.contains(this.panel) || location.hash.indexOf(`/p/${this.p.id}`) < 0) return;
      try {
        const p = await api.get(`/api/packets/${this.p.id}`);
        if (p.review?.status === "running") { this.p.review = p.review; this.drawReview(); this.pollReview(); return; }
        // the review may have changed questions: take the saved versions of every question without local edits
        this.p.review = p.review;
        if (p.review?.status === "done" && (p.review.result?.suggestions || []).some((x) => x.status === "pending")) this.walk = true;   // go through what it found (and what it changed) right away
        Object.assign(this.p, { difficulty: p.difficulty });
        const dirty = new Set(this.qs.filter((q) => this.isDirty(q)).map((q) => q.id));
        const keep = this.qs.filter((q) => dirty.has(q.id));
        this.qs = p.questions.map((q) => keep.find((k) => k.id === q.id) || this.local(q));
        this.loadedOrder = p.questions.map((q) => q.id).join(",");
        if (!this.qs.some((q) => q.id === this.cur)) this.cur = this.qs[0]?.id || null;
        this.draw();
      } catch { this.pollReview(); }
    }, 4000);
  }

  /** Sort the packet into a subject sequence (no AI): toss-up and bonus pairs, optionally filling gaps with blanks. */
  /** Sort the packet into a subject sequence (no AI), with a preview of the result before anything changes.
   *  Options: sequence or random subjects, shuffling within each subject (questions leave their old pairs and places),
   *  filling gaps with blanks, deleting blanks, and a number of pairs to reach with blank pairs.  The random parts are
   *  drawn here, so the preview is exactly what Sort applies; the dice draws again.
   *  `incoming`/`onApply`: the merge window uses the same choices for a packet with an offline packet's questions in it. */
  sortDialog({ list = null, onApply = null } = {}) {
    const saved = JSON.parse(localStorage.getItem("share.sort") || "null") || {};
    const old = saved.fill;   // one "Fill gaps with blanks" before December 2026: now two switches, both on by default
    const s = { seq: saved.seq || [...SUBJECTS], random: !!saved.random, complete: saved.complete ?? old ?? true, gaps: saved.gaps ?? old ?? true,
      drop: !!saved.drop, shuffle: !!saved.shuffle, keepPairs: !!saved.keepPairs, scatter: !!saved.scatter, pairs: "" };
    const source = list || this.qs;
    const blank = (type, subject) => { const q = emptyQuestion(type, subject); q._orig = null; q._checked = null; q.contributors = []; return q; };
    let result = [];
    const compute = () => {
      let qs = sortQuestions([...source], { ...s, scatter: s.scatter && s.gaps }, blank);
      // the floor for the number of pairs: what these choices make before any blank pairs are added to reach it
      const nominal = qs.filter((q) => q.type === "TOSS-UP").length;
      // up to the number of pairs asked for: blank pairs that carry on the sequence (in random places when random)
      const want = Math.min(200, Number(s.pairs) || 0);
      let have = qs.filter((q) => q.type === "TOSS-UP").length;
      while (have < want) {
        const subj = s.seq[have % s.seq.length] || SUBJECTS[0];
        const pair = [blank("TOSS-UP", subj), blank("BONUS", subj)];
        if (s.random) { const at = Math.floor(Math.random() * (qs.length / 2 + 1)) * 2; qs.splice(Math.min(at, qs.length), 0, ...pair); } else qs.push(...pair);
        have++;
      }
      pairsBox.classList.toggle("bad", !!want && want < nominal);   // fewer than the sort makes anyway
      result = qs;
      drawPreview();
    };
    const preview = h("ol.preview");
    const summary = h("div.row");
    const blanks = (qs) => { const by = {}; for (const q of qs) { const b = (by[q.subject] ||= { n: 0, blank: 0 }); b.n++; if (!hasContent(q)) b.blank++; } return by; };
    const before = blanks(source);
    const drawPreview = () => {
      const nums = numbers(result);
      clear(preview, result.map((q, i) => h("li" + (q.type === "BONUS" ? ".bonus" : ""),
        h("span.pill.sm." + (q.type === "TOSS-UP" ? "tu" : "b"), { title: q.subject }, q.type === "TOSS-UP" ? "TU" : q.kind === "VISUAL" ? "VB" : "B"),
        h("span.num", nums[i]),
        h("span.subj.soft", SHORT[q.subject] || q.subject),
        hasContent(q) ? h("span.snip", q.stem.replace(/\$([A-Za-z])\$/g, "$1").replace(/\$[^$]*\$/g, "…")) : h("span.snip.empty"))));
      // per subject: how many questions, how many blank, and how many blanks this sort makes (+) or removes (−)
      const by = blanks(result);
      clear(summary, Object.entries(by).map(([subj, b]) => {
        const d = b.blank - (before[subj]?.blank || 0);
        return h("span.pill.sm", { title: `${b.n} questions` }, SHORT[subj] || subj, " ", h("b", b.n),
          b.blank ? h("span.soft", { title: `${b.blank} blank` }, " ", icon("square", "regular"), " ", b.blank) : null,
          d ? h("span" + (d > 0 ? ".up" : ".down"), { title: d > 0 ? `Created ${d} blank${d > 1 ? "s" : ""}` : `Removed ${-d} blank${d < -1 ? "s" : ""}` }, ` (${d > 0 ? "+" : "−"}${Math.abs(d)})`) : null);
      }));
    };
    const strip = subjectStrip(s.seq, (v) => { s.seq = v; compute(); });
    const dice = btn("btn icon sm", "dice", null, "Shuffle again", () => compute());
    const showDice = () => { dice.hidden = !(s.random || s.shuffle); keep.hidden = !s.shuffle; };
    const keep = toggle(null, "link", s.keepPairs, (v) => { s.keepPairs = v; compute(); }, "Keep pairs");
    // with gaps filled: each subject's questions spread over the rounds instead of all first
    const scatter = toggle(null, "table-cells", s.scatter, (v) => { s.scatter = v; compute(); }, "Scatter");
    scatter.hidden = !s.gaps;
    const pairsBox = h("input.box.mono", { type: "number", min: 0, value: s.pairs, style: { width: "6em" }, oninput: (e) => { s.pairs = e.target.value; compute(); } });
    const d = dialog({ class: "roomy" }, h("h2", icon("arrow-down-wide-short")),
      h("div.col",
        h("div.row", seg([{ value: false, icon: "arrow-right-long", title: "Sequence" }, { value: true, icon: "shuffle", title: "Random" }], s.random,
          (v) => { s.random = v; showDice(); compute(); }, "sm"),
        toggle(null, "dice", s.shuffle, (v) => { s.shuffle = v; showDice(); compute(); }, "Shuffle"), keep, dice),
        strip,
        h("div.row", toggle(null, "puzzle-piece", s.complete, (v) => { s.complete = v; compute(); }, "Complete pairs with blank questions"),
          toggle(null, "square-plus", s.gaps, (v) => { s.gaps = v; scatter.hidden = !v; compute(); }, "Fill gaps with blank pairs"),
          scatter,
          toggle(null, "eraser", s.drop, (v) => { s.drop = v; compute(); }, "Delete blank questions")),
        h("label.row", pairsBox, h("span.soft", "Pairs")),
        summary, preview),
      h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()),
        btn("btn solid icon", "check", null, "Sort", async (e) => {
          if (pairsBox.classList.contains("bad")) { shake(e.currentTarget, pairsBox); return; }
          localStorage.setItem("share.sort", JSON.stringify({ ...s, pairs: "" }));
          d.close();
          if (onApply) { onApply(result); return; }
          // saved at once: blanks it removed are deleted on the server too (else they come back on reload),
          // and the new order and new blanks are saved
          const gone = this.qs.filter((q) => q.version != null && !result.includes(q)).map((q) => q.id);
          this.qs = result;
          if (!this.qs.some((q) => q.id === this.cur)) this.cur = this.qs[0]?.id || null;
          this.drawRail(); this.drawCard(); this.status();
          try {
            if (gone.length) {
              await api.post("/api/questions/delete", { ids: gone });
              this.loadedOrder = this.loadedOrder.split(",").filter((x) => !gone.includes(x)).join(",");
            }
          } catch (er) { fail(er); return; }
          await this.save();
        })));
    showDice();
    compute();
  }

  topbarRefresh() { const t = this.panel.querySelector(".topbar"); if (t) t.replaceWith(this.topbar()); this.status(); }

  // ------------------------------------------------------------------ captain dialogs
  async tagsPop(anchor) {
    const { tags } = await api.get("/api/tags");
    const cur = [...this.p.tags];
    const save = async () => { try { await api.put(`/api/packets/${this.p.id}/tags`, { tags: cur }); this.p.tags = [...cur]; this.topbarRefresh(); } catch (e) { fail(e); } };
    const ed = tagEditor(cur, () => tags, { onAdd: save, onRemove: save });
    popover(anchor, ed);
    setTimeout(() => ed.focus(), 0);
  }

  /** Schools and people as pills with a remove button, plus a picker to add more.  `onPill(entry, school)`, if
   *  given, makes the pills of other schools clickable (the share window transfers ownership that way). */
  async entryPicker(entries, onChange, onPill = null, ownOnly = false) {
    const dir = await directory();
    const list = h("div.row");
    const name = (e) => e.name || (e.group_id ? (dir.groups || []).find((g) => g.id === e.group_id)?.name : e.school_id ? dir.schools.find((s) => s.id === e.school_id)?.name : dir.people.find((p) => p.id === e.person_id)?.username) || "?";
    const schoolOf = (e) => e.school_id || dir.people.find((p) => p.id === e.person_id)?.school_id || null;
    const draw = () => clear(list, entries.map((e, i) => {
      const sid = schoolOf(e), click = onPill && sid && sid !== this.p.school_id && e.saved;
      return h((click ? "button" : "span") + ".pill.sm.entry" + (e.school_id ? ".b" : "") + (click ? ".click" : ""),
        { type: click ? "button" : undefined, title: click ? "Transfer ownership" : null, onclick: click ? () => onPill(e, sid) : null },
        icon(e.group_id ? "users" : e.school_id ? "school" : "user"), name(e),
        h("span.x", { role: "button", tabindex: 0, title: "Remove", onclick: (ev) => { ev.stopPropagation(); entries.splice(i, 1); draw(); onChange(); } }, icon("xmark")));
    }));
    const mine = state.me.person?.school_id;
    const has = (e) => entries.some((x) => (e.school_id && x.school_id === e.school_id) || (e.person_id && x.person_id === e.person_id) || (e.group_id && x.group_id === e.group_id));
    const by = (k) => (a, b) => String(a[k]).localeCompare(String(b[k]));
    const block = (s, own) => {
      const groups = (dir.groups || []).filter((g) => g.school_id === s.id && (own || g.kind === "captains")).sort(by("name"));
      const ppl = dir.people.filter((p) => p.school_id === s.id).sort(by("username"));
      return [{ key: "s" + s.id, label: s.name, icon: "school", e: { school_id: s.id, name: s.name } },
        ...groups.map((g) => ({ key: "g" + g.id, label: `${g.name} (${s.name})`, icon: g.kind === "captains" ? "star" : "users", e: { group_id: g.id, name: `${g.name} (${s.name})` } })),
        ...ppl.filter((p) => p.role === "captain").map((p) => ({ key: "p" + p.id, label: p.username, icon: "star", e: { person_id: p.id, name: p.username } })),
        ...ppl.filter((p) => p.role !== "captain").map((p) => ({ key: "p" + p.id, label: p.username, icon: "user", e: { person_id: p.id, name: p.username } }))];
    };
    const opts = () => (ownOnly ? dir.schools.filter((s) => s.id === mine).flatMap((s) => block(s, true)).filter((o) => !has(o.e)) : null) || [
      ...dir.schools.filter((s) => s.id === mine).flatMap((s) => block(s, true)),
      ...[...dir.schools].filter((s) => s.id !== mine).sort(by("name")).flatMap((s) => block(s, false)),
      ...dir.people.filter((p) => !p.school_id).sort(by("username")).map((p) => ({ key: "p" + p.id, label: p.username, icon: "user", e: { person_id: p.id, name: p.username } })),
    ].filter((o) => !has(o.e));
    draw();
    return h("div.col", list, picker("+", opts, (o) => { entries.push(o.e); draw(); onChange(); }));
  }

  async shareDialog() {
    const entries = (this.p.editors || []).map((e) => ({ ...e, saved: true }));
    const before = JSON.stringify(entries.map(({ school_id, person_id }) => [school_id, person_id]));
    const err = h("span.pill.bad", { hidden: true });
    const unsaved = h("span.pill.warn.sm", { hidden: true }, "Unsaved changes");
    const changed = () => JSON.stringify(entries.map(({ school_id, person_id }) => [school_id, person_id])) !== before;
    // a school on the list (or a captain of one) can be given the packet: its captains then manage it
    const transfer = async (e, sid) => {
      const dir = await directory();
      const school = dir.schools.find((x) => x.id === sid)?.name || "?";
      if (!(await confirm(`Transfer ${this.p.name} to ${school}?`, null, "purple"))) return;
      try { await api.post(`/api/packets/${this.p.id}/transfer`, { school_id: sid }); d.close(); await this.load(); }
      catch (er) { fail(er); }
    };
    const box = await this.entryPicker(entries, () => { err.hidden = true; unsaved.hidden = !changed(); }, this.p.can_manage && !this.p.published_at ? transfer : null);
    const save = btn("btn solid icon", "check", null, "Save", async () => {
      try { await api.put(`/api/packets/${this.p.id}/access`, { entries: entries.map(({ saved, ...e }) => e) }); d.close(); await this.load(); }
      catch (e) { err.hidden = false; err.textContent = errText(e); }
    });
    const d = dialog(h("h2", icon("user-group")), box,
      h("div.actions", err, unsaved, h("span.grow"), btn("btn icon", "xmark", null, "Cancel", () => d.close()), save));
    // unsaved changes: the first Escape or click outside shakes Save instead of closing (× always closes)
    let warned = false;
    d.guard = () => { if (!changed() || warned) return false; warned = true; unsaved.hidden = false; shake(save); return true; };
  }

  /** Publishing: the audience, the PDF it is published with (the Published tab's Download and the web version use it; it
   *  starts from the packet's tag preset or the school's), and Download? (on: the PDF downloads once it is made). */
  /** An official packet that can't be published yet: only what's wrong, each a link to its question ("TU1 BIO → ?"). */
  async officialBlockers() {
    let probs = [];
    try { probs = (await api.get(`/api/packets/${this.p.id}/official/problems`)).problems; } catch (e) { fail(e); return true; }
    if (!probs.length) return false;
    const tag = (x) => `${x.type === "BONUS" ? "B" : "TU"}${x.n} ${UPPER_SHORT[x.subject] || (x.subject || "").toUpperCase()}`;
    const text = (x) => !x.order ? `${tag(x)} · ${x.text}`
      : x.type === "TOSS-UP" ? `${tag(x)} → ${x.pair ? tag(x.pair) : "?"}` : `${x.pair ? tag(x.pair) : "?"} → ${tag(x)}`;
    const d = dialog(h("h2", "Cannot publish because of:"),
      h("div.row.wrap", probs.map((x) => h("button.pill.sm.bad", { type: "button", onclick: () => { d.close(); if (x.id) this.pick(x.id); } }, text(x)))),
      h("div.actions", btn("btn icon", "xmark", null, "Close", () => d.close())));
    return true;
  }

  async publishDialog() {
    if (this.p.official && !this.p.published_at && (this.dirty() ? (toast("Save first", "warn"), true) : await this.officialBlockers())) return;
    let audience = this.p.audience || "everyone";
    const entries = (this.p.viewers || []).map((e) => ({ ...e }));
    const box = await this.entryPicker(entries, () => {});
    box.hidden = audience !== "chosen";
    const problems = h("div.col");
    const { DEFAULTS, packetPreset, presetRow, presetSettings, presets, settingsControls } = await import("./settings.js");
    const P = await presets();
    const start = packetPreset(this.p.tags, P);
    let pdf = this.p.pdf_settings ? { ...DEFAULTS, ...this.p.pdf_settings } : presetSettings(start, P);
    const pdfBox = h("div.pubpdf");
    const drawPdf = () => clear(pdfBox, settingsControls(pdf, (k, v) => (pdf[k] = v)),
      presetRow(P, { tags: this.p.tags || [], start, get: () => ({ ...pdf }), put: (st) => { pdf = { ...st }; drawPdf(); } }));
    drawPdf();
    const dl = h("input", { type: "checkbox", checked: !this.p.published_at });
    let pub;
    const off = !!this.p.official;
    if (off) { audience = "captains"; box.hidden = true; }
    const d = dialog({ class: "wide" }, h("h2", icon("bullhorn")),
      // an official packet always goes to every school's captains
      off ? h("div.row", h("span.pill.official", icon("award"), this.p.official_number ? `#${this.p.official_number}` : ""), h("span.pill", { title: "Publishing to captains only" }, icon("star"), "Captains"))
        : seg([{ value: "everyone", icon: "globe", label: "Everyone" }, { value: "captains", icon: "star", label: "Captains" },
          { value: "chosen", icon: "user-check", label: "Chosen" }], audience, (v) => { audience = v; box.hidden = v !== "chosen"; }, "wraps"),
      h("div", { style: { marginTop: "10px" } }, box),
      this.p.published_at ? null : problems,
      pdfBox,
      h("div.actions",
        // a published packet is unpublished from here (it then becomes editable again)
        this.p.published_at ? btn("btn icon", "lock-open", null, "Unpublish", async () => { d.close(); await this.unpublish(); }) : null,
        h("span.grow"),
        h("label.row.check", dl, "Download?"),
        btn("btn icon", "xmark", null, "Cancel", () => d.close()),
        pub = btn("btn solid", "bullhorn", null, "Publish", async () => {
          if (!this.p.published_at && this.dirty() && !(await confirm("Discard changes?"))) return;
          try {
            try { await api.put(`/api/packets/${this.p.id}/publish`, { audience, viewers: entries, pdf_settings: pdf, wait: dl.checked }); }
            catch (er) {
              if (er.code !== "official_problems") throw er;
              // what keeps an official packet back: each problem with its question (a click opens it)
              const list = er.detail?.problems || [];
              clear(problems, h("div.row.wrap.offprobs", list.map((x) => h("button.pill.sm.bad", { type: "button", onclick: () => { d.close(); if (x.id) this.pick(x.id); } },
                x.id ? `${x.type === "BONUS" ? "B" : "TU"}${x.n}: ` : "", x.text))));
              shake(pub);
              return;
            }
            d.close(); this.qs.forEach((q) => (q._orig = canon(q)));
            await this.load();
            if (dl.checked) { const { blob, name } = await fetchFile("/api/export", { packet_ids: [this.p.id], format: "pdf" }); download(blob, name); }
          }
          catch (e) { fail(e); }
        }, { hidden: !this.p.published_at })));
    if (!this.p.published_at) { await (await import("./exportdlg.js")).fillProblems(problems, [this.p]); pub.hidden = false; }
  }

  /** Release: people of your own school (all of it, its groups, or some people) may read this packet too. */
  async releaseDialog() {
    const entries = (this.p.released || []).map((e) => ({ ...e }));
    const box = await this.entryPicker(entries, () => {}, null, true);
    const d = dialog(h("h2", icon("share-from-square")), box,
      h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()),
        btn("btn solid icon", "check", null, "Release", async () => {
          try { await api.put(`/api/packets/${this.p.id}/release`, { entries }); this.p.released = entries; d.close(); this.topbarRefresh(); toast("Saved", "ok", 1200); }
          catch (e) { fail(e); }
        })));
  }

  async unpublish() {
    if (!(await confirm("Unpublish to allow editing?"))) return;
    try { await api.post(`/api/packets/${this.p.id}/unpublish`); await this.load(); } catch (e) { fail(e); }
  }

  /** The new-packet window, set to this packet: same layout, difficulty and tags (several copies at once are fine). */
  async template() {
    (await import("./packets.js")).createDialog({ from: this.p });
  }

  async deletePacket() {
    const hasAny = this.qs.some((q) => q.version != null && hasContent(q));
    const fmt = (f, ic, lab, title) => btn("btn sm", ic, lab, title, async () => (await import("./exportdlg.js")).exportDialog([this.p], this.dirty(), { format: f }));
    const extra = hasAny ? h("div.col.exportfirst", h("span.soft", "Export first?"), h("div.row",
      fmt("pdf", "file-pdf", "PDF", "PDF"), fmt("zip", "file-zipper", "ZIP", "ZIP (Overleaf)"), fmt("csv", "file-csv", "CSV", "CSV"),
      fmt("plaintex", "file-lines", "TeX", "Plain TeX"), fmt("md", "paragraph", "MD", "Markdown"), fmt("json", "code", "JSON", "JSON"))) : null;
    if (!(await confirm([icon("trash"), " ", this.p.name], extra, "purple"))) return;
    try { await api.del(`/api/packets/${this.p.id}`); this.qs = []; this.loadedOrder = ""; location.hash = "#/packets"; } catch (e) { fail(e); }
  }

  async exportPacket(format) {
    try { const { blob, name } = await fetchFile("/api/export", { packet_ids: [this.p.id], format }); download(blob, name); } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ keys
  onKey(e) {
    if (!document.body.contains(this.panel)) return;
    const typing = e.target.closest?.("input, textarea, select, [contenteditable]");
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && ["f", "g"].includes(e.key.toLowerCase()) && !this.demo) {
      // Ctrl+F (or G): the filter, which searches the whole packet; pressed again there, or if so chosen, the browser's own
      const open = [...document.querySelectorAll("dialog[open]")].pop();
      if (open?.classList.contains("filterdlg")) { open.close(); return; }
      if (open || state.me.prefs?.find === "browser" || this.browserFind) { this.browserFind = false; return; }
      e.preventDefault(); this.filterDialog(true);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); this.save(); }
    // Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z): this page's own history of the packet (not inside a window)
    else if ((e.ctrlKey || e.metaKey) && ["z", "y"].includes(e.key.toLowerCase()) && !document.querySelector("dialog[open]") && this.editable) {
      e.preventDefault();
      if (e.key.toLowerCase() === "y" || e.shiftKey) this.redoStep(); else this.undoStep();
    }
    else if (e.key === "Escape" && this.sel.size && !typing && !document.querySelector("dialog[open]")) {
      e.preventDefault(); this.sel.clear(); this.drawRail();
    }
    // Delete removes the selected questions (after asking), when not typing
    else if (e.key === "Delete" && !typing && !document.querySelector("dialog[open]") && this.editable) {
      e.preventDefault(); this.deleteSelected();
    }
    else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const i = this.qs.findIndex((q) => q.id === this.cur) + (e.key === "ArrowUp" ? -1 : 1);
      if (this.qs[i]) this.pick(this.qs[i].id);
    } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); const q = this.q(); if (q) this.startCheck(q); }
  }
}

const fmtUS = (iso) => { const [y, m, d] = iso.split("-"); return `${+m}/${+d}/${y}`; };
const checkState = (q) => (!q.check || q.check.stale ? "none" : { Verified: "verified", "Minor Issues": "minor", "Major Issues": "major" }[q.check.verdict] || "none");
/** Whether a question passes the rail's filter (each kind of choice: any of those chosen; words: all of them). */
function matchFilter(q, F) {
  const has = (k, v) => !F[k]?.length || F[k].includes(v);
  if (!has("subjects", q.subject) || !has("subcats", q.subcategory || "") || !has("types", q.type) || !has("kinds", q.kind)) return false;
  if (!has("authors", q.author?.name) || !has("checks", checkState(q)) || !has("filled", hasContent(q) ? "yes" : "no")) return false;
  if (F.contribs?.length && !(q.contributors || []).some((c) => F.contribs.includes(c.name))) return false;
  if (F.text) {
    const body = [q.stem, ...(q.options || []), q.answer, q.answer_text, ...(q.accept || []), ...(q.reject || []), q.notes,
      ...(q.parts || []).flatMap((p) => [p.stem, ...(p.options || []), p.answer])].join(" ").toLowerCase();
    if (!F.text.toLowerCase().split(/\s+/).every((w) => body.includes(w))) return false;
  }
  return true;
}
const filterSummary = (F) => String([F.text ? 1 : 0, ...Object.values(F).map((v) => (Array.isArray(v) ? v.length : 0))].reduce((a, b) => a + b, 0));

/** The first text that differs between two states of a question (FIELDS_UNDO values): its path, and the range of what
 *  came back (selected) or, if text went away, the place it was (the cursor). */
function textChange(a, b) {
  const walk = (x, y, path) => {
    if (typeof x === "string" || typeof y === "string") {
      const s1 = typeof x === "string" ? x : "", s2 = typeof y === "string" ? y : "";
      if (s1 === s2) return null;
      let p = 0;
      while (p < s1.length && p < s2.length && s1[p] === s2[p]) p++;
      let e = 0;
      while (e < s1.length - p && e < s2.length - p && s1[s1.length - 1 - e] === s2[s2.length - 1 - e]) e++;
      return { path, from: p, to: s2.length - e };
    }
    if (Array.isArray(y) || (y && typeof y === "object")) {
      for (const k of Object.keys(y)) {
        const r = walk(x?.[k], y[k], [...path, Array.isArray(y) ? Number(k) : k]);
        if (r) return r;
      }
    }
    return null;
  };
  for (let i = 0; i < FIELDS_UNDO.length; i++) {
    const r = walk(a[i], b[i], [FIELDS_UNDO[i]]);
    if (r) return r;
  }
  return {};
}

const FIELDS_UNDO = ["type", "subject", "subcategory", "kind", "stem", "options", "answer", "answer_text", "accept", "reject", "notes", "image", "parts", "dismissed"];

function remap(answer, fn, order, n) {
  if (answer === "ALL" || answer === "NONE" || !answer) {
    if (answer === "ALL" && order === false) return n ? "ALL" : "NONE";
    return answer;
  }
  const ks = answer.split("").map(Number).map(fn).filter((k) => k);
  if (!order) return ks.length === 0 ? "NONE" : ks.length === n ? "ALL" : [...new Set(ks)].sort((a, b) => a - b).join("");
  return ks.join("");
}

function partText(p) {
  return [`${p.label}) ${p.stem}`, ...p.options.map((o, i) => `  ${p.kind === "MC" ? LETTERS[i] : i + 1}) ${o}`), p.answer ? `  → ${p.answer}` : ""].filter(Boolean).join("\n");
}

function ring(left) {
  const r = 7, c = 2 * Math.PI * r;
  const svg = `<svg class="ring" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="${r}" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="3"/>` +
    `<circle cx="9" cy="9" r="${r}" fill="none" stroke="#fff" stroke-width="3" stroke-dasharray="${(c * left).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 9 9)"/></svg>`;
  return h("span", { html: svg, title: "Budget" });
}


/** How long ago, as short as possible ("now", "5m", "3h", "2d", "6w", "1y"), for the Deleted packet's list. */
function ago(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso)) / 1000);
  return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : s < 86400 * 14 ? `${Math.floor(s / 86400)}d`
    : s < 86400 * 365 ? `${Math.floor(s / 604800)}w` : `${Math.floor(s / 31536000)}y`;
}

/** "12/18" (Pacific time). */
function shortDate(iso) {
  return new Date(iso).toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "America/Los_Angeles" });
}

/** A request's time as the site writes times: "12/18/26 10:04 PM PT". */
export function ptTime(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleString("en-US", { month: "numeric", day: "numeric", year: "2-digit", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }).replace(",", "") + " PT";
}

function publishedOn(p) {
  const d = new Date(p.first_published_at || p.published_at);
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" });
}

/** Not finished yet: no question text, or no complete answer (shown red in the rail). */
export function unfinished(q) {
  const done = (x) => {
    if (!x.stem.trim()) return false;
    if (x.kind === "SA") return !!x.answer.trim();
    if (x.kind === "MC") return LETTERS.includes(x.answer) && x.options.every((o) => o.trim());
    if (x.kind === "IDENTIFY") return x.options.length >= 2 && x.options.every((o) => o.trim()) && !!x.answer;
    if (x.kind === "ORDER") return x.options.length >= 2 && x.options.every((o) => o.trim()) && new Set(x.answer.split("")).size === x.options.length;
    return true;
  };
  if (q.kind === "VISUAL") { const ps = singlePart(q) ? [singlePart(q)] : q.parts; return !q.image || !q.stem.trim() || !ps.length || !ps.every(done); }
  return !done(q);
}

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// one drag group per question (or part), so chips move between its ACCEPT and REJECT only (kept off the object itself)
const chipGroups = new WeakMap();
const chipGroup = (x) => { if (!chipGroups.has(x)) chipGroups.set(x, newId()); return chipGroups.get(x); };

/** A subject as one letter for the rail: B, C, E, P, M, N (Energy); another subject's first letter in lowercase. */
export function catLetter(subject) {
  const six = { Biology: "B", Chemistry: "C", "Earth and Space": "E", Physics: "P", Mathematics: "M", Energy: "N" };
  return six[subject] || (subject || "").trim().charAt(0).toLowerCase();
}

/** Word-level diff of two texts as [before html, after html] with the changed words marked, or null when most of the
 *  text changed (then the whole old and new texts read better), unless text was only added or only taken out.  Math
 *  ($...$) counts as one word and punctuation stands alone ("Io?" -> "Io (read: eye-oh)?" adds just the guide); a run of
 *  words is typeset together by `render` (renderText). */
export function wordDiff(a, b, render = esc) {
  const split = (t) => t.match(/\\.|\$(?:\\.|[^$\\])*\$|\s+|[\p{L}\p{N}\p{M}]+(?:['\u2019]\p{L}+)*|[^]/gu) || [];
  const isWord = (t) => /[\p{L}\p{N}$]/u.test(t);
  const A = split(a), B = split(b);
  const n = A.length, m = B.length;
  if (n * m > 1000000) return null;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0, j = 0, same = 0, gone = 0, added = 0;
  const x = [], y = [];
  const put = (list, t, tag) => { const last = list[list.length - 1]; if (last && last[1] === tag) last[0] += t; else list.push([t, tag]); };
  const del = (t) => { put(x, t, "del"); if (t.trim()) gone++; }, ins = (t) => { put(y, t, "ins"); if (t.trim()) added++; };
  while (i < n && j < m) {
    if (A[i] === B[j]) { put(x, A[i], ""); put(y, B[j], ""); if (isWord(A[i])) same++; i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) del(A[i++]);
    else ins(B[j++]);
  }
  while (i < n) del(A[i++]);
  while (j < m) ins(B[j++]);
  const words = Math.max(A.filter(isWord).length, B.filter(isWord).length);
  if (!same || ((gone && added) && same / words < 0.5)) return null;
  const html = (list) => list.map(([t, tag]) => {
    if (!tag || !t.trim()) return render(t);
    const [, lead, mid, tail] = t.match(/^(\s*)([^]*?)(\s*)$/);
    return `${esc(lead)}<${tag}>${render(mid)}</${tag}>${esc(tail)}`;
  }).join("");
  return [html(x), html(y)];
}
