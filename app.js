// Die Auslese: lädt die Empfehlungen aus data/*.json, zeigt Cover aus data/covers.json,
// Merkliste über Firebase (feedback.js).

const CATS = [
  { id: "alle", name: "Alle" },
  { id: "serien", name: "Serien", done: "Gesehen" },
  { id: "filme", name: "Filme", done: "Gesehen" },
  { id: "musik", name: "Musik", done: "Gehört" },
  { id: "ps5", name: "PS5", done: "Gespielt" },
  { id: "brettspiele", name: "Brettspiele", done: "Gespielt" },
];
const CAT = Object.fromEntries(CATS.map((c) => [c.id, c]));
const LEVEL_TEXT = {
  week: "Neu in dieser Woche: je drei Top-Tipps und ein paar weitere Erwähnungen pro Kategorie.",
  month: "Das Beste der letzten 30 Tage, nochmals gefiltert aus den Wochen und frischen Kritiken.",
  year: "Die stärksten Titel des laufenden Jahres. Hier landet nur, was auch nach Wochen noch heraussticht.",
};
const HASH = { woche: "week", monat: "month", jahr: "year", merkliste: "merk" };

const state = {
  level: "week", cat: "alle", merk: false,
  index: null, editionId: null, editions: {}, levels: {}, covers: {},
  feedback: {}, fbApi: null, fbState: "none", error: "", loading: true,
};

const store = (k, v) => { try { localStorage.setItem("auslese." + k, v); } catch (e) { /* egal */ } };
const recall = (k) => { try { return localStorage.getItem("auslese." + k); } catch (e) { return null; } };

// Zustand aus Speicher und Adresse
{
  const lv = recall("level"); if (["week", "month", "year"].includes(lv)) state.level = lv;
  const c = recall("cat"); if (c && CAT[c]) state.cat = c;
  const h = (location.hash || "").replace("#", "");
  if (HASH[h] === "merk") state.merk = true; else if (HASH[h]) state.level = HASH[h];
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  if (code && /^[a-z0-9-]{8,64}$/.test(code)) {
    store("code", code);
    params.delete("code");
    const q = params.toString();
    history.replaceState(null, "", location.pathname + (q ? "?" + q : "") + location.hash);
  }
}

function el(tag, attrs, kids) {
  const n = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === "text") n.textContent = v;
    else if (k === "cls") n.className = v;
    else n.setAttribute(k, v);
  }
  for (const c of kids || []) if (c != null) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  return n;
}

const ICON = {
  saved: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2h8v12l-4-3-4 3z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  done: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  nope: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
};

const MON = ["Jän.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."];
function fmtDate(iso) {
  if (iso && /^\d{4}-\d{2}$/.test(iso)) return MON[parseInt(iso.slice(5), 10) - 1] + " " + iso.slice(0, 4);
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || "";
  const p = iso.slice(0, 10).split("-");
  return parseInt(p[2], 10) + ". " + MON[parseInt(p[1], 10) - 1] + " " + p[0];
}

/* ---------- Daten ---------- */
async function getJSON(path) {
  const v = state.index && state.index.generated ? "?v=" + encodeURIComponent(state.index.generated) : "";
  const r = await fetch(path + v, { cache: "no-cache" });
  if (!r.ok) throw new Error(path + " " + r.status);
  return r.json();
}
async function loadEdition(id) {
  if (!id || state.editions[id]) return;
  try { state.editions[id] = Object.assign({ id }, await getJSON("data/editions/" + id + ".json")); }
  catch (e) { state.error = "Diese Ausgabe ließ sich nicht laden."; }
}
async function loadAll() {
  try {
    state.index = await (await fetch("data/index.json?t=" + Date.now(), { cache: "no-store" })).json();
  } catch (e) {
    state.loading = false; state.error = "Die Übersicht ließ sich nicht laden. Bitte später neu laden."; render(); return;
  }
  const eds = state.index.editions || [];
  state.editionId = eds.length ? eds[0].id : null;
  const year = (state.index.years || [])[0];
  const jobs = [
    getJSON("data/covers.json").then((c) => { state.covers = c || {}; }).catch(() => {}),
    getJSON("data/levels/month.json").then((d) => { state.levels.month = d; }).catch(() => {}),
    loadEdition(state.editionId),
  ];
  if (year) jobs.push(getJSON("data/levels/year-" + year + ".json").then((d) => { state.levels.year = d; }).catch(() => {}));
  await Promise.all(jobs);
  state.loading = false;
  stamp(state.index.meta);
  render();
}

/* ---------- Merkliste ---------- */
async function connectFeedback() {
  const code = recall("code");
  if (!code) { state.fbState = "nocode"; return; }
  state.fbState = "connecting";
  try {
    const mod = await import("./feedback.js?v=1");
    state.fbApi = await mod.connect({
      code, config: window.AUSLESE_FIREBASE,
      onData: (f) => { state.feedback = f; state.fbState = "ok"; render(); },
      onError: (err) => {
        state.fbState = "error";
        state.error = err && err.code === "permission-denied"
          ? "Die Merkliste ist gesperrt. Ist die Firebase-Regel für die Auslese veröffentlicht?"
          : "Die Merkliste ist gerade nicht erreichbar.";
        render();
      },
    });
  } catch (e) {
    state.fbState = "error";
    state.error = e.code === "sdk-blocked"
      ? "Firebase konnte nicht geladen werden. Ein Werbeblocker sperrt vermutlich gstatic.com."
      : "Die Merkliste ließ sich nicht verbinden.";
    render();
  }
}

function setFeedback(item, status) {
  if (!state.fbApi) return;
  const cur = state.feedback[item.id];
  const p = cur && cur.status === status
    ? state.fbApi.remove(item.id)
    : state.fbApi.set(item.id, {
        status, at: new Date().toISOString(),
        itemId: item.id, category: item.category || "", title: item.title || "",
        creator: item.creator || "", where: item.where || "", genre: item.genre || "",
        sources: (item.sources || []).slice(0, 3),
      });
  p.catch(() => { state.error = "Speichern hat nicht geklappt. Bitte gleich nochmal tippen."; render(); });
}

function fbButtons(item) {
  const cur = state.feedback[item.id] ? state.feedback[item.id].status : null;
  const doneLabel = (CAT[item.category] && CAT[item.category].done) || "Erledigt";
  const box = el("div", { cls: "fb" });
  for (const [s, label] of [["saved", "Merken"], ["done", doneLabel], ["nope", "Nicht meins"]]) {
    const b = el("button", { type: "button", "data-s": s, "aria-pressed": cur === s ? "true" : "false" });
    b.innerHTML = ICON[s];
    b.appendChild(document.createTextNode(label));
    if (!state.fbApi) { b.disabled = true; b.title = "Merkliste auf diesem Gerät noch nicht verbunden"; }
    b.addEventListener("click", () => setFeedback(item, s));
    box.appendChild(b);
  }
  return box;
}

/* ---------- Cover und Platzhalter ---------- */
const PAL = [
  ["#3b1f4a", "#7a3b69", "#f2b84b"], ["#12343b", "#2d6e7e", "#e8d27c"], ["#4a2511", "#b5582a", "#f4e1c1"],
  ["#1d2a4d", "#4a5fa8", "#f0a6ca"], ["#233d2b", "#5b8c5a", "#f2e8cf"], ["#2b2d42", "#6d7a9a", "#ef5b5b"],
  ["#40232b", "#a4505e", "#fcd5ce"], ["#1b3a2f", "#b08d1f", "#f7f3e3"], ["#2a1e3f", "#4f7cac", "#c0e0de"],
  ["#3d2c1e", "#8a6a3b", "#e9c46a"],
];
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function placeholder(item) {
  const key = item.id || item.title || "x";
  const h = hashStr(key), p = PAL[h % PAL.length], gid = "g" + h.toString(36);
  const initial = (item.title || "?").trim().charAt(0).toUpperCase();
  return `<svg viewBox="0 0 100 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p[0]}"/><stop offset="1" stop-color="${p[1]}"/></linearGradient></defs>
    <rect width="100" height="150" fill="url(#${gid})"/>
    <circle cx="${30 + (h % 40)}" cy="${40 + (h % 60)}" r="34" fill="${p[2]}" opacity="0.18"/>
    <text x="50" y="92" text-anchor="middle" font-family="Gloock, Georgia, serif" font-size="56" fill="${p[2]}" opacity="0.9">${initial.replace(/[<&>"]/g, "")}</text>
  </svg>`;
}
function coverBox(item, small, href) {
  const sq = item.category === "musik" || item.category === "brettspiele";
  const box = el(href ? "a" : "div", {
    cls: "cover" + (sq ? " sq" : "") + (small ? " sm" : "") + (item.category === "brettspiele" ? " contain" : ""),
    href: href || null, target: href ? "_blank" : null, rel: href ? "noopener" : null,
    "aria-label": href ? item.title + " öffnen" : null,
  });
  box.innerHTML = placeholder(item);
  const c = state.covers[item.id];
  if (c && c.url) {
    const img = el("img", { alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
    img.addEventListener("load", () => img.classList.add("ok"));
    img.addEventListener("error", () => img.remove());
    img.src = c.url;
    box.appendChild(img);
  }
  return box;
}

/* ---------- Bausteine ---------- */
function metaLine(item) {
  const m = el("div", { cls: "meta" });
  if (item.where) m.appendChild(el("span", { text: item.where }));
  if (item.genre) m.appendChild(el("span", { text: item.genre }));
  if (item.release_date) m.appendChild(el("span", { text: fmtDate(item.release_date) }));
  return m;
}
function scoreRow(item) {
  if (!item.scores || !item.scores.length) return null;
  const s = el("div", { cls: "scores" });
  for (const x of item.scores) if (x && x.value) s.appendChild(el("span", { cls: "score" }, [el("i", { text: x.label }), el("b", { text: String(x.value) })]));
  return s;
}
const LINKSETS = { brettspiele: ["bgg"], serien: ["imdb", "metacritic"], filme: ["imdb", "metacritic"], musik: ["spotify", "allmusic"], ps5: ["metacritic"] };
const LINKNAME = { bgg: "BGG", imdb: "IMDb", metacritic: "Metacritic", spotify: "Spotify", allmusic: "AllMusic" };
const HOST = { bgg: /boardgamegeek\.com/, imdb: /imdb\.com/, metacritic: /metacritic\.com\/(game|movie|tv|music)\//, spotify: /open\.spotify\.com\/album/, allmusic: /allmusic\.com\/album\// };
function searchTitle(item) {
  if (item.search_title) return item.search_title;
  return String(item.title || "").replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
}
function extLinks(item) {
  const q = searchTitle(item), enc = encodeURIComponent, ca = ((item.creator || "") + " " + q).trim();
  return (LINKSETS[item.category] || []).map((k) => {
    let given = (item.links && item.links[k]) || null;
    if (!given) for (const x of item.sources || []) if (!given && x && x.url && HOST[k].test(x.url)) given = x.url;
    let url = given;
    if (!url) url = {
      bgg: "https://boardgamegeek.com/geeksearch.php?action=search&objecttype=boardgame&q=" + enc(q),
      imdb: "https://www.imdb.com/find/?q=" + enc(q) + "&s=tt",
      metacritic: "https://www.metacritic.com/search/" + enc(q) + "/",
      spotify: "https://open.spotify.com/search/" + enc(ca) + "/albums",
      allmusic: "https://www.allmusic.com/search/albums/" + enc(ca),
    }[k];
    return { key: k, label: LINKNAME[k], url, direct: !!given };
  });
}
function linkRow(item) {
  const links = extLinks(item);
  if (!links.length) return null;
  const row = el("div", { cls: "xlinks" });
  for (const l of links) {
    const a = el("a", { href: l.url, target: "_blank", rel: "noopener", cls: "xlink", title: l.direct ? l.label + " öffnen" : "Auf " + l.label + " suchen" });
    a.textContent = l.label;
    if (!l.direct) a.appendChild(el("span", { cls: "q", text: "Suche" }));
    row.appendChild(a);
  }
  return row;
}
function primaryLink(item) { const l = extLinks(item).find((x) => x.direct); return l ? l.url : null; }
function sourceRow(item) {
  const s = el("div", { cls: "sources" });
  const used = new Set(extLinks(item).filter((l) => l.direct).map((l) => l.url));
  for (const x of item.sources || []) {
    if (x && x.url && /^https?:\/\//.test(x.url) && !used.has(x.url)) s.appendChild(el("a", { href: x.url, target: "_blank", rel: "noopener", text: x.name || "Quelle" }));
  }
  return s;
}
function card(item, rank) {
  const fbs = state.feedback[item.id] ? state.feedback[item.id].status : null;
  const a = el("article", { cls: "card" + (rank === 1 ? " rank-1" : "") + (fbs === "nope" ? " is-nope" : "") });
  const cov = coverBox(item, false, primaryLink(item));
  cov.appendChild(el("div", { cls: "rank", text: String(rank), "aria-label": "Platz " + rank }));
  a.appendChild(el("div", { cls: "card-top" }, [
    cov,
    el("div", { cls: "card-title" }, [el("h3", { text: item.title }), item.creator ? el("div", { cls: "by", text: item.creator }) : null, metaLine(item), scoreRow(item)]),
  ]));
  if (item.blurb) a.appendChild(el("p", { cls: "blurb", text: item.blurb }));
  if (item.reason) a.appendChild(el("p", { cls: "reason" }, [el("b", { text: "Warum hier: " }), item.reason]));
  const lr = linkRow(item); if (lr) a.appendChild(lr);
  a.appendChild(el("div", { cls: "card-foot" }, [sourceRow(item), fbButtons(item)]));
  return a;
}
function mention(item) {
  const fbs = state.feedback[item.id] ? state.feedback[item.id].status : null;
  const outer = el("div", { cls: "mention" + (fbs === "nope" ? " is-nope" : "") });
  outer.appendChild(coverBox(item, true, primaryLink(item)));
  const m = el("div", { cls: "mention-body" });
  outer.appendChild(m);
  m.appendChild(el("div", { cls: "row1" }, [el("span", { cls: "t", text: item.title }), item.creator ? el("span", { cls: "c", text: item.creator }) : null]));
  m.appendChild(metaLine(item));
  if (item.blurb) m.appendChild(el("p", { text: item.blurb }));
  const sc = scoreRow(item); if (sc) m.appendChild(sc);
  const lr = linkRow(item); if (lr) m.appendChild(lr);
  m.appendChild(el("div", { cls: "row3" }, [sourceRow(item), fbButtons(item)]));
  return outer;
}
function catSection(catId, items) {
  const tops = items.filter((i) => i.tier !== "mention");
  const mens = items.filter((i) => i.tier === "mention");
  const sec = el("section", { cls: "cat", "aria-labelledby": "h-" + catId });
  sec.appendChild(el("div", { cls: "cat-head" }, [
    el("h2", { id: "h-" + catId, text: CAT[catId].name }),
    el("span", { cls: "count", text: tops.length + (mens.length ? " + " + mens.length : "") }),
  ]));
  const cards = el("div", { cls: "cards" });
  tops.forEach((it, i) => cards.appendChild(card(it, i + 1)));
  sec.appendChild(cards);
  if (mens.length) {
    const ml = el("div", { cls: "mentions" }, [el("h4", { text: "Außerdem erwähnenswert" })]);
    mens.forEach((it) => ml.appendChild(mention(it)));
    sec.appendChild(ml);
  }
  return sec;
}
const emptyBox = (t, x) => el("div", { cls: "empty" }, [el("strong", { text: t }), el("span", { text: x })]);

function fbHint() {
  if (state.fbState === "nocode") return el("p", { cls: "hint", text: "Merken und Markieren ist auf diesem Gerät noch nicht eingerichtet. Öffne dafür einmal deinen persönlichen Link zur Auslese." });
  return null;
}

/* ---------- Ansichten ---------- */
function currentSource() {
  if (state.level === "week") return state.editions[state.editionId] || null;
  return state.levels[state.level] || null;
}
function renderMerk(view) {
  const h = fbHint(); if (h) view.appendChild(h);
  const groups = { saved: [], done: [], nope: [] };
  for (const [id, f] of Object.entries(state.feedback)) if (groups[f.status]) groups[f.status].push(Object.assign({ id }, f));
  for (const k in groups) groups[k].sort((a, b) => (b.at || "").localeCompare(a.at || ""));
  view.appendChild(el("p", { cls: "explain", text: "Alles, was du markiert hast. Der wöchentliche Lauf liest diese Liste mit: Erledigtes und Abgelehntes taucht nicht erneut auf, und deine Markierungen schärfen die Auswahl." }));
  const titles = { saved: "Gemerkt", done: "Schon erledigt", nope: "Nicht meins" };
  let any = false;
  for (const k of ["saved", "done", "nope"]) {
    const list = groups[k].filter((i) => state.cat === "alle" || i.category === state.cat);
    if (!list.length) continue;
    any = true;
    const sec = el("section", { cls: "cat" });
    sec.appendChild(el("div", { cls: "cat-head" }, [el("h2", { text: titles[k] }), el("span", { cls: "count", text: String(list.length) })]));
    const ml = el("div", { cls: "mentions" });
    for (const it of list) ml.appendChild(mention({ id: it.id, title: it.title, creator: it.creator, where: it.where, genre: (CAT[it.category] ? CAT[it.category].name : "") + (it.genre ? " · " + it.genre : ""), sources: it.sources, category: it.category }));
    sec.appendChild(ml);
    view.appendChild(sec);
  }
  if (!any) view.appendChild(emptyBox("Noch nichts markiert", "Tippe bei einem Tipp auf Merken, Gesehen/Gespielt oder Nicht meins. Hier sammelt sich dann deine Liste."));
}

function render() {
  document.querySelectorAll("#levels button").forEach((b) => b.setAttribute("aria-selected", !state.merk && b.dataset.level === state.level ? "true" : "false"));
  document.querySelectorAll("#cats button").forEach((b) => b.setAttribute("aria-selected", b.dataset.cat === state.cat ? "true" : "false"));
  document.getElementById("merkBtn").setAttribute("aria-pressed", state.merk ? "true" : "false");
  document.getElementById("merkCount").textContent = String(Object.values(state.feedback).filter((f) => f.status === "saved").length);

  const view = document.getElementById("view");
  view.textContent = "";
  if (state.error) view.appendChild(el("p", { cls: "notice", role: "status", text: state.error }));
  if (state.loading) { view.appendChild(emptyBox("Die Auslese wird geladen", "Einen Moment, die Tipps werden geholt.")); return; }
  if (state.merk) { renderMerk(view); return; }

  const src = currentSource();
  const head = el("div", { cls: "edition" });
  if (state.level === "week") {
    const eds = (state.index && state.index.editions) || [];
    if (eds.length) {
      const sel = el("select", { id: "editionSel", "aria-label": "Ausgabe wählen" });
      eds.forEach((e, i) => {
        const o = el("option", { value: e.id, text: (e.label || e.id) + (i === 0 ? " (aktuell)" : "") });
        if (e.id === state.editionId) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener("change", async () => { state.editionId = sel.value; await loadEdition(sel.value); render(); });
      head.appendChild(el("span", {}, [el("strong", { text: "Ausgabe " }), src && src.published ? "vom " + fmtDate(src.published) : ""]));
      head.appendChild(sel);
    }
  } else if (src) {
    head.appendChild(el("span", {}, [el("strong", { text: src.label || "" }), src.updated ? " · aktualisiert " + fmtDate(src.updated) : ""]));
  }
  if (head.childNodes.length) view.appendChild(head);
  view.appendChild(el("p", { cls: "explain", text: LEVEL_TEXT[state.level] }));
  if (!src) { view.appendChild(emptyBox("Noch keine Auswahl", "Diese Stufe füllt sich mit dem nächsten wöchentlichen Lauf am Freitagabend.")); return; }

  const items = src.items || {};
  const ids = state.cat === "alle" ? CATS.slice(1).map((c) => c.id) : [state.cat];
  let shown = 0;
  for (const cid of ids) {
    const list = (items[cid] || []).map((it) => Object.assign({ category: cid }, it));
    if (!list.length) continue;
    shown++;
    view.appendChild(catSection(cid, list));
  }
  if (!shown) view.appendChild(emptyBox("In dieser Kategorie nichts", "Für diese Stufe gibt es hier noch keine Tipps."));
}

function stamp(meta) {
  if (meta && meta.lastRun) document.getElementById("stamp").textContent = "Letzter Lauf: " + fmtDate(meta.lastRun) + (meta.nextRun ? " · nächster: " + meta.nextRun : "");
}

/* ---------- Start ---------- */
const catsBox = document.getElementById("cats");
for (const c of CATS) {
  const b = el("button", { type: "button", role: "tab", id: "cat-" + c.id, "data-cat": c.id, "aria-selected": "false", text: c.name });
  b.addEventListener("click", () => { state.cat = c.id; store("cat", c.id); render(); });
  catsBox.appendChild(b);
}
document.querySelectorAll("#levels button").forEach((b) => b.addEventListener("click", () => {
  state.level = b.dataset.level; state.merk = false; store("level", state.level); render(); window.scrollTo(0, 0);
}));
document.getElementById("merkBtn").addEventListener("click", () => { state.merk = !state.merk; render(); window.scrollTo(0, 0); });

render();
loadAll();
connectFeedback();
