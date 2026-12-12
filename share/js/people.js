// People (spec §2): the school roster; captains add students and manage them.
import { api } from "./api.js";
import { directory, state } from "./app.js";
import { ask, btn, clear, closePop, confirm, dialog, download, errText, fail, h, icon, popover, showCode, toast } from "./dom.js";

const GRADES = ["", "6", "7", "8", "9", "10", "11", "12", "unc"];

export async function peopleScreen(panel) {
  const me = state.me;
  const cap = me.person.role === "captain";
  const r = await api.get("/api/school");
  const reload = () => peopleScreen(panel);
  const gradeSel = (p) => h("select.box", { disabled: !cap || p.role !== "student", title: "Grade", onchange: async (e) => {
    try { await api.patch(`/api/people/${p.id}`, { grade: e.target.value || null }); } catch (er) { fail(er); }
  } }, GRADES.map((g) => h("option", { value: g, selected: (p.grade || "") === g }, g || "–")));
  const actions = (p) => cap && p.role === "student" ? btn("btn icon flat sm", "ellipsis", null, "More", (e) => popover(e.currentTarget, h("div.menu",
    h("button", { type: "button", onclick: async () => { closePop(); const u = await ask(null, "Username", p.username); if (u && u !== p.username) { try { await api.patch(`/api/people/${p.id}`, { username: u.trim().toLowerCase() }); reload(); } catch (er) { fail(er); } } } }, icon("pen"), "Rename"),
    h("button", { type: "button", onclick: async () => { closePop(); if (await confirm("The old code stops working")) { try { showCode((await api.post(`/api/people/${p.id}/code`)).code, p.username); } catch (er) { fail(er); } } } }, icon("key"), "New code"),
    h("button", { type: "button", onclick: async () => { closePop(); const d = await ask(p.username, "Discord"); if (d) { try { await api.post(`/api/people/${p.id}/promote`, { discord: d }); reload(); } catch (er) { fail(er); } } } }, icon("star"), "Make captain"),
    h("button", { type: "button", onclick: async () => { closePop(); if (await confirm(`Remove ${p.username}?`)) { try { await api.post(`/api/people/${p.id}/remove`); reload(); } catch (er) { fail(er); } } } }, icon("user-minus"), "Remove"),
    h("button", { type: "button", onclick: async () => { closePop(); if (await confirm(`Delete ${p.username}?`, null, "purple")) { try { await api.del(`/api/people/${p.id}`); reload(); } catch (er) { fail(er); } } } }, icon("trash"), "Delete")))) : null;

  const table = h("table.grid", h("tbody", r.people.map((p) => h("tr" + (p.id === me.person.id ? ".me" : ""),
    h("td", p.role === "captain" ? h("span", { title: "Captain" }, icon("star"), " ") : null, h("b", p.username)),
    h("td", p.discord ? h("span.mono.soft", icon("comment"), " ", p.discord) : null),
    h("td", gradeSel(p)), h("td.n", actions(p))))));

  let addBox = null, deleted = null;
  if (cap) {
    const ta = h("textarea.box", { rows: 4, placeholder: "Usernames", style: { width: "100%" } });
    const grade = h("select.box", { title: "Grade" }, GRADES.map((g) => h("option", { value: g }, g || "–")));
    const err = h("div.row");
    addBox = h("section.section", h("h3", icon("user-plus")), ta, h("div.row", grade, h("span.grow"),
      btn("btn solid", "plus", null, "Add", async () => {
        const usernames = ta.value.split(/[\s,;]+/).map((u) => u.trim().toLowerCase()).filter(Boolean);
        if (!usernames.length) return;
        try {
          const res = await api.post("/api/school/people", { usernames, grade: grade.value || null });
          codesDialog(res.people);
          ta.value = "";
          directory(true);
          reload();
        } catch (e) {
          if (e.code === "usernames" && e.detail) {
            clear(err, ...[["bad", "Invalid username"], ["taken", "Username taken"], ["duplicate", "Duplicate"]].flatMap(([k, t]) =>
              (e.detail[k] || []).map((u) => h("span.pill.sm.bad", `${t}: ${u}`))));
          } else toast(errText(e), "bad");
        }
      })), err,
      h("div.row", btn("btn sm", "graduation-cap", "unc", "Remove unc", async () => {
        if (!(await confirm("Remove unc?"))) return;
        try { const x = await api.post("/api/school/remove-unc"); toast(`−${x.removed}`, "ok"); reload(); } catch (e) { fail(e); }
      })));
    if (r.deleted?.length) deleted = h("section.section", h("h3", icon("user-slash")), h("div.row", r.deleted.map((p) =>
      h("span.pill", p.username, btn("btn flat sm icon", "rotate-left", null, "Undelete", async () => {
        try { showCode((await api.post(`/api/people/${p.id}/undelete`)).code, p.username); reload(); } catch (e) { fail(e); }
      })))));
  }
  clear(panel, h("div.toolbar", h("span.pill", icon("school"), r.school?.name || ""), h("span.pill.sm", { title: "Members" }, icon("users"), String(r.people.length))),
    h("div.editor", { style: { gridTemplateColumns: cap ? "1fr minmax(260px, 340px)" : "1fr" } }, table, cap ? h("div.col", addBox, deleted) : null));
}

function codesDialog(people) {
  const csv = "username,code\n" + people.map((p) => `${p.username},${p.code}`).join("\n") + "\n";
  const d = dialog(h("table.grid", h("tbody", people.map((p) => h("tr", h("td", h("b", p.username)), h("td", h("span.codebox", p.code)))))),
    h("p.soft", "Will not be shown again"),
    h("div.actions",
      btn("btn", "file-csv", "CSV", "Download CSV", () => download(new Blob([csv], { type: "text/csv" }), "codes.csv")),
      btn("btn", "copy", null, "Copy", () => { navigator.clipboard.writeText(csv); toast("Copied", "ok"); }),
      btn("btn solid icon", "check", null, "Done", () => d.close())));
}
