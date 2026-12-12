// Admin dashboard (spec §12): schools, captains, people, community packets, limits, meters, AI settings.
import { api } from "./api.js";
import { ask, btn, clear, confirm, fail, h, icon, seg, showCode, toast } from "./dom.js";

const GIB = 1024 ** 3;

export async function adminScreen(panel) {
  const s = await api.get("/api/admin");
  const reload = () => adminScreen(panel);
  const act = (fn) => async (...a) => { try { await fn(...a); reload(); } catch (e) { fail(e); } };
  const schoolSel = (cur, onChange) => h("select.box", { onchange: (e) => onChange(Number(e.target.value)) },
    h("option", { value: "" }, "–"), s.schools.filter((x) => x.active).map((x) => h("option", { value: x.id, selected: x.id === cur }, x.name)));
  const schoolName = (id) => s.schools.find((x) => x.id === id)?.name || "–";

  // schools
  const newSchool = h("input.box", { placeholder: "School" });
  const schools = h("section.section", h("h3", icon("school"), "Schools"),
    h("table.grid", h("tbody", s.schools.map((x) => h("tr", { style: x.active ? null : { opacity: ".55" } },
      h("td", h("b", x.name)), h("td.n", { title: "Members" }, icon("users"), " ", x.people), h("td.n", { title: "Packets" }, icon("layer-group"), " ", x.packets),
      h("td.n",
        btn("btn flat sm icon", "pen", null, "Rename", act(async () => { const n = await ask(null, "School", x.name); if (n) await api.patch(`/api/admin/schools/${x.id}`, { name: n }); })),
        btn("btn flat sm icon", x.active ? "power-off" : "rotate-left", null, x.active ? "Deactivate" : "Reactivate", act(() => api.patch(`/api/admin/schools/${x.id}`, { active: !x.active }))),
        !x.people && !x.packets ? btn("btn flat sm icon", "trash", null, "Delete", act(async () => { if (await confirm(`Delete ${x.name}?`)) await api.del(`/api/admin/schools/${x.id}`); })) : null))))),
    h("div.row", newSchool, btn("btn solid icon", "plus", null, "Add school", act(async () => { if (newSchool.value.trim()) await api.post("/api/admin/schools", { name: newSchool.value }); }))));

  // captains
  const cu = h("input.box", { placeholder: "Username", size: 10 }), cd = h("input.box", { placeholder: "Discord", size: 14 });
  let cs = null;
  const capSchool = schoolSel(null, (v) => (cs = v));
  const personActions = (p, captain) => [
    btn("btn flat sm icon", "pen", null, "Rename", act(async () => { const n = await ask(null, "Username", p.username); if (n) await api.patch(`/api/people/${p.id}`, { username: n.toLowerCase() }); })),
    captain ? btn("btn flat sm icon", "comment", null, "Discord", act(async () => { const n = await ask(null, "Discord", p.discord || ""); if (n) await api.patch(`/api/people/${p.id}`, { discord: n }); })) : null,
    btn("btn flat sm icon", "key", null, "New code", async () => { if (await confirm("The old code stops working")) { try { showCode((await api.post(`/api/people/${p.id}/code`)).code, p.username); } catch (e) { fail(e); } } }),
    captain ? btn("btn flat sm icon", "user-minus", null, "Demote", act(async () => { if (await confirm(`Demote ${p.username}?`)) await api.post(`/api/admin/people/${p.id}/demote`); })) : null,
    p.school_id ? btn("btn flat sm icon", "door-open", null, "Remove", act(async () => { if (await confirm(`Remove ${p.username}?`)) await api.post(`/api/people/${p.id}/remove`); })) : null,
    btn("btn flat sm icon", "trash", null, "Delete", act(async () => { if (await confirm(`Delete ${p.username}?`, null, "purple")) await api.del(`/api/people/${p.id}`); })),
  ];
  const captains = h("section.section", h("h3", icon("star"), "Captains"),
    h("table.grid", h("tbody", s.captains.map((p) => h("tr", h("td", h("b", p.username)), h("td", schoolName(p.school_id)),
      h("td.mono.soft", p.discord || ""), h("td.n", personActions(p, true)))))),
    h("div.row", capSchool, cu, cd, btn("btn solid icon", "plus", null, "Add captain", async () => {
      try { const r = await api.post("/api/admin/captains", { school_id: cs, username: cu.value.trim().toLowerCase(), discord: cd.value.trim() }); showCode(r.code, cu.value); reload(); }
      catch (e) { fail(e); }
    })));

  const free = h("section.section", h("h3", icon("user"), "No school"),
    s.free.length ? h("table.grid", h("tbody", s.free.map((p) => h("tr", h("td", h("b", p.username)), h("td", schoolSel(null, act((v) => api.post(`/api/admin/people/${p.id}/move`, { school_id: v })))),
      h("td.n", personActions(p, false)))))) : h("span.soft", "∅"));

  const deleted = s.deleted.length ? h("section.section", h("h3", icon("user-slash"), "Deleted"), h("div.row", s.deleted.map((p) =>
    h("span.pill", p.username, btn("btn flat sm icon", "rotate-left", null, "Undelete", async () => {
      try { showCode((await api.post(`/api/people/${p.id}/undelete`)).code, p.username); reload(); } catch (e) { fail(e); }
    }))))) : null;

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
  const today = Object.fromEntries(s.ai.today.map((r) => [r.model, r]));
  const ai = h("section.section", h("h3", icon("wand-magic-sparkles"), "AI"),
    meter("Tokens today", s.ai.tokens_today, set.ai_global_daily_tokens),
    h("div", { style: { overflowX: "auto" } }, h("table.grid", { style: { fontSize: ".8rem" } }, h("thead", h("tr", h("th", ""), h("th.n", "RPM"), h("th.n", "TPM"), h("th.n", "RPD"), h("th.n", "TPD"))),
      h("tbody", Object.entries(set.ai_models).map(([id, lim]) => {
        const t = today[id] || { requests: 0, tokens: 0 }, mn = s.ai.minute[id] || { requests: 0, tokens: 0 };
        const cell = (u, l) => h("td.n", `${u}/${l || "∞"}`);
        return h("tr", h("td.mono", id), cell(mn.requests, lim.rpm), cell(mn.tokens, lim.tpm), cell(t.requests, lim.rpd), cell(t.tokens, lim.tpd));
      })))),
    h("div.row", h("span.pill.sm", icon("list-check"), ` ${s.ai.reviews}/${set.review_daily_site}`)));

  // settings
  const num = (label, key, path = null) => {
    const val = path ? set[key][path] : set[key];
    return h("label.row", h("span", { style: { minWidth: "13em" } }, label), h("input.box.mono", { type: "number", step: "any", value: val, style: { width: "12em" }, onchange: async (e) => {
      const v = Number(e.target.value);
      const body = path ? { [key]: { ...set[key], [path]: v } } : { [key]: v };
      try { await api.put("/api/admin/settings", body); if (path) set[key][path] = v; else set[key] = v; toast("Saved", "ok", 1000); } catch (er) { fail(er); }
    } }));
  };
  const listSetting = (label, key) => h("label.row", h("span", { style: { minWidth: "13em" } }, label),
    h("input.box.mono", { value: Array.isArray(set[key]) ? set[key].join(", ") : set[key], style: { flex: 1, minWidth: "16em" }, onchange: async (e) => {
      const v = Array.isArray(set[key]) ? e.target.value.split(",").map((x) => x.trim()).filter(Boolean) : e.target.value.trim();
      try { await api.put("/api/admin/settings", { [key]: v }); set[key] = v; toast("Saved", "ok", 1000); } catch (er) { fail(er); }
    } }));
  const modelsTA = h("textarea.box.mono", { rows: 10, style: { width: "100%", fontSize: ".8rem" }, value: JSON.stringify(set.ai_models, null, 1) });
  const aiSettings = h("section.section", h("h3", icon("sliders"), "AI"),
    num("Daily tokens per student", "ai_user_daily_tokens"), num("Daily tokens site-wide", "ai_global_daily_tokens"),
    num("Daily reviews", "review_daily_site"),
    listSetting("Check order", "ai_order_check"), listSetting("Visual order", "ai_order_visual"),
    listSetting("Classification", "ai_model_classify"), listSetting("Review", "ai_model_review"),
    modelsTA, h("div.row", h("span.grow"), btn("btn solid icon", "floppy-disk", null, "Save models", async () => {
      try { await api.put("/api/admin/settings", { ai_models: JSON.parse(modelsTA.value) }); toast("Saved", "ok"); } catch (e) { toast(e instanceof SyntaxError ? "Invalid JSON" : "Failed", "bad"); }
    })));
  const limits = h("section.section", h("h3", icon("shield-halved"), "Limits"),
    num("Turso bytes", "allowances", "turso_storage_bytes"), num("Rows read", "allowances", "turso_rows_read"),
    num("Rows written", "allowances", "turso_rows_written"), num("Modal dollars", "allowances", "modal_credit_usd"),
    num("Volume GiB", "allowances", "volume_gib"),
    Object.keys(set.guards).map((k) => num(`Guard ${k}`, "guards", k)));
  const code = h("section.section", h("h3", icon("key"), "Admin code"),
    btn("btn", "rotate", null, "Rotate", async () => { if (await confirm("The old code stops working")) { try { showCode((await api.post("/api/admin/code")).code); } catch (e) { fail(e); } } }));

  clear(panel, h("div.sections", schools, captains, free, deleted, community, usage, ai, aiSettings, limits, code));
  void seg;
}
