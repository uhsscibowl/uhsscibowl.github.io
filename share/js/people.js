// People (spec §2): the school roster; captains add students and manage them.
import { api } from "./api.js";
import { directory, state } from "./app.js";
import { ask, btn, clear, confirm, copyText, dialog, download, fail, h, icon, savedLater, shake, showCode, tagEditor, toast } from "./dom.js";
import { GRADES, myGrade } from "./settings.js";

export async function peopleScreen(panel) {
  const me = state.me;
  const cap = me.person.role === "captain";
  const [r, gr] = await Promise.all([api.get("/api/school"), api.get("/api/school/groups").catch(() => ({ groups: [] }))]);
  const reload = () => peopleScreen(panel);
  const picked = new Set();
  // several edits in a row: each saves at once, and one "Saved" comes 5 s after the last (dom.savedLater)
  const gradeSel = (p) => p.id === me.person.id ? myGrade(me) : h("select.box", { disabled: !cap || p.role !== "student", title: "Grade", onchange: async (e) => {
    try { await api.patch(`/api/people/${p.id}`, { grade: e.target.value || null }); p.grade = e.target.value || null; savedLater(); } catch (er) { fail(er); }
  } }, GRADES.map((g) => h("option", { value: g, selected: (p.grade || "") === g }, g || "–")));
  // initials (printed in PDFs when chosen): captains set them for everyone in the school; "NA" until set
  const initialsBox = (p) => cap ? h("input.box.mono.initials", { value: p.initials || "", placeholder: "NA", maxlength: 3, title: "Initials", size: 3,
    // letters only: spaces, periods and anything else never get in
    onbeforeinput: (e) => { if (e.data && /[^\p{L}]/u.test(e.data)) e.preventDefault(); },
    oninput: (e) => { const v = e.target.value.replace(/[^\p{L}]/gu, ""); if (v !== e.target.value) e.target.value = v; },
    onchange: async (e) => {
      const v = e.target.value.trim();
      if (v === (p.initials || "")) return;   // nothing changed: nothing to save
      try { await api.patch(`/api/people/${p.id}`, { initials: v }); p.initials = v || null; savedLater(); }
      catch (er) { shake(null, e.target); fail(er); e.target.value = p.initials || ""; }
    } }) : h("span.mono.soft", { title: "Initials" }, p.initials || "NA");
  // groups, like tags: a person can be in several; captains add (or make) and remove them
  const custom = gr.groups.filter((g) => g.kind === "custom");
  const groupBox = (p) => {
    const mine = custom.filter((g) => g.members.includes(p.id)).map((g) => g.name);
    const ed = tagEditor(mine, () => custom.map((g) => g.name), { prefix: "", ic: "users", readOnly: !cap, tip: (c) => `Groups (${c.length})`,
      onAdd: async (name) => {
        try {
          const g = custom.find((x) => x.name === name);
          const res = await api.post(`/api/people/${p.id}/groups`, g ? { group_id: g.id } : { name });
          const have = custom.find((x) => x.id === res.group_id);
          if (have) have.members.push(p.id); else custom.push({ id: res.group_id, name, kind: "custom", members: [p.id] });
          savedLater();
        } catch (er) { fail(er); }
      },
      onRemove: async (name) => {
        const g = custom.find((x) => x.name === name);
        if (!g) return;
        try { await api.del(`/api/people/${p.id}/groups/${g.id}`); g.members = g.members.filter((x) => x !== p.id); savedLater(); } catch (er) { fail(er); }
      } });
    return ed;
  };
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
    // their Discord name comes from their linked Discord account, not a box
    ib("star", "Make captain", async () => { if (await confirm(null, h("span.pill", icon("star"), p.username))) { try { await api.post(`/api/people/${p.id}/promote`, {}); reload(); } catch (er) { fail(er); } } }),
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

  // the first column: a captain's star, or a student's checkbox (captains)
  const first = (p) => h("td.first", p.role === "captain" ? h("span", { title: "Captain" }, icon("star")) : cap
    ? h("input.pick", { type: "checkbox", checked: picked.has(p.id), onclick: (e) => e.stopPropagation(), onchange: (e) => { e.target.checked ? picked.add(p.id) : picked.delete(p.id); drawBulk(); } }) : null);
  const discordOf = (p) => (p.discord ? h("span.mono.soft", { title: "Discord" }, icon("discord", "brands"), " ", p.discord) : null);
  const table = h("table.grid.people");
  // on a phone: the names; a tap on a row opens the rest of it
  const phone = window.matchMedia("(max-width: 700px)"), open = new Set();
  const drawPhone = () => clear(table,
    cap && students.length ? h("thead", h("tr", h("th", allBox), h("th", { colspan: 2 }, bulk))) : null,
    h("tbody", r.people.map((p) => {
      const on = open.has(p.id), flip = () => { on ? open.delete(p.id) : open.add(p.id); drawPhone(); };
      return [h("tr.click" + (p.id === me.person.id ? ".me" : ""), { onclick: flip }, first(p), h("td", h("b", p.username)),
        h("td.n", h("button.btn.flat.sm.icon", { type: "button", title: "Details", "aria-expanded": String(on) }, icon(on ? "caret-up" : "caret-down")))),
      on ? h("tr.breakdown", h("td", { colspan: 3 }, h("div.col", h("div.row", gradeSel(p), initialsBox(p), discordOf(p)), h("div.groups", groupBox(p)), actions(p)))) : null];
    })));
  const drawWide = () => clear(table,
    cap && students.length ? h("thead", h("tr", h("th", allBox), h("th", { colspan: 6 }, bulk))) : null,
    h("tbody", r.people.map((p) => h("tr" + (p.id === me.person.id ? ".me" : ""),
      first(p),
      h("td", h("b", p.username)),
      h("td", initialsBox(p)),
      h("td.groups", groupBox(p)),
      // filled for everyone who verified in the Discord server (the name comes from Discord)
      h("td", discordOf(p)),
      h("td", gradeSel(p)), h("td.n", actions(p))))));
  const drawTable = () => (phone.matches ? drawPhone() : drawWide());
  const turned = () => { if (table.isConnected) drawTable(); else phone.removeEventListener("change", turned); };
  phone.addEventListener("change", turned);
  drawTable();

  let deleted = null;
  if (cap && r.deleted?.length) deleted = h("section.section", { style: { marginTop: "16px" } }, h("h3", icon("user-slash")), h("div.row", r.deleted.map((p) =>
    h("span.pill", p.username, btn("btn flat sm icon", "rotate-left", null, "Undelete", async () => {
      try { showCode((await api.post(`/api/people/${p.id}/undelete`)).code, p.username); reload(); } catch (e) { fail(e); }
    }), p.role === "student" ? btn("btn flat sm icon", "eraser", null, "Erase", async () => {
      if (!(await confirm(`Erase ${p.username}?`, null, "purple"))) return;
      try { await api.post(`/api/people/${p.id}/erase`); reload(); } catch (e) { fail(e); }
    }) : null))));
  // new people join with the school's join code (the captain never sees their codes)
  const join = cap && r.school?.join_code ? (await import("./admin.js")).joinCode(r.school.join_code, () => api.post("/api/school/join-code")) : null;
  const year = cap ? btn("btn icon", "sun", null, "New school year", () => newYearDialog(r, reload)) : null;
  if (year && me.new_year_due) year.classList.add("hint");
  // a captain can also add one student at a time (their code is shown once)
  const addOne = cap ? (() => {
    const u = h("input.box.sm", { placeholder: "Username", size: 12, title: "3–10 lowercase letters" });
    const g = h("select.box.sm", { title: "Grade" }, GRADES.map((x) => h("option", { value: x }, x || "–")));
    const ini = h("input.box.sm.mono.initials", { placeholder: "NA", maxlength: 3, size: 3, title: "Initials",
      oninput: (e) => { e.target.value = e.target.value.replace(/[^\p{L}]/gu, ""); } });
    const go = btn("btn sm icon", "user-plus", null, "Add", async () => {
      const name = u.value.trim().toLowerCase();
      if (!/^[a-z]{3,10}$/.test(name)) { shake(go, u); return; }
      try {
        const res = await api.post("/api/school/people", { usernames: [name], grade: g.value || null });
        if (ini.value.trim()) await api.patch(`/api/people/${res.people[0].id}`, { initials: ini.value.trim() });
        showCode(res.people[0].code, name); directory(true); reload();
      }
      catch (er) { shake(go, u); fail(er); }
    });
    u.addEventListener("keydown", (e) => { if (e.key === "Enter") go.click(); });
    return h("span.row.addone", u, ini, g, go);
  })() : null;
  clear(panel, h("div.toolbar", h("span.pill", icon("school"), r.school?.name || ""), h("span.pill.sm", { title: `${r.people.length} members` }, icon("users"), String(r.people.length)),
    h("span.grow"), addOne, join, year),
    h("div", { style: { overflowX: "auto" } }, table), deleted);
}

/** The new school year, started by a captain (not by the calendar): each part is chosen here. */
function newYearDialog(r, reload) {
  const me = state.me;
  const st = { grades: true, dump: new Set(), delete_empty: false, purge_deleted: false, purge_dump: false, join_code: false, hand: false, successor: null, discord: "" };
  const graduating = me.person.grade === "12";
  const students = r.people.filter((p) => p.role === "student");
  const box = h("div.col.newyear");
  const check = (key, ic, label, extra = null) => h("label.row.check", h("input", { type: "checkbox", checked: !!st[key], onchange: (e) => { st[key] = e.target.checked; draw(); } }), icon(ic), " ", label, extra);
  let packets = [];
  const draw = () => clear(box,
    check("grades", "arrow-up", "Grades +1"),
    graduating ? check("hand", "star", "Pass captaincy") : null,
    graduating && st.hand ? h("div.row.indent",
      h("select.box", { title: "Captain", onchange: (e) => (st.successor = Number(e.target.value) || null) },
        h("option", { value: "" }, "–"), students.map((p) => h("option", { value: p.id, selected: st.successor === p.id }, p.username))),
      h("input.box.mono", { placeholder: "Discord", value: st.discord, oninput: (e) => (st.discord = e.target.value.trim()) })) : null,
    packets.length ? h("div.col", h("span.soft", icon("box-archive"), " Move to Dump"),
      h("div.row.indent", packets.map((p) => h("button.pill.sm" + (st.dump.has(p.id) ? ".b" : ".ghost"), { type: "button",
        onclick: () => { st.dump.has(p.id) ? st.dump.delete(p.id) : st.dump.add(p.id); draw(); } }, p.name)))) : null,
    check("delete_empty", "trash", "Empty packets"),
    // erased for good: what's in the Deleted packet, and what's in the Dump
    check("purge_deleted", "eraser", h("span", { title: "Delete permanently?" }, "Deleted ", icon("trash-can"))),
    check("purge_dump", "eraser", h("span", { title: "Delete permanently?" }, "Dump ", icon("box-archive"))),
    check("join_code", "arrows-rotate", "Join code"));
  api.get("/api/packets").then(({ packets: ps }) => {
    packets = ps.filter((p) => p.own && !p.kind && !p.published_at && p.can_manage && p.filled);
    draw();
  }).catch(() => {});
  const go = btn("btn solid", "sun", null, "New school year", async (e) => {
    if (st.hand && (!st.successor || !st.discord)) { shake(e.currentTarget, box.querySelectorAll(".indent select, .indent input")); return; }
    let unc = "keep";
    if (st.grades) {   // what happens to those who graduate (12 -> unc)
      const n = r.people.filter((p) => p.grade === "12" && p.role === "student").length;
      if (n) unc = (await choose(h("span", icon("graduation-cap"), " ", `${n} unc`), [["keep", "user-check", "Keep"], ["remove", "door-open", "Remove from school"]])) || "keep";
    }
    try {
      const res = await api.post("/api/school/new-year", { grades: st.grades, unc, dump: [...st.dump], delete_empty: st.delete_empty,
        purge_deleted: st.purge_deleted, purge_dump: st.purge_dump, join_code: st.join_code, successor: st.hand ? { id: st.successor, discord: st.discord } : null });
      d.close();
      state.me.new_year_due = false;
      document.querySelector('.tab[href="#/people"]')?.classList.remove("hint");
      if (res.successor) { location.reload(); return; }
      toast("Saved", "ok", 1200);
      reload();
    } catch (er) { fail(er); }
  });
  const d = dialog(h("h2", icon("sun"), " ", r.school?.name || ""), box, h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()), go));
  draw();
}

/** A small choice window: resolves to the chosen value, or null. */
function choose(title, options) {
  return new Promise((resolve) => {
    let v = null;
    const d = dialog(h("h2", title), h("div.row", options.map(([value, ic, label]) => btn("btn", ic, label, null, () => { v = value; d.close(); }))));
    d.addEventListener("close", () => resolve(v));
  });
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
