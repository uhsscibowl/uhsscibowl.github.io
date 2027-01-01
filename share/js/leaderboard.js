// Leaderboard (spec §7.2): usernames × subjects, week / month / year, everyone or own school.
import { api } from "./api.js";
import { state } from "./app.js";
import { clear, closePop, h, icon, popover, seg } from "./dom.js";
import { SHORT } from "./text.js";

export async function leaderboardScreen(panel) {
  let win = sessionStorage.getItem("share.lbw") || "week", scope = sessionStorage.getItem("share.lbs") || "all", group = sessionStorage.getItem("share.lbb") || "people";
  const table = h("div");
  const span = h("div.lbdates", "?/?/??–?/?/??");   // which dates "Week" means (placeholders until they come: no jump)
  const us = (iso) => { const [y, m, d] = iso.split("-"); return `${+m}/${+d}/${y.slice(2)}`; };
  // click a column to sort by it (again to reverse); the total is the default
  let by = "total", desc = true, r = null;
  const value = (row, k) => (k === "total" ? row.total : k === "username" ? row.username : row.counts[k] || 0);
  const render = () => {
    const me = state.me.person.username;
    const rows = [...r.rows].sort((a, b) => {
      const x = value(a, by), y = value(b, by);
      const c = typeof x === "string" ? x.localeCompare(y) : x - y;
      return (desc ? -c : c) || b.total - a.total || a.username.localeCompare(b.username);
    });
    const th = (k, label, title, cls = ".n") => h("th" + cls + ".sortable" + (by === k ? ".on" : ""), { title, onclick: () => {
      if (by === k) desc = !desc; else { by = k; desc = k !== "username"; }
      render();
    } }, label, h("span.arrow" + (by === k ? "" : ".off"), icon(by === k && !desc ? "caret-up" : "caret-down")));
    if (phone.matches) { renderPhone(rows, me); return; }
    clear(table, h("table.grid.board",
      h("thead", h("tr", h("th", "#"), th("username", "", "Username", ""), r.columns.map((c) => th(c, SHORT[c] || c, c)), th("total", "Σ", "Total"))),
      h("tbody", rows.map((row, i) => h("tr" + (row.username === me ? ".me" : ""),
        h("td.n", i + 1), h("td", h("b", row.username)), r.columns.map((c) => h("td.n", row.counts[c] || "")), h("td.n", h("b", row.total)))))));
  };
  // on a phone: the total only (and the category sorted by, if one is); a tap on a row opens its breakdown by category,
  // a tap on the last heading chooses what to sort by (the same one again: the other way)
  const phone = window.matchMedia("(max-width: 700px)");
  const open = new Set();
  const renderPhone = (rows, me) => {
    const names = { username: "Username", total: "Total" }, cat = r.columns.includes(by) ? by : null;
    const sortBtn = h("button.btn.sm", { type: "button", title: "Sort", onclick: (e) => popover(e.currentTarget, h("div.menu", ["total", ...r.columns, "username"].map((k) =>
      h("button", { type: "button", onclick: () => { if (by === k) desc = !desc; else { by = k; desc = k !== "username"; } closePop(); render(); } },
        icon(by === k ? (desc ? "caret-down" : "caret-up") : "minus"), names[k] || k)))) },
    cat ? SHORT[cat] || cat : by === "username" ? icon("user") : "Σ", icon(desc ? "caret-down" : "caret-up"));
    clear(table, h("table.grid.board.phone",
      h("thead", h("tr", h("th.n", "#"), h("th", group === "schools" ? icon("school") : icon("user")), cat ? h("th.n", "Σ") : null, h("th.n", sortBtn))),
      h("tbody", rows.map((row, i) => [
        h("tr.click" + (row.username === me ? ".me" : ""), { "aria-expanded": String(open.has(row.username)), onclick: () => { open.has(row.username) ? open.delete(row.username) : open.add(row.username); render(); } },
          h("td.n", i + 1), h("td", h("b", row.username)), cat ? h("td.n", row.total) : null, h("td.n", h("b", cat ? row.counts[cat] || 0 : row.total))),
        open.has(row.username) ? h("tr.breakdown", h("td", { colspan: cat ? 4 : 3 }, h("div.row", r.columns.filter((c) => row.counts[c]).map((c) =>
          h("span.pill.sm", { title: c }, SHORT[c] || c, " ", h("b.mono", row.counts[c])))))) : null]))));
  };
  const turned = () => { if (!table.isConnected) phone.removeEventListener("change", turned); else if (r) render(); };
  phone.addEventListener("change", turned);
  const draw = async () => {
    sessionStorage.setItem("share.lbw", win); sessionStorage.setItem("share.lbs", scope); sessionStorage.setItem("share.lbb", group);
    r = await api.get(`/api/leaderboard?window=${win}&scope=${scope}&by=${group}`);
    span.textContent = r.from ? `${us(r.from)}–${us(r.to)}` : "";
    render();
  };
  clear(panel, h("div.toolbar",
    seg([{ value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "year", label: "Season" }], win, (v) => { win = v; draw(); }),
    seg([{ value: "people", icon: "user", title: "People" }, { value: "schools", icon: "school", title: "Schools" }], group, (v) => { group = v; draw(); }),
    state.me.person.school_id ? seg([{ value: "all", icon: "globe", label: "All" }, { value: "school", icon: "school", label: state.me.person.school_name }], scope,
      (v) => { scope = v; draw(); }) : null),
  span, table);
  await draw();
}
