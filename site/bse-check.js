// BSE SME companies: price figures are ready, the visitor types results and shareholding.
import { routeView, verdict, check, verdictText, differences, fmt, longDate } from "./render.js";
import { DIFFERENCES } from "./rules.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const page = document.documentElement.dataset;
const form = $("#bse-form"), out = $("#answer");
const years = form.dataset.years.split(",");
const ROUTES = [["bse", "BSE>BSE", "BSE main board", "pat"], ["nse", "BSE>NSE", "NSE main board", "rev"]]; // last: the field this route does not use

// ── What can be typed ───────────────────────────────────────────────────────
// Field: where it is saved (yearly figures under their own year, so they stay right when a new
// year starts), smallest and largest sensible value, and the message for anything else.
const CRORE = "Type a number in ₹ crore, such as 82.5. If your figure is in lakh, divide it by 100.";
const LOSS = `${CRORE} For a loss, put a minus sign first.`;
const FIELDS = {
  shares: ["shares", 1e5, 1e11, "Type the full number of shares, such as 1,25,00,000."],
  face: ["face", 0.1, 1000, "Type the face value in rupees, such as 10."],
  listed: ["listed", "2012-03-13", "", "Choose a full date from 13 March 2012 (when BSE SME started) up to today."],
  holders: ["holders", 0, 5e5, "Type the number of shareholders, such as 650, not the number of shares."],
  promoter: ["promoter", 0, 100, "Type a percentage from 0 to 100, such as 54.3."],
  networth: [`networth_${years[0]}`, -5e3, 5e3, LOSS],
  rev: [`revenue_${years[0]}`, 0, 1e4, CRORE],
  pat: [`pat_${years[0]}`, -2e3, 2e3, LOSS],
  mcap: ["mcap", 0.01, 2e4, CRORE],
  e1: [`ebitda_${years[0]}`, -2e3, 2e3, LOSS],
  e2: [`ebitda_${years[1]}`, -2e3, 2e3, LOSS],
  e3: [`ebitda_${years[2]}`, -2e3, 2e3, LOSS],
};
const NAMES = Object.keys(FIELDS), WHOLE = ["shares", "holders"];
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

/** Reads what people really type: 1,25,00,000 or ₹ 12.5 Cr or 100/- or (3.2) for a loss. Otherwise NaN. */
function number(text) {
  const t = text.normalize("NFKC").replace(/[−–—]/g, "-").replace(/\s|₹|%|\brs\.?|\binr|\/-$/gi, "").replace(/(\d)cr(ores?)?\.?(?=\)?$)/i, "$1").replace(/^\((.+)\)$/, "-$1");
  return /^-?(\d+|\d{1,3}(,\d{2,3})*,\d{3})?(\.\d*)?$/.test(t) && /\d/.test(t) ? Number(t.replace(/,/g, "")) + 0 : NaN; // + 0 turns -0 into 0
}

/** The value of a field: null when empty, undefined when it cannot be right. */
function value(name) {
  const input = form.elements[name], [, min, max] = FIELDS[name], text = input.value.trim();
  if (name === "listed") return input.validity.badInput ? undefined : !text ? null : text >= min && text <= today() ? text : undefined;
  if (!text) return null;
  const v = number(text);
  return v >= min && v <= max && (!WHOLE.includes(name) || Number.isInteger(v)) ? v : undefined;
}

// ── From typed figures to rules ─────────────────────────────────────────────
const code = (new URLSearchParams(location.search).get("code") || "").trim();
const known = /^\d{6}$/.test(code), key = `bse:${known ? code : "own"}`;
let company = null, state = known ? "loading" : code ? "unknown" : "own";
const asksAverage = () => state !== "loading" && !company?.avg_close_3m;

/** Full years to the exact day, plus the part of the running year: 2.99 on the last day before 3 years. */
function yearsListed(from, to) {
  const on = (y) => { const s = `${y}${from.slice(4)}`; return s.endsWith("-02-29") && (y % 4 || (y % 100 === 0 && y % 400)) ? `${y}-02-28` : s; };
  const y = Number(to.slice(0, 4)) - (on(Number(to.slice(0, 4))) > to ? 1 : 0);
  const days = (Date.parse(to) - Date.parse(on(y))) / 864e5;
  return Math.max(0, Math.round((y - Number(from.slice(0, 4)) + Math.min(Math.floor(days / 3.66) / 100, 0.99)) * 100) / 100);
}

// Rounded down, so a figure just under a limit is never shown as if it had reached it.
const crore = (rupees) => Math.floor(Number((rupees / 1e7).toFixed(9)) * 1e5) / 1e5;

function figures() {
  const v = Object.fromEntries(NAMES.map((n) => [n, value(n) ?? null])), until = company?.data_until || page.until;
  const d = { data_until: until, public_shareholders: v.holders, promoter_holding_pct: v.promoter };
  if (v.shares && v.face) d.paid_up_capital_cr = crore(v.shares * v.face);
  if (asksAverage()) d.avg_mcap_3m_cr = d.avg_mcap_3m_nse_cr = v.mcap;
  else if (v.shares && company) {
    d.avg_mcap_3m_cr = crore(v.shares * company.avg_close_3m);
    d.avg_mcap_3m_nse_cr = crore(v.shares * company.avg_close_3m_weekly);
  }
  if (v.listed) Object.assign(d, { first_trade_date: v.listed, listed_years: yearsListed(v.listed, until) });
  const history = (names) => Object.fromEntries(names.map((n, i) => [years[i], v[n]]).filter(([, x]) => x !== null));
  return Object.assign(d, { net_worth_history: history(["networth"]), pat_history: history(["pat"]), revenue_history: history(["rev"]),
    ebitda_history: history(["e1", "e2", "e3"]) });
}

// The rules that need a typed figure: those a company with every figure does not have to check by hand.
const three = Object.fromEntries(years.map((y) => [y, 1]));
const everything = { paid_up_capital_cr: 1, avg_mcap_3m_cr: 1, avg_mcap_3m_nse_cr: 1, listed_years: 1, public_shareholders: 1, promoter_holding_pct: 1,
  net_worth_history: three, pat_history: three, revenue_history: three, ebitda_history: three };
const byFigure = Object.fromEntries(ROUTES.map(([, r]) => [r, check(r, everything).filter((x) => !x.parent && x.status !== "MANUAL").map((x) => x.id)]));

// ── Results ─────────────────────────────────────────────────────────────────
const nameOf = (n) => form.elements[n].labels[0].firstChild.textContent.replace(/, [₹%].*/, "").trim();

/** Verdict in words. An empty field is not a passed rule, so it is never counted as one. */
function answer(route, unused, d) {
  const v = verdict(route, check(route, d)), used = NAMES.filter((n) => n !== unused && (n !== "mcap" || asksAverage()));
  const missing = used.filter((n) => (value(n) ?? null) === null);
  if (!missing.length) return { text: verdictText(v) };
  if (missing.length === used.length) return { text: "Type the figures above to see the answer", detail: "The table shows what each rule needs." };
  const detail = `Still needed: ${missing.map(nameOf).join("; ")}.`;
  return v.kind === "FAIL" ? { text: verdictText(v), more: detail }
    : { text: `Nothing failed so far: ${missing.length} ${missing.length === 1 ? "figure" : "figures"} still needed`, detail };
}

const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);

/** Changes the shared table where it would mislead on this page: here an open rule often only waits for a figure. */
function fit(panel, route, a, d) {
  const box = $(".verdict", panel);
  if (a.detail) box.replaceChildren(make("p", { className: "answer", textContent: a.text }), make("p", { textContent: a.detail }));
  if (a.more) box.append(make("p", { textContent: a.more }));
  for (const id of byFigure[route]) {
    const rule = $(`[data-rule="${id}"]`, panel);
    for (const r of $$(".res.manual", rule)) r.textContent = "Figure missing";
    for (const t of $$(".sub .rule", rule)) if (t.textContent.startsWith("Fewer than 3")) t.firstChild.textContent = "All 3 years are needed";
  }
  if (asksAverage() && d.avg_mcap_3m_cr) { // not worked out from prices, as the rule's own text says
    const size = $$("[data-rule]", panel).find((b) => /market cap/i.test($("summary", b).textContent));
    $("details p:last-child", size).textContent = "The average you typed.";
  }
}

let open = location.hash === "#nse" ? "nse" : "bse";

function draw() {
  const d = figures(), answers = ROUTES.map(([, route, , unused]) => answer(route, unused, d));
  open = $('.routes [aria-selected="true"]', out)?.dataset.route || open;
  const before = Object.fromEntries($$(".panel", out).map((p) => [p.id, { show: $(".show .on", p).dataset.show,
    read: $$("details[open]", p).map((x) => x.closest("[data-rule]").dataset.rule) }]));
  out.innerHTML = `<div class="routes" role="tablist" aria-label="Where to move">${ROUTES.map(([id, , title], i) =>
    `<button role="tab" type="button" id="t-${id}" data-route="${id}" aria-controls="p-${id}" aria-selected="${open === id}" tabindex="${open === id ? 0 : -1}">Move to<b>${title}</b>${answers[i].text}</button>`).join("")}</div>
${ROUTES.map(([id, route]) => `<div class="panel" id="p-${id}" role="tabpanel" aria-labelledby="t-${id}"${open === id ? "" : " hidden"}>${routeView(route, d)}</div>`).join("\n")}
<h2>Where the two sets of rules differ</h2>${differences(ROUTES.map(([, r]) => r), d)}`;
  ROUTES.forEach(([id, route], i) => fit($(`#p-${id}`), route, answers[i], d));
  for (const row of $$(".diff tbody tr", out)) {
    const per = DIFFERENCES.find(([title]) => title === row.cells[0].textContent)?.[1] || {};
    ROUTES.forEach(([, route], i) => {
      const res = $(".res.manual", row.cells[i + 1]);
      if (res && byFigure[route].includes(per[route]?.[1])) res.textContent = "Figure missing";
    });
  }
  document.dispatchEvent(new Event("drawn"));
  for (const [id, { show, read }] of Object.entries(before)) { // keep what the visitor had opened
    for (const rule of read) $(`#${id} [data-rule="${rule}"] details`).open = true;
    if (show) $(`#${id} [data-show="${show}"]`).click();
  }
  return answers.map((a, i) => `${ROUTES[i][2]}: ${a.text}.`).join(" ");
}

// ── Page heading ────────────────────────────────────────────────────────────
function heading() {
  const c = company, traded = c && c.last_traded !== c.data_until ? ` on ${longDate(c.last_traded)}` : "";
  if (c) document.title = `${c.name}: main board check`;
  $("#bse-name").textContent = c ? c.name : "Check a BSE SME company";
  $("#bse-line").textContent = {
    own: "Search a company above, or type its figures below.",
    loading: `Code ${code}. Loading prices.`,
    unknown: `There is no BSE SME company with code ${code.slice(0, 20)}. It may have moved to the main board. Search by name above, or type the figures below.`,
    offline: `Code ${code}. The prices could not be loaded. Load the page again, or type the average market cap below.`,
    ready: c && `BSE SME, code ${c.code}. Last closing price ${fmt(c.last_close, "Rs")}${traded}.${c.avg_close_3m ? ` Average of the last 3 months ${fmt(c.avg_close_3m, "Rs")}.` : ""}`,
  }[state];
  const why = c && !c.avg_close_3m && (c.warning || "there is no average price for the last 3 months");
  $("#bse-warn").hidden = !why;
  $("#bse-warn").textContent = why ? `${why[0].toUpperCase()}${why.slice(1)}. Please type the average market cap below.` : "";
  $("#mcap-box").hidden = !asksAverage();
}

// ── Form: messages, saving and clearing ─────────────────────────────────────
for (const n of NAMES) { // a place for the message, read out together with the field
  const input = form.elements[n], note = make("small", { id: `m-${n}`, className: "wrong", hidden: true });
  note.setAttribute("aria-live", "polite");
  (input.closest(".field") || input.closest("label")).append(note);
  input.setAttribute("aria-describedby", `${input.getAttribute("aria-describedby") || ""} m-${n}`.trim());
  if (FIELDS[n][1] < 0 && /iPhone|iPod/.test(navigator.userAgent)) input.inputMode = "text"; // the iPhone number pad has no minus sign
}
const actions = make("div", { className: "wide" }), saved = make("p", { className: "small" }), said = make("p", { className: "sr" });
const go = make("button", { className: "more", textContent: "Show the answer" }), clear = make("button", { className: "more", type: "button" });
said.setAttribute("role", "status");
actions.append(go, " ", clear, saved);
form.append(actions);
form.after(said);

function tell(name, showNew = true) {
  const wrong = value(name) === undefined, note = $(`#m-${name}`);
  if (wrong && note.hidden && !showNew) return; // not while the figure is still being typed
  note.hidden = !wrong;
  note.textContent = wrong ? FIELDS[name][3] : "";
  form.elements[name].setAttribute("aria-invalid", wrong);
}

let store = {}, removed = null, canSave = true;
try { store = JSON.parse(localStorage.getItem(key)) || {}; } catch { /* nothing saved, or saving is blocked */ }

function save() {
  for (const n of NAMES) store[FIELDS[n][0]] = form.elements[n].value;
  const any = Object.entries(store).some(([k, v]) => k !== "at" && v);
  try { any ? localStorage.setItem(key, JSON.stringify(store)) : localStorage.removeItem(key); canSave = true; } catch { canSave = false; }
}
function fill() {
  for (const n of NAMES) { form.elements[n].value = store[FIELDS[n][0]] || ""; tell(n); }
}
function status() {
  const any = NAMES.some((n) => form.elements[n].value);
  clear.hidden = !any && !removed;
  clear.textContent = removed ? "Put the figures back" : "Clear all figures";
  saved.textContent = !any ? "" : !canSave ? "This browser does not allow saving, so the figures are lost when you close the page."
    : store.at ? `Typed on ${longDate(store.at)} and saved in this browser.` : "";
}

let pause;
form.addEventListener("input", (e) => {
  removed = null;
  store.at = today();
  save();
  status();
  tell(e.target.name, false);
  const text = draw();
  clearTimeout(pause);
  pause = setTimeout(() => { tell(e.target.name); said.textContent = text; }, 1200);
});
form.addEventListener("focusout", (e) => { if (e.target.name) tell(e.target.name); });
form.addEventListener("submit", (e) => {
  e.preventDefault();
  NAMES.forEach((n) => tell(n));
  out.scrollIntoView();
  $('.routes [aria-selected="true"]', out).focus({ preventScroll: true });
});
clear.addEventListener("click", () => {
  [store, removed] = removed ? [removed, null] : [{}, store];
  fill();
  save();
  status();
  said.textContent = draw();
});

// The form works at once; prices are added when they arrive.
fill();
status();
heading();
draw();
if (known) {
  try {
    company = (await (await fetch(`${page.base}bse.json`)).json())[code] || null;
    state = company ? "ready" : "unknown";
    if (company) $("#bse-links").append(` Search there for code ${code}.`);
    $("#bse-links").hidden = !company;
  } catch { state = "offline"; }
  heading();
  draw();
}
