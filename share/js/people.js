// People (spec §2): the school roster; captains add students and manage them.
import { api } from "./api.js";
import { directory, state } from "./app.js";
import { ask, btn, clear, confirm, copyText, dialog, download, errText, fail, h, icon, shake, showCode, toast } from "./dom.js";
import { GRADES, myGrade } from "./settings.js";

export async function peopleScreen(panel) {
  const me = state.me;
  const cap = me.person.role === "captain";
  const r = await api.get("/api/school");
  const reload = () => peopleScreen(panel);
  const picked = new Set();
  const gradeSel = (p) => p.id === me.person.id ? myGrade(me) : h("select.box", { disabled: !cap || p.role !== "student", title: "Grade", onchange: async (e) => {
    try { await api.patch(`/api/people/${p.id}`, { grade: e.target.value || null }); toast("Saved", "ok", 900); } catch (er) { fail(er); }
  } }, GRADES.map((g) => h("option", { value: g, selected: (p.grade || "") === g }, g || "–")));
  // initials (printed in PDFs when chosen): captains set them for everyone in the school; "NA" until set
  const initialsBox = (p) => cap ? h("input.box.mono.initials", { value: p.initials || "", placeholder: "NA", maxlength: 3, title: "Initials", size: 3,
    onchange: async (e) => {
      const v = e.target.value.replace(/\./g, "").trim();
      try { await api.patch(`/api/people/${p.id}`, { initials: v }); p.initials = v || null; e.target.value = v; toast("Saved", "ok", 900); }
      catch (er) { shake(null, e.target); fail(er); e.target.value = p.initials || ""; }
    } }) : h("span.mono.soft", { title: "Initials" }, p.initials || "NA");
  const ib = (ic, title, fn) => btn("btn flat sm icon fw", ic, null, title, fn);
  const students = r.people.filter((p) => cap && p.role === "student");

  // one person, or every picked person, at a time
  const run = async (ids, fn) => { for (const id of ids) { try { await fn(id); } catch (e) { fail(e); break; } } };
  const name = (id) => r.people.find((p) => p.id === id)?.username || "";
  const ops = {
    codes: async (ids) => {
      if (!(await confirm("The old code stops working"))) return;
      const out = [];
      await run(ids, async (id) => out.push({ username: name(id), code: (await api.post(`/api/people/${id}/code`)).code }));
      if (out.length) codesDialog(out);
    },
    remove: async (ids) => {
      if (!(await confirm(null, names(ids)))) return;
      await run(ids, (id) => api.post(`/api/people/${id}/remove`));
      directory(true); reload();
    },
    del: async (ids) => {
      if (!(await confirm(null, names(ids), "purple"))) return;
      await run(ids, (id) => api.del(`/api/people/${id}`));
      directory(true); reload();
    },
  };
  const names = (ids) => h("div.row", ids.map((id) => h("span.pill.sm", name(id))));
  const actions = (p) => cap && p.role === "student" ? h("span.acts",
    ib("pen", "Rename", async () => { const u = await ask(null, "Username", p.username); if (u && u !== p.username) { try { await api.patch(`/api/people/${p.id}`, { username: u.trim().toLowerCase() }); reload(); } catch (er) { fail(er); } } }),
    ib("key", "New code", () => ops.codes([p.id])),
    ib("star", "Make captain", async () => { const d = await ask(p.username, "Discord"); if (d) { try { await api.post(`/api/people/${p.id}/promote`, { discord: d }); reload(); } catch (er) { fail(er); } } }),
    ib("door-open", "Remove from school", () => ops.remove([p.id])),
    ib("trash", "Delete", () => ops.del([p.id]))) : null;

  const bulk = h("div.row.bulk", { hidden: true });
  const drawBulk = () => {
    bulk.hidden = !picked.size;
    const ids = [...picked];
    clear(bulk, h("span.pill.sm", String(ids.length)),
      h("select.box", { title: "Grade", onchange: async (e) => {
        const g = e.target.value === "-" ? null : e.target.value;
        await run(ids, (id) => api.patch(`/api/people/${id}`, { grade: g }));
        reload();
      } }, h("option", { value: "", disabled: true, selected: true }, "Grade"), GRADES.map((g) => h("option", { value: g || "-" }, g || "–"))),
      ib("key", "New code", () => ops.codes(ids)),
      ib("door-open", "Remove from school", () => ops.remove(ids)),
      ib("trash", "Delete", () => ops.del(ids)));
  };
  const allBox = h("input", { type: "checkbox", title: "All", onchange: (e) => {
    students.forEach((p) => (e.target.checked ? picked.add(p.id) : picked.delete(p.id)));
    table.querySelectorAll("input.pick").forEach((c) => (c.checked = e.target.checked));
    drawBulk();
  } });

  const table = h("table.grid.people",
    cap && students.length ? h("thead", h("tr", h("th", allBox), h("th", { colspan: 5 }, bulk))) : null,
    h("tbody", r.people.map((p) => h("tr" + (p.id === me.person.id ? ".me" : ""),
      cap && students.length ? h("td", p.role === "student" ? h("input.pick", { type: "checkbox", onchange: (e) => { e.target.checked ? picked.add(p.id) : picked.delete(p.id); drawBulk(); } }) : null) : null,
      h("td", p.role === "captain" ? h("span", { title: "Captain" }, icon("star"), " ") : null, h("b", p.username)),
      h("td", initialsBox(p)),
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
      h("div.row", btn("btn icon", "person-cane", null, "Remove unc(s)", async () => {
        if (!(await confirm("Remove unc(s)?"))) return;
        try { const x = await api.post("/api/school/remove-unc"); toast(`−${x.removed}`, "ok"); reload(); } catch (e) { fail(e); }
      })));
    if (r.deleted?.length) deleted = h("section.section", h("h3", icon("user-slash")), h("div.row", r.deleted.map((p) =>
      h("span.pill", p.username, btn("btn flat sm icon", "rotate-left", null, "Undelete", async () => {
        try { showCode((await api.post(`/api/people/${p.id}/undelete`)).code, p.username); reload(); } catch (e) { fail(e); }
      }), p.role === "student" ? btn("btn flat sm icon", "eraser", null, "Erase", async () => {
        if (!(await confirm(`Erase ${p.username}?`, null, "purple"))) return;
        try { await api.post(`/api/people/${p.id}/erase`); reload(); } catch (e) { fail(e); }
      }) : null))));
  }
  const join = cap && r.school?.join_code ? (await import("./admin.js")).joinCode(r.school.join_code, () => api.post("/api/school/join-code")) : null;
  clear(panel, h("div.toolbar", h("span.pill", icon("school"), r.school?.name || ""), h("span.pill.sm", { title: `${r.people.length} members` }, icon("users"), String(r.people.length)),
    join ? h("span.grow") : null, join),
    h("div.editor", { style: { gridTemplateColumns: cap ? "1fr minmax(260px, 340px)" : "1fr" } }, h("div", { style: { overflowX: "auto" } }, table), cap ? h("div.col", addBox, deleted) : null));
}

/** New codes: "username [code]" per line, plus CSV and copy. */
export function codesDialog(people) {
  const csv = "username,code\n" + people.map((p) => `${p.username},${p.code}`).join("\n") + "\n";
  const d = dialog(h("div.codes", people.map((p) => [h("b", p.username), h("span.codebox", p.code)])),
    h("p.soft", "Will not be shown again"),
    h("div.actions",
      btn("btn", "file-csv", "CSV", "Download CSV", () => download(new Blob([csv], { type: "text/csv" }), "codes.csv")),
      btn("btn", "copy", null, "Copy", () => copyText(csv)),
      btn("btn solid icon", "check", null, "Done", () => d.close())));
}
