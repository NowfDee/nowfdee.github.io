// BSE SME companies. build.mjs writes the list; this script shows one company (?code=534708) or an empty form (?own).
import { routeView, verdict, check, verdictText, differences, fmt, longDate } from "./render.js";
import { DIFFERENCES } from "./rules.js";
import { ask, bseFigures } from "./company.js";

// ── Also used by build.mjs ──────────────────────────────────────────────────

/** The same day in another year; 29 February becomes the 28th. */
const inYear = (day, y) => { const s = `${y}${day.slice(4)}`; return s.endsWith("-02-29") && (y % 4 || (y % 100 === 0 && y % 400)) ? `${y}-02-28` : s; };

/** Full years to the exact day, plus the part of the running year: 2.99 on the last day before 3 years. */
export function yearsListed(from, to) {
  const now = Number(to.slice(0, 4)), y = now - (inYear(from, now) > to ? 1 : 0);
  const days = (Date.parse(to) - Date.parse(inYear(from, y))) / 864e5;
  return Math.max(0, Math.round((y - Number(from.slice(0, 4)) + Math.min(Math.floor(days / 3.66) / 100, 0.99)) * 100) / 100);
}

/** { on: the day 3 years are complete, done }, or null when the first day is not known. */
export function listing(c) {
  if (!c?.first_trade_date) return null;
  const on = inYear(c.first_trade_date, Number(c.first_trade_date.slice(0, 4)) + 3), done = on <= c.data_until;
  return done || c.first_exact !== false ? { on, done } : null; // "that day or earlier" cannot say when 3 years end
}

/** The fact about trade-to-trade or surveillance, such as "In the trade-to-trade series today", or "". rules.js decides what it means. */
export const watched = (c) => ["t2t", "listed"].includes(c?.official?.watch?.state) ? c.official.watch.shown : "";
export const since = (c) => c.first_exact === false ? `on or before ${longDate(c.first_trade_date)}` : longDate(c.first_trade_date);

/** Ready-made figures of a company, by the names of the form fields. */
export function given(c, years) {
  const f = c?.figures || {}, of = (name, i) => f[name]?.[years[i]];
  const all = { shares: f.shares, face: f.face, holders: f.holders, promoter: f.promoter, networth: of("networth", 0), rev: of("revenue", 0), pat: of("pat", 0),
    e1: of("ebitda", 0), e2: of("ebitda", 1), e3: of("ebitda", 2) };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null && v !== undefined));
}

// Rounded down, so a figure just under a limit is never shown as if it had reached it.
const crore = (rupees) => Math.floor(Number((rupees / 1e7).toFixed(9)) * 1e5) / 1e5;

/** Form figures and prices, in the shape the rules read. */
export function ruleData(c, v, years, until) {
  const listed = listing(c) ? c.first_trade_date : v.listed, d = { data_until: until, public_shareholders: v.holders, promoter_holding_pct: v.promoter };
  if (v.shares && v.face) d.paid_up_capital_cr = crore(v.shares * v.face);
  if (!c?.avg_close_3m) d.avg_mcap_3m_cr = d.avg_mcap_3m_nse_cr = v.mcap;
  else if (v.shares) {
    d.avg_mcap_3m_cr = crore(v.shares * c.avg_close_3m);
    d.avg_mcap_3m_nse_cr = crore(v.shares * c.avg_close_3m_weekly);
  }
  if (c?.official) d.official = c.official;
  if (listed) Object.assign(d, { first_trade_date: listed, listed_years: yearsListed(listed, until) });
  const history = (...names) => Object.fromEntries(names.map((n, i) => [years[i], v[n]]).filter(([, x]) => x !== null && x !== undefined));
  return Object.assign(d, { net_worth_history: history("networth"), pat_history: history("pat"), revenue_history: history("rev"), ebitda_history: history("e1", "e2", "e3") });
}

// ── The page of one company ─────────────────────────────────────────────────

if (globalThis.document?.documentElement.classList.contains("one")) onePage();

async function onePage() {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const page = document.documentElement.dataset;
  const form = $("#bse-form"), out = $("#answer"), top = $("#bse-top"), opener = $("#bse-open");
  const years = form.dataset.years.split(",");
  const ROUTES = [["bse", "BSE>BSE", "BSE main board", "pat"], ["nse", "BSE>NSE", "NSE main board", "rev"]]; // last: the field this route does not use

  // What can be typed. Field: where it is saved (yearly figures under their own year, so they stay right when a
  // new year starts), smallest and largest sensible value, and the message for anything else.
  const CRORE = "Type a number in ₹ crore, such as 82.5. If your figure is in lakh, divide it by 100.";
  const LOSS = `${CRORE} For a loss, put a minus sign first.`;
  const FIELDS = {
    shares: ["shares", 1e5, 1e11, "Type the full number of shares, such as 1,25,00,000."],
    holders: ["holders", 0, 5e5, "Type the number of shareholders, such as 650, not the number of shares."],
    promoter: ["promoter", 0, 100, "Type a percentage from 0 to 100, such as 54.3."],
    rev: [`revenue_${years[0]}`, 0, 1e4, CRORE],
    pat: [`pat_${years[0]}`, -2e3, 2e3, LOSS],
    networth: [`networth_${years[0]}`, -5e3, 5e3, LOSS],
    e1: [`ebitda_${years[0]}`, -2e3, 2e3, LOSS],
    e2: [`ebitda_${years[1]}`, -2e3, 2e3, LOSS],
    e3: [`ebitda_${years[2]}`, -2e3, 2e3, LOSS],
    face: ["face", 0.1, 1000, "Type the face value in rupees, such as 10."],
    listed: ["listed", "2012-03-13", "", "Choose a full date from 13 March 2012 (when BSE SME started) up to today."],
    mcap: ["mcap", 0.01, 2e4, CRORE],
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

  // ── Which company ─────────────────────────────────────────────────────────
  const code = (new URLSearchParams(location.search).get("code") || "").trim(), known = /^\d{6}$/.test(code);
  const key = `bse:${known ? code : "own"}`;
  let company = null, state = code ? "unknown" : "own";
  if (known) {
    $("#bse-name").textContent = `BSE code ${code}`;
    $("#bse-line").textContent = "Loading.";
    try {
      const answer = await fetch(`${page.base}bse.json`);
      company = (await answer.json())[code] || null;
      state = company ? "ready" : "unknown";
      if (company && !company.figures && page.api) {
        $("#bse-name").textContent = company.name;
        $("#bse-line").textContent = "Getting the figures from Screener.in…";
        const figures = bseFigures(await ask(code), company.avg_close_3m);
        if (figures) company.figures = figures;
      }
    } catch { state = "offline"; }
  }
  const until = company?.data_until || page.until, years3 = listing(company), ready = given(company, years);
  const asked = NAMES.filter((n) => (n !== "listed" || !years3) && (n !== "mcap" || !company?.avg_close_3m)); // the rest is filled in
  const missing = (n) => (value(n) ?? null) === null;
  const plural = (n) => `${n} ${n === 1 ? "figure is" : "figures are"}`;

  // ── Results ───────────────────────────────────────────────────────────────
  // The rules that need a figure: those a company with every figure does not have to check by hand.
  const three = Object.fromEntries(years.map((y) => [y, 1]));
  const everything = { paid_up_capital_cr: 1, avg_mcap_3m_cr: 1, avg_mcap_3m_nse_cr: 1, listed_years: 1, public_shareholders: 1, promoter_holding_pct: 1,
    net_worth_history: three, pat_history: three, revenue_history: three, ebitda_history: three };
  const byFigure = Object.fromEntries(ROUTES.map(([, r]) => [r, check(r, everything).filter((x) => !x.parent && x.status !== "MANUAL").map((x) => x.id)]));
  const nameOf = (n) => form.elements[n].labels[0].firstChild.textContent.replace(/, [₹%].*/, "").trim();
  const still = (names) => `Still needed: ${names.map(nameOf).join("; ")}.`;

  /** Verdict of one route in words. An empty field is not a passed rule, so it is never counted as one. */
  function answer(route, unused, d) {
    const v = verdict(route, check(route, d)), left = asked.filter((n) => n !== unused && missing(n));
    if (v.kind === "FAIL") return { kind: "FAIL", left, text: verdictText(v), more: left.length ? still(left) : "" };
    if (!left.length) return { kind: "OPEN", left, text: verdictText(v) };
    return { kind: "NEED", left, text: `Nothing failed so far: ${left.length} ${left.length === 1 ? "figure" : "figures"} still needed`, detail: still(left) };
  }

  // Trade-to-trade: the fact, and what check() makes of it on each route.
  const fact = watched(company) && `${watched(company)}.`.replace(/^In (trade-to-trade until)/, "The share was in $1").replace(/^In the/, "The share is in the");
  const [factNow, factLater] = fact ? [fact.match(/^.*?\.(?= |$)/)[0], fact.replace(/^.*?\.( |$)/, "")] : ["", ""];
  const effect = !fact ? "" : ROUTES.map(([, route, board]) => {
    const r = check(route, ruleData(company, {}, years, until)).find((x) => x.shown === watched(company));
    return r?.status === "FAIL" ? `It cannot move to the ${board} today: a share has to be out of ${/trade-to-trade/.test(fact) ? "trade-to-trade" : "this"} for 2 months first. ${factLater}`
      : r?.ask ? `For the ${board}: ${r.ask[0].toLowerCase()}${r.ask.slice(1).split(". ")[0].replace(/\.$/, "")}.` : "";
  }).reverse().filter(Boolean).join(" ");

  /** The answer at the top: [colour, one sentence, short explanations]. */
  function headline(answers) {
    const left = asked.filter(missing);
    if (years3 && !years3.done) return ["fail", `Not yet. It completes 3 years on ${longDate(years3.on)}.`,
      "BSE and NSE both ask for 3 full years of listing first, so no other figure can change this today. To prepare, you can already check the other rules."];
    if (left.length === asked.length) {
      const rest = `To check the other rules, ${plural(left.length)} needed that BSE does not give to websites. You find them in the company's filings.`;
      if (years3) return ["manual", `3 years of listing are done. ${factNow}`, effect, rest];
      if (state === "unknown") return ["manual", `There is no BSE SME company with code ${code.slice(0, 20)}.`, "It may have moved to the main board already. Search by name above, or enter its figures yourself."];
      return ["manual", company ? "The listing date is not certain, please add it." : "Enter the figures to see the answer.", `${plural(left.length)} needed. You find them in the company's filings.`];
    }
    const kinds = answers.map((a) => a.kind);
    const each = { OPEN: (i) => `May be eligible for the ${ROUTES[i][2]}.`, FAIL: (i) => `Not eligible now for the ${ROUTES[i][2]}.`,
      NEED: (i) => `For the ${ROUTES[i][2]}, ${plural(answers[i].left.length)} still needed.` };
    const both = { OPEN: "May be eligible for both main boards.", FAIL: "Not eligible now for either main board.", NEED: `Nothing failed so far. ${plural(left.length)} still needed.` };
    const text = kinds[0] === kinds[1] ? both[kinds[0]] : ["OPEN", "FAIL", "NEED"].filter((k) => kinds.includes(k)).map((k) => each[k](kinds.indexOf(k))).join(" ");
    const why = kinds.includes("NEED") ? still(left) : kinds.includes("OPEN")
      ? `${kinds[0] === kinds[1] ? "Nothing" : `For the ${ROUTES[kinds.indexOf("OPEN")][2]} nothing`} has failed, but some rules need a document or a look at SEBI or NCLT. They are marked “Check yourself” below.` : "The rules that failed are listed below.";
    return [kinds.every((k) => k === "FAIL") ? "fail" : "manual", text, why, fact && `${factNow} ${effect}`];
  }

  /** Changes the shared table where it would mislead on this page: here an open rule often only waits for a figure. */
  function fit(panel, route, a, d) {
    const box = $(".verdict", panel), rule = (title) => $$("[data-rule]", panel).find((b) => title.test($("summary", b).textContent));
    if (a.detail) box.replaceChildren(make("p", { className: "answer", textContent: a.text }), make("p", { textContent: a.detail }));
    if (a.more) box.append(make("p", { textContent: a.more }));
    for (const id of byFigure[route]) {
      const row = $(`[data-rule="${id}"]`, panel);
      for (const r of $$(".res.manual", row)) r.textContent = "Figure missing";
      for (const t of $$(".sub .rule", row)) if (t.textContent.startsWith("Fewer than 3")) t.firstChild.textContent = "All 3 years are needed";
    }
    if (asked.includes("mcap") && d.avg_mcap_3m_cr) $("details p:last-child", rule(/market cap/i)).textContent = "The average you typed."; // not worked out from prices
    if (years3 && company.first_exact === false) {
      const row = rule(/^Listed on SME|^Listing track/);
      $(".main .has", row).append(" or more");
      for (const p of $$(".rule > p.small", row)) p.textContent = p.textContent.replace(/^Listed on /, "Listed on or before ");
    }
  }

  let open = location.hash === "#nse" ? "nse" : "bse";

  function draw() {
    const v = Object.fromEntries(NAMES.map((n) => [n, value(n) ?? null])), d = ruleData(company, v, years, until);
    const answers = ROUTES.map(([, route, , unused]) => answer(route, unused, d)), [colour, text, ...why] = headline(answers);
    const field = form.contains(document.activeElement) ? document.activeElement : null, place = field?.getBoundingClientRect().top;
    top.className = `verdict ${colour}`;
    top.replaceChildren(make("p", { className: "answer", textContent: text }), ...why.filter(Boolean).map((t) => make("p", { textContent: t })));
    if (field) scrollBy(0, field.getBoundingClientRect().top - place); // the field being typed in stays where it was
    out.hidden = asked.every(missing);
    if (out.hidden) { out.replaceChildren(); return text; }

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
    return text;
  }

  // ── Name, prices and links ────────────────────────────────────────────────
  const c = company;
  const heading = c ? c.name : { own: "Company not in the list", unknown: "Company not found", offline: `BSE code ${code}` }[state];
  if (c) document.title = `${c.name}: can it move to the main board?`;
  $("#bse-name").textContent = heading;
  $("#bse-line").hidden = !c && state !== "offline";
  $("#bse-line").textContent = !c ? "The prices and the listing date could not be loaded. Check your internet connection and load the page again." : [`BSE SME, code ${c.code}.`, c.first_trade_date ? `Listed ${c.first_exact === false ? "" : "since "}${since(c)}.` : "",
    `Last price ${fmt(c.last_close, "Rs")}${c.last_traded !== page.until ? ` on ${longDate(c.last_traded)}` : ""}.`,
    c.avg_close_3m ? `Average of the last 3 months ${fmt(c.avg_close_3m, "Rs")}.` : ""].filter(Boolean).join(" ");
  const why = c && !c.avg_close_3m && (c.warning || "there is no average price for the last 3 months");
  $("#bse-warn").hidden = !why;
  if (why) $("#bse-warn").textContent = `${why[0].toUpperCase()}${why.slice(1)}. So the average market cap is one of the figures to enter.`;
  $("#bse-source").hidden = !c?.figures;
  if (c?.figures) $("#bse-source").textContent = `Figures from ${c.figures.source}${c.figures.date ? `, ${longDate(c.figures.date)}` : ""}.`;
  $("#bse-links").hidden = !known;
  if (known) $("#bse-screener").href = `https://www.screener.in/company/${code}/`;
  $("#bse-how").textContent = `Copy the figures from the company's filings${known ? ` (on the BSE page, search for code ${code})` : ""}. What you type stays in your own browser.`;
  for (const n of ["listed", "mcap"]) form.elements[n].closest(".field").hidden = !asked.includes(n);
  form.elements.mcap.closest("fieldset").hidden = !asked.includes("listed") && !asked.includes("mcap");

  // ── Form: messages, saving and clearing ───────────────────────────────────
  for (const n of NAMES) { // a place for the message, read out together with the field
    const input = form.elements[n], note = make("small", { id: `m-${n}`, className: "wrong", hidden: true });
    note.setAttribute("aria-live", "polite");
    input.closest(".field").append(note);
    input.setAttribute("aria-describedby", `${input.getAttribute("aria-describedby")} m-${n}`);
    if (FIELDS[n][1] < 0 && /iPhone|iPod/.test(navigator.userAgent)) input.inputMode = "text"; // the iPhone number pad has no minus sign
  }
  const actions = make("div"), saved = make("p", { className: "small" }), said = make("p", { className: "sr" });
  const go = make("button", { className: "more", textContent: "Show the answer" }), clear = make("button", { className: "more", type: "button" });
  said.setAttribute("role", "status");
  actions.append(go, " ", clear, saved);
  form.append(actions);
  form.after(said);

  function tell(name, showNew = true) {
    const wrong = asked.includes(name) && value(name) === undefined, note = $(`#m-${name}`);
    if (wrong && note.hidden && !showNew) return; // not while the figure is still being typed
    note.hidden = !wrong;
    note.textContent = wrong ? FIELDS[name][3] : "";
    form.elements[name].setAttribute("aria-invalid", wrong);
  }

  // Only what the visitor typed is saved. Ready-made figures fill the empty fields.
  const readyText = Object.fromEntries(Object.entries(ready).map(([n, x]) => [n, x.toLocaleString("en-IN", { maximumFractionDigits: 4 })]));
  let store = {}, removed = null, canSave = true;
  try { store = JSON.parse(localStorage.getItem(key)) || {}; } catch { /* nothing saved, or saving is blocked */ }
  const typed = () => Object.entries(store).some(([k, v]) => k !== "at" && v);

  function save() {
    for (const n of NAMES) {
      const text = form.elements[n].value.trim();
      if (text && text !== readyText[n]) store[FIELDS[n][0]] = text; else delete store[FIELDS[n][0]];
    }
    try { typed() ? localStorage.setItem(key, JSON.stringify(store)) : localStorage.removeItem(key); canSave = true; } catch { canSave = false; }
  }
  function fill() {
    for (const n of NAMES) { form.elements[n].value = store[FIELDS[n][0]] || readyText[n] || ""; tell(n); }
  }
  function status() {
    clear.hidden = !typed() && !removed;
    clear.textContent = removed ? "Put my figures back" : c?.figures ? `Use only the figures from ${c.figures.source}` : "Clear all figures";
    saved.textContent = !typed() ? "" : !canSave ? "This browser does not allow saving, so the figures are lost when you close the page."
      : store.at ? `Typed on ${longDate(store.at)} and saved in this browser.` : "";
  }
  function show(on) {
    form.hidden = !on;
    opener.setAttribute("aria-expanded", on);
    opener.textContent = on ? "Close the form" : asked.every(missing) ? "Enter the figures" : "Change the figures";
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
  form.addEventListener("submit", (e) => { // the answer is above the form: close it, unless something has to be typed first
    e.preventDefault();
    NAMES.forEach((n) => tell(n));
    const first = asked.find((n) => value(n) === undefined) || (asked.every(missing) && asked[0]);
    if (first) return form.elements[first].focus();
    show(false);
    top.focus({ preventScroll: true });
    $("#bse-one").scrollIntoView();
  });
  clear.addEventListener("click", () => {
    [store, removed] = removed ? [removed, null] : [{}, store];
    fill();
    save();
    status();
    said.textContent = draw();
  });
  opener.addEventListener("click", () => {
    show(form.hidden);
    if (!form.hidden) form.elements[asked.find(missing) || asked[0]].focus();
  });

  fill();
  status();
  draw();
  show(state === "own" || typed());
  $("#bse-steps").hidden = false;
  top.hidden = false;
}
