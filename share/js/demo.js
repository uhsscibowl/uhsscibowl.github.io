// Live examples for the tutorial.  The real screens are mounted with sample data: reading works
// (schools and people come from the real database), writing is refused and the control shakes red.
import { demo } from "./api.js";
import { state } from "./app.js";
import { clear, demoRefused, h, lastPressed } from "./dom.js";
import { Editor } from "./editor.js";

const UNI = 990001, WAY = 990002, TIM = 990011, YRC = 990012;
const PID = 990101;
const NOW = new Date().toISOString();
const person = (id) => (id === TIM ? { id: TIM, name: "ctimothy" } : { id: YRC, name: "yrc" });

let n = 0;
function Q(type, subject, kind, stem, options, answer, more = {}) {
  n++;
  return {
    id: "demo" + String(n).padStart(4, "0"), type, subject, subcategory: more.subcategory || "", kind, stem, options, answer,
    answer_text: more.answer_text || "", accept: more.accept || [], reject: more.reject || [], notes: more.notes || "", image: null, parts: [],
    version: 1, position: n * 1024, author: more.by === undefined ? person(TIM) : more.by && person(more.by), contributors: more.contributors || [],
    check: more.check ? { feedback: "", type: null, subject: null, subcategory: null, also_accept: [], neg_bait: null, difficulty: null, at: NOW, stale: false, ...more.check } : null,
    checking: false,
  };
}

const QUESTIONS = () => {
  n = 0;
  return [
    Q("TOSS-UP", "Biology", "SA", "What polymer is most responsible for strengthening the cell walls of fungi and the exoskeletons of arthropods?", [],
      "CHITIN (read: KAI-TIN)", { check: { verdict: "Minor Issues", feedback: "Correct as written. A strong player may give the chemical name instead, poly-N-acetylglucosamine, so accept it.",
        also_accept: ["POLY-N-ACETYLGLUCOSAMINE"], subcategory: "Cell Biology", neg_bait: 0.15, difficulty: "RR", model: "openai/gpt-oss-120b",
        thoughts: "The key is CHITIN. Fungal cell walls are mainly chitin, a polymer of N-acetylglucosamine, so the answer is right. A player could name the polymer chemically; that is equally correct and should be accepted." } }),
    Q("BONUS", "Biology", "ORDER", "Order the following three phases of mitosis from earliest to latest.", ["Telophase", "Prophase", "Anaphase"], "231",
      { subcategory: "Cell Biology", by: YRC, check: { verdict: "Verified", difficulty: "RR" } }),
    Q("TOSS-UP", "Earth and Space", "MC", "Which of the following moons of Jupiter is most volcanically active?",
      ["Io (read: eye-oh)", "Europa", "Ganymede (read: gan-ih-meed)", "Callisto"], "W", { answer_text: "W) IO", subcategory: "Solar System",
        check: { verdict: "Verified", neg_bait: 0, difficulty: "Early DE" } }),
    Q("BONUS", "Earth and Space", "SA", "Tropical rainforests, despite having high biological productivity, have very nutrient-poor soil because heavy rainfall causes what process, in which minerals are washed into deeper horizons?",
      [], "LEACHING", { accept: ["ELUVIATION"], by: YRC }),
    Q("TOSS-UP", "Physics", "SA", "Two charged particles of charge $q$ are a distance $r$ apart. If the distance is increased to $3r$, by what factor is the force between the particles multiplied?",
      [], "$\\frac{1}{9}$", { subcategory: "Electricity & Magnetism", check: { verdict: "Verified", neg_bait: 0.45, difficulty: "RR" } }),
    Q("BONUS", "Physics", "SA", "Timothy and Yan-Ru are running with velocities of $3\\hat{\\imath} + 5\\hat{\\jmath}$ (read: 3 i hat plus 5 j hat) and $2\\hat{\\imath} - 6\\hat{\\jmath}$ (read: 2 i hat minus 6 j hat), respectively. In Timothy's frame of reference, what is Yan-Ru's velocity?",
      [], "$-\\hat{\\imath} - 11\\hat{\\jmath}$", { accept: ["$-1\\hat{\\imath} - 11\\hat{\\jmath}$"], by: YRC, contributors: [person(TIM)] }),
    Q("TOSS-UP", "Chemistry", "SA", "At a certain temperature, the reaction $\\ce{N2 + 3H2 <=> 2NH3}$ (read: nitrogen plus 3 hydrogen in equilibrium with 2 ammonia) has an equilibrium constant of $K$. In terms of $K$, what is the equilibrium constant of the reverse reaction?", [], "$\\frac{1}{K}$",
      { subcategory: "Equilibrium", accept: ["$K^{-1}$"] }),
    Q("BONUS", "Chemistry", "IDENTIFY", "Identify all of the following three changes that would likely increase the entropy of a closed gaseous system.",
      ["Condensing the gas", "Increasing the temperature of the system", "Decreasing the volume"], "2", { subcategory: "Thermochemistry" }),
    Q("TOSS-UP", "Mathematics", "MC", "Consider a continuous function, $f(x)$ (read: f of x). Given that $f(1) = 2$ (read: f of 1 equals 2) and $f(17) = 8$ (read: f of 17 equals 8), which of the following values is guaranteed to be taken on by $f(x)$ for some value of $x$ in $(1, 17)$ (read: the open interval from 1 to 17)?",
      ["-2", "-8", "3", "29"], "Y", { subcategory: "Calculus", by: YRC }),
    Q("BONUS", "Mathematics", "SA", "Timothy and Yan-Ru are setting up rock decorations. If it takes Timothy 30 minutes to set up 25 rock decorations and takes Yan-Ru 45 minutes to set up 30 rock decorations, how many hours will it take for both of them to put out 135 rock decorations?",
      [], "$1\\frac{1}{2}$", { accept: ["1.5", "$\\frac{3}{2}$"], subcategory: "Algebra" }),
    Q("TOSS-UP", "Energy", "IDENTIFY", "Which of the following three statements are true for a wooden block on an inclined concrete surface?",
      ["The coefficient of kinetic friction is larger than the coefficient of static friction", "In equilibrium, the normal force on the block must equal the force of friction on the block",
        "When the block is moving, the net force on the block must be nonzero"], "NONE", { subcategory: "Physics" }),
    Q("BONUS", "Energy", "ORDER", "Order the following three integers by increasing number of positive integer factors.", ["12", "48", "49"], "312",
      { notes: "Read slowly and carefully.", by: YRC }),
    Q("TOSS-UP", "Biology", "SA", "", [], "", { by: null }),
    Q("BONUS", "Biology", "SA", "", [], "", { by: null }),
  ];
};

function me() { return state.me?.person || {}; }
function viewer() {
  // captains see the examples as ctimothy (captain, University); students as yrc (Wayzata)
  return me().role === "captain" ? { id: TIM, school_id: UNI, captain: true } : { id: YRC, school_id: WAY, captain: false };
}

function summary(id, name, school, published, more = {}) {
  const v = viewer();
  const own = v.school_id === school;
  return { id, name, level: "HS", difficulty: more.difficulty || null, print_difficulty: false, school_id: school,
    school_name: school === UNI ? "University" : "Wayzata", published_at: published ? "2026-11-20T18:00:00Z" : null,
    first_published_at: published ? "2026-11-20T18:00:00Z" : null, season: published ? "2026-27" : null, audience: published ? "everyone" : null,
    tags: more.tags || [], count: more.count ?? 0, filled: more.filled ?? 0, can_edit: !published && (own || id === PID),
    can_manage: own && v.captain, is_editor: own || id === PID, community: false, contacts: published ? (school === UNI ? ["timothyc."] : []) : [],
    updated_at: NOW, own };
}

function shelf() {
  return [
    summary(PID, "Dec 3 Practice", UNI, false, { difficulty: "Early DE", tags: ["practice"], count: 14, filled: 12 }),
    summary(990102, "Regionals Prep", UNI, false, { count: 48, filled: 0 }),
    summary(990103, "Fall Scrimmage", UNI, true, { difficulty: "RR", tags: ["scrimmage"], count: 16, filled: 16 }),
    summary(990104, "Wayzata Week 2", WAY, true, { count: 20, filled: 20 }),
  ];
}

function packet() {
  const p = { ...shelf()[0], questions: QUESTIONS(), editors: [{ school_id: UNI, name: "University" }, { person_id: YRC, name: "yrc" }],
    viewers: [], managers: [TIM], authors: [{ id: TIM, username: "ctimothy" }, { id: YRC, username: "yrc" }], review: null };
  return p;
}

function handle(method, path, body) {
  const u = new URL(path, "http://x");
  const p = u.pathname;
  if (method === "GET" && p === "/api/packets") return { packets: shelf() };
  if (method === "GET" && p === `/api/packets/${PID}`) return packet();
  if (method === "POST" && p === "/api/export/check") {
    const qs = QUESTIONS();
    return { warnings: [{ packet: PID, name: "Dec 3 Practice", warnings: [
      { code: "empty", count: qs.filter((q) => !q.stem).length },
      { code: "unchecked", count: qs.filter((q) => q.stem && !q.check).length }] }] };
  }
  if (method === "POST" && p === "/api/search") {
    const words = String(body?.q || "").toLowerCase().split(/\s+/).filter((w) => w && !w.includes(":"));
    const subj = (String(body?.q || "").match(/sub:(\w+)/) || [])[1];
    return { results: QUESTIONS().filter((q) => q.stem && words.every((w) => q.stem.toLowerCase().includes(w)) && (!subj || q.subject.toLowerCase().startsWith(subj)))
      .map((q) => ({ ...q, packet_id: PID, packet_name: "Dec 3 Practice", school_name: "University", author_name: q.author?.name, can_edit: true })) };
  }
  if (method === "GET" && p === "/api/leaderboard") {
    return { from: "2026-11-29", to: "2026-12-05", columns: ["Biology", "Chemistry", "Earth and Space", "Physics", "Mathematics", "Energy", "Other"], rows: [
      { username: "ctimothy", counts: { Biology: 3, "Earth and Space": 1, Physics: 1, Mathematics: 1, Chemistry: 2, Energy: 1 }, total: 9 },
      { username: "yrc", counts: { Biology: 1, "Earth and Space": 1, Physics: 1, Mathematics: 1, Energy: 1 }, total: 5 }] };
  }
  if (method === "GET" && p === "/api/school") {
    const v = viewer();
    return v.captain
      ? { school: { id: UNI, name: "University" }, people: [{ id: TIM, username: "ctimothy", role: "captain", grade: "12", discord: "timothyc.", school_id: UNI, initials: "TC", discord_linked: true }], deleted: [] }
      : { school: { id: WAY, name: "Wayzata" }, people: [{ id: YRC, username: "yrc", role: "student", grade: "11", school_id: WAY, initials: "YC" }] };
  }
  const dec = p.match(/^\/api\/reviews\/990201\/suggestions\/(\d+)(\/undo)?$/);
  if (method === "POST" && dec && review) {
    const it = [...review.result.suggestions, ...review.result.packet].find((x) => String(x.id) === dec[1]);
    if (dec[2]) { it.status = "pending"; return { result: review.result }; }
    if (it) it.status = body?.accept ? "accepted" : "rejected";
    return { result: review.result };
  }
  if (method === "GET" && p === "/api/official") {   // made-up official packets (opening one shakes: demo)
    const pk = (id, label, count, released, mine = false) => ({ id, label, count, released, mine, can_open: false, school_id: mine ? UNI : 0, partial: false,
      releases: mine ? [{ name: "Wayzata", released: true, partial: false }, { name: "Arcadia", released: false, partial: false }] : null });
    return { next: "2027-01-04", valid: [], seasons: [{ start: "2026-12-21", end: "2027-04-12", dates: [
      { date: "2027-01-04", number: 2, packets: [pk(990301, "Arcadia", 48, false), pk(990302, "University", 48, true, true), pk(990303, "Wayzata (A:2)", 48, false)] },
      { date: "2026-12-21", number: 1, packets: [pk(990304, "Arcadia", 40, true), pk(990305, "University", 48, true, true), pk(990306, "Wayzata (A:1)", 48, true), pk(990307, "Wayzata (B+C:1)", 48, false)] }] }] };
  }
  if (method === "GET" && p === "/api/budget") return { budget: { left: 0.8, reason: null, wait: 0, visual: true }, review: null };
  return undefined;
}

// A finished packet review on the sample packet (data-review): two suggestions and a difficulty, to go through with ⏩.
const RID = 990201;
function sampleReview() {
  const qs = QUESTIONS();
  const leach = qs[3], rocks = qs[9];
  return { id: RID, status: "done", result: { version: 2, model: "gemini-4-hydrogen", applied: [], originals: {}, cannot: [],
    summary: "Two questions can be tightened; the packet suits early double elimination.",
    refs: Object.fromEntries(qs.map((q, i) => [(q.type === "TOSS-UP" ? "TU" : "B") + (Math.floor(i / 2) + 1), q.id])),
    packet: [{ id: 900, kind: "difficulty", value: "Early DE", status: "pending" }],
    suggestions: [
      { id: 1, qid: leach.id, kinds: ["clarity"], status: "pending", reason: "Say what is asked before the explanation.",
        before: { stem: leach.stem }, fields: { stem: "What process, in which heavy rainfall washes minerals into deeper soil horizons, leaves tropical rainforest soils nutrient-poor despite their high productivity?" } },
      { id: 2, qid: rocks.id, kinds: ["style"], status: "pending", reason: "Shorter, and the rate question reads more clearly aloud.",
        before: { stem: rocks.stem }, fields: { stem: rocks.stem.replace("how many hours will it take for both of them to put out", "how many hours will it take them, working together, to set up") } }] } };
}
let review = null;

class DemoEditor extends Editor {
  constructor(panel, focus, withReview = false) { super(panel, PID, focus); this.demo = true; this.withReview = withReview; }
  async load() {
    this.p = packet();
    if (this.withReview) { if (!this.reviewMade) { review = sampleReview(); this.reviewMade = true; } this.p.review = review; }
    this.qs = this.p.questions.map((q) => this.local(q));
    this.loadedOrder = this.qs.map((q) => q.id).join(",");
    this.cur = this.focusId || this.qs[0].id;
    this.draw();
  }
  // an accepted demo suggestion changes only this panel's copy
  async refetch(ids) {
    for (const id of ids) {
      const i = this.qs.findIndex((x) => x.id === id);
      const fields = Object.assign({}, ...review.result.suggestions.filter((x) => x.qid === id && x.status === "accepted").map((x) => x.fields));
      if (i >= 0) this.qs[i] = this.local({ ...this.qs[i], ...fields });
    }
  }
}

/** Enter demo mode while the tutorial is open: sample data, the viewer shown as ctimothy or yrc. */
export function enter() {
  const real = state.me;
  const v = viewer();
  state.me = { ...real, discord_linked: v.captain, budget: { left: 0.8, reason: null, wait: 0, visual: true }, review: null,
    person: { ...real.person, id: v.id, username: v.captain ? "ctimothy" : "yrc", school_id: v.school_id, school_name: v.captain ? "University" : "Wayzata",
      discord: v.captain ? "timothyc." : null, grade: v.captain ? "12" : "11" } };
  demo.on++;
  demo.handle = handle;
  demo.refuse = () => demoRefused(lastPressed?.closest ? lastPressed.closest("button, a, .toggle, label") || lastPressed : null);
  return () => { demo.on--; if (!demo.on) { demo.handle = null; demo.refuse = null; } state.me = real; };
}

/** Mount every `<div data-demo="...">` inside `root`. */
export async function mountAll(root) {
  root.addEventListener("click", (e) => {
    const a = e.target.closest(".demo a[href^='#']");
    if (a) { e.preventDefault(); demoRefused(a); }
  }, true);
  // every panel takes its height at once (what it measured last time, or a typical height), grey with "Loading..."
  // until it is ready, so nothing below it moves
  const TYPICAL = { signin: 90, shelf: 320, editor: 720, search: 460, board: 230, settings: 520, people: 420 };
  const boxes = [...root.querySelectorAll("[data-demo]")].map((el) => {
    const id = "share.demoh." + el.dataset.demo + (el.dataset.q || "") + (el.dataset.review ? "r" : "");
    const box = h("div.demo-panel.loading", { style: { height: `${Number(localStorage.getItem(id)) || TYPICAL[el.dataset.demo] || 300}px` } }, h("span", "Loading..."));
    el.append(box);
    return [el, box, id];
  });
  for (const [el, box, id] of boxes) {
    const kind = el.dataset.demo;
    try {
      if (kind === "signin") clear(box, h("div.cells", [...Array(10)].map((_, i) => h("input.cell", { maxlength: 1, value: "Ab3xY9qT"[i] || "", "aria-label": "Code" }))));
      else if (kind === "shelf") await (await import("./packets.js")).packetsScreen(box);
      else if (kind === "editor") await new DemoEditor(box, el.dataset.q ? "demo" + el.dataset.q.padStart(4, "0") : null, !!el.dataset.review).load();
      else if (kind === "search") {
        await (await import("./search.js")).searchScreen(box);
        const inp = box.querySelector(".searchbar input");
        inp.value = el.dataset.query || "";
        inp.dispatchEvent(new Event("input"));
      } else if (kind === "board") await (await import("./leaderboard.js")).leaderboardScreen(box);
      else if (kind === "people") await (await import("./people.js")).peopleScreen(box);
      else if (kind === "settings") await (await import("./settings.js")).settingsScreen(box);
    } catch (e) { console.warn("demo", kind, e); }
    box.classList.remove("loading");
    box.style.height = "";
    requestAnimationFrame(() => { if (box.offsetHeight) localStorage.setItem(id, String(box.offsetHeight)); });
  }
}

/** The sample packet (used to render the tutorial's PDF picture). */
export function demoPacket() { return packet(); }
