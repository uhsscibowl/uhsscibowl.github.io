// The packet editor (spec §5): top bar, question rail, question card, saving and the AI check.
import { api, fetchFile, imageBlob, imageURL, stream } from "./api.js";
import { directory, setLeaveGuard, state } from "./app.js";
import { ask, btn, clear, closePop, confirm, copyText, debounce, dialog, download, errText, fail, h, icon, picker, placePop, popover, seg, shake, sortable, toast, toggle } from "./dom.js";
import { uploadImage } from "./images.js";
import {
  CHECK_FIELDS, LETTERS, SHORT, SUBJECTS, canon, composeAnswer, convertText, emptyPart, emptyQuestion, get, hasContent, label, lint,
  numbers, previewHTML, railWarnings, readPartial, renderText, set,
} from "./text.js";

const DIFFS = ["RR", "Early DE", "Mid DE", "Late DE"];
const VERDICT = { Verified: ["verified", "✓", "ok"], "Minor Issues": ["minor", "!", "warn"], "Major Issues": ["major", "!!", "bad"] };
const KIND_OPTS = [
  { value: "SA", label: "SA", title: "Short Answer" }, { value: "MC", label: "MC", title: "Multiple Choice" },
  { value: "IDENTIFY", icon: "list-check", label: "Identify", title: "Identify" }, { value: "ORDER", icon: "arrow-down-1-9", label: "Order", title: "Order" },
];

export async function editorScreen(panel, args) {
  const pid = Number(args[0]);
  const ed = new Editor(panel, pid, args[1] === "q" ? args[2] : null);
  await ed.load();
}

export class Editor {
  constructor(panel, pid, focusId) {
    this.panel = panel; this.pid = pid; this.focusId = focusId;
    this.sel = new Set(); this.cur = null; this.preview = false; this.dismissed = new Set(); this.removedFlag = new Set();
    this.force = new Set(); this.streams = {};
    this.onKey = this.onKey.bind(this);
    this.beforeUnload = (e) => { if (this.dirty()) { e.preventDefault(); e.returnValue = ""; } };
  }

  // ------------------------------------------------------------------ loading & state
  async load() {
    const p = await api.get(`/api/packets/${this.pid}`);
    this.p = p;
    this.qs = p.questions.map((q) => this.local(q));
    this.loadedOrder = this.qs.map((q) => q.id).join(",");
    this.cur = this.qs.find((q) => q.id === this.focusId)?.id || this.cur || this.qs[0]?.id || null;
    if (!this.mounted) {
      this.mounted = true;
      document.addEventListener("keydown", this.onKey);
      window.addEventListener("beforeunload", this.beforeUnload);
      setLeaveGuard(async () => {
        if (this.dirty() && !(await confirm("Discard changes?"))) return false;
        document.removeEventListener("keydown", this.onKey);
        window.removeEventListener("beforeunload", this.beforeUnload);
        Object.values(this.streams).forEach((a) => a.abort());
        return true;
      });
    }
    this.draw();
    this.qs.filter((q) => q.checking).forEach((q) => this.watchCheck(q, "GET"));
    if (p.review?.status === "running") this.pollReview();
  }

  local(q) {
    const x = structuredClone(q);
    x._orig = canon(x);
    x._checked = x.check && !x.check.stale ? canon(x, CHECK_FIELDS) : null;
    return x;
  }

  isDirty(q) { return q.version == null || canon(q) !== q._orig; }
  dirty() { return this.qs.some((q) => this.isDirty(q)) || this.qs.map((q) => q.id).join(",") !== this.loadedOrder; }
  q() { return this.qs.find((q) => q.id === this.cur); }
  stale(q) { return !q.check || q._checked === null || canon(q, CHECK_FIELDS) !== q._checked; }
  get editable() { return this.p.can_edit; }
  locked(q) { return !this.editable || q._locked || !!this.streams[q.id]; }

  // ------------------------------------------------------------------ layout
  draw() {
    const p = this.p;
    this.saveBtn = btn("btn solid", "floppy-disk", "Save", "Save (Ctrl+S)", () => this.save());
    this.unsaved = h("span.pill.warn.sm", { hidden: true }, "Unsaved changes");
    this.rail = h("ol");
    this.main = h("div");
    this.reviewBox = h("div");
    clear(this.panel, this.topbar(), this.reviewBox, h("div.editor", h("div", this.railBox(), this.drawerBox()), this.main));
    this.drawReview();
    this.drawRail();
    this.drawCard();
    this.status();
  }

  topbar() {
    const p = this.p, m = p.can_manage;
    const name = h("input.pname", { value: p.name, readOnly: !m, title: m ? "Rename" : null, size: Math.max(8, p.name.length),
      onchange: async (e) => { try { await api.patch(`/api/packets/${p.id}`, { name: e.target.value }); p.name = e.target.value; } catch (er) { fail(er); e.target.value = p.name; } } });
    const level = m && !p.published_at
      ? seg([{ value: "HS", label: "HS" }, { value: "MS", label: "MS" }], p.level, (v) => this.patch({ level: v }), "sm")
      : h("span.pill.sm." + (p.level === "HS" ? "b" : "tu"), p.level);
    const diff = m
      ? seg([{ value: null, label: "–", title: "No difficulty" }, ...DIFFS.map((d) => ({ value: d, label: d }))], p.difficulty, (v) => this.patch({ difficulty: v }), "sm")
      : (p.difficulty ? h("span.pill.sm", p.difficulty) : null);
    const printT = m ? toggle(null, "eye", p.print_difficulty, (v) => this.patch({ print_difficulty: v }), "Show difficulty") : null;
    const tags = h("span.row", p.tags.map((t) => h("span.pill.sm.tint", "#" + t)));
    const review = this.reviewButton();
    const items = [
      btn("btn icon flat", "arrow-left", null, "Packets", (e) => { if (this.demo) shake(e.currentTarget); else location.hash = "#/packets"; }),
      name, diff, printT, tags,
      m ? btn("btn icon", "hashtag", null, "Tags", (e) => this.tagsPop(e.currentTarget)) : null,
      h("span.sep"),
      m && !p.community ? btn("btn icon", "user-group", null, "Share", () => this.shareDialog()) : null,
      m ? btn("btn icon" + (p.published_at ? " purple" : ""), "bullhorn", null, p.published_at ? "Audience" : "Publish", () => this.publishDialog()) : null,
      m && p.published_at ? btn("btn icon", "lock-open", null, "Unpublish", () => this.unpublish()) : null,
      p.published_at ? h("span.pill.sm", { title: "Published" }, icon("lock"), publishedOn(p)) : null,
      p.published_at && p.contacts.length ? h("span.pill.sm", { title: "Discord" }, icon("comment"), p.contacts.join(", ")) : null,
      review,
      m && !p.community ? btn("btn icon", "clone", null, "Duplicate template", () => this.template()) : null,
      this.editable ? btn("btn icon", "file-import", null, "Import", async () => (await import("./importer.js")).importDialog({ packetId: p.id, onDone: () => this.reloadAll() })) : null,
      btn("btn icon", "download", null, "Export", async () => (await import("./exportdlg.js")).exportDialog([p], this.dirty())),
      m && !p.published_at ? btn("btn icon", "trash", null, "Delete packet", () => this.deletePacket()) : null,
      h("span.grow"),
      this.editable ? this.unsaved : null,
      this.editable ? this.saveBtn : null,
    ];
    return h("div.topbar", items);
  }

  reviewButton() {
    const p = this.p, me = state.me;
    if (!(me.person.role === "captain" && me.person.school_id && (p.can_manage || p.is_editor))) return null;
    const running = p.review?.status === "running";
    const st = me.review;
    const title = running ? "Packet review" : st === "mine" ? "One review per day" : st === "site" ? "Reviews resume at midnight" : "Packet review";
    return btn("btn icon", running ? "spinner" : "list-check", null, title, () => this.startReview(), { "aria-disabled": String(!!st || running), disabled: !!st || running });
  }

  async patch(body) {
    try { await api.patch(`/api/packets/${this.p.id}`, body); Object.assign(this.p, body); } catch (e) { fail(e); }
  }

  status() {
    const d = this.dirty();
    if (this.saveBtn) this.saveBtn.disabled = !d;
    if (this.unsaved) this.unsaved.hidden = !d;
  }

  // ------------------------------------------------------------------ rail
  railBox() {
    const foot = this.editable ? h("div.foot",
      btn("btn sm", null, "+TU", "Add toss-up", () => this.add(["TOSS-UP"])),
      btn("btn sm", null, "+B", "Add bonus", () => this.add(["BONUS"])),
      btn("btn sm", null, "+TU/B", "Add pair", () => this.add(["TOSS-UP", "BONUS"])),
      h("span.grow"),
      btn("btn sm icon", "right-left", null, "Move", (e) => this.movePop(e.currentTarget)),
      btn("btn sm icon", "trash", null, "Delete", () => this.deleteSelected())) : null;
    return h("div.rail", this.rail, foot);
  }

  drawerBox() {
    if (!this.editable) return null;
    this.drawer = h("div.drawer", { hidden: true });
    this.drawerToggle = btn("btn sm", "box-archive", "Move", "Move", () => this.showDrawer(this.drawer.hidden));
    return h("div", { style: { marginTop: "8px" } }, this.drawerToggle, this.drawer);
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
    clear(this.drawer, targets.map((t) => {
      const zone = h("ul.target", { "data-id": t.id, title: t.school_name }, t.name);
      sortable(zone, { group: { name: "q", pull: false, put: true }, onAdd: (ev) => { ev.item.remove(); this.moveTo(t.id, [ev.item.dataset.id], t.name); } });
      return zone;
    }));
  }

  /** While a rail question is dragged: inside the rail it slides in place; outside it floats with the
   *  pointer and the move drawer opens (closing again if it opened by itself and the pointer returns). */
  dragWatch(on) {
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

  drawRail() {
    const warn = railWarnings(this.qs.filter((q) => q.stem.trim() || true));
    const nums = numbers(this.qs);
    if (!this.qs.length) { clear(this.rail, h("li.empty-rail", { style: { display: "block" } }, "No questions yet")); return; }
    clear(this.rail, this.qs.map((q, i) => {
      const badge = this.badge(q);
      return h("li" + (q.type === "BONUS" ? ".bonus" : "") + (q.id === this.cur ? ".on" : "") + (this.sel.has(q.id) ? ".sel" : "") + (warn[i] ? ".warn-above" : ""),
        { "data-id": q.id, title: warn[i] || null, onclick: (e) => this.pick(q.id, e) },
        h("span.pill.sm." + (q.type === "TOSS-UP" ? "tu" : "b"), q.type === "TOSS-UP" ? "TU" : "B"),
        h("span.num", nums[i]),
        q.stem.trim() ? h("span.snip", q.stem.replace(/\$[^$]*\$/g, "…").slice(0, 60)) : h("span.snip.empty"),
        badge,
        q._conflict || q._locked ? h("span", { title: "Problem", style: { color: "var(--red)" } }, icon("circle-exclamation"))
          : this.isDirty(q) ? h("span.dot", { title: "Unsaved" }) : h("span"));
    }));
    if (this.editable && window.Sortable && !this.sortable) {
      this.sortable = sortable(this.rail, {
        group: { name: "q", pull: true, put: false }, filter: ".empty-rail",
        onStart: () => this.dragWatch(true),
        onEnd: (ev) => {
          this.dragWatch(false);
          if (ev.to !== this.rail) return;
          const ids = [...this.rail.children].map((li) => li.dataset.id).filter(Boolean);
          this.qs = ids.map((id) => this.qs.find((q) => q.id === id));
          this.drawRail(); this.status();
        },
      });
    }
  }

  badge(q) {
    if (this.streams[q.id] || q.checking) return h("span.badge.spin", { title: "Checking" }, icon("spinner"));
    if (unfinished(q)) return h("span.badge.major", { title: "Unfinished" }, "–");
    if (!q.check || !q.check.verdict || this.stale(q)) return h("span.badge", { title: "Unchecked" });
    const [cls, mark] = VERDICT[q.check.verdict];
    return h("span.badge." + cls, { title: q.check.verdict }, mark);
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

  async movePop(anchor) {
    const ids = this.selection();
    if (!ids.length) return;
    if (ids.some((id) => this.isDirty(this.qs.find((q) => q.id === id)))) { toast("Save first", "warn"); return; }
    const { packets } = await api.get("/api/packets");
    const targets = packets.filter((x) => x.can_edit && x.id !== this.p.id).map((x) => ({ key: x.id, label: `${x.name} · ${x.school_name}`, icon: "layer-group" }));
    popover(anchor, picker("Packet", () => targets, (o) => { closePop(); this.moveTo(o.key, ids, o.label); }));
  }

  async moveTo(target, ids, name) {
    if (ids.some((id) => { const q = this.qs.find((x) => x.id === id); return !q || this.isDirty(q); })) { toast("Save first", "warn"); this.drawRail(); return; }
    try {
      await api.post("/api/questions/move", { ids, packet_id: target });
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
    const extra = filled.length ? h("div.col", h("p", "Export first?"), h("div.row",
      btn("btn", "file-csv", "CSV", "CSV", () => this.exportQuestions(saved.map((q) => q.id), "csv")),
      btn("btn", "file-zipper", "ZIP", "ZIP", () => this.exportQuestions(saved.map((q) => q.id), "zip")))) : null;
    const nums = numbers(this.qs);
    const labels = h("div.row", qs.map((q) => h("span.pill.sm", label(q, nums[this.qs.indexOf(q)]))));
    if (!(await confirm(null, h("div.col", labels, extra), "purple"))) return;
    try {
      if (saved.length) await api.post("/api/questions/delete", { ids: saved.map((q) => q.id) });
      this.qs = this.qs.filter((q) => !ids.includes(q.id));
      this.loadedOrder = this.loadedOrder.split(",").filter((x) => !ids.includes(x)).join(",");
      this.sel.clear();
      this.cur = this.qs[0]?.id || null;
      this.drawRail(); this.drawCard(); this.status();
    } catch (e) { fail(e); }
  }

  async exportQuestions(ids, format) {
    try { const { blob, name } = await fetchFile("/api/export/questions", { ids, format }); download(blob, name); } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ the card
  drawCard() {
    const q = this.q();
    if (!q) { clear(this.main); return; }
    const card = h("div.qcard." + (q.type === "TOSS-UP" ? "tu" : "b") + (this.locked(q) ? ".locked" : ""));
    this.cardEl = card;
    const ro = !this.editable || q._locked;
    const wrap = (...k) => h("div.editable", ...k);

    const typeSeg = seg([{ value: "TOSS-UP", label: "TU", cls: "tu", title: "Toss-up", disabled: q.kind === "VISUAL" }, { value: "BONUS", label: "B", cls: "b", title: "Bonus" }],
      q.type, (v) => { q.type = v; this.changed(true); });
    const custom = !SUBJECTS.includes(q.subject);
    const customInp = h("input.box.custom.sm", { value: custom ? q.subject : "", placeholder: "✎", title: "Custom subject",
      oninput: (e) => { if (e.target.value.trim()) { q.subject = e.target.value.trim(); this.changed(); } } });
    const subjects = h("div.row.subjects",
      seg(SUBJECTS.map((s) => ({ value: s, label: SHORT[s], title: s })), custom ? null : q.subject, (v) => { q.subject = v; customInp.value = ""; this.changed(true); }, "sm"),
      customInp);
    const listId = "subcats-" + q.id;
    const subcats = (state.me.subcategories || {})[q.subject] || [];
    const subcat = h("span", h("input.box", { value: q.subcategory, list: listId, placeholder: "Subcategory", size: 18,
      oninput: (e) => { q.subcategory = e.target.value; this.changed(); } }), h("datalist", { id: listId }, subcats.map((s) => h("option", { value: s }))));
    const kinds = seg([...KIND_OPTS, { value: "VISUAL", icon: "image", label: "Visual", title: "Visual bonus", disabled: q.type !== "BONUS" }], q.kind, (v) => this.switchKind(q, v));

    const ex = this.extras(q, [], true);
    [
      h("div.row", wrap(h("div.row", typeSeg, subjects, subcat)), this.corner(q)),
      wrap(kinds),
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
    if (ro) card.querySelectorAll(".editable input, .editable textarea, .editable button, .editable select").forEach((x) => (x.disabled = true));
    clear(this.main, card);
    this.drawAI(q);
    this.refresh();
    this.sortables(card, q);
  }

  corner(q) {
    const c = q.check && !this.stale(q) ? q.check : (q.check || null);
    if (!c) return null;
    return h("div.corner",
      q.type === "TOSS-UP" && c.neg_bait != null ? h("span.mono", { title: "Neg bait: Probability of interrupting incorrectly due to atypical question wording" },
        c.neg_bait.toFixed(2), " ", icon("circle-info")) : null,
      c.difficulty ? h("span.pill.sm", { title: "Estimated round" }, c.difficulty, " ", icon("circle-info")) : null);
  }

  conflictBox(q) {
    if (q._locked) return h("div.conflict", h("span.pill.bad", icon("lock"), "No access"),
      btn("btn sm", "copy", "Copy", "Copy TeX", () => this.copyTex(q)),
      btn("btn sm", "file-csv", "CSV", "Unsaved CSV", () => this.unsavedCSV()));
    if (!q._conflict) return null;
    const { status, by } = q._conflict;
    if (status === "deleted") return h("div.conflict", h("span.pill.bad", `${by || "?"} deleted this question`),
      btn("btn sm", "rotate-left", "Restore", "Restore", () => this.restore(q)),
      btn("btn sm", "copy", "Copy", "Copy TeX", () => this.copyTex(q)));
    return h("div.conflict", h("span.pill.bad", `${by || "?"} edited this question after you opened it`),
      btn("btn sm", "floppy-disk", "Overwrite", "Overwrite", () => { this.force.add(q.id); this.save(); }),
      btn("btn sm", "rotate", "Reload", "Reload", () => this.reloadOne(q)));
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
    const body = () => (chem ? `\\ce{${inp.value}}` : inp.value);
    const draw = () => {
      inp.size = Math.min(80, Math.max(20, inp.value.length + 2));
      prev.innerHTML = inp.value.trim() ? renderText(`$${body()}$`) : "";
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
        target: "_blank", rel: "noopener", title: chem ? "mhchem" : "KaTeX" }, icon("circle-info")),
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

  mcArea(x, base) {
    while (x.options.length < 4) x.options.push("");
    const name = "mc-" + this.cur + base.join("-");
    const pillEl = h("button.pill", { type: "button", title: "Answer text", onclick: async () => {
      const v = await ask(null, composeAnswer(x), x.answer_text);
      if (v !== null) { x.answer_text = convertText(v).text.trim(); this.changed(); pillEl.replaceChildren(icon("check"), h("span", { html: renderText(composeAnswer(x) || "–") })); }
    } }, icon("check"), h("span", { html: renderText(composeAnswer(x) || "–") }));
    const rows = LETTERS.map((L, i) => h("div.item",
      h("span"), h("span.lab", L),
      this.bindText(h("input.box", { type: "text", value: x.options[i] }), x, ["options", i], () => {
        if (x.answer === L) x.answer_text = "";
        pillEl.replaceChildren(icon("check"), h("span", { html: renderText(composeAnswer(x) || "–") }));
      }, base),
      h("input", { type: "radio", name, checked: x.answer === L, title: "Correct", onchange: () => { x.answer = L; x.answer_text = ""; this.changed(); pillEl.replaceChildren(icon("check"), h("span", { html: renderText(composeAnswer(x) || "–") })); } })));
    return h("div.col", h("div.items", rows), h("div.row", pillEl));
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
        this.bindText(h("input.box", { type: "text", value: o, onkeydown: (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            x.options.splice(i + 1, 0, "");
            x.answer = remap(x.answer, (k) => (k > i + 1 ? k + 1 : k), order, x.options.length);
            this.changed(true); draw();
            box.querySelectorAll(".item input[type=text]")[i + 1]?.focus();
          }
        } }), x, ["options", i], () => strip && drawStrip(), base),
        order ? btn("btn flat sm icon", "xmark", null, "Remove", () => remove(i))
          : h("span.row", h("input", { type: "checkbox", checked: ticks.has(i + 1), title: "Correct", onchange: (e) => {
            e.target.checked ? ticks.add(i + 1) : ticks.delete(i + 1); setTicks(ticks); this.changed(); pill.textContent = x.answer;
          } }), btn("btn flat sm icon", "xmark", null, "Remove", () => remove(i))))));
      const remove = (i) => {
        x.options.splice(i, 1);
        x.answer = remap(x.answer, (k) => (k === i + 1 ? null : k > i + 1 ? k - 1 : k), order, x.options.length);
        this.changed(true); draw();
      };
      const add = btn("btn icon", "plus", null, "Add item", () => { x.options.push(""); this.changed(); draw(); box.querySelectorAll(".item input[type=text]")[x.options.length - 1]?.focus(); });
      const pill = h("span.pill.ok", { title: "Answer" }, x.answer || "–");
      let strip = null, digits = null;
      const drawStrip = () => {
        if (!strip) return;
        const ansOrder = x.answer.split("").map(Number).filter((k) => k >= 1 && k <= n);
        const missing = [...Array(n).keys()].map((i) => i + 1).filter((k) => !ansOrder.includes(k));
        clear(strip, ansOrder.map((k) => h("span.pill", { "data-k": k }, h("b", k), " ", (x.options[k - 1] || "").slice(0, 30))),
          missing.map((k) => h("span.pill.ghost", { "data-k": k }, h("b", k), " ", (x.options[k - 1] || "").slice(0, 30))));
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
      clear(box, items, h("div.row", add), order ? h("div.row", strip, digits) : null, h("div.row", pill));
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
    return box;
  }

  partsArea(q) {
    const box = h("div.col.parts");
    const draw = () => {
      q.parts.forEach((p, i) => (p.label = String.fromCharCode(65 + i)));
      clear(box, q.parts.map((p, i) => h("div.part", { "data-i": i },
        h("div.row", h("span.handle", { title: "Drag" }, icon("grip-vertical")), h("span.plabel", p.label),
          seg(KIND_OPTS, p.kind, (v) => this.switchKind(p, v, () => draw()), "sm"), h("span.grow"),
          btn("btn flat sm icon", "xmark", null, "Remove part", async () => {
            if (hasContent({ ...p, image: null, parts: [] }) && !(await confirm(null, h("pre.raw", partText(p))))) return;
            q.parts.splice(i, 1); this.changed(true); draw(); this.refresh();
          })),
        this.partStem(q, i),
        this.kindArea(p, ["parts", i]),
        this.extras(p, ["parts", i], false),
        h("div.lint.partlint", { "data-part": i }))),
      btn("btn icon", "plus", null, "Add part", () => { q.parts.push(emptyPart(q.parts.length)); this.changed(true); draw(); }));
      sortable(box, { handle: ".handle", draggable: ".part", onEnd: (ev) => {
        const [m] = q.parts.splice(ev.oldDraggableIndex, 1); q.parts.splice(ev.newDraggableIndex, 0, m); this.changed(true); draw();
      } });
    };
    draw();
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
      const b = h("button.btn.icon.flat" + cls, { type: "button", title, onclick: () => { panel.hidden = !panel.hidden; if (!panel.hidden) panel.querySelector("input")?.focus(); } },
        icon(ic, filled ? "solid" : "regular"));
      panel.hidden = !filled;
      return b;
    };
    if (x.kind === "SA") {
      panels.append(h("div.answer-row", h("span.label", "Answer"),
        this.bindText(h("input.box", { value: x.answer, style: { width: "100%" }, "aria-label": "Answer", "data-math": "on" }), x, ["answer"], null, base)));
    }
    if (withNotes) {
      let nb;
      const note = h("div", this.bindText(h("input.box", { value: x.notes, placeholder: "Notes", style: { width: "100%" } }), x, ["notes"], (v) => {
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
        tb = toggle(ic, title, x[field].length > 0, box, "." + cls);
        bar.append(tb);
        panels.append(box);
      }
    }
    // top level: the toggles go in the card's footer row (out.bar); in a visual part they head its panels
    const out = h("div.col", withNotes || !bar.children.length ? null : bar, panels);
    out.bar = bar;
    return out;
  }

  chips(x, field, cls, sign, onCount) {
    const box = h("div.chips." + cls, { title: field === "accept" ? "Accept" : "Reject" });
    const commit = (inp) => {
      const v = inp.value.trim();
      if (!v) return false;
      x[field].push(convertText(v).text);
      inp.value = "";
      this.changed();
      onCount(x[field].length);
      return true;
    };
    const draw = () => {
      const inp = h("input.pending", { placeholder: field === "accept" ? "Accept" : "Reject", onkeydown: (e) => {
        if (e.key === "Enter") { e.preventDefault(); if (commit(e.target)) { draw(); box.querySelector("input").focus(); } }
      }, onblur: (e) => { if (commit(e.target)) draw(); } });
      inp.commit = () => commit(inp);
      clear(box, h("b", sign), x[field].map((a, i) => h("span.pill.sm", { "data-i": i }, h("span", { html: renderText(a) }),
        h("button", { type: "button", title: "Remove", onclick: () => { x[field].splice(i, 1); this.changed(); onCount(x[field].length); draw(); } }, "×"))), inp);
      sortable(box, { draggable: ".pill", onEnd: (ev) => {
        const [m] = x[field].splice(ev.oldDraggableIndex, 1); x[field].splice(ev.newDraggableIndex, 0, m); this.changed(); draw();
      } });
    };
    draw();
    return box;
  }

  imageBox(q) {
    const area = h("div.drop", { title: "Image" });
    const show = async () => {
      if (q.image) {
        try { clear(area, h("img", { src: await imageURL(q.image), alt: "" })); } catch { clear(area, icon("image")); }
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
      q.author ? h("span.pill.sm", { title: "Author" }, icon("pen-nib"), q.author.name) : null,
      (q.contributors || []).map((c) => h("span.pill.sm.ghost", { title: "Contributor" }, c.name)));
  }

  moreMenu(anchor, q) {
    const cap = state.me.person.role === "captain" && this.p.authors;
    popover(anchor, h("div.menu",
      h("button", { type: "button", onclick: () => { closePop(); this.copyTex(q); } }, icon("copy"), "Copy TeX"),
      h("button", { type: "button", onclick: async () => { closePop(); try { const r = await api.post("/api/questions/snippet", { question: q }); await navigator.clipboard.writeText(r.csv); toast("Copied", "ok"); } catch (e) { fail(e); } } },
        icon("table"), "Copy CSV row"),
      h("button", { type: "button", onclick: async () => { closePop(); try { await copyText((await api.post("/api/prompt", { kind: "check", question: q, level: this.p.level })).text); } catch (e) { fail(e); } } },
        icon("robot"), "AI prompt"),
      cap && q.version != null ? h("button", { type: "button", onclick: () => { closePop(); this.authorPop(anchor, q); } }, icon("pen-nib"), "Author") : null));
  }

  authorPop(anchor, q) {
    popover(anchor, picker("Author", () => this.p.authors.map((a) => ({ key: a.id, label: a.username, icon: "user" })), async (o) => {
      closePop();
      try { await api.put(`/api/questions/${q.id}/author`, { person_id: o.key }); q.author = { id: o.key, name: o.label }; this.drawCard(); } catch (e) { fail(e); }
    }));
  }

  async copyTex(q) {
    try { const r = await api.post("/api/questions/snippet", { question: q }); await navigator.clipboard.writeText(r.tex); toast("Copied", "ok"); } catch (e) { fail(e); }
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
    x.kind = kind;
    if (kind === "SA") { x.options = []; x.answer = ""; x.answer_text = ""; }
    else if (kind === "MC") { x.options = [...x.options.slice(0, 4)]; while (x.options.length < 4) x.options.push(""); x.answer = ""; x.answer_text = ""; }
    else if (kind === "IDENTIFY" || kind === "ORDER") {
      x.options = from === "MC" ? x.options.filter((o, i) => o.trim() || i < 2) : from === "SA" || from === "VISUAL" ? ["", ""] : x.options;
      if (x.options.length < 2) x.options = [...x.options, "", ""].slice(0, Math.max(2, x.options.length));
      x.answer = ""; x.answer_text = "";
    } else if (kind === "VISUAL") { x.options = []; x.answer = ""; x.answer_text = ""; x.type = "BONUS"; if (!x.parts.length) x.parts = [emptyPart(0)]; }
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
    this.status();
    const row = this.rail.querySelector(`li[data-id="${q.id}"]`);
    if (row) { this.drawRail(); }
    if (this.lintBox && state.me.prefs?.lint !== false) {
      const items = lint(q, this.dismissed);
      const pill = (it) => h("span.pill.warn", { onclick: () => this.applyLint(q, it), title: it.fix ? "Fix" : null },
        it.fix ? icon("bolt") : it.guide !== undefined ? icon("volume-high") : null, it.text,
        it.dismiss ? h("button.btn.flat.sm", { type: "button", title: "Dismiss", onclick: (e) => { e.stopPropagation(); this.dismissed.add(it.dismiss); this.refresh(); } }, "×") : null);
      // a visual bonus's part problems are shown inside that part
      const partBoxes = [...this.cardEl.querySelectorAll(".partlint")];
      partBoxes.forEach((b) => clear(b, items.filter((it) => it.path[0] === "parts" && String(it.path[1]) === b.dataset.part).map(pill)));
      clear(this.lintBox,
        this.removedFlag.has(q.id) ? h("span.pill.warn", { onclick: () => { this.removedFlag.delete(q.id); this.refresh(); } }, "Unsupported character removed") : null,
        items.filter((it) => !(it.path[0] === "parts" && partBoxes.length)).map(pill));
    } else if (this.lintBox) clear(this.lintBox, this.removedFlag.has(q.id) ? h("span.pill.warn", "Unsupported character removed") : null);
    if (this.preview && this.previewBox) this.previewBox.innerHTML = previewHTML(q);
    if (this.checkBtn) this.updateCheckButton(q);
    if (this.aiBox) this.aiBox.firstChild?.classList.toggle("stale", this.stale(q) && !this.streams[q.id]);
  }

  applyLint(q, it) {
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
    return out;
  }

  async save() {
    this.cardEl?.querySelectorAll("input.pending").forEach((i) => i.commit && i.commit());
    if (!this.dirty() || this.saving) return;
    this.saving = true;
    const pos = this.positions();
    const send = this.qs.filter((q) => this.isDirty(q) || pos.get(q.id) !== q.position);
    const payload = send.map((q) => {
      const o = Object.fromEntries(["id", "version", "type", "subject", "subcategory", "kind", "stem", "options", "answer", "answer_text", "accept", "reject", "notes", "image", "parts"].map((k) => [k, q[k]]));
      o.position = pos.get(q.id);
      if (q._restore) o.restore = q._restore;
      return o;
    });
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
          q._orig = canon(q);
        } else { q._conflict = res; problems++; }
      }
      for (const q of this.qs) if (r.positions[q.id] != null) q.position = r.positions[q.id];
      this.loadedOrder = this.qs.filter((q) => q.version != null).map((q) => q.id).join(",");
      if (r.removed) toast("Unsupported character removed", "warn");
      toast(problems ? "Not saved" : "Saved", problems ? "bad" : "ok");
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

  async reloadAll() {
    if (this.dirty() && !(await confirm("Discard changes?"))) return;
    await this.load();
  }

  // ------------------------------------------------------------------ AI check
  checkButton(q) {
    this.checkBtn = h("button.btn.purple.check-btn", { type: "button", onclick: () => { this.startCheck(q); } });
    this.updateCheckButton(q);
    return this.checkBtn;
  }

  updateCheckButton(q) {
    const b = state.me.budget || {};
    let title = "Check (Ctrl+Enter)", disabled = false, ic = icon("wand-magic-sparkles");
    if (this.streams[q.id] || q.checking) { disabled = true; ic = icon("spinner"); title = "Checking"; }
    else if (this.isDirty(q)) { disabled = true; title = "Save before checking"; }
    else if (b.reason === "budget") { disabled = true; ic = icon("clock"); title = "AI budget resets at midnight"; }
    else if (b.reason === "minute") { disabled = true; title = "One check per minute"; }
    else if (q.kind === "VISUAL" && b.visual === false) { disabled = true; title = "Not available for visual bonuses"; }
    this.checkBtn.disabled = disabled;
    this.checkBtn.title = title;
    clear(this.checkBtn, ic, ring(b.left ?? 1));
  }

  async startCheck(q) {
    if (this.checkBtn?.disabled) return;
    this.watchCheck(q, "POST");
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
    const live = q._live ? readPartial(q._live.text || "") : null;
    const c = live ? { verdict: live.verdict, feedback: live.feedback || "", also_accept: live.complete ? live.also_accept || [] : [],
      model: q._live.model, thoughts: q._live.thoughts || "" } : q.check;
    const cls = live ? q._live.class : q.check;
    if (!c && !cls) { clear(this.aiBox); return; }
    const v = c?.verdict && VERDICT[c.verdict];
    const fb = (c?.feedback || "").split(/\n\s*\n/).filter(Boolean).map((para) => h("p", { html: renderText(para) }));
    const pills = [];
    const fix = (title, onclick, ...body) => h("button.pill.sm.review", { type: "button", title, onclick }, icon("bolt"), ...body);
    if (cls && !live) {
      if (cls.type && cls.type !== q.type && q.kind !== "VISUAL") pills.push(fix("Type", () => { q.type = cls.type; this.changed(true); this.drawCard(); }, `${q.type} → ${cls.type}`));
      if (cls.subject && cls.subject !== q.subject) pills.push(fix("Subject", () => { q.subject = cls.subject; this.changed(true); this.drawCard(); }, `${SHORT[q.subject] || q.subject} → ${SHORT[cls.subject] || cls.subject}`));
      if (cls.subcategory && cls.subcategory !== q.subcategory) pills.push(fix("Subcategory", () => { q.subcategory = cls.subcategory; this.changed(); this.drawCard(); }, cls.subcategory));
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
      ? (sug !== q.answer ? [fix("Answer", () => setAnswer(q, sug), h("span", { html: renderText(sug) }))] : [])
      : Object.entries(sug).map(([L, a]) => { const part = q.parts.find((x) => x.label === L); return part && part.answer !== a ? fix("Answer", () => setAnswer(part, a), `${L}: `, h("span", { html: renderText(a) })) : null; }).filter(Boolean);
    const also = (c?.also_accept || []).filter((a) => !q.accept.includes(a)).map((a) => h("button.pill.sm.ok", { type: "button", title: "Accept", onclick: () => { q.accept.push(a); this.changed(); this.drawCard(); } }, "+ ", h("span", { html: renderText(a) })));
    const thoughts = c?.thoughts || "";
    const thoughtBox = thoughts && this.showThoughts ? h("div.thoughts", thoughts) : null;
    const copy = c?.verdict ? btn("btn icon flat sm", "copy", null, "Copy", () => copyText([c.verdict, c.feedback,
      c.also_accept?.length ? "+ " + c.also_accept.join("; ") : ""].filter(Boolean).join("\n\n"))) : null;
    clear(this.aiBox, h("div.ai" + (!live && this.stale(q) ? ".stale" : ""),
      h("div.row", v ? h("span.pill." + v[2], c.verdict) : live ? h("span.pill.sm", h("i.fa-solid.fa-spinner.spinning")) : null, pills,
        h("span.grow"),
        thoughts ? btn("btn icon flat sm" + (this.showThoughts ? " on" : ""), "brain", null, "Reasoning", () => { this.showThoughts = !this.showThoughts; this.drawAI(q); }) : null,
        copy,
        c?.model ? h("span.pill.sm.ghost.mono", { title: "Model" }, c.model.replace(/^.*\//, "")) : null),
      thoughtBox,
      fb.length ? h("div.fb", fb) : null,
      answerPills.length || also.length ? h("div.row", answerPills, also) : null));
    if (thoughtBox && live) thoughtBox.scrollTop = thoughtBox.scrollHeight;
  }

  // ------------------------------------------------------------------ review
  drawReview() {
    const r = this.p.review;
    if (!r) { clear(this.reviewBox); return; }
    if (r.status === "running") { clear(this.reviewBox, h("div.reviewpanel", h("div.row", icon("spinner"), "Packet review"))); return; }
    if (r.status === "failed" || !r.result) { clear(this.reviewBox, h("div.reviewpanel", h("span.pill.bad", "Review failed"))); return; }
    const res = r.result, refs = res._refs || {};
    const refPill = (ref) => h("button.pill.sm.review", { type: "button", onclick: () => this.jump(refs[ref]) }, ref);
    const line = (ic, ...k) => h("div.line", icon(ic), ...k);
    clear(this.reviewBox, h("div.reviewpanel" + (r.stale ? ".stale" : ""),
      res.summary ? h("div", { html: renderText(res.summary) }) : null,
      (res.duplicates || []).map((d) => line("clone", (d.refs || []).map(refPill), h("span", { html: renderText(d.note || "") }))),
      (res.giveaways || []).map((g) => line("eye", refPill(g.ref), "→", g.reveals ? refPill(g.reveals) : null, h("span", { html: renderText(g.note || "") }))),
      res.difficulty ? line("gauge", h("span.pill.sm", res.difficulty.packet || "–"),
        (res.difficulty.outliers || []).map((o) => h("span.row", refPill(o.ref), h("span.pill.sm", o.estimate || ""), h("span", { html: renderText(o.note || "") })))) : null,
      (res.questions || []).map((q) => line("triangle-exclamation", refPill(q.ref), h("span", { html: renderText(q.note || "") })))));
  }

  reviewPills(q) {
    const r = this.p.review;
    if (!r?.result) return null;
    const res = r.result, refs = res._refs || {};
    const mine = Object.keys(refs).filter((k) => refs[k].q === q.id);
    if (!mine.length) return null;
    const notes = [];
    for (const d of res.duplicates || []) if ((d.refs || []).some((x) => mine.includes(x))) notes.push(["clone", d.note]);
    for (const g of res.giveaways || []) if (mine.includes(g.ref) || mine.includes(g.reveals)) notes.push(["eye", g.note]);
    for (const o of res.difficulty?.outliers || []) if (mine.includes(o.ref)) notes.push(["gauge", `${o.estimate || ""} ${o.note || ""}`]);
    for (const x of res.questions || []) if (mine.includes(x.ref)) notes.push(["triangle-exclamation", x.note]);
    if (!notes.length) return null;
    return h("div.row" + (r.stale ? ".stale" : ""), { style: r.stale ? { opacity: ".5" } : null },
      notes.map(([ic, n]) => h("span.pill.sm.review", { style: { whiteSpace: "normal" } }, icon(ic), h("span", { html: renderText(n || "") }))));
  }

  jump(ref) {
    if (!ref) return;
    if (ref.p === this.p.id) { this.pick(ref.q); return; }
    location.hash = `#/p/${ref.p}/q/${ref.q}`;
  }

  async startReview() {
    try {
      await api.post(`/api/packets/${this.p.id}/review`);
      this.p.review = { status: "running" };
      state.me.review = "mine";
      this.draw();
      this.pollReview();
    } catch (e) { fail(e); }
  }

  pollReview() {
    clearTimeout(this.reviewTimer);
    this.reviewTimer = setTimeout(async () => {
      if (!document.body.contains(this.panel) || location.hash.indexOf(`/p/${this.p.id}`) < 0) return;
      try {
        const p = await api.get(`/api/packets/${this.p.id}`);
        this.p.review = p.review;
        if (p.review?.status === "running") this.pollReview(); else { this.drawReview(); this.drawCard(); this.topbarRefresh(); }
      } catch { this.pollReview(); }
    }, 8000);
  }

  topbarRefresh() { const t = this.panel.querySelector(".topbar"); if (t) t.replaceWith(this.topbar()); this.status(); }

  // ------------------------------------------------------------------ captain dialogs
  async tagsPop(anchor) {
    const { tags } = await api.get("/api/tags");
    const cur = [...this.p.tags];
    const list = h("div.row");
    const save = async () => { try { await api.put(`/api/packets/${this.p.id}/tags`, { tags: cur }); this.p.tags = [...cur]; this.topbarRefresh(); } catch (e) { fail(e); } };
    const draw = () => clear(list, cur.map((t, i) => h("span.pill.sm.tint", "#" + t, h("button.btn.flat.sm", { type: "button", title: "Remove", onclick: () => { cur.splice(i, 1); draw(); save(); } }, "×"))));
    const pk = picker("#", () => {
      const inp = pk.querySelector("input").value.trim().replace(/^#/, "");
      const opts = tags.filter((t) => !cur.includes(t)).map((t) => ({ key: t, label: t, icon: "hashtag" }));
      if (inp && !tags.some((t) => t.toLowerCase() === inp.toLowerCase())) opts.unshift({ key: inp, label: inp, icon: "plus" });
      return opts;
    }, (o) => { if (!cur.includes(o.key)) { cur.push(o.key); draw(); save(); } });
    draw();
    popover(anchor, h("div.col", list, pk));
    setTimeout(() => pk.querySelector("input").focus(), 0);
  }

  async entryPicker(entries, onChange) {
    const dir = await directory();
    const list = h("div.row");
    const name = (e) => e.name || (e.school_id ? dir.schools.find((s) => s.id === e.school_id)?.name : dir.people.find((p) => p.id === e.person_id)?.username) || "?";
    const draw = () => clear(list, entries.map((e, i) => h("span.pill.sm" + (e.school_id ? ".b" : ""), icon(e.school_id ? "school" : "user"), name(e),
      h("button.btn.flat.sm", { type: "button", title: "Remove", style: { color: "inherit" }, onclick: () => { entries.splice(i, 1); draw(); onChange(); } }, "×"))));
    const opts = () => [
      ...dir.schools.filter((s) => !entries.some((e) => e.school_id === s.id)).map((s) => ({ key: "s" + s.id, label: s.name, icon: "school", e: { school_id: s.id, name: s.name } })),
      ...dir.people.filter((p) => !entries.some((e) => e.person_id === p.id)).map((p) => ({ key: "p" + p.id, label: p.username, icon: p.role === "captain" ? "star" : "user", e: { person_id: p.id, name: p.username } })),
    ];
    draw();
    return h("div.col", list, picker("+", opts, (o) => { entries.push(o.e); draw(); onChange(); }));
  }

  async shareDialog() {
    const entries = (this.p.editors || []).map((e) => ({ ...e }));
    const err = h("span.pill.bad", { hidden: true });
    const box = await this.entryPicker(entries, () => (err.hidden = true));
    const d = dialog(h("h2", icon("user-group")), box,
      h("div.actions", err, btn("btn icon", "xmark", null, "Cancel", () => d.close()),
        btn("btn solid icon", "check", null, "Save", async () => {
          try { await api.put(`/api/packets/${this.p.id}/access`, { entries }); d.close(); await this.load(); }
          catch (e) { err.hidden = false; err.textContent = errText(e); }
        })));
  }

  async publishDialog() {
    let audience = this.p.audience || "everyone";
    const entries = (this.p.viewers || []).map((e) => ({ ...e }));
    const box = await this.entryPicker(entries, () => {});
    box.hidden = audience !== "chosen";
    const problems = h("div.col");
    let pub;
    const d = dialog(h("h2", icon("bullhorn")),
      seg([{ value: "everyone", icon: "globe", label: "Everyone" }, { value: "chosen", icon: "user-check", label: "Chosen" }], audience, (v) => { audience = v; box.hidden = v !== "chosen"; }),
      h("div", { style: { marginTop: "10px" } }, box),
      this.p.published_at ? null : problems,
      h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()),
        pub = btn("btn solid", "bullhorn", null, "Publish", async () => {
          if (!this.p.published_at && this.dirty() && !(await confirm("Discard changes?"))) return;
          const first = !this.p.published_at;
          try {
            await api.put(`/api/packets/${this.p.id}/publish`, { audience, viewers: entries });
            d.close(); this.qs.forEach((q) => (q._orig = canon(q)));
            await this.load();
            if (first) (await import("./exportdlg.js")).exportDialog([this.p], false, { format: "pdf", published: true });
          }
          catch (e) { fail(e); }
        }, { hidden: !this.p.published_at })));
    if (!this.p.published_at) { await (await import("./exportdlg.js")).fillProblems(problems, [this.p]); pub.hidden = false; }
  }

  async unpublish() {
    if (!(await confirm("Unpublish to allow editing?"))) return;
    try { await api.post(`/api/packets/${this.p.id}/unpublish`); await this.load(); } catch (e) { fail(e); }
  }

  async template() {
    const name = await ask(null, "Name", this.p.name + " (2)");
    if (!name) return;
    try { const r = await api.post(`/api/packets/${this.p.id}/template`, { name }); location.hash = `#/p/${r.id}`; } catch (e) { fail(e); }
  }

  async deletePacket() {
    const hasAny = this.qs.some((q) => q.version != null && hasContent(q));
    const extra = hasAny ? h("div.col", h("p", "Export first?"), h("div.row",
      btn("btn", "file-csv", "CSV", "CSV", () => this.exportPacket("csv")), btn("btn", "file-zipper", "ZIP", "ZIP", () => this.exportPacket("zip")))) : null;
    if (!(await confirm(this.p.name, extra, "purple"))) return;
    try { await api.del(`/api/packets/${this.p.id}`); this.qs = []; this.loadedOrder = ""; location.hash = "#/packets"; } catch (e) { fail(e); }
  }

  async exportPacket(format) {
    try { const { blob, name } = await fetchFile("/api/export", { packet_ids: [this.p.id], format }); download(blob, name); } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------------ keys
  onKey(e) {
    if (!document.body.contains(this.panel)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); this.save(); }
    else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const i = this.qs.findIndex((q) => q.id === this.cur) + (e.key === "ArrowUp" ? -1 : 1);
      if (this.qs[i]) this.pick(this.qs[i].id);
    } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); const q = this.q(); if (q) this.startCheck(q); }
  }
}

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
  if (q.kind === "VISUAL") return !q.image || !q.stem.trim() || !q.parts.length || !q.parts.every(done);
  return !done(q);
}
