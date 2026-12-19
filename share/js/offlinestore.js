// Offline packets' storage (localStorage, `share.offline.<person id>`), kept apart from the editor so the shelf can list
// them without loading it.  See offline.js for the editor.
import { state } from "./app.js";
import { emptyQuestion, newId } from "./text.js";

export const FIELDS = ["id", "type", "subject", "subcategory", "kind", "stem", "options", "answer", "answer_text", "accept", "reject", "notes",
  "image", "parts", "dismissed"];
const key = () => `share.offline.${state.me?.person?.id || "anon"}`;

export const offline = {
  list() { try { return JSON.parse(localStorage.getItem(key()) || "[]"); } catch { return []; } },
  save(all) { localStorage.setItem(key(), JSON.stringify(all)); },
  get(id) { return this.list().find((p) => p.id === id) || null; },
  put(p) { const all = this.list().filter((x) => x.id !== p.id); all.unshift({ ...p, updated_at: new Date().toISOString() }); this.save(all); },
  remove(id) { this.save(this.list().filter((p) => p.id !== id)); },
  create(name) {
    const p = { id: "off-" + newId(), name: name.trim() || "Offline", created_at: new Date().toISOString(), questions: [] };
    for (const [t, s] of [["TOSS-UP", "Biology"], ["BONUS", "Biology"]]) p.questions.push(clean(emptyQuestion(t, s)));
    this.put(p);
    return p;
  },
};

export function clean(q) { return Object.fromEntries(FIELDS.map((k) => [k, structuredClone(q[k] ?? null)])); }

