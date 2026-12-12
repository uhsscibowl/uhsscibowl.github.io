// Leaderboard (spec §7.2): usernames × subjects, week / month / year, everyone or own school.
import { api } from "./api.js";
import { state } from "./app.js";
import { clear, h, seg } from "./dom.js";
import { SHORT } from "./text.js";

export async function leaderboardScreen(panel) {
  let win = sessionStorage.getItem("share.lbw") || "week", scope = sessionStorage.getItem("share.lbs") || "all";
  const table = h("div");
  const draw = async () => {
    sessionStorage.setItem("share.lbw", win); sessionStorage.setItem("share.lbs", scope);
    const r = await api.get(`/api/leaderboard?window=${win}&scope=${scope}`);
    const me = state.me.person.username;
    clear(table, h("table.grid",
      h("thead", h("tr", h("th", "#"), h("th", ""), r.columns.map((c) => h("th.n", { title: c }, SHORT[c] || c)), h("th.n", "Σ"))),
      h("tbody", r.rows.map((row, i) => h("tr" + (row.username === me ? ".me" : ""),
        h("td.n", i + 1), h("td", h("b", row.username)), r.columns.map((c) => h("td.n", row.counts[c] || "")), h("td.n", h("b", row.total)))))));
  };
  clear(panel, h("div.toolbar",
    seg([{ value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "year", label: "Year" }], win, (v) => { win = v; draw(); }),
    state.me.person.school_id ? seg([{ value: "all", icon: "globe", label: "All" }, { value: "school", icon: "school", label: state.me.person.school_name }], scope,
      (v) => { scope = v; draw(); }) : null),
  table);
  await draw();
}
