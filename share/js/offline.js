// Offline packets: written in this browser with the normal editor, with or without internet, and merged into a real
// packet by hand (never automatically).  They live in localStorage (`share.offline.<person id>`); nothing is sent to
// the server until "Merge".  No AI here: checks and reviews need the server.
import { api, cache } from "./api.js";
import { setLeaveGuard, state } from "./app.js";
import { btn, closePop, confirm, fail, h, icon, picker, popover, toast } from "./dom.js";
import { Editor } from "./editor.js";
import { FIELDS, clean, offline } from "./offlinestore.js";
import { canon } from "./text.js";

export class OfflineEditor extends Editor {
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
    toast("Saved", "ok", 900);
  }

  topbar() {
    const p = this.p;
    const name = h("input.pname", { value: p.name, size: Math.min(24, Math.max(8, p.name.length)),
      onchange: (e) => { p.name = e.target.value.trim() || p.name; offline.put({ ...offline.get(p.id), name: p.name }); } });
    return h("div.topbar",
      btn("btn icon flat", "arrow-left", null, "Packets", () => { location.hash = "#/packets"; }),
      h("span.pill", { title: "Offline packet" }, icon("plug-circle-xmark")),
      name, p.difficulty ? h("span.pill.sm", p.difficulty) : null,
      h("span.sep"),
      // into a real packet, when there is internet: the questions are added at its end
      btn("btn icon", "code-merge", null, "Merge", (e) => this.mergePop(e.currentTarget)),
      btn("btn icon", "trash", null, "Delete packet", async () => {
        if (!(await confirm(null, h("div.row", icon("plug-circle-xmark"), h("b", p.name)), "purple"))) return;
        offline.remove(p.id); this.qs = []; this.loadedOrder = ""; location.hash = "#/packets";
      }),
      h("span.grow"), this.discardBtn, this.unsaved, this.saveBtn);
  }

  async mergePop(anchor) {
    if (this.dirty()) { toast("Save first", "warn"); return; }
    if (cache.stale || !navigator.onLine) { fail({ code: "offline" }); return; }
    let targets;
    try { targets = (await api.get("/api/packets")).packets.filter((x) => x.can_edit && !x.published_at && x.kind !== "deleted"); }
    catch (e) { fail(e); return; }
    popover(anchor, picker("Packet", () => targets.map((x) => ({ key: x.id, label: `${x.name} (${x.school_name})`, icon: "layer-group" })), async (o) => {
      closePop();
      const rows = this.qs.filter((q) => q.stem.trim() || q.answer.trim()).map((q) => ({ q: Object.fromEntries(FIELDS.filter((k) => k !== "id").map((k) => [k, q[k]])) }));
      if (!rows.length) return;
      try {
        const r = await api.post("/api/import/commit", { packet_id: o.key, rows });
        toast(`+${r.created}`, "ok");
        // merged: keep this offline packet, or throw it away now
        if (await confirm(null, h("div.row", icon("trash"), icon("plug-circle-xmark"), h("b", this.p.name)), "purple")) {
          offline.remove(this.p.id); this.qs = []; this.loadedOrder = "";
        }
        location.hash = `#/p/${o.key}`;
      } catch (e) { fail(e); }
    }));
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
