// The tutorial: share/tutorial.md, embedded into index.html when GitHub Pages builds the site
// (so it costs no extra request), shown in a large popup.  The part between
// <!-- captains --> and <!-- /captains --> is shown to captains only.
import { btn, dialog, h } from "./dom.js";

let markedLoading = null;
function loadMarked() {
  if (window.marked) return Promise.resolve();
  markedLoading = markedLoading || new Promise((res, rej) => document.head.append(h("script", { src: "vendor/marked.min.js", onload: res, onerror: rej })));
  return markedLoading;
}

async function source() {
  const md = document.getElementById("tutorial-md")?.textContent || "";
  if (md.trim() && !md.includes("{%")) return md;
  return (await fetch("tutorial.md")).text();   // local development (no Jekyll build)
}

export async function showTutorial(me) {
  const captain = me?.person?.role === "captain" && me.person.school_id;
  const [md] = await Promise.all([source(), loadMarked()]);
  const text = md.replace(/<!--\s*captains\s*-->([\s\S]*?)<!--\s*\/captains\s*-->/g, (_, inner) => (captain ? inner : ""));
  const body = h("article.tutorial", { html: window.marked.parse(text) });
  body.querySelectorAll("a[href^='http']").forEach((a) => { a.target = "_blank"; a.rel = "noopener"; });
  const d = dialog({ class: "tutorial-dialog" },
    h("div.tutorial-close", btn("btn icon solid", "xmark", null, "Close", () => d.close())), body);
  d.scrollTop = 0;
}
