// Leaderboard (spec §7.2): usernames × subjects, week / month / year, everyone or own school.
import { api } from "./api.js";
import { state } from "./app.js";
import { clear, h, icon, seg } from "./dom.js";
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
    clear(table, h("table.grid.board",
      h("thead", h("tr", h("th", "#"), th("username", "", "Username", ""), r.columns.map((c) => th(c, SHORT[c] || c, c)), th("total", "Σ", "Total"))),
      h("tbody", rows.map((row, i) => h("tr" + (row.username === me ? ".me" : ""),
        h("td.n", i + 1), h("td", h("b", row.username)), r.columns.map((c) => h("td.n", row.counts[c] || "")), h("td.n", h("b", row.total)))))));
  };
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
