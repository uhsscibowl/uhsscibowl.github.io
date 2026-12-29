// A packet's Discord discussion channel: made the first time someone asks (anyone who can see the packet), with them
// added; then Discord opens.  Not linked to Discord yet: the server's invite instead (verify there first).
import { api } from "./api.js";
import { state } from "./app.js";
import { clear, fail, h, icon } from "./dom.js";

/** Opens the channel in a new tab (the tab opens at once, so the browser doesn't block it, and is pointed there). */
export async function discuss(pid) {
  const tab = window.open("about:blank", "_blank");
  try {
    const r = await api.post(`/api/packets/${pid}/discuss`);
    const url = r.url || r.invite || state.me.discord_invite;
    if (tab) tab.location.href = url; else location.href = url;
  } catch (e) { tab?.close(); fail(e); }
}

/** #/discuss/<id>: the same, as a page (the PDF links here); it goes straight to Discord. */
export async function discussScreen(panel, [id]) {
  clear(panel, h("div.bigspin", icon("spinner")));
  try {
    const r = await api.post(`/api/packets/${id}/discuss`);
    location.replace(r.url || r.invite || state.me.discord_invite);
  } catch (e) { clear(panel); fail(e); }
}

/** The Discord button for a packet. */
export const discordButton = (pid, cls = "btn icon") => h("button." + cls.split(" ").join("."), { type: "button", title: "Discord",
  onclick: (e) => { e.preventDefault(); e.stopPropagation(); discuss(pid); } }, icon("discord"));
