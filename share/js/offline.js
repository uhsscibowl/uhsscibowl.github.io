// Offline packets: written in this browser with the normal editor, with or without internet, and merged into a real
// packet by hand (never automatically).  They live in localStorage (`share.offline.<person id>`); nothing is sent to
// the server until "Merge".  No AI here: checks and reviews need the server.
import { api, cache } from "./api.js";
import { setLeaveGuard, state } from "./app.js";
import { btn, clear, closePop, confirm, dialog, download, fail, h, icon, picker, popover, toast, toggle, offIcon } from "./dom.js";
import { Editor } from "./editor.js";
import { FIELDS, clean, offline } from "./offlinestore.js";
import { canon, label, numbers } from "./text.js";

export class OfflineEditor extends Editor {
  get dl() { return { download }; }
  get editable() { return true; }   // nothing here needs the server

  async load() {
    const p = offline.get(String(this.pid));
    if (!p) { location.hash = "#/packets"; return; }
    this.p = { id: p.id, name: p.name, difficulty: p.difficulty || null, kind: "offline", can_edit: true, can_manage: false, tags: [], contacts: [], editors: [], review: null,
      authors: null, level: state.me?.person?.school_level || "HS", ignored: [], questions: p.questions };
    this.qs = p.questions.map((q) => { const x = this.local({ ...q, version: 1, contributors: [], check: null }); return x; });
    this.loadedOrder = this.qs.map((q) => q.id).join(",");
    this.cur = this.qs[0]?.id || null;
    if (!this.mounted) {
      this.mounted = true;
      document.addEventListener("keydown", this.onKey);
      window.addEventListener("beforeunload", this.beforeUnload);
      setLeaveGuard(async () => {
        if (this.dirty() && !(await confirm("Discard changes?"))) return false;
        document.removeEventListener("keydown", this.onKey);
        window.removeEventListener("beforeunload", this.beforeUnload);
        return true;
      });
    }
    this.draw();
  }

  /** Saved in this browser only. */
  async save() {
    this.cardEl?.querySelectorAll("input.pending").forEach((i) => i.commit && i.commit());
    offline.put({ ...offline.get(this.p.id), name: this.p.name, questions: this.qs.map(clean) });
    for (const q of this.qs) { q.version = 1; q._orig = canon(q); }
    this.loadedOrder = this.qs.map((q) => q.id).join(",");
    this.drawRail(); this.status();
    toast("Saved to this device", "ok", 1200);
  }

  topbar() {
    const p = this.p;
    const name = h("input.pname", { value: p.name, size: Math.min(24, Math.max(8, p.name.length)),
      onchange: (e) => { p.name = e.target.value.trim() || p.name; offline.put({ ...offline.get(p.id), name: p.name }); } });
    return h("div.topbar",
      btn("btn icon flat", "arrow-left", null, "Packets", () => { location.hash = "#/packets"; }),
      h("span.pill", { title: "Offline packet" }, offIcon()),
      name, p.difficulty ? h("span.pill.sm", p.difficulty) : null,
      h("span.sep"),
      // into a real packet, when there is internet: the questions are added at its end
      btn("btn icon", "code-merge", null, "Merge", (e) => this.mergePop(e.currentTarget)),
      btn("btn icon", "download", null, "Export", (e) => this.exportPop(e.currentTarget)),
      btn("btn icon", "trash", null, "Delete packet", async () => {
        if (!(await confirm(null, h("div.row", offIcon(), h("b", p.name)), "purple"))) return;
        offline.remove(p.id); this.qs = []; this.loadedOrder = ""; location.hash = "#/packets";
      }),
      h("span.grow"), this.discardBtn, this.unsaved, this.saveBtn);
  }

  /** Merge into a real packet: where the questions go (end, start, after a question), whether they fill the
   *  packet's blank slots of the same type and subject, and whether to sort afterwards (the Sort window, with its
   *  preview).  The packet then opens with the questions in it, unsaved: Save there makes it real. */
  async mergePop(anchor) {
    if (this.dirty()) { toast("Save first", "warn"); return; }
    if (cache.stale || !navigator.onLine) { fail({ code: "offline" }); return; }
    let targets;
    try { targets = (await api.get("/api/packets")).packets.filter((x) => x.can_edit && !x.published_at && x.kind !== "deleted"); }
    catch (e) { fail(e); return; }
    if (!targets.length) return;
    const st = { dest: targets[0].id, after: null, replace: true, sort: false };
    const after = h("select.box", { title: "Position", onchange: (e) => (st.after = e.target.value === "end" ? null : e.target.value) });
    const fillAfter = async () => {
      clear(after, h("option", { value: "end" }, "↓"), h("option", { value: "" }, "Insert at start"));
      try {
        const p = await api.get(`/api/packets/${st.dest}`);
        const nums = numbers(p.questions);
        p.questions.forEach((q, i) => after.append(h("option", { value: q.id }, label(q, nums[i]))));
      } catch { /* the end, then */ }
    };
    const pick = h("select.box", { title: "Packet", onchange: (e) => { st.dest = Number(e.target.value); st.after = null; fillAfter(); } },
      targets.map((x) => h("option", { value: x.id }, `${x.name} (${x.school_name})`)));
    fillAfter();
    const d = dialog({ class: "roomy" }, h("h2", icon("code-merge")),
      h("div.col", h("div.row", pick, after),
        h("div.row", toggle(null, "square-check", st.replace, (v) => (st.replace = v), "Replace blanks"),
          toggle(null, "arrow-down-wide-short", st.sort, (v) => (st.sort = v), "Automatically reorder questions"))),
      h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()),
        btn("btn solid icon", "code-merge", null, "Merge", () => {
          const questions = this.qs.filter((q) => q.stem.trim() || q.answer.trim()).map(clean);
          sessionStorage.setItem("share.merge", JSON.stringify({ ...st, from: this.p.id, questions }));
          d.close();
          location.hash = `#/p/${st.dest}`;
        })));
  }

  /** Files made here, without the server: Markdown or one plain LaTeX document. */
  exportPop(anchor) {
    const { download } = this.dl;
    const go = async (kind) => {
      closePop();
      const m = await import("./markdown.js");
      const p = { name: this.p.name, questions: this.qs };
      const safe = this.p.name.replace(/[^\w .-]+/g, "_");
      if (kind === "md") {
        let n = 0;
        const body = this.qs.filter((q) => q.stem.trim()).map((q) => { if (q.type === "TOSS-UP") n++; return m.questionMarkdown(q, Math.max(n, 1)); });
        download(new Blob([`# ${this.p.name}\n\n` + body.join("\n---\n\n")], { type: "text/markdown" }), safe + ".md");
      } else download(new Blob([m.plainTexDocument([p])], { type: "application/x-tex" }), safe + ".tex");
    };
    popover(anchor, h("div.menu",
      h("button", { type: "button", onclick: () => go("plaintex") }, icon("file-lines"), "TeX"),
      h("button", { type: "button", onclick: () => go("md") }, icon("paragraph"), "MD")));
  }

  checkButton() { return null; }
  reviewButton() { return null; }
  drawerBox() { return null; }
  pendingIds() { return []; }

  railBox() {
    return h("div.rail", this.rail, h("div.foot",
      btn("btn sm", null, "+TU", "Add toss-up", () => this.add(["TOSS-UP"])),
      btn("btn sm", null, "+B", "Add bonus", () => this.add(["BONUS"])),
      btn("btn sm", null, "+TU/B", "Add pair", () => this.add(["TOSS-UP", "BONUS"])),
      h("span.grow"),
      btn("btn sm icon", "trash", null, "Delete", () => this.deleteSelected())));
  }

  async deleteSelected() {
    const ids = this.selection();
    if (!ids.length || !(await confirm(null, h("div.row", icon("trash"), String(ids.length)), "purple"))) return;
    this.qs = this.qs.filter((q) => !ids.includes(q.id));
    this.sel.clear();
    this.cur = this.qs[0]?.id || null;
    this.drawRail(); this.drawCard(); this.status();
  }
}
