// A packet's Discord discussion channel: made the first time someone asks (anyone who can see the packet), with them
// added; then Discord opens.  Not linked to Discord yet: the server's invite instead (verify there first).
import { api } from "./api.js";
import { state } from "./app.js";
import { clear, fail, h, icon, message } from "./dom.js";

/** Makes the channel (or adds you to it) and says where it is, with a link to open it in Discord (this tab stays). */
export async function discuss(pid) {
  try {
    const r = await api.post(`/api/packets/${pid}/discuss`);
    if (r.need_link) {   // not verified on Discord yet: the server's invite
      message("Discord", { extra: h("div.actions", h("a.btn.solid", { href: r.invite || state.me.discord_invite, target: "_blank", rel: "noopener" }, icon("discord"), " Join")) });
      return;
    }
    const where = h("span", h("code", "#" + (r.name || "")), r.category ? [" in ", h("code", r.category)] : null);
    message(r.created ? "Created channel" : "Channel", { extra: h("div.col",
      h("p", where),
      h("div.actions", h("a.btn.solid", { href: r.url, target: "_blank", rel: "noopener" }, icon("arrow-up-right-from-square"), " Open"))) });
  } catch (e) { fail(e); }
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
