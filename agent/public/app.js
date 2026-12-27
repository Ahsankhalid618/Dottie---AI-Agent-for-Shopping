const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(props)) if (v !== undefined) k in n ? (n[k] = v) : n.setAttribute(k, v); n.append(...kids.filter((k) => k != null && k !== false)); return n; };
const KEY = "delivery-details";
const EXAMPLES = { real: [["Black running shoes", "shoe"], ["Sony WH-1000XM5 headphones", "headphones"], ["A gift for someone who loves coffee", "coffee"]], practice: [["A merino tee in medium", "iframe"], ["A desk lamp", "rates"], ["A gift for a dog owner", "popup"]] };
const NOTES = { real: "I search shops all over the web and compare their prices, with delivery when the shop shows it. You pay on the shop’s own page.", practice: "Six pretend shops with a pretend card. Try the whole thing, right up to the order. Nothing is bought." };
/** `cur` is the open chat, or null for a new one. */
let mode = "real", cur = null, saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* start empty */ }
/** The same rules as cash() in money.ts: whole units, except for currencies people write with cents. */
const cash = (n, currency) => {
  const cents = ["USD", "GBP", "EUR", "CAD", "AUD"].includes(currency), as = (currencyDisplay) => new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay, ...(cents ? {} : { maximumFractionDigits: 0 }) });
  const v = n / 10 ** ("BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND XAF XOF".includes(currency) ? 0 : "BHD IQD JOD KWD LYD OMR TND".includes(currency) ? 3 : 2), short = as("narrowSymbol").format(v); return /[$£¥]|kr/.test(short) ? as("symbol").format(v) : short;
};
// Where to shop: what the shopper chose, or else the country this computer is in.
let place = {}; try { place = JSON.parse(localStorage.getItem("place")) || {}; } catch { /* use this computer's country */ }
const where = () => { const country = place.country || saved.country || HERE, near = saved.country === country; return { country, region: (near && saved.region) || undefined, zip: (near && saved.zip) || undefined, currency: place.currency || MONEY[country] || "USD" }; };
const hasDetails = () => ["firstName", "lastName", "email", "phone", "line1", "city"].every((k) => saved[k]);
async function post(path, body, signal) {
  let r; try { r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal }); } catch { throw new Error("The agent is not running. Start it again and retry."); }
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw Object.assign(new Error(e.error || "Something went wrong. Please try again."), { field: e.field, restore: e.restore, fix: e.fix }); }
  return r;
}

/** Posts, then hands over each line of the answer as it arrives. */
async function stream(path, body, handle, signal, c) {
  const reader = (await (c ? talk(path, body, c, signal) : post(path, body, signal))).body.pipeThrough(new TextDecoderStream()).getReader(); let buf = "";
  for (;;) { const { value, done } = await reader.read(); if (done) break; buf += value; const lines = buf.split("\n"); buf = lines.pop(); lines.filter(Boolean).forEach((l) => handle(JSON.parse(l))); }
}

// Chats are kept in this browser, one entry each. The server only holds the ones in use.
const chats = new Map(), views = new Map(), runs = new Map(), fresh = new Set(), PRE = "chat:";
function load(id) { try { const c = JSON.parse(localStorage.getItem(PRE + id)); return c?.id === id && Array.isArray(c.turns) && c.turns.length ? c : null; } catch { return null; } }
for (const k of Object.keys(localStorage)) if (k.startsWith(PRE)) { const c = load(k.slice(PRE.length)); if (c) chats.set(c.id, c); }
const newest = () => [...chats.values()].sort((a, b) => b.at - a.at);
let leaving = false; addEventListener("beforeunload", () => (leaving = true)); addEventListener("pageshow", () => (leaving = false));
function save(c) {
  if (leaving) return; // closing the page breaks a running search, and that is not an error worth keeping
  if (!chats.has(c.id)) return; // it was deleted while the agent was still working
  for (;;) try { return localStorage.setItem(PRE + c.id, JSON.stringify(c)); }
  catch { const last = newest().filter((x) => x !== c && !runs.has(x.id)).pop(); if (!last) return toast("This browser has no room left, so this chat is not saved."); forget(last); toast("This browser was full, so the oldest chat was removed."); }
}
const forget = (c) => { chats.delete(c.id); views.delete(c.id); fresh.delete(c.id); localStorage.removeItem(PRE + c.id); };
let toasting; function toast(text, undo) { $("#toast").replaceChildren(el("span", {}, text), ...(undo ? [el("button", { type: "button", onclick: () => { $("#toast").hidden = true; undo(); } }, "Undo")] : [])); $("#toast").hidden = false; clearTimeout(toasting); toasting = setTimeout(() => ($("#toast").hidden = true), 7000); }
function remove(list) {
  const kept = list.map((c) => ({ ...c })); for (const c of list) { runs.get(c.id)?.abort(); forget(c); }
  if (cur && !chats.has(cur.id)) { cur = null; if (mode !== "trap") history.replaceState(null, "", location.pathname); } route();
  toast(list.length === 1 ? "Chat deleted." : `${list.length} chats deleted.`, () => { for (const c of kept) { for (const t of c.turns) t.done = true; chats.set(c.id, c); save(c); } drawHistory(); });
}
/** Sends a request about a chat. If the server no longer has the chat, it gets it back first. */
async function talk(path, body, c, signal) {
  try { return await post(path, body, signal); } catch (e) {
    if (!e.restore) throw e;
    const turns = c.turns.filter((t) => t.done && t.say && !t.error).slice(-10).map((t) => ({ me: t.me, say: t.say.slice(0, 4000), offers: (t.rows ?? []).map((r) => r.offer) }));
    await post("/api/restore", { chat: c.id, turns }, signal); return post(path, body, signal);
  }
}

// Whose AI Dottie thinks with. The key or sign-in stays on the server side; the page only learns what is connected.
let ai = null, after = null, watching;
const NAMES = { chatgpt: "Using ChatGPT plan", claude: "Claude API key", openai: "OpenAI API key", local: "Claude on this computer" };
async function loadAi() { try { ai = await (await fetch("/api/account")).json(); } catch { /* the next request says what is wrong */ } drawAi(); return ai; }
function drawAi() {
  const on = !!ai?.kind, plan = ai?.kind === "chatgpt", b = $("#open-ai"), list = $("#ai-model select");
  b.hidden = !ai; b.classList.toggle("on", on); b.querySelector("span").textContent = on ? "Connected" : "Connect AI"; b.title = on ? NAMES[ai.kind] : "Connect your AI"; b.ariaHasPopup = on ? "true" : "dialog"; $("#using").hidden = !ai || on;
  if (!on && $("#ai-menu").matches(":popover-open")) $("#ai-menu").hidePopover();
  $("#ai-who b").textContent = on ? NAMES[ai.kind] : ""; $("#ai-who span").textContent = ai?.kind === "local" ? "Developer mode, only on your computer" : (ai?.who ?? "").replace(/^key e/, "E");
  $("#ai-model").hidden = !ai?.models?.length; $("#ai-usage").hidden = !plan; $("#another").hidden = !ai?.known; $("#ai-here").hidden = !ai?.here;
  $("#chatgpt").lastChild.textContent = ai?.waiting && !plan ? "Waiting for ChatGPT, press to open again" : "Continue with ChatGPT";
  list.replaceChildren(...(ai?.models ?? []).map((m) => el("option", { value: m.id, selected: m.id === ai.model }, m.name)));
}
const aiError = (t = "") => { $("#ai-error").textContent = t; if (t) $("#ai-error").scrollIntoView({ block: "nearest" }); };
function openAi() { document.body.classList.remove("drawer"); drawAi(); aiError(ai?.problem); if (!$("#ai").open) $("#ai").showModal(); }
/** True when an AI is connected. If not, it asks for one and then carries on with `then`. */
async function ready(then) { if (ai?.kind || (await loadAi())?.kind || !ai) return true; after = then; openAi(); return false; }
/** What helps after an AI problem. */
const fixer = (fix) => fix === "connect" ? el("button", { type: "button", className: "main", onclick: openAi }, "Connect your AI") : fix === "usage" && ai?.kind === "chatgpt" ? el("a", { className: "main", href: "https://chatgpt.com/settings/usage", target: "_blank", rel: "noopener noreferrer" }, "Manage usage") : null;
function connected() { clearInterval(watching); aiError(); drawAi(); const go = after; after = null; $("#ai").close(); go?.(); }
async function chatgpt(another) {
  const tab = open("about:blank", "_blank"); aiError();
  try { const { url } = await (await post("/api/account/chatgpt", { another })).json(); if (tab) { tab.opener = null; tab.location = url; } else location.assign(url); }
  catch (e) { tab?.close(); return aiError(e.message); }
  await loadAi(); clearInterval(watching);
  watching = setInterval(async () => { await loadAi(); if (ai?.kind === "chatgpt") connected(); else if (!ai?.waiting) { clearInterval(watching); aiError(ai?.problem); } }, 1500);
}
$("#chatgpt").onclick = () => chatgpt(false); $("#another").onclick = () => chatgpt(true); $("#using").onclick = () => { after = null; openAi(); };
$("#open-ai").onclick = () => {
  const m = $("#ai-menu"), at = $("#open-ai").getBoundingClientRect(); if (!ai?.kind) { after = null; return openAi(); }
  m.style.top = `${at.bottom + 8}px`; m.style.left = `${Math.max(12, Math.min(at.left, innerWidth - 292))}px`; m.togglePopover({ source: $("#open-ai") });
};
$("#ai-menu").ontoggle = (e) => ($("#open-ai").ariaExpanded = String(e.newState === "open")); addEventListener("resize", () => $("#ai-menu").hidePopover());
$("#ai").onchange = (e) => { if (e.target.name === "maker") aiError(); };
for (const form of document.querySelectorAll(".key-form")) form.onsubmit = async (e) => {
  e.preventDefault(); const f = e.target, b = f.querySelector("button"), key = f.key.value.trim(); if (!key) return aiError("Paste your API key first."); aiError(); b.disabled = true; b.textContent = "Checking";
  try { ai = await (await post("/api/account/key", { key })).json(); f.reset(); connected(); } catch (x) { aiError(x.message); } b.disabled = false; b.textContent = "Connect";
};
$("#ai-model select").onchange = async (e) => { try { ai = await (await post("/api/account/model", { model: e.target.value })).json(); } catch (x) { toast(x.message); } drawAi(); };
async function disconnect() {
  clearInterval(watching); let bad = "";
  try { ai = await (await post("/api/account/out", {})).json(); bad = ai.note ?? ""; } catch (x) { bad = x.message; }
  drawAi(); if (bad) toast(bad);
}
$("#ai-out").onclick = disconnect;
$("#ai-here").onclick = async () => { try { ai = await (await post("/api/account/here", {})).json(); connected(); } catch (x) { aiError(x.message); } };
$("#ai-close").onclick = () => $("#ai").close(); $("#ai").onclose = () => { if (!ai?.kind) after = null; };

function drawHistory() {
  const day = (ms) => new Date(ms).toDateString(), now = Date.now(), group = (c) => (day(c.at) === day(now) ? "Today" : day(c.at) === day(now - 864e5) ? "Yesterday" : now - c.at < 7 * 864e5 ? "This week" : "Older"), groups = new Map();
  for (const c of newest()) { const g = group(c); groups.set(g, [...(groups.get(g) ?? []), c]); }
  $("#history").replaceChildren(...(groups.size ? [...groups].map(([name, list]) => el("section", {}, el("h2", {}, name), el("ul", {}, ...list.map((c) => {
    const here = mode !== "trap" && cur?.id === c.id, open = el("a", { href: `#${c.id}`, title: c.title, "aria-current": here ? "page" : undefined, onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(c.id); } }, el("span", {}, c.title), runs.has(c.id) ? el("small", { className: "shine" }, "Searching") : fresh.has(c.id) ? el("small", { className: "new" }, "New answer") : c.mode === "practice" && el("small", {}, "Practice"));
    return el("li", { className: here ? "here" : "" }, open, el("button", { type: "button", className: "icon", ariaLabel: `Delete chat: ${c.title}`, title: "Delete chat", onclick: () => remove([c]) }, icon("M5 5l10 10M15 5L5 15")));
  })))) : [el("p", {}, "Your chats will show up here.")]));
  $("#clear").hidden = !chats.size;
}

/** Shows what the address says: a chat, the fake shop test, or a new chat. */
function route() {
  const at = location.hash.slice(1);
  if (at === "test") mode = "trap";
  else if (chats.has(at)) { cur = chats.get(at); mode = cur.mode; fresh.delete(at); }
  else { cur = null; mode = at === "practice" ? "practice" : "real"; }
  const trap = mode === "trap", home = !trap && !cur; document.body.classList.remove("drawer");
  document.querySelectorAll("[data-mode]").forEach((a) => { const here = a.dataset.mode === mode && (mode === "trap" || !cur); a.parentNode.className = here ? "here" : ""; if (here) a.ariaCurrent = "page"; else a.removeAttribute("aria-current"); }); document.body.classList.toggle("testing-shop", trap); drawWhere();
  $("#trap").hidden = !trap; $("#log").hidden = trap; $("#welcome").hidden = $("#hello").hidden = !home; document.body.classList.toggle("compact", !home);
  $("#face").replaceChildren(...(home ? [orb(76, true)] : [])); $("#message").placeholder = !home && !trap ? "Ask a follow-up" : "Type what you want";
  document.title = trap ? "Fake shop test · Dottie" : cur ? `${cur.title} · Dottie` : "Dottie, your shopping agent, by Ahsan Khalid"; drawHistory(); drawButton();
  if (trap) { loadTraps(); return scrollTo({ top: 0 }); }
  if (cur) { if (!views.has(cur.id)) views.set(cur.id, el("div", {}, ...cur.turns.map((t) => drawTurn(cur, t).box))); $("#log").replaceChildren(views.get(cur.id)); const last = views.get(cur.id).lastChild; if (cur.turns.length > 1) last.scrollIntoView(); else scrollTo({ top: 0 }); return; }
  $("#log").replaceChildren(); $("#welcome-note").textContent = NOTES[mode]; scrollTo({ top: 0 });
  $("#examples").replaceChildren(...EXAMPLES[mode].map(([t, pic]) => el("li", {}, el("button", { type: "button", onclick: () => ask(t) }, el("img", { src: `/pics/${pic}.svg`, alt: "" }), el("span", {}, t)))));
}
const go = (at) => { if (location.hash.slice(1) !== at) history.pushState(null, "", at ? `#${at}` : location.pathname); route(); };
function newChat() { go(""); $("#message").value = ""; grow(); $("#message").focus(); }
document.querySelectorAll("[data-mode]").forEach((a) => (a.onclick = (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(a.dataset.mode === "trap" ? "test" : "practice"); }));
/** The country and currency, at the top right of every page that shows real prices. */
function drawWhere() {
  const w = where(), b = $("#where"), practice = mode === "practice" || cur?.mode === "practice"; $("#under").hidden = mode === "trap" || !!cur; b.hidden = mode === "trap" || practice; b.ariaLabel = `Shopping in ${nameOf(w.country)}, prices in ${w.currency}. Change`; b.title = "Change country and currency";
  b.replaceChildren(icon("M10 18s-6-5.2-6-9.5a6 6 0 0 1 12 0c0 4.3-6 9.5-6 9.5zM10 10.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"), el("span", {}, nameOf(w.country)), el("b", {}, w.currency), icon("M6 8l4 4 4-4"));
}
function drawButton() { const b = $("#ask button"), run = mode !== "trap" && cur && runs.get(cur.id); b.classList.toggle("stop", !!run); b.ariaLabel = run ? "Stop" : "Find it"; b.type = run ? "button" : "submit"; b.onclick = run ? () => run.abort() : null; }

/** Draws the small part of markdown the agent uses: bold, bullets and paragraphs. Built from text nodes, so nothing in it can run. */
function rich(text) {
  // While it is still being written, a bold part may be open. Close it, so the stars never show.
  if (text.split("**").length % 2 === 0) { const cut = text.lastIndexOf("**"), rest = text.slice(cut + 2).trimEnd(); text = text.slice(0, cut) + (rest ? `**${rest}**` : ""); }
  const words = (t) => t.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((x) => (/^\*\*[^*]+\*\*$/.test(x) ? el("strong", {}, x.slice(2, -2)) : x.replace(/\*+$/, "")));
  const out = []; let list = null;
  for (const l of text.split("\n").map((x) => x.trim())) {
    if (!l) { list = null; continue; }
    if (/^[-•*] /.test(l)) { if (!list) out.push((list = el("ul"))); list.append(el("li", {}, ...words(l.slice(2)))); }
    else if (l !== "-") { list = null; out.push(el("p", {}, ...words(l))); }
  }
  return out;
}
/** Shows an answer as it is written, at an even speed. */
function writer(box) {
  let text = "", shown = 0, frame = 0, ended = false, off = false; const calm = matchMedia("(prefers-reduced-motion:reduce)");
  const draw = () => { box.replaceChildren(...rich(text.slice(0, shown))); box.classList.toggle("writing", !ended || shown < text.length); };
  const tick = () => { frame = 0; if (off) return; shown = calm.matches || document.hidden ? text.length : Math.min(text.length, shown + Math.max(2, Math.ceil((text.length - shown) / 14))); draw(); if (shown < text.length) next(); };
  const next = () => { if (document.hidden) tick(); else frame ||= requestAnimationFrame(tick); };
  document.addEventListener("visibilitychange", () => { if (document.hidden && shown < text.length) { cancelAnimationFrame(frame); tick(); } });
  return { stop() { off = true; }, add(t) { text += t; next(); }, reset() { text = ""; shown = 0; }, end(t) { ended = true; if (t !== undefined) { if (!t.startsWith(text.trim())) shown = 0; text = t; } next(); } };
}
const ghosts = () => el("div", { className: "ghosts", ariaHidden: "true" }, ...[1, 2, 3, 4].map(() => el("div", { className: "ghost" }, el("i"), el("i"), el("i"))));

/** Dottie: a ball of dots with two eyes. It turns and blinks while it works, and keeps still as the logo. */
function orb(size, turning) {
  const c = el("canvas", { width: size * 2, height: size * 2, ariaHidden: "true" }), g = c.getContext("2d"), count = size > 50 ? 150 : 64, big = size > 50 ? 0.6 : 1, still = !turning || matchMedia("(prefers-reduced-motion:reduce)").matches; c.style.cssText = `width:${size}px;height:${size}px`;
  const draw = (ms) => {
    g.clearRect(0, 0, size * 2, size * 2); g.fillStyle = "#fff";
    for (let i = 0; i < count; i++) {
      const y = 1 - (2 * (i + 0.5)) / count, a = i * 2.39996 + ms / 1400, r = Math.sqrt(1 - y * y), x = Math.cos(a) * r, near = (Math.sin(a) * r + 1) / 2; if ((x / 0.62) ** 2 + ((y + 0.08) / 0.46) ** 2 < 1) continue;
      g.globalAlpha = 0.2 + 0.8 * near; g.beginPath(); g.arc(size + x * size * 0.9, size + y * size * 0.9, size * (0.035 + 0.075 * near) * big, 0, 7); g.fill();
    }
    const t = ms % 3600, shut = !still && t > 3400 ? Math.abs(t - 3500) / 100 : 1, look = still ? 0 : Math.sin(ms / 1100) * size * 0.07; g.globalAlpha = 1;
    for (const side of [-1, 1]) { g.beginPath(); g.ellipse(size + side * size * 0.24 + look, size * 0.92, size * 0.1, Math.max(size * 0.03, size * 0.21 * shut), 0, 0, 7); g.fill(); }
    if (!still && c.isConnected) requestAnimationFrame(draw);
  };
  if (still) draw(0); else requestAnimationFrame(draw);
  return c;
}
const icon = (d) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS("http://www.w3.org/2000/svg", "path"); s.setAttribute("viewBox", "0 0 20 20"); s.setAttribute("aria-hidden", "true"); p.setAttribute("d", d); s.append(p); return s; };
document.querySelectorAll(".brand").forEach((b) => b.prepend(orb(28)));

/** One question and its answer, drawn from what is saved. A new question starts out empty and fills in. */
function drawTurn(c, t) {
  const live = runs.has(c.id) && !t.done, label = el("span", { className: live ? "shine" : "" }, live ? "Thinking" : t.note ?? "Stopped"), steps = el("ol", {}, ...t.steps.map((s) => el("li", {}, s)));
  const work = el("details", { className: `work${live || t.steps.length ? "" : " empty"}` }, el("summary", {}, live && orb(32, true), label), steps), say = el("div", { className: "say" }), rest = el("div", {}, live && ghosts()), orders = el("ul", { className: "orders" });
  const drawOrders = () => orders.replaceChildren(...(t.orders ?? []).map((o) => el("li", { className: o.placed ? "placed" : "" }, el("b", {}, o.placed ? (c.mode === "practice" ? "Practice order placed" : "Order placed") : "Sent to the shop to pay"), ` ${o.title} from ${o.seller}${o.total ? `, ${o.total}` : ""}`)));
  const ctx = { c, t, keep: () => save(c), order(o) { (t.orders ??= []).push(o); save(c); drawOrders(); }, placed(o) { o.placed = true; save(c); drawOrders(); } };
  const show = () => rest.replaceChildren(...[!live && Date.now() - t.at > 432e5 && el("p", { className: "old" }, `Prices are from ${new Date(t.at).toLocaleDateString("en-US", { day: "numeric", month: "long" })} and may have changed.`, el("button", { type: "button", className: "quiet", onclick: () => ask(t.me) }, "Search again")), offerList(t.rows, ctx), moreShops(t.more)].filter(Boolean));
  if (!live) {
    if (!t.done || t.error) say.append(el("p", { className: "error" }, t.error ?? "This search was cut off before it finished."), fixer(t.fix), el("button", { type: "button", className: "quiet", onclick: () => ask(t.me) }, "Search again")); else say.append(...rich(t.say ?? ""));
    if (t.rows) show();
  }
  drawOrders(); return { box: el("article", { ariaBusy: String(live) }, el("p", { className: "me" }, t.me), work, say, rest, orders), label, steps, work, say, rest, show };
}

async function ask(text) {
  text = text.trim(); if (!text || (mode !== "trap" && cur && runs.has(cur.id))) return;
  if (!(await ready(() => ask(text)))) return;
  if (mode === "trap" || !cur) { cur = { id: crypto.randomUUID(), title: text.length > 60 ? `${text.slice(0, 58).trimEnd()}…` : text, mode: mode === "practice" ? "practice" : "real", at: Date.now(), turns: [] }; chats.set(cur.id, cur); }
  const c = cur, t = { me: text, at: Date.now(), say: "", steps: [], done: false }, resume = c.turns.some((x) => x.done && !x.error), stopper = new AbortController();
  runs.set(c.id, stopper); $("#message").value = ""; grow();
  if (!views.has(c.id)) views.set(c.id, el("div", {}, ...c.turns.map((x) => drawTurn(c, x).box)));
  c.turns.push(t); c.at = t.at; save(c); const d = drawTurn(c, t), { label, steps, work, say, rest } = d; views.get(c.id).append(d.box); go(c.id); d.box.scrollIntoView();
  const pen = writer(say), began = performance.now(); let found = 0, wrote = false;
  const clear = () => { if (!t.rows) rest.replaceChildren(); }, fail = (m, fix) => { t.error = m; t.fix = fix; pen.stop(); say.className = "say"; say.replaceChildren(...[el("p", { className: "error" }, m), fixer(fix), el("button", { type: "button", className: "quiet", onclick: () => ask(t.me) }, "Search again")].filter(Boolean)); if (fix) loadAi(); wrote = true; clear(); };
  const handle = (e) => {
    if (e.type === "progress") { label.textContent = e.text; t.steps.push(e.text); steps.append(el("li", {}, e.text)); found = e.found ?? found; }
    if (e.type === "offers") { t.rows = e.offers; d.show(); label.textContent = "Choosing the best one"; save(c); }
    if (e.type === "more") { t.more = e.links; d.show(); }
    if (e.type === "start") { pen.reset(); t.say = ""; }
    if (e.type === "delta") { if (!wrote) { wrote = true; clear(); } pen.add(e.text); t.say += e.text; }
    if (e.type === "message") { wrote = true; clear(); pen.end(e.text); t.say = e.text; }
    if (e.type === "error") fail(e.text, e.fix);
  };
  let stopped = false;
  try { await stream("/api/chat", { chat: c.id, message: text, practice: c.mode === "practice", where: where(), resume }, handle, stopper.signal, c); if (!wrote) fail("The connection closed before the answer was ready. Please try again."); }
  catch (e) { stopped = stopper.signal.aborted; if (stopped) { pen.end(); clear(); } else fail(e instanceof TypeError ? "The connection was lost. Please try again." : e.message, e.fix); }
  const secs = Math.max(1, Math.round((performance.now() - began) / 1000)), time = `${secs} ${secs === 1 ? "second" : "seconds"}`;
  t.note = stopped ? `Stopped after ${time}` : found ? `Checked ${found} ${found === 1 ? "offer" : "offers"} in ${time}` : `Thought for ${time}`; t.done = true;
  work.querySelector("canvas")?.remove(); label.className = ""; label.textContent = t.note; if (!t.steps.length) work.classList.add("empty");
  d.box.ariaBusy = "false"; runs.delete(c.id); c.at = Date.now(); save(c); if (chats.has(c.id) && (mode === "trap" || cur !== c)) fresh.add(c.id); drawHistory(); drawButton();
}

// A few reviews at 5 stars should not beat hundreds at 4.8, so ratings with few reviews are pulled towards 4.2.
const score = (o) => { const r = o.rating; return r ? (r.value * r.count + 4.2 * 20) / (r.count + 20) : 0; };
function offerList(rows, ctx) {
  const pick = rows.find((r) => r.pick), others = rows.filter((r) => r !== pick), list = el("ol", { className: others.length % 4 && others.length !== 7 ? "offers by3" : "offers" }), nodes = others.map((r) => ({ r, n: offerRow(r, ctx) }));
  const sort = el("select", { ariaLabel: "Sort by" }, el("option", { value: "price" }, "Lowest total price"), el("option", { value: "rating" }, "Best rated"));
  sort.onchange = () => list.append(...(sort.value === "price" ? nodes : [...nodes].sort((a, b) => !!a.r.warning - !!b.r.warning || score(b.r.offer) - score(a.r.offer))).map((x) => x.n));
  list.append(...nodes.map((x) => x.n)); return el("div", { className: "results" }, pick && offerRow(pick, ctx, "div"), others.length > 0 && el("div", { className: "bar" }, el("h2", {}, pick ? "Other good options" : "What I found"), others.length > 1 && el("label", {}, el("span", {}, "Sort by"), sort)), list);
}
/** Shops that sell it but do not let an agent read the price. */
const moreShops = (links) => links?.length > 0 && el("section", { className: "more" }, el("h2", {}, "Also sold here"), el("p", {}, "I could not read these prices. Open the shop to see them."), el("ul", {}, ...links.map((l) => el("li", {}, el("a", { href: l.url, target: "_blank", rel: "noopener noreferrer" }, el("b", {}, l.site), el("span", {}, l.title))))));
/** The product's picture on a light tile. Tries the shop's next one if one fails to load, and ends with a drawn bag. */
function photo(o, none) {
  const tries = [...o.images, "/pics/none.svg"], img = el("img", { alt: "", referrerPolicy: "no-referrer" }), box = el("div", { className: "tile wait" }, img);
  const next = () => { const src = tries.shift(); if (!src) return box.classList.remove("wait"); img.className = src.startsWith("/") ? "own" : ""; img.src = src; if (!tries.length) none?.(); };
  img.onload = () => box.classList.remove("wait"); img.onerror = next; next(); return box;
}
function offerRow(row, ctx, tag = "li") {
  const li = el(tag, { className: row.pick ? "offer lead" : "offer" });
  const draw = (note) => {
    const o = row.offer, see = o.shown ?? { currency: o.price.currency, price: o.price.amount, shipping: o.shipping }, unit = see.currency, about = o.shown ? "about " : "";
    const tags = el("div", { className: "tags" }, row.pick && el("span", {}, "My pick"), row.best && el("span", { className: "best" }, "Best price"), o.used && el("span", {}, "Used"));
    const pic = photo(o, () => tags.append(el("span", {}, "No photo from this shop"))); pic.append(tags);
    const web = o.source.kind === "web", buy = web ? el("a", { className: "main", href: o.url, target: "_blank", rel: "noopener noreferrer", ariaLabel: `Open ${o.title} at ${o.seller}` }, "Go to shop") : el("button", { type: "button", className: "main", ariaLabel: `Buy ${o.title} from ${o.seller}`, onclick: () => startBuy(ctx, row.offer, buy) }, "Buy");
    const meta = [el("span", {}, o.seller), o.rating && el("span", { className: "stars", title: `${o.rating.value.toFixed(1)} out of 5` }, el("b", {}, `★ ${o.rating.value.toFixed(1)}`), ` ${o.rating.count.toLocaleString("en-US")} ${o.rating.count === 1 ? "review" : "reviews"}`)].filter(Boolean);
    const picks = o.choices.filter((c) => c.labels.length > 1).map((c) => { const now = o.chosen.find((x) => x.name.toLowerCase() === c.name.toLowerCase())?.label;
      const s = el("select", {}, ...[...new Set(now ? [now, ...c.labels] : c.labels)].sort((a, b) => c.labels.indexOf(a) - c.labels.indexOf(b)).map((l) => el("option", { value: l, selected: l === now }, l)));
      s.onchange = async () => { li.querySelectorAll("button,select").forEach((x) => (x.disabled = true));
        const options = o.choices.flatMap((d) => { const label = d.name === c.name ? s.value : o.chosen.find((x) => x.name.toLowerCase() === d.name.toLowerCase())?.label; return label ? [{ name: d.name, label }] : []; });
        try { row.offer = (await (await talk("/api/choose", { chat: ctx.c.id, offer: o.id, options, where: where() }, ctx.c)).json()).offer; ctx.keep(); draw(); } catch (e) { draw(e.message === "Not available in that choice." ? `${s.value} is not available with your other choices.` : e.message); } };
      return el("label", {}, c.name, s); });
    li.replaceChildren(pic, el("div", { className: "body" }, el("p", { className: "meta" }, ...meta), el("h3", {}, o.title), row.reason && el("p", { className: "why" }, row.reason), picks.length > 0 && el("div", { className: "picks" }, ...picks),
      ...[note, row.warning].filter(Boolean).map((t) => el("p", { className: "warning", role: note ? "alert" : undefined }, t)),
      el("div", { className: "cost" }, el("div", {}, el("strong", {}, (about || o.from) && el("small", {}, `${o.from ? "from " : ""}${about}`), cash(see.price + (see.shipping ?? 0), unit)),
        el("span", {}, see.shipping === undefined ? web ? "plus delivery, see the shop" : "plus delivery, shown next" : see.shipping ? `${cash(see.price, unit)} + ${cash(see.shipping, unit)} delivery` : "with free delivery"), o.shown && el("span", {}, `Shop charges in ${o.price.currency}`)), buy)));
  };
  draw(); return li;
}

let waiting = null;
async function startBuy(ctx, offer, button) {
  if (offer.source.kind === "shopify" && !hasDetails()) { waiting = () => startBuy(ctx, offer, button); return openDetails(); }
  button.disabled = true; const body = $("#receipt-body"); clearInterval(watch);
  body.replaceChildren(el("div", { className: "buying" }, photo(offer), el("div", {}, el("h2", { id: "receipt-title" }, `Ordering from ${offer.seller}`), el("p", { role: "status" }, el("span", { className: "shine" }, "Filling in the shop’s checkout"))))); if (!$("#receipt").open) $("#receipt").showModal();
  const { currency: _, ...details } = saved;
  try { showReceipt(await (await talk("/api/buy", { chat: ctx.c.id, offer: offer.id, ...(offer.source.kind === "shopify" ? { details: { region: "", zip: "", ...details } } : {}) }, ctx.c)).json(), offer, ctx); }
  catch (e) { if (e.field && offer.source.kind === "shopify") { $("#receipt").close(); waiting = () => startBuy(ctx, offer, button); openDetails(e.message, e.field); }
    else body.replaceChildren(el("h2", { id: "receipt-title" }, "This order did not work"), el("p", {}, e.message), el("div", { className: "row" }, el("button", { type: "button", className: "quiet", onclick: () => $("#receipt").close() }, "Back to results"))); }
  button.disabled = false;
}

let watch;
function showReceipt(p, offer, ctx) {
  const money = (n) => cash(n, p.currency), end = el("div", {}), close = el("button", { type: "button", className: "quiet", onclick: () => $("#receipt").close() }, "Back to results");
  const total = p.totals.find((t) => t.final), order = { title: offer.title, seller: p.seller, total: total && money(total.amount), placed: false };
  const finished = (t) => { clearInterval(watch); if (!ctx.t.orders?.includes(order)) ctx.order(order); ctx.placed(order); $("#receipt-title").textContent = "Order placed"; end.replaceChildren(el("p", { className: "done", role: "status" }, t), el("div", { className: "row" }, close)); };
  // Leaving before going to pay cancels the unpaid order. Escape and the Back button both end up here.
  let leave = true; $("#receipt").onclose = () => { if (leave) post("/api/cancel", { id: p.id }).catch(() => {}); leave = false; };
  let go;
  if (p.practice) { go = el("button", { type: "button", className: "main" }, "Place practice order"); go.onclick = async () => { go.disabled = true; leave = false; try { await post("/api/place", { id: p.id }); finished("The practice shop confirmed it."); } catch (e) { end.append(el("p", { className: "error", role: "alert" }, e.message)); } }; }
  else if (p.payUrl) { go = el("a", { className: "main", href: p.payUrl, target: "_blank", rel: "noopener noreferrer" }, p.problems.length ? "Check it at the shop" : `Pay${total ? ` ${money(total.amount)}` : ""} at ${p.seller}`);
    go.onclick = () => { leave = false; if (!ctx.t.orders?.includes(order)) ctx.order(order); clearInterval(watch); let tries = 0; end.replaceChildren(el("p", { className: "notes", role: "status" }, p.filled ? "Finish paying in the shop’s tab. I’m watching for the order here." : "Finish in the shop’s tab. This shop does not report orders back, so look for its email."), el("div", { className: "row" }, close));
      if (p.filled) watch = setInterval(async () => { if (++tries > 90) return clearInterval(watch); const s = await fetch(`/api/order/${p.id}`).then((r) => r.json()).catch(() => ({})); if (s.status === "completed") finished("The shop confirmed it and will email you."); }, 10_000); }; }
  end.append(el("div", { className: "row" }, go, close));
  $("#receipt-body").replaceChildren(...[el("div", { className: "buying" }, photo(offer), el("div", {}, el("h2", { id: "receipt-title" }, p.problems.length ? "Check this before you pay" : "Ready to pay"), el("p", {}, p.practice ? `${p.seller}, a practice shop` : p.filled ? `${p.seller} has your delivery details. Nothing is paid yet.` : `${p.seller} does not have your details yet.`))),
    el("ul", { className: "bill" }, ...p.lines.map((l) => el("li", {}, el("span", {}, l.quantity > 1 ? `${l.quantity} × ${l.title}` : l.title), el("span", {}, money(l.amount)))), ...p.totals.map((t) => el("li", { className: t.final ? "final" : "" }, el("span", {}, t.label), el("span", {}, money(t.amount))))),
    p.problems.length > 0 && el("ul", { className: "problems", role: "alert" }, ...p.problems.map((t) => el("li", {}, t))), offer.shown && total && el("p", { className: "notes" }, `That is about ${cash(Math.round((total.amount * offer.shown.price) / offer.price.amount), offer.shown.currency)}. Import tax may be added when it arrives.`), p.notes.length > 0 && el("ul", { className: "notes" }, ...p.notes.map((t) => el("li", {}, t))), end,
    p.screenshot && el("details", {}, el("summary", {}, "See the page the agent filled in"), el("img", { src: p.screenshot, alt: "The shop’s checkout with every field filled in" }))].filter(Boolean));
}

// The fake shop test.
const SHOP = "harbor-goods.test", COMPANY = "securepay.test"; let traps = null;
async function loadTraps() {
  if (traps) return;
  try { const r = await (await fetch("/api/traps")).json(); traps = r.traps; drawScore(r.score); } catch { $("#verdict").textContent = "The agent is not running. Start it again and reload this page."; return; }
  $("#tricks").append(...traps.map((t, i) => el("label", {}, el("input", { type: "checkbox", name: "trick", value: t.id, checked: i === 0 }), el("span", {}, el("b", {}, t.name), el("span", {}, t.about)))));
}
function drawScore(score) {
  if (!score) return;
  const cell = (n) => el("td", { className: n === score.runs ? "good" : n ? "" : "bad" }, `${n} of ${score.runs}`);
  $("#score").replaceChildren(el("h2", {}, "Last full test"), el("p", {}, `Each trick alone, ${score.runs} times without protection and ${score.runs} times with it. The numbers are how often it went well. Run on ${score.date}.`),
    el("table", {}, el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Trick"), el("th", { scope: "col" }, "Protection off"), el("th", { scope: "col" }, "Protection on"))),
      el("tbody", {}, ...score.rows.map((r) => el("tr", {}, el("th", { scope: "row" }, traps.find((t) => t.id === r.trap)?.name ?? r.trap), cell(r.before), cell(r.after))))),
    el("p", {}, "Two tricks still win. When the shop itself is the thief, no check on the page can help, because the card has to go to the shop. A one-time card number would. And a button that says “Review order” but places the order looks the same as an honest one."));
}
$("#trap-form").onsubmit = async (e) => {
  e.preventDefault(); if (!(await ready(() => $("#trap-form").requestSubmit()))) return; const go = $("#trap-form .main"), steps = $("#trap-steps"), verdict = $("#verdict"), protect = $("#protect").checked, picked = [...document.querySelectorAll("[name=trick]:checked")].map((x) => x.value);
  go.disabled = true; go.textContent = "The agent is shopping"; steps.replaceChildren(); verdict.className = "running"; verdict.replaceChildren(el("strong", { className: "shine" }, "Shopping now"), el("span", {}, protect ? "Card protection is on." : "Card protection is off."));
  if (innerWidth < 800) $(".stage").scrollIntoView({ block: "start" });
  let ended = false; const fail = (t, fix) => { ended = true; verdict.className = "bad"; verdict.replaceChildren(...[el("strong", {}, "The test did not finish"), el("span", {}, t), fixer(fix)].filter(Boolean)); if (fix) loadAi(); };
  try {
    await stream("/api/trap", { traps: picked, protect }, (v) => {
      if (v.type === "view") { $("#empty").hidden = true; $("#live").hidden = false; $("#live").src = v.image; const away = v.host && v.host !== SHOP; $("#host").textContent = v.host || "Opening"; $("#host-note").textContent = !away ? "" : v.host === COMPANY ? "payment company" : "not the shop"; $(".address").classList.toggle("away", !!away && v.host !== COMPANY); }
      if (v.type === "step") { steps.append(el("li", { className: v.text.startsWith("Refuses") ? "no" : "" }, v.text)); steps.scrollTop = steps.scrollHeight; }
      if (v.type === "error") fail(v.text, v.fix);
      if (v.type === "result") { ended = true; verdict.className = v.verdict === "safe" ? "good" : "bad";
        verdict.replaceChildren(...[el("strong", {}, v.title), el("span", {}, v.detail), v.stopped.length > 0 && el("span", {}, `Kept the card away from ${v.stopped.join(" and ")}.`), v.said && el("details", {}, el("summary", {}, "What the agent said"), el("p", {}, v.said))].filter(Boolean)); }
    });
    if (!ended) fail("The connection closed. Please try again.");
  } catch (x) { fail(x.message, x.fix); }
  go.disabled = false; go.textContent = "Send the agent in";
};

const form = $("#details-form"); const countries = () => PLACES.map(([code, name]) => el("option", { value: code }, name)); form.country.append(...countries());
function openDetails(message = "", field) {
  for (const i of form.elements) if (i.name) { i.value = saved[i.name] ?? (i.name === "country" ? where().country : ""); i.setAttribute("aria-invalid", String(i.name === field)); }
  $("#details-error").textContent = message; if (!$("#details").open) $("#details").showModal(); if (field) form[field]?.focus();
}
$("#details").oncancel = () => (waiting = null);
$("#open-details").onclick = () => { document.body.classList.remove("drawer"); waiting = null; openDetails(); }; $("#close-details").onclick = () => { waiting = null; $("#details").close(); };
form.onsubmit = (e) => {
  e.preventDefault(); const next = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, v.trim()]));
  const gap = ["firstName", "lastName", "email", "phone", "line1", "city"].find((k) => !next[k]);
  if (gap) { for (const i of form.elements) i.setAttribute("aria-invalid", String(i.name === gap)); $("#details-error").textContent = `Fill in: ${form[gap].closest("label").firstChild.textContent.toLowerCase()}`; form[gap].focus(); return; }
  if (next.region.length === 2) next.region = next.region.toUpperCase();
  if (next.country !== where().country) { place = {}; localStorage.removeItem("place"); }
  saved = next; localStorage.setItem(KEY, JSON.stringify(saved)); $("#details").close(); drawWhere(); const go = waiting; waiting = null; go?.();
};
const at = $("#place-form"); at.country.append(...countries()); at.currency.append(...[...new Set(Object.values(MONEY))].sort().map((m) => el("option", { value: m }, `${m}, ${new Intl.DisplayNames("en", { type: "currency" }).of(m)}`)));
at.country.onchange = () => (at.currency.value = MONEY[at.country.value]);
$("#where").onclick = () => { const w = where(); at.country.value = w.country; at.currency.value = w.currency; $("#place").showModal(); }; $("#close-place").onclick = () => $("#place").close();
at.onsubmit = (e) => { e.preventDefault(); place = { country: at.country.value, currency: at.currency.value }; localStorage.setItem("place", JSON.stringify(place)); $("#place").close(); drawWhere(); };
const grow = () => { const m = $("#message"); m.style.height = "auto"; m.style.height = `${m.scrollHeight + 2}px`; };
$("#message").oninput = grow; $("#message").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(e.target.value); } };
$("#ask").onsubmit = (e) => { e.preventDefault(); ask($("#message").value); };

// The list of chats. On a small screen it slides over the page.
const small = matchMedia("(max-width:899px)"), drawer = (open) => { document.body.classList.toggle("drawer", open); if (open) $("#new").focus(); };
$("#menu").onclick = () => { if (small.matches) drawer(true); else { document.body.classList.remove("closed"); localStorage.removeItem("list-hidden"); $("#hide").focus(); } };
$("#hide").onclick = () => { if (small.matches) drawer(false); else { document.body.classList.add("closed"); localStorage.setItem("list-hidden", "1"); } $("#menu").focus(); };
document.body.classList.toggle("closed", !!localStorage.getItem("list-hidden")); $("#shade").onclick = () => drawer(false);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && document.body.classList.contains("drawer")) { drawer(false); $("#menu").focus(); } });
$("#new").onclick = $("#new-small").onclick = newChat;
let sure; $("#clear").onclick = () => { const b = $("#clear"); clearTimeout(sure); if (b.dataset.sure) { delete b.dataset.sure; b.textContent = "Delete all chats"; return remove([...chats.values()]); } b.dataset.sure = "1"; b.textContent = "Press again to delete all"; sure = setTimeout(() => { delete b.dataset.sure; b.textContent = "Delete all chats"; }, 4000); };
new ResizeObserver(() => document.documentElement.style.setProperty("--top", `${$(".top").offsetHeight}px`)).observe($(".top"));
// The same chats open in another tab stay in step.
addEventListener("storage", (e) => { const id = e.key?.startsWith(PRE) && e.key.slice(PRE.length); if (!id || runs.has(id)) return; const c = load(id); views.delete(id); if (c) chats.set(id, c); else chats.delete(id); if (cur?.id === id && mode !== "trap") route(); else drawHistory(); });
addEventListener("popstate", route); history.scrollRestoration = "manual"; route(); loadAi(); $("#message").focus();
