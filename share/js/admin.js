// Admin dashboard (spec §12): schools, captains, people, community packets, limits, meters, AI settings.
import { api } from "./api.js";
import { ask, btn, clear, confirm, copyText, dialog, dropdown, fail, h, icon, seg, shake, showCode, sortable, toast } from "./dom.js";

const GIB = 1024 ** 3;

/** A small form in a popup: fields with a validity test; ✓ submits, and bad fields are outlined red. */
function formDialog(title, fields, submit) {
  const ok = btn("btn solid icon", "check", null, "Confirm", async () => {
    const bad = fields.filter((f) => f.ok && !f.ok()).map((f) => f.el);
    if (bad.length) { shake(ok, bad); return; }
    try { if ((await submit()) !== false) d.close(); } catch (e) { fail(e); }
  });
  const d = dialog(h("h2", title), h("form.col", { onsubmit: (e) => { e.preventDefault(); ok.click(); } }, fields.map((f) => f.el), h("button", { type: "submit", hidden: true })),
    h("div.actions", btn("btn icon", "xmark", null, "Cancel", () => d.close()), ok));
  setTimeout(() => fields[0]?.el.focus?.(), 0);
  return d;
}

/** Admin: every packet, read-only (for troubleshooting); opens in the editor, exports like anyone's.
 *  Click a column to sort by it (again to reverse); by default published packets come last. */
export async function allPacketsScreen(panel) {
  const { packets } = await api.get("/api/packets");
  let q = "", level = null, by = "status", desc = false;
  const list = h("div");
  const status = (p) => (p.published_at ? 2 : p.community ? 1 : 0);
  const KEYS = { status, name: (p) => p.name.toLowerCase(), school: (p) => p.school_name.toLowerCase(), level: (p) => p.level,
    count: (p) => p.filled, updated: (p) => p.updated_at || "" };
  const cmp = (a, b) => { const x = KEYS[by](a), y = KEYS[by](b); return x < y ? -1 : x > y ? 1 : 0; };
  const draw = () => {
    const shown = packets.filter((p) => (!q || (p.name + " " + p.school_name).toLowerCase().includes(q)) && (!level || p.level === level))
      .sort((a, b) => (desc ? -cmp(a, b) : cmp(a, b)) || a.school_name.localeCompare(b.school_name) || (b.updated_at || "").localeCompare(a.updated_at || ""));
    const th = (k, label, title) => h("th.sortable" + (by === k ? ".on" : ""), { title, onclick: () => { if (by === k) desc = !desc; else { by = k; desc = k === "updated"; } draw(); } },
      label, h("span.arrow" + (by === k ? "" : ".off"), icon(by === k && desc ? "caret-down" : "caret-up")));
    clear(list, shown.length ? h("div.scrollx", h("table.grid.board", h("thead", h("tr", th("status", icon("lock"), "Status"), th("name", "Packet"), th("school", "School"),
      th("level", "Level"), th("count", icon("layer-group"), "Questions (written/total)"), th("updated", icon("clock"), "Last edited"), h("th"))),
    // a thick line where the school changes, so each school's packets read as one block
    h("tbody", shown.map((p, i) => h("tr" + (i && shown[i - 1].school_id !== p.school_id ? ".schoolbreak" : ""),
      h("td", p.published_at ? h("span", { title: "Published" }, icon("lock")) : p.community ? h("span", { title: "Community" }, icon("people-group")) : null),
      h("td", h("a", { href: `#/p/${p.id}` }, p.kind === "dump" ? h("span", { title: "Unused questions" }, icon("box-archive")) : null, p.kind === "dump" ? " " : null, h("b", p.name))),
      h("td.soft", p.school_name), h("td", h("span.pill.sm." + (p.level === "HS" ? "b" : "tu"), p.level)),
      h("td.n.nw", { title: `${p.filled} written/${p.count} total` }, `${p.filled}/${p.count}`),
      h("td.soft.nw", (p.updated_at || "").slice(0, 10)),
      h("td.n", btn("btn flat sm icon", "download", null, "Export", async () => (await import("./exportdlg.js")).exportDialog([p])))))))) : h("p.soft", "No questions match"));
  };
  const search = h("input.box", { placeholder: "Search", oninput: (e) => { q = e.target.value.trim().toLowerCase(); draw(); } });
  const levels = seg([{ value: null, label: "All" }, { value: "HS", label: "HS" }, { value: "MS", label: "MS" }], null, (v) => { level = v; draw(); }, "sm");
  clear(panel, h("div.toolbar", search, levels, h("span.pill.sm", { title: `${packets.length} packets` }, icon("layer-group"), " ", packets.length)), list);
  draw();
}

export async function adminScreen(panel) {
  const s = await api.get("/api/admin");
  const reload = () => adminScreen(panel);
  const act = (fn) => async (...a) => { try { await fn(...a); reload(); } catch (e) { fail(e); } };
  const schoolSel = (cur, onChange, blank = "–") => h("select.box", { title: "School", onchange: (e) => onChange(Number(e.target.value) || null) },
    h("option", { value: "" }, blank), s.schools.filter((x) => x.active).map((x) => h("option", { value: x.id, selected: x.id === cur }, x.name)));
  const schoolName = (id) => s.schools.find((x) => x.id === id)?.name || "–";
  const GRADES = ["", "6", "7", "8", "9", "10", "11", "12", "unc"];
  const newGrade = () => h("select.box", { title: "Grade" }, GRADES.map((g) => h("option", { value: g }, g || "–")));
  const ib = (ic, title, fn) => btn("btn flat sm icon fw", ic, null, title, fn);   // fixed-width icon buttons
  const USER = /^[a-z]{3,10}$/, DISCORD = /^[a-z0-9_.]{2,32}$/;

  const addSchool = () => {
    const name = h("input.box", { placeholder: "School" });
    let level = "HS";
    formDialog(icon("school"), [{ el: name, ok: () => !!name.value.trim() },
      { el: seg([{ value: "HS", label: "HS" }, { value: "MS", label: "MS" }], level, (v) => (level = v)) }],
    async () => { await api.post("/api/admin/schools", { name: name.value.trim(), level }); reload(); });
  };
  const schools = h("section.section", h("h3", icon("school"), "Schools"),
    h("div.scrollx", h("table.grid", h("tbody", s.schools.map((x) => h("tr", { style: x.active ? null : { opacity: ".55" } },
      h("td", h("b", x.name)),
      h("td", seg([{ value: "HS", label: "HS" }, { value: "MS", label: "MS" }], x.level || "HS", act((v) => api.patch(`/api/admin/schools/${x.id}`, { level: v })), "sm")),
      h("td.n.nw", { title: `${x.people} members` }, icon("users"), " ", x.people), h("td.n.nw", { title: `${x.packets} packets` }, icon("layer-group"), " ", x.packets),
      h("td", x.active && x.join_code ? joinCode(x.join_code, () => api.post(`/api/admin/schools/${x.id}/join-code`)) : null),
      h("td.n.acts",
        ib("pen", "Rename", act(async () => { const n = await ask(null, "School", x.name); if (n) await api.patch(`/api/admin/schools/${x.id}`, { name: n }); })),
        ib(x.active ? "power-off" : "rotate-left", x.active ? "Deactivate" : "Reactivate", act(() => api.patch(`/api/admin/schools/${x.id}`, { active: !x.active }))),
        !x.people && !x.packets ? ib("trash", "Delete", act(async () => { if (await confirm(`Delete ${x.name}?`)) await api.del(`/api/admin/schools/${x.id}`); })) : null)))))));
  schools.querySelector("h3").append(h("span.grow"), btn("btn solid icon sm", "plus", null, "Add school", addSchool));

  // one window edits everything about a person: username, school, Discord (captains), grade, initials
  const editPerson = (p, captain) => {
    let sc = p.school_id;
    const sel = schoolSel(p.school_id, (v) => (sc = v), captain ? "School" : "No school");
    const un = h("input.box", { value: p.username, placeholder: "Username", title: "3–10 lowercase letters" });
    const dc = captain ? h("input.box.mono", { value: p.discord || "", placeholder: "Discord" }) : null;
    const gr = newGrade();
    gr.value = p.grade || "";
    const ini = h("input.box.initials", { value: p.initials || "", placeholder: "Initials", maxlength: 3, title: "1–3 letters",
      oninput: (e) => { e.target.value = e.target.value.replace(/[^\p{L}]/gu, ""); } });
    formDialog(icon("pen"), [{ el: un, ok: () => USER.test(un.value.trim().toLowerCase()) }, { el: sel, ok: () => !captain || !!sc },
      dc ? { el: h("label.row", icon("discord", "brands"), dc), ok: () => DISCORD.test(dc.value.trim().toLowerCase()) } : null,
      { el: h("div.row", gr, ini) }].filter(Boolean),
    async () => {
      const body = {};
      const u = un.value.trim().toLowerCase();
      if (u !== p.username) body.username = u;
      if ((gr.value || null) !== (p.grade || null)) body.grade = gr.value || null;
      if (ini.value.trim() !== (p.initials || "")) body.initials = ini.value.trim();
      if (dc && dc.value.trim().toLowerCase() !== (p.discord || "")) body.discord = dc.value.trim().toLowerCase();
      if (Object.keys(body).length) await api.patch(`/api/people/${p.id}`, body);
      if (sc !== p.school_id) await (sc ? api.post(`/api/admin/people/${p.id}/move`, { school_id: sc }) : api.post(`/api/people/${p.id}/remove`));
      reload();
    });
  };
  const personActions = (p, captain) => [
    ib("pen", "Edit", () => editPerson(p, captain)),
    ib("key", "New code", async () => { if (await confirm("The old code stops working")) { try { showCode((await api.post(`/api/people/${p.id}/code`)).code, p.username); } catch (e) { fail(e); } } }),
    !captain && p.school_id ? ib("star", "Make captain", act(async () => { const d = await ask(p.username, "Discord"); if (d) await api.post(`/api/people/${p.id}/promote`, { discord: d }); })) : null,
    captain ? ib("user-minus", "Demote", act(async () => { if (await confirm(`Demote ${p.username}?`)) await api.post(`/api/admin/people/${p.id}/demote`); })) : null,
    p.school_id ? ib("door-open", "Remove from school", act(async () => { if (await confirm(`Remove ${p.username}?`)) await api.post(`/api/people/${p.id}/remove`); })) : null,
    ib("trash", "Delete", act(async () => { if (await confirm(`Delete ${p.username}?`, null, "purple")) await api.del(`/api/people/${p.id}`); })),
  ];
  // by school (no school last), then by username
  const bySchool = (list) => [...list].sort((a, b) => (a.school_id ? 0 : 1) - (b.school_id ? 0 : 1)
    || schoolName(a.school_id).localeCompare(schoolName(b.school_id)) || a.username.localeCompare(b.username));
  const personRow = (p, captain) => h("tr",
    h("td", h("b", p.username)), h("td.soft", p.school_id ? schoolName(p.school_id) : "–"),
    h("td", captain && p.discord ? h("span.nw.mono", { title: "Discord" }, icon("discord", "brands"), " ", p.discord) : null),
    h("td.n", p.grade ? h("span.pill.sm", { title: "Grade" }, p.grade) : null),
    h("td.mono", { title: "Initials" }, p.initials || ""),
    h("td.n.acts", personActions(p, captain)));

  // captains
  const addCaptain = () => {
    let cs = null;
    const sel = schoolSel(null, (v) => (cs = v), "School");
    const cu = h("input.box", { placeholder: "Username" }), cd = h("input.box", { placeholder: "Discord" }), cg = newGrade();
    formDialog(icon("star"), [{ el: sel, ok: () => !!cs }, { el: cu, ok: () => USER.test(cu.value.trim().toLowerCase()) },
      { el: cd, ok: () => DISCORD.test(cd.value.trim().toLowerCase()) }, { el: cg }],
    async () => {
      const u = cu.value.trim().toLowerCase();
      const r = await api.post("/api/admin/captains", { school_id: cs, username: u, discord: cd.value.trim().toLowerCase(), grade: cg.value || null });
      reload(); showCode(r.code, u);
    });
  };
  const captains = h("section.section", h("h3", icon("star"), "Captains", h("span.grow"), btn("btn solid icon sm", "plus", null, "Add captain", addCaptain)),
    h("div.scrollx", h("table.grid", h("tbody", bySchool(s.captains).map((p) => personRow(p, true))))));

  // students (in a school or free-floating)
  const addStudent = () => {
    let ss = null;
    const sel = schoolSel(null, (v) => (ss = v), "No school");
    const su = h("input.box", { placeholder: "Username" }), sg = newGrade();
    formDialog(icon("user"), [{ el: sel }, { el: su, ok: () => USER.test(su.value.trim().toLowerCase()) }, { el: sg }], async () => {
      const u = su.value.trim().toLowerCase();
      const r = await api.post("/api/admin/people", { school_id: ss, username: u, grade: sg.value || null });
      reload(); showCode(r.code, u);
    });
  };
  const students = h("section.section", h("h3", icon("user"), "Students", h("span.grow"), btn("btn solid icon sm", "plus", null, "Add student", addStudent)),
    s.students.length ? h("div.scrollx", h("table.grid", h("tbody", bySchool(s.students).map((p) => personRow(p, false))))) : null);

  const deleted = s.deleted.length ? h("section.section", h("h3", icon("user-slash"), "Deleted"), h("div.row", s.deleted.map((p) =>
    h("span.pill", p.username, ib("rotate-left", "Undelete", async () => {
      try { showCode((await api.post(`/api/people/${p.id}/undelete`)).code, p.username); reload(); } catch (e) { fail(e); }
    }), ib("eraser", "Erase", act(async () => { if (await confirm(`Erase ${p.username}?`, null, "purple")) await api.del(`/api/admin/people/${p.id}`); })))))) : null;

  const community = s.community.length ? h("section.section", h("h3", icon("people-group"), "Community"),
    h("table.grid", h("tbody", s.community.map((p) => h("tr", h("td", h("b", p.name)), h("td.soft", p.school_name), h("td", p.published_at ? icon("lock") : null),
      h("td.n",
        btn("btn flat sm icon", "pen", null, "Rename", act(async () => { const n = await ask(null, "Name", p.name); if (n) await api.patch(`/api/packets/${p.id}`, { name: n }); })),
        p.published_at ? btn("btn flat sm icon", "lock-open", null, "Unpublish", act(async () => { if (await confirm("Unpublish to allow editing?")) await api.post(`/api/packets/${p.id}/unpublish`); }))
          : btn("btn flat sm icon", "bullhorn", null, "Publish", act(() => api.put(`/api/packets/${p.id}/publish`, { audience: "everyone" }))),
        !p.published_at ? btn("btn flat sm icon", "trash", null, "Delete", act(async () => { if (await confirm(p.name, h("p", "Export first?"), "purple")) await api.del(`/api/packets/${p.id}`); })) : null)))))) : null;

  // meters
  const m = s.meters;
  const meter = (name, used, limit, fmt = (x) => x.toLocaleString()) => {
    const f = used == null || !limit ? 0 : used / limit;
    return h("div.meter" + (f >= 1 ? ".full" : f >= 0.8 ? ".hot" : ""), h("b", name), h("div.bar", h("i", { style: { width: `${Math.min(100, f * 100).toFixed(1)}%` } })),
      h("span.v", used == null ? "? / " + fmt(limit) : `${fmt(used)} / ${fmt(limit)}`));
  };
  const gb = (x) => (x / GIB).toFixed(2) + " GiB";
  const set = s.settings;
  const usage = h("section.section", h("h3", icon("gauge-high"), "Usage"),
    meter("Turso storage", m.turso_storage_bytes[0], m.turso_storage_bytes[1], gb),
    meter("Rows read", ...m.turso_rows_read), meter("Rows written", ...m.turso_rows_written),
    meter("Modal credit", m.modal_credit_usd[0], m.modal_credit_usd[1], (x) => "$" + Number(x).toFixed(2)),
    meter("Volume", m.volume_bytes[0], m.volume_bytes[1], gb),
    h("div.row", Object.entries(m.volume_detail).map(([k, v]) => h("span.pill.sm", k, " ", gb(v)))),
    h("div.row", h("span.pill.sm", icon("file-pdf"), ` ${s.compile.n} · ${Math.round(s.compile.s)} s`)));
  // settings: every field saves when changed; until then (while typing) it is outlined red
  const saveSetting = async (body, el) => {
    try { await api.put("/api/admin/settings", body); Object.assign(set, body); el?.classList.remove("unsaved"); toast("Saved", "ok", 1000); return true; }
    catch (er) { fail(er); return false; }
  };

  // read-only: allowances and guards come from the code (asked for in chat), so the dashboard can't drift from it
  const row = (label, value) => h("tr", h("td.soft", label), h("td.n.mono", value));
  const limits = h("section.section", h("h3", icon("shield-halved"), "Limits"),
    h("table.grid.kvtable", h("tbody",
      row("Turso bytes", gb(set.allowances.turso_storage_bytes)), row("Rows read", set.allowances.turso_rows_read.toLocaleString()),
      row("Rows written", set.allowances.turso_rows_written.toLocaleString()), row("Modal dollars", "$" + set.allowances.modal_credit_usd),
      row("Volume GiB", String(set.allowances.volume_gib)),
      Object.entries(set.guards).map(([k, v]) => row(h("span", "Guard ", h("span.mono", k)), `${Math.round(v * 100)}%`)))));
  // shown with errors and in the tutorial: who to contact about bugs
  // Discord: the admin (one of the captains: errors ping them, messages name them) and the bot's channels
  const contact = h("section.section", h("h3", icon("discord"), "Discord"), h("div.bigspin", icon("spinner")));
  (async () => {
    let d;
    try { d = await api.get("/api/admin/discord"); } catch (e) { clear(contact, h("h3", icon("discord"), "Discord")); return; }
    const put = async (body) => { try { await api.put("/api/admin/discord", body); toast("Saved", "ok", 1000); } catch (e) { fail(e); } };
    const who = dropdown(() => d.captains.map((c) => ({ key: c.id, label: `${c.username}${c.school ? ` (${c.school})` : ""}`, icon: c.discord_id ? "link" : "user" })),
      d.config.admin_person || null, (o) => put({ admin_person: o.key }), "Admin");
    const pickCh = (group, key, type) => dropdown(() => d.channels.filter((c) => c.type === type).map((c) => ({ key: c.id, label: (type === 4 ? "" : "#") + c.name })),
      (d.config[group] || {})[key] || null, (o) => put({ [group]: { [key]: o.key } }), key);
    clear(contact, h("h3", icon("discord"), "Discord"), h("table.grid.kvtable", h("tbody",
      h("tr", h("td.soft", "Admin"), h("td", who)),
      d.channels.length ? [
        h("tr", h("td.soft", "Verify"), h("td", pickCh("channels", "verify", 0))),
        h("tr", h("td.soft", "Roundshare"), h("td", pickCh("channels", "roundshare", 0))),
        h("tr", h("td.soft", "Info"), h("td", pickCh("channels", "info", 0))),
        h("tr", h("td.soft", "Captains"), h("td", pickCh("channels", "captains", 0))),
        h("tr", h("td.soft", "Admin channel"), h("td", pickCh("channels", "admin", 0))),
        h("tr", h("td.soft", "Packets"), h("td", pickCh("categories", "packets", 4))),
        h("tr", h("td.soft", "Scrims"), h("td", pickCh("categories", "voice", 4)))] : null)));
  })();
  // Pacific hours when one web container stays up (no wait for the first visit), from the code
  const warm = h("section.section", h("h3", icon("fire"), "Warm hours"), h("b.mono", { title: "Pacific time" }, set.warm_hours || "–"));
  const code = h("section.section", h("h3", icon("key"), "Admin code"),
    btn("btn", "rotate", null, "Rotate", async () => { if (await confirm("The old code stops working")) { try { showCode((await api.post("/api/admin/code")).code); } catch (e) { fail(e); } } }));

  // official roundshares: the season's first date (fixed), its last date and the next season's first date
  const seasonBox = h("section.section", h("h3", icon("award"), "Season"), h("div.bigspin", icon("spinner")));
  const drawSeason = async () => {
    let se;
    try { se = (await api.get("/api/admin/official")).seasons.at(-1); } catch (e) { fail(e); return; }
    const us = (iso) => { const [y, m, d] = iso.split("-"); return `${+m}/${+d}/${y}`; };
    const put = async (body) => { try { await api.put("/api/admin/official", { start: se.start, ...body }); toast("Saved", "ok", 1000); drawSeason(); } catch (e) { fail(e); drawSeason(); } };
    // the last date: any due date of the season before the next season's first date
    const ends = [];
    for (let d = new Date(se.start + "T12:00:00Z"); d.toISOString().slice(0, 10) < se.next; d.setUTCDate(d.getUTCDate() + 14)) ends.push(d.toISOString().slice(0, 10));
    const end = dropdown(() => ends.map((d, i) => ({ key: d, label: `${us(d)} (#${i + 1})` })), se.end, (o) => put({ end: o.key }), "Last");
    const next = h("input.box.mono", { type: "date", value: se.next, min: se.end, onchange: (e) => e.target.value && put({ next: e.target.value }) });
    clear(seasonBox, h("h3", icon("award"), "Season"), h("table.grid.kvtable", h("tbody",
      h("tr", h("td.soft", "First"), h("td.mono", us(se.start))),
      h("tr", h("td.soft", "Last"), h("td", end)),
      h("tr", h("td.soft", "Next"), h("td", next)))));
  };
  drawSeason();

  clear(panel, h("div.masonry", schools, captains, students, deleted, community, usage, limits, contact, seasonBox, warm, code));
  void seg;
}

/** Admin: the AI, read-only (changes are made in code): usage today, the settings in force, each model's free-tier limits. */
export async function aiScreen(panel) {
  const s = await api.get("/api/admin");
  const set = s.settings;
  const today = Object.fromEntries(s.ai.today.map((r) => [r.model, r]));
  const n = (x) => (x == null ? "–" : Number(x).toLocaleString());
  const of = (u, l) => h("td.n.nw", h("b", n(u)), h("span.soft", ` / ${l ? n(l) : "∞"}`));
  const f = s.ai.tokens_today / (set.ai_global_daily_tokens || 1);
  const models = Object.entries(set.ai_models);
  const prov = (lim) => h("span.pill.sm" + (lim.provider === "google" ? ".b" : ".tu"), lim.provider === "google" ? "Google" : "Groq");

  const usage = h("section.section.wide", h("h3", icon("gauge-high"), "Usage"),
    h("div.meter" + (f >= 1 ? ".full" : f >= 0.8 ? ".hot" : ""), h("b", "Tokens today"), h("div.bar", h("i", { style: { width: `${Math.min(100, f * 100).toFixed(1)}%` } })),
      h("span.v", `${n(s.ai.tokens_today)} / ${n(set.ai_global_daily_tokens)}`)),
    h("div.row", h("span.pill.sm", { title: "Captain reviews used" }, icon("list-check"), ` ${s.ai.reviews} / ${set.review_daily_site}`),
      h("span.pill.sm", { title: `${s.ai.google_keys ?? 1} Google keys` }, icon("key"), ` ${s.ai.google_keys ?? 1}`)),
    h("div.scrollx", h("table.grid.aitable", h("thead", h("tr", h("th", "Model"), h("th"),
      h("th.n", "RPM"), h("th.n", "TPM"), h("th.n", "RPD"), h("th.n", "TPD"))),
    h("tbody", models.map(([id, lim]) => {
      const t = today[id] || { requests: 0, tokens: 0 }, mn = s.ai.minute[id] || { requests: 0, tokens: 0 };
      return h("tr", h("td.mono", id), h("td", prov(lim)), of(mn.requests, lim.rpm), of(mn.tokens, lim.tpm), of(t.requests, lim.rpd), of(t.tokens, lim.tpd));
    })))));

  const kv = (label, value) => h("div.kv", h("span.soft", label), h("b.mono", value));
  const order = (label, list) => h("div.kv", h("span.soft", label),
    h("div.row.aiorder", (Array.isArray(list) ? list : [list]).filter(Boolean).map((m, i) => h("span.pill.sm", h("b", `${i + 1}`), " ", h("span.mono", m)))));
  const settings = h("section.section", h("h3", icon("sliders"), "Settings"),
    kv("Daily tokens per student", n(set.ai_user_daily_tokens)), kv("Daily tokens site-wide", n(set.ai_global_daily_tokens)),
    kv("Captain reviews", n(set.review_daily_person)), kv("Site reviews", n(set.review_daily_site)),
    kv("Check gap", `${set.check_gap_seconds ?? 15} s`),
    order("Check order", set.ai_order_check), order("Visual order", set.ai_order_visual),
    order("Classification", set.ai_model_classify), order("Review", set.ai_model_review),
    kv("Guard", `${Math.round((set.guards?.ai ?? 0.95) * 100)}%`));

  const limits = h("section.section", h("h3", icon("shield-halved"), "Limits"),
    h("div.scrollx", h("table.grid.aitable", h("thead", h("tr", h("th", "Model"), h("th"), h("th.n", "RPM"), h("th.n", "TPM"), h("th.n", "RPD"), h("th.n", "TPD"),
      h("th", { title: "Images" }, icon("image")), h("th", "Reasoning"))),
    h("tbody", models.map(([id, lim]) => h("tr", h("td.mono", id), h("td", prov(lim)),
      ...["rpm", "tpm", "rpd", "tpd"].map((k) => h("td.n.mono", lim[k] ? n(lim[k]) : "∞")),
      h("td", lim.vision ? icon("check") : null), h("td.soft", lim.reasoning || "–")))))));

  clear(panel, h("div.masonry", usage, settings, limits));
}

/** A school's join code (anyone who types it at sign-in makes their own student account), with copy and reset. */
export function joinCode(code, reset) {
  // a click on the code copies it
  const box = h("button.codebox.sm.copyable", { type: "button", title: "Copy", onclick: () => copyText(box.textContent) }, code);
  return h("span.row.nw", box,
    btn("btn flat sm icon", "arrows-rotate", null, "New code", async () => {
      if (!(await confirm("The old code stops working"))) return;
      try { box.textContent = (await reset()).join_code; } catch (e) { fail(e); }
    }));
}
