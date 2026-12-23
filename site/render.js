// HTML for a company's result. Used when the pages are built and by the BSE check page.
import { ROUTES, SECTIONS, DIFFERENCES, check, verdict, explain, differenceStatus, longDate } from "./rules.js";

export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const WORD = { PASS: "Pass", FAIL: "Fail", MANUAL: "Check yourself", SKIP: "Not needed" };
export const mark = (s) => `<span class="res ${s.toLowerCase()}">${WORD[s]}</span>`;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const lower = (s) => s[0].toLowerCase() + s.slice(1);
const small = (lines) => lines.map((t) => `<p class="small">${t}</p>`).join("");

/** Indian grouping, a real minus sign, and never "−0.00". */
function group(v, digits) {
  const t = Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return v < 0 && /[1-9]/.test(t) ? `−${t}` : t;
}

/** A figure with its unit. "\u00a0" and "\u2060" keep it on one line: "−₹0.33 Cr" never breaks after the minus. */
function amount(v, unit, digits) {
  const t = group(v, digits);
  if (unit === "Cr") return `₹${t}\u00a0Cr`.replace("₹−", "−\u2060₹");
  if (unit === "Rs") return `₹${t}`;
  if (unit === "L") return `₹${t}\u00a0lakh`;
  if (unit === "yrs") return v < 0.08 ? "less than 1 month" : plural(Number(v.toFixed(2)), "year", "years"); // 2.97, never 3.0
  return unit === "%" ? `${t}%` : t;
}

export function fmt(v, unit, digits = 2) {
  if (v === null || v === undefined) return "";
  if (unit === "#") return amount(v, unit, Number.isInteger(v) ? 0 : digits === 2 ? 1 : digits);
  return ["Cr", "Rs", "L", "%", "yrs"].includes(unit) ? amount(v, unit, digits) : String(v);
}

// ── Needed, company has, and the gap ────────────────────────────────────────

function needed(r) {
  if (r.required === null) return "";
  if (r.id === "nse_4") return `${r.required} of 3 years`;
  if (r.required === 0 && r.mode === "gt") return "Above zero";
  return `${{ gte: "At least", gt: "More than", lte: "Up to" }[r.mode]} ${amount(r.required, r.unit, Number.isInteger(r.required) ? 0 : 2)}`;
}

function has(r) {
  if (r.shown) return esc(r.shown);
  if (r.actual === null) return "";
  if (r.id === "nse_4") return `${r.actual} of 3 years`;
  // Never show "₹10.00 Cr, needs ₹10 Cr, Fail": add digits when rounding hides the difference.
  let digits = r.unit !== "#" ? 2 : Number.isInteger(r.actual) ? 0 : 1;
  while (digits < 6 && r.actual !== r.required && Number(r.actual.toFixed(digits)) === r.required) digits++;
  const t = amount(r.actual, r.unit, digits);
  return t[0].toUpperCase() + t.slice(1);
}

/** How far a failed figure is from the limit. */
function gap(r) {
  if (r.status !== "FAIL" || r.actual === null || r.id === "nse_4") return "";
  if (r.required === 0) return r.actual < 0 ? "This is a loss" : "";
  const short = r.required - r.actual;
  let digits = r.unit !== "#" ? 2 : Number.isInteger(short) ? 0 : 1;
  while (digits < 6 && Number(short.toFixed(digits)) === 0) digits++;
  return short > 0 ? `Short by ${amount(short, r.unit, digits)}` : "";
}

// ── What is left to check, and where ────────────────────────────────────────

const link = (url, text) => `<a href="${url}" rel="noopener">${text}</a>`;
const SEBI = link("https://www.sebi.gov.in/enforcement/orders.html", "SEBI orders");
const SCORES = link("https://scores.sebi.gov.in/", "SCORES");
const NCLT = link("https://nclt.gov.in/", "NCLT");
const IBBI = link("https://ibbi.gov.in/public-announcement", "IBBI announcements");
const MCA = link("https://www.mca.gov.in/", "MCA");
const NSE = "https://www.nseindia.in/";
const NEWS = { NSE: link(`${NSE}companies-listing/corporate-filings-announcements`, "announcements on NSE"),
  BSE: link("https://www.bseindia.com/corporates/ann.html", "announcements on BSE") };
const PATTERN = { NSE: link(`${NSE}companies-listing/corporate-filings-shareholding-pattern`, "shareholding pattern on NSE"),
  BSE: "shareholding pattern on the BSE website" };
const LISTS = `the ${link(`${NSE}reports/asm`, "ASM")} and ${link(`${NSE}reports/gsm`, "GSM")} lists on NSE, and the ASM, GSM and ESM lists on the BSE website.`;

const SURVEILLANCE = /^(nse_15|nso_13|bsd_11|bse_14c)$/, LODR = /^(bsd_9|bse_11)$/;
const WHERE = [ // [rule id, where to look]; ex is the exchange the company is listed on
  [/^nse_9$/, () => `compare the number of promoter shares in the first ${PATTERN.NSE} after listing with the latest one. Allow for any bonus or split.`],
  [/^(nse_10|nso_9|bsd_10d|bse_9d)$/, () => `search the company's name in case status at ${NCLT} and in ${IBBI}.`],
  [/^(nse_11|bsd_10a|bse_9a)$/, () => `search the names of the company, promoters, directors and group companies in ${SEBI}.`],
  [/^nse_12$/, () => `look up the DIN (director number) of each director at ${MCA}, and the names in ${SEBI}.`],
  [/^(nse_13|bsd_12b|bse_15)$/, () => `the company sees its open complaints after signing in to ${SCORES}. Others can read the investor complaints statement it files with the exchange every quarter.`],
  [SURVEILLANCE, () => LISTS],
  [/^(nse_16|bsd_10e|bse_9e)$/, (ex) => `the company's ${NEWS[ex]}, and ${SEBI}.`],
  [/^(nse_14|bsd_12a|bse_14a)$/, () => "the auditor's report in the latest annual report and the latest credit rating note. The company can confirm it in writing."],
  [/^(bsd_10b|bse_9b)$/, () => "the lists of wilful defaulters kept by credit bureaus such as CIBIL. The company can confirm it in writing."],
  [/^(bsd_10c|bse_9c)$/, () => "ask each promoter and director for a written confirmation."],
  [LODR, (ex) => `look for late filings and fines in the company's ${NEWS[ex]}. The company secretary can confirm it.`],
  [/^(bsd_12c|bse_17)$/, () => "the auditor's report in the latest annual report. Look for the words “qualified opinion” and “going concern”."],
  [/^bse_10$/, () => `the latest ${PATTERN.NSE} has a column for shares held in demat form.`],
  [/^bse_8_lock_in$/, () => "nothing to look up now. It is a condition for the promoters after the move."],
  [/^bse_16$/, () => "compare the business and its share of revenue in the last 3 annual reports."],
  [/^bse_14b$/, () => "the company gets this certificate from a credit rating agency (CRA) or its auditor."],
  [/^bse_4c_name$/, () => `the company's ${NEWS.NSE}. With no name change in the last year, this point does not apply.`],
  [/^nso_10$/, () => "the last 3 annual reports, or the offer document for the promoters' experience."],
  [/^nso_11$/, () => "the company has to get this certificate for the application."],
  [/^nso_12$/, () => `compare the legal cases in the latest annual report with the company's ${NEWS.BSE}.`],
  [/^nso_14$/, () => "the investor contact and complaint details on the company's website and in its annual report."],
  [/^nso_15$/, () => `the shareholding patterns of the last 3 years, and the statement on use of issue money in the ${NEWS.BSE}.`],
  [/_(ta|mon)_\d{4}$|^(nse_3|nse_8|nso_[45]|bsd_[35])$/, () => "the latest annual report."],
  [/^(bse_1_paid_up|bse_7_promoter_hold|bse_13|(nse|nso|bsd)_1|nse_[67]|nso_[78]|bsd_[78])$/, (ex) => `the latest ${PATTERN[ex]}.`],
  [/^((nse|nso|bsd)_2|bse_2_mktcap)$/, (ex) => `daily closing prices on the ${ex} website × the number of shares.`],
  [/^bse_3[a-f]_/, () => "the daily price and volume history on the NSE website."],
];

// Rules that look at more than one year, and the figures they use.
const YEARLY = { nse_4: "ebitda_history", nso_3: "ebitda_history", bsd_4: "ebitda_history", bse_4: "ebitda_history",
  bse_2: "revenue_history", bse_5: "net_worth_history", bse_6: "tangible_assets_history" };

/** The last financial year whose results should be out: they are due two months after 31 March. */
const lastYear = (d) => { const [y, m] = (d.data_until || "0-1").split("-").map(Number); return m > 5 ? y : y - 1; };

/** Which of the last 3 financial years have no usable figure. */
function missing(d, name) {
  const years = Object.keys(d[name] || {}).map(Number), y = Math.max(lastYear(d), ...years);
  return [y, y - 1, y - 2].filter((x) => !years.includes(x)).map((x) => `FY ${x}`).join(", ");
}

// Figures left out on purpose by collect/compute.py; the note at the top of the company page says why.
const DOUBT = [[/^((nse|nso|bsd)_[12]|bse_1_paid_up|bse_2_mktcap|bse_3a_.*)$/, /patterns do not agree.*left for you/],
  [/^((nse|nso|bsd)_2|bse_2_mktcap|bse_3a_.*)$/, /averages are left for you/], [/^(nse_8|nso_5|bsd_5)$/, /net worth is/]];
const doubtful = (r, d) => (d.warnings || []).some((w) => DOUBT.some(([id, text]) => id.test(r.id) && text.test(w)));

/** "No usable figure was found for FY 2026, so FY 2025 is used." when the title names an older year. */
function olderYear(r, d) {
  const year = Number(r.title.match(/\(FY (\d{4})\)/)?.[1]), due = lastYear(d);
  return year < due ? `No usable figure was found for FY ${due}, so FY ${year} is used.` : "";
}

/** The small lines under a rule that is still open, or that needs a caution. */
function remarks(r, { d, ex, results }) {
  const out = [], own = Boolean(d.symbol); // without a symbol the visitor types the figures
  const parent = r.id.endsWith("_missing") ? r.parent : r.id, older = olderYear(r, d), nw = r.id.match(/_nw_(\d{4})$/)?.[1];
  if (nw && d.filings?.[nw]?.derived) out.push(`Worked out from the accounts of FY ${Number(nw) + 1}, see the financial history.`);
  if (older) out.push(older);
  if (r.from) out.push(`Source: ${esc(r.from)}.`);
  if (r.ask) out.push(esc(r.ask));
  if (LODR.test(r.id) && d.series === "SZ") out.push("<b>NSE has put this share in series SZ, which it uses for companies that did not meet some listing conditions.</b>");
  if (YEARLY[parent]) {
    const gone = missing(d, YEARLY[parent]), said = r.id === parent && results.some((s) => s.parent === parent && s.id.endsWith("_missing"));
    if (gone && !said) out.push(own ? `Not found here: ${gone}. <b>Where to check:</b> the annual report, or the offer document for years before listing.` : `Not typed yet: ${gone}.`);
  } else if (r.status === "MANUAL" && r.id !== "bse_4a_ebitda_avg") {
    if (doubtful(r, d)) out.push("Not certain. See “Please note” near the top of this page.");
    const where = !results.some((s) => s.parent === r.id) && WHERE.find(([id]) => id.test(r.id));
    if (r.required !== null && r.actual === null && !own) out.push("Fill in the form above and this is checked for you.");
    else if (where && !r.ask) out.push(`<b>Where to check:</b> ${where[1](ex)}`);
  }
  return out;
}

// ── The rule tables ─────────────────────────────────────────────────────────

function cells(r, { d }) {
  const none = r.required === null ? "" : r.id === "bse_4a_ebitda_avg" ? "Needs 3 years" : doubtful(r, d) ? "Not certain" : d.symbol ? "Not found" : "Not typed yet";
  const short = gap(r);
  return `<td class="need" data-l="Needed">${needed(r)}</td><td class="has" data-l="Company has">${has(r) || (none && `<span class="res skip">${none}</span>`)}${short && `<div class="small gap">${short}</div>`}</td><td class="out">${mark(r.status)}</td>`;
}

// Notes such as "At least ₹10 Cr." only repeat the Needed column.
const REPEATS = /^(Positive|Check yourself\.|(Not less than|At least|Listed for at least) ₹?[\d,]+( Cr| years)?\.)$/;

function subRow(r, x, first = "<td></td>") {
  const twin = x.results.find((s) => s.parent === r.parent && s.note === r.note); // the same note is shown once, or where the rule is open
  const note = r.note && !REPEATS.test(r.note) && (twin === r || r.status === "MANUAL") ? [esc(r.note)] : [];
  return `<tr class="sub">${first}<td class="rule">${esc(r.title)}${small([...note, ...remarks(r, x)])}</td>${cells(r, x)}</tr>`;
}

function optionTable(name, title, status, rows, otherPasses, x) {
  const extra = otherPasses && status !== "PASS" ? " Not needed, because the other option passes." : "";
  return `<div class="option"><h4>Option ${name}: ${title} ${mark(status)}</h4><p class="small">Every line is required.${extra}</p>
<table class="rules inner"><tbody>${rows.map((r) => subRow(r, x, "")).join("")}</tbody></table></div>`;
}

function ruleRow(item, by, x) {
  const [id, no, tag] = item, r = by[id];
  const subs = x.results.filter((s) => s.parent === id), dates = r.unit === "yrs" && r.source; // "Listed on ... Completes 3 years on ..."
  const why = [explain(r.title), dates ? "" : r.source].filter(Boolean).map((t) => `<p>${esc(t)}</p>`).join("");
  const notes = [REPEATS.test(r.note) ? "" : esc(r.note), dates ? esc(dates) : "", ...remarks(r, x)].filter(Boolean);
  const title = `<details><summary>${esc(r.title)}${tag ? ` <span class="tag">${esc(tag)}</span>` : ""}</summary>${why}</details>${small(notes)}`;
  const star = `<button class="star" type="button" data-star="${id}" aria-pressed="false" aria-label="Keep rule ${no} on top" title="Keep this rule on top">☆</button>`;
  let html = `<tbody data-rule="${id}" data-status="${r.status}"><tr class="main"><td class="no">${no}${star}</td><td class="rule">${title}</td>${cells(r, x)}</tr>`;
  if (id === "bse_2") {
    const of = (o) => subs.filter((s) => s.option === o);
    html += `<tr class="either"><td colspan="5"><div class="options">${optionTable("A", "market cap and trading", r.a_status, of("A"), r.b_status === "PASS", x)}
<div class="or">or</div>${optionTable("B", "revenue", r.b_status, of("B"), r.a_status === "PASS", x)}</div></td></tr>`;
  } else html += subs.map((s) => subRow(s, x)).join("");
  return html + "</tbody>";
}

// ── The answer ──────────────────────────────────────────────────────────────

export function verdictText(v) {
  if (v.kind === "FAIL") return `Not eligible now: ${plural(v.failed.length, "rule", "rules")} failed`;
  if (v.kind === "MANUAL") return `${v.passed.length ? "May be eligible: nothing failed" : "Not known yet"}, ${plural(v.open.length, "rule", "rules")} left to check`;
  return "Eligible: every rule passed";
}

/** "EBITDA ₹0.32 Cr in FY 2026, ₹1.69 Cr in FY 2025 (at least ₹10 Cr needed)"; `rule` is the name just said. */
function misses(rows, rule, most = 9) {
  const shown = rows.slice(0, most), more = rows.length - shown.length, same = new Map();
  for (const r of shown.filter((x) => x.shown)) same.set(`|`, [...(same.get("|") || []), has(r)]);
  for (const r of shown.filter((x) => !x.shown)) {
    const [, title, year] = r.title.match(/^(.*?)(?: (FY \d{4}))?$/), name = title === rule ? "" : year ? `${title} ` : `${title} is `;
    const key = `${name}|${needed(r)}`;
    same.set(key, [...(same.get(key) || []), `${has(r)}${year ? ` in ${year}` : ""}`]);
  }
  const out = [...same].map(([key, list]) => { const [name, need] = key.split("|"); return key === "|" ? list.join(", ") : `${esc(name)}${list.join(", ")} (${lower(need)} needed)`; });
  return out.join("; ") + (more ? `, and ${plural(more, "more line fails", "more lines fail")}` : "");
}

/** One plain sentence for a failed rule: what is needed, what the company has, the gap. */
function reason(r, { d, results }) {
  const bad = results.filter((s) => s.parent === r.id && s.status === "FAIL"), name = `<b>Rule ${r.no}, ${esc(r.title)}:</b>`;
  const of = (o, most) => misses(bad.filter((s) => s.option === o), "", most);
  if (r.id === "bse_2") return `${name} neither option is met. Option A: ${of("A", 1)}. Option B: ${of("B")}.`;
  if (r.id === "nse_4") return `${name} positive in ${r.actual || "none"} of the 3 years, ${r.required} needed.`;
  if (bad.length) return `${name} ${misses(bad, r.title)}.`;
  if (r.shown) return `${name} ${lower(has(r)).replace(/^(on|in) nse/, "$1 NSE").replace(/^nse/, "NSE")}.`;
  const done = r.source?.match(/Completes .*$/)?.[0] || (gap(r) && `${gap(r)}.`);
  return [`${name} has ${lower(has(r))}, needs ${lower(needed(r))}.`, done, olderYear(r, d)].filter(Boolean).join(" ");
}

/** What stands behind the answer, in a few short lines. */
function details(v, x) {
  if (v.kind === "PASS") return [];
  const passed = v.passed.length ? `${plural(v.passed.length, "rule", "rules")} passed` : "No rule passed";
  // The BSE check page lists the figures still to type itself.
  const unknown = (r) => (r.required !== null && r.actual === null) || Boolean(YEARLY[r.id] && missing(x.d, YEARLY[r.id]));
  const nos = v.open.filter((r) => unknown(r) || x.results.some((s) => s.parent === r.id && unknown(s))).map((r) => r.no);
  const figures = nos.length && x.d.symbol ? [`Figures not found or not certain: ${nos.length > 1 ? `rules ${nos.slice(0, -1).join(", ")} and ${nos.at(-1)}` : `rule ${nos[0]}`}. ${link(`https://www.screener.in/company/${encodeURIComponent(x.d.symbol)}/`, "Look the company up on Screener")}.`] : [];
  if (v.kind === "FAIL") return [...v.failed.map((r) => reason(r, x)), [`${passed}${v.open.length ? `, ${v.open.length} left to check yourself` : ""}.`, ...figures].join(" ")];
  const out = ["No rule has failed so far, but this is not a confirmed yes. Each amber rule needs a document, a look at SEBI or NCLT, or a figure that was not found.", ...figures];
  return out;
}

/** The full answer for one route: verdict, filters and the rule table. */
export function routeView(route, data) {
  const results = check(route, data), v = verdict(route, results), info = ROUTES[route];
  const by = Object.fromEntries(results.map((r) => [r.id, r])), x = { d: data, ex: route.slice(0, 3), results };
  let other = "";
  if (info.note) { // the second way to BSE needs NSE's approval, so say how the NSE check stands
    const bad = verdict("NSE>NSE", check("NSE>NSE", data)).failed.length;
    other = `<p>${esc(info.note)} ${bad ? `This company does not meet ${plural(bad, "NSE rule", "NSE rules")} today, so this way is not open now.` : "No NSE rule has failed for this company so far."}</p>`;
  }
  const button = (key, text, n) => `<button type="button" data-show="${key}"${key === "" ? ' class="on"' : ""}>${text} (${n})</button>`;
  return `<div class="verdict ${v.kind.toLowerCase()}"><p class="answer">${verdictText(v)}</p>${details(v, x).map((t) => `<p>${t}</p>`).join("")}</div>
${other}<p class="small">Rules used: ${esc(info.source)}.${info.doc ? ` <a href="${esc(info.doc[0])}" target="_blank" rel="noopener">Open the full official document</a>.` : info.older ? ` <a href="${esc(info.older[0])}" target="_blank" rel="noopener">Open BSE's document of 1 March 2026</a>, the version before this notice.` : ""}${by.bse_2 ? "" : " All rules below are compulsory."}</p>
<div class="show" role="group" aria-label="Show rules">Show: ${button("", "All", v.total)} ${button("FAIL", "Failed", v.failed.length)} ${button("MANUAL", "To check", v.open.length)} ${button("PASS", "Passed", v.passed.length)}</div>
${SECTIONS[route].map(([name, items]) => `<section class="block"><h3>${esc(name)}</h3>
<table class="rules"><thead><tr><th class="no">No.</th><th>Rule</th><th>Needed</th><th>Company has</th><th>Result</th></tr></thead>${items.map((i) => ruleRow(i, by, x)).join("")}</table></section>`).join("\n")}`;
}

// ── Comparison ──────────────────────────────────────────────────────────────

/** The company's own figure behind one cell of the comparison. */
function figure(id, results) {
  const by = Object.fromEntries(results.map((r) => [r.id, r]));
  if (id === "trading") {
    const avg = by.bse_3e_avg_trades, low = by.bse_3f_min_trades;
    return has(avg) && has(low) ? `${has(avg)} trades a day on average, ${has(low)} on the slowest day` : "";
  }
  const years = results.filter((r) => r.actual !== null && /_\d{4}$/.test(r.id) && !r.id.includes("_mon_") && (id === "option_b" ? r.option === "B" : r.parent === id));
  if (years.length) return years.map((r) => `FY ${r.id.slice(-4)} ${has(r)}`.replaceAll(" ", "&nbsp;")).join(", ");
  const r = by[id], year = r?.title.match(/\((FY \d{4})\)/)?.[1];
  return r && has(r) ? `${year ? `${year} ` : ""}${has(r)}` : "";
}

/** Table of the rules that differ between routes; with data it also shows the company's figures. */
export function differences(routes, data) {
  const results = data ? Object.fromEntries(routes.map((r) => [r, check(r, data)])) : null;
  const rows = DIFFERENCES.filter(([, per]) => routes.some((r) => per[r])).map(([title, per]) =>
    `<tr><th scope="row">${esc(title)}</th>${routes.map((route) => {
      const label = `${ROUTES[route].from} to ${ROUTES[route].to}`;
      if (!per[route]) return `<td data-l="${label}" class="none">No such rule</td>`;
      const [text, id] = per[route], own = results ? figure(id, results[route]) : "";
      return `<td data-l="${label}">${esc(text)}${own ? `<div class="small">Company has: ${own}</div>` : results ? "<br>" : ""}${results ? mark(differenceStatus(id, results[route])) : ""}</td>`;
    }).join("")}</tr>`);
  return `<table class="diff"><thead><tr><th>Rule</th>${routes.map((r) => `<th>${ROUTES[r].from} to ${ROUTES[r].to}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

// ── Money over the years ────────────────────────────────────────────────────

/** A few plain sentences about sales, profit and owners. */
export function inWords(d) {
  const out = [], who = () => (out.length ? "It" : "The company"), cr = (v) => fmt(Math.abs(v), "Cr"), nil = (v) => Math.abs(v) < 0.005;
  const sales = d.revenue_history || {}, years = Object.keys(sales).sort().slice(-3), a = years[0], b = years.at(-1), x = sales[a], y = sales[b];
  if (years.length === 1) out.push(nil(y) ? `The company had no sales in FY ${b}.` : `Sales were ${cr(y)} in FY ${b}.`);
  if (years.length > 1) out.push(nil(x) && nil(y) ? `The company had no sales in FY ${a} or FY ${b}.`
    : nil(x) ? `The company had no sales in FY ${a} and ${cr(y)} in FY ${b}.`
    : nil(y) ? `Sales fell from ${cr(x)} (FY ${a}) to nothing (FY ${b}).`
    : cr(x) === cr(y) ? `Sales were ${cr(y)} in FY ${b}, the same as in FY ${a}.`
    : `Sales went ${y > x ? "up" : "down"} from ${cr(x)} (FY ${a}) to ${cr(y)} (FY ${b}).`);
  const e = Object.keys(d.ebitda_history || {}).sort().at(-1), op = d.ebitda_history?.[e];
  if (e) out.push(nil(op) ? `${who()} made neither an operating profit nor a loss in FY ${e}.`
    : `${who()} ${op > 0 ? "made an operating profit" : "had an operating loss"} of ${cr(op)} in FY ${e}.`);
  const p = Object.keys(d.pat_history || {}).sort().at(-1);
  if (p) {
    const net = d.pat_history[p], own = d.pat_owners_history?.[p] ?? net, nw = d.net_worth_history?.[p], when = p === e ? "" : ` in FY ${p}`;
    out.push(nil(net) ? `After other income, interest, depreciation and tax nothing was left${when}.`
      : `After other income, interest, depreciation and tax it ${net > 0 ? "made a profit" : "had a loss"} of ${cr(net)}${when}.`);
    if (Math.abs(own - net) > Math.max(0.01, 0.02 * Math.abs(net)))
      out.push(`The part that belongs to the company's own shareholders was a ${own < 0 ? "loss" : "profit"} of ${cr(own)}, because its subsidiaries have other owners too.`);
    if (nw < 0) out.push(`Net worth is below zero (${fmt(nw, "Cr")}): the company owes more than it owns.`);
    if (own > 0 && nw > 0) out.push(`Return on the owners' money (ROE) was ${fmt(own / nw * 100, "%", 1)}.`);
    if (own > 0 && d.market_cap_cr) out.push(`The share price is ${group(d.market_cap_cr / own, 1)} times its FY ${p} profit (P/E).`);
  }
  if (d.promoter_holding_pct !== undefined) out.push(`Promoters hold ${fmt(d.promoter_holding_pct, "%")} of the shares.`);
  return out.join(" ");
}

/** Yearly figures, newest year first, and the filings behind them. */
export function history(d) {
  const lines = [["Revenue from operations", d.revenue_history], ["Operating profit (EBITDA)", d.ebitda_history], ["Profit after tax", d.pat_history],
    ["Net worth", d.net_worth_history], ["Share capital", d.paid_up_capital_history], ["Net tangible assets", d.tangible_assets_history]];
  const f = d.filings || {}, years = [...new Set([...Object.keys(f), ...lines.flatMap(([, h]) => Object.keys(h || {}))])].sort().reverse();
  if (!years.length) return `<p>No yearly results were found in the company's NSE filings yet.${d.listed_years < 1 ? " It was listed only recently: its offer document has the figures of earlier years." : ""}</p>`;
  const none = (h, y) => h?.[y] === undefined || h[y] === null, star = (h, y) => h === d.net_worth_history && !none(h, y) && f[y]?.derived;
  const body = lines.map(([name, h]) => `<tr><th scope="row">${name}</th>${years.map((y) => `<td>${none(h, y) ? "–" : group(h[y], 2)}${star(h, y) ? "*" : ""}</td>`).join("")}</tr>`).join("");
  const notes = [], derived = years.filter((y) => star(d.net_worth_history, y));
  if (derived.length) notes.push(`* The filing for ${derived.map((y) => `FY ${y}`).join(" and ")} has no balance sheet. This net worth is worked out from the next year's accounts: net worth at the end of that year, less its profit and any new shares, plus dividends.`);
  if (lines.some(([, h]) => years.some((y) => none(h, y)))) notes.push("– means that no usable figure was found in the filing.");
  if (Number(years[0]) < lastYear(d)) notes.push(`Results for FY ${lastYear(d)} were not found.`);
  const pref = years.filter((y) => f[y]?.preference).map((y) => `${fmt(f[y].preference, "Cr")} in FY ${y}`);
  if (pref.length) notes.push(`Share capital and net worth count equity shares only. Preference shares are left out: ${pref.join(", ")}.`);
  const last = years.find((y) => f[y]?.parts?.pbt !== undefined && !none(d.ebitda_history, y)), q = last && f[last].parts;
  if (q) {
    const part = ([name, sign, text]) => q[name] === undefined ? "" : ` ${sign} ${text} ${q[name] < 0 ? `(${group(q[name], 2)})` : group(q[name], 2)}`;
    const parts = [["finance", "+", "finance cost"], ["depreciation", "+", "depreciation"], ["other_income", "−", "other income"]].map(part).join("");
    notes.push(`How operating profit is worked out, FY ${last}: profit before tax ${group(q.pbt, 2)}${parts} = ${group(d.ebitda_history[last], 2)}.`);
  }
  const used = years.filter((y) => f[y]).map((y) => { const t = `FY ${y} (${f[y].kind})`; return f[y].page ? link(esc(f[y].page), t) : t; });
  if (used.length) notes.push(`Company filings used: ${used.join(", ")}.${years.some((y) => f[y]?.kind === "consolidated") ? " Consolidated means the company together with its subsidiaries." : ""}`);
  return `<div class="scroll"><table class="figures"><thead><tr><th>₹ Cr, year to 31 March</th>${years.map((y) => `<th>FY&nbsp;${y}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>${small(notes)}`;
}

export { check, verdict, longDate, ROUTES };
