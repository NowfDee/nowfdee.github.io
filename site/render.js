// HTML for a company's result. Used when the pages are built and by the BSE check page.
import { ROUTES, SECTIONS, DIFFERENCES, check, verdict, explain, differenceStatus, longDate } from "./rules.js";

export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const WORD = { PASS: "Pass", FAIL: "Fail", MANUAL: "Check yourself", SKIP: "Not needed" };
export const mark = (s) => `<span class="res ${s.toLowerCase()}">${WORD[s]}</span>`;

const group = (v, digits) => v.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function fmt(v, unit, digits = 2) {
  if (v === null || v === undefined) return "";
  if (unit === "Cr") return `₹${group(v, digits)} Cr`.replace("₹-", "−₹");
  if (unit === "Rs") return `₹${group(v, digits)}`;
  if (unit === "L") return `₹${group(v, digits)} lakh`;
  if (unit === "%") return `${group(v, digits)}%`;
  if (unit === "#") return group(v, Number.isInteger(v) ? 0 : digits === 2 ? 1 : digits);
  if (unit === "yrs") return `${group(v, digits === 2 ? 1 : digits)} years`;
  return String(v);
}

function needed(r) {
  if (r.required === null) return "";
  if (r.required === 0 && r.mode === "gt") return "Above zero";
  const n = r.unit === "#" || r.unit === "yrs" || r.unit === "%" || Number.isInteger(r.required) ? 0 : 2;
  const text = r.unit === "yrs" ? `${r.required} years` : fmt(r.required, r.unit, n);
  return `${{ gte: "At least", gt: "More than", lte: "Up to" }[r.mode]} ${text}`;
}

function has(r) {
  if (r.actual === null) return "";
  const text = fmt(r.actual, r.unit);
  // Never show "₹10.00 Cr, needs ₹10 Cr, Fail": add digits when rounding hides the difference.
  return r.required !== null && r.actual !== r.required && text === fmt(r.required, r.unit) ? fmt(r.actual, r.unit, 5) : text;
}

function cells(r) {
  return `<td class="need" data-l="Needed">${needed(r)}</td><td class="has" data-l="Company has">${has(r)}</td><td class="out">${mark(r.status)}</td>`;
}

function subRow(r) {
  return `<tr class="sub"><td></td><td class="rule">${esc(r.title)}</td>${cells(r)}</tr>`;
}

function optionTable(name, title, status, rows, otherPasses) {
  const extra = otherPasses && status !== "PASS" ? " Not needed, because the other option passes." : "";
  return `<div class="option"><h4>Option ${name}: ${title} ${mark(status)}</h4><p class="small">Every line is required.${extra}</p>
<table class="rules inner"><tbody>${rows.map((r) => `<tr class="sub"><td class="rule">${esc(r.title)}</td>${cells(r)}</tr>`).join("")}</tbody></table></div>`;
}

function ruleRow(item, by, results) {
  const [id, no, tag] = item, r = by[id];
  const subs = results.filter((x) => x.parent === id);
  const why = [explain(r.title), r.source].filter(Boolean).map((t) => `<p>${esc(t)}</p>`).join("");
  const title = `<details><summary>${esc(r.title)}${tag ? ` <span class="tag">${esc(tag)}</span>` : ""}</summary>${why}</details><p class="small">${esc(r.note)}</p>`;
  const star = `<button class="star" type="button" data-star="${id}" aria-pressed="false" title="Keep this rule on top">☆</button>`;
  let html = `<tbody data-rule="${id}" data-status="${r.status}"><tr class="main"><td class="no">${no}${star}</td><td class="rule">${title}</td>${cells(r)}</tr>`;
  if (id === "bse_2") {
    const of = (o) => subs.filter((x) => x.option === o);
    html += `<tr class="either"><td colspan="5"><div class="options">${optionTable("A", "market cap and trading", r.a_status, of("A"), r.b_status === "PASS")}
<div class="or">or</div>${optionTable("B", "revenue", r.b_status, of("B"), r.a_status === "PASS")}</div></td></tr>`;
  } else html += subs.map(subRow).join("");
  return html + "</tbody>";
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function verdictText(v) {
  if (v.kind === "FAIL") return `Not eligible now: ${plural(v.failed.length, "rule", "rules")} failed`;
  if (v.kind === "MANUAL") return `Nothing failed: ${plural(v.open.length, "rule", "rules")} left to check yourself`;
  return "Eligible: every rule passed";
}

/** The full answer for one route: verdict, filters and the rule table. */
export function routeView(route, data) {
  const results = check(route, data), v = verdict(route, results), info = ROUTES[route];
  const by = Object.fromEntries(results.map((r) => [r.id, r]));
  const list = (items) => items.map((r) => `rule ${r.no}, ${esc(r.title.replace(/ \(FY.*| \(last.*/, ""))}`).join("; ");
  const detail = v.kind === "FAIL" ? `Failed: ${list(v.failed)}.` : v.kind === "MANUAL"
    ? "Every rule that can be checked from published figures has passed. The amber ones need documents or a look at SEBI, SCORES or NCLT." : "";
  const button = (key, text, n) => `<button type="button" data-show="${key}"${key === "" ? ' class="on"' : ""}>${text} (${n})</button>`;
  return `<div class="verdict ${v.kind.toLowerCase()}"><p class="answer">${verdictText(v)}</p>${detail ? `<p>${detail}</p>` : ""}</div>
<p class="small">Rules used: ${esc(info.source)}.${info.note ? ` ${esc(info.note)}` : ""}</p>
<div class="show" role="group" aria-label="Show rules">Show: ${button("", "All", v.total)} ${button("FAIL", "Failed", v.failed.length)} ${button("MANUAL", "To check", v.open.length)} ${button("PASS", "Passed", v.passed.length)}</div>
${SECTIONS[route].map(([name, items]) => `<section class="block"><h3>${esc(name)}</h3>
<table class="rules"><thead><tr><th class="no">No.</th><th>Rule</th><th>Needed</th><th>Company has</th><th>Result</th></tr></thead>${items.map((i) => ruleRow(i, by, results)).join("")}</table></section>`).join("\n")}`;
}

/** Table of the rules that differ between routes; with data it also shows the company's figures. */
export function differences(routes, data) {
  const results = data ? Object.fromEntries(routes.map((r) => [r, check(r, data)])) : null;
  const rows = DIFFERENCES.filter(([, per]) => routes.some((r) => per[r])).map(([title, per]) =>
    `<tr><th scope="row">${esc(title)}</th>${routes.map((route) => {
      const label = `${ROUTES[route].from} to ${ROUTES[route].to}`;
      if (!per[route]) return `<td data-l="${label}" class="none">No such rule</td>`;
      const [text, id] = per[route];
      return `<td data-l="${label}">${esc(text)}${results ? `<br>${mark(differenceStatus(id, results[route]))}` : ""}</td>`;
    }).join("")}</tr>`);
  return `<table class="diff"><thead><tr><th>Rule</th>${routes.map((r) => `<th>${ROUTES[r].from} to ${ROUTES[r].to}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

/** Two or three plain sentences about sales, profit and owners. */
export function inWords(d) {
  const out = [], years = Object.keys(d.revenue_history || {}).sort().slice(-3);
  if (years.length > 1) {
    const [a, b] = [years[0], years.at(-1)], x = d.revenue_history[a], y = d.revenue_history[b];
    out.push(`Sales ${y > x ? "went up" : y < x ? "went down" : "stayed the same"} from ${fmt(x, "Cr")} (FY ${a}) to ${fmt(y, "Cr")} (FY ${b}).`);
  }
  const e = Object.keys(d.ebitda_history || {}).sort().at(-1);
  if (e) out.push(d.ebitda_history[e] > 0 ? `It made an operating profit of ${fmt(d.ebitda_history[e], "Cr")} in FY ${e}.`
    : `It had an operating loss of ${fmt(Math.abs(d.ebitda_history[e]), "Cr")} in FY ${e}.`);
  const own = d.pat_owners_history || d.pat_history || {}, p = Object.keys(own).sort().at(-1), nw = d.net_worth_history?.[p];
  if (p && nw > 0) out.push(`Return on the owners' money (ROE) was ${fmt(own[p] / nw * 100, "%", 1)}.`);
  if (p && own[p] > 0 && d.market_cap_cr) out.push(`The share price is ${group(d.market_cap_cr / own[p], 1)} times yearly profit (P/E).`);
  if (d.promoter_holding_pct !== undefined) out.push(`Promoters hold ${fmt(d.promoter_holding_pct, "%")} of the shares.`);
  return out.join(" ");
}

export function history(d) {
  const lines = [["Revenue from operations", d.revenue_history], ["Operating profit (EBITDA)", d.ebitda_history], ["Profit after tax", d.pat_history],
    ["Net worth", d.net_worth_history], ["Share capital", d.paid_up_capital_history], ["Net tangible assets", d.tangible_assets_history]];
  const years = [...new Set(lines.flatMap(([, h]) => Object.keys(h || {})))].sort();
  if (!years.length) return `<p>No yearly results have been filed with NSE yet.</p>`;
  const f = d.filings || {};
  const body = lines.map(([name, h]) => `<tr><th scope="row">${name}</th>${years.map((y) => `<td>${h?.[y] === undefined ? "–" : group(h[y], 2)}</td>`).join("")}</tr>`).join("");
  const src = `<tr><th scope="row">Results used</th>${years.map((y) => `<td>${f[y] ? `<a href="${esc(f[y].page)}" rel="noopener">${f[y].kind === "consolidated" ? "Consolidated" : "Standalone"}</a>` : "–"}</td>`).join("")}</tr>`;
  const last = years.filter((y) => f[y]?.parts?.pbt !== undefined).at(-1), q = last && f[last].parts;
  const how = q ? `<p class="small">How operating profit is worked out, FY ${last}: profit before tax ${group(q.pbt, 2)} + finance cost ${group(q.finance || 0, 2)} + depreciation ${group(q.depreciation || 0, 2)} − other income ${group(q.other_income || 0, 2)} = ${group(d.ebitda_history[last], 2)}.</p>` : "";
  const pref = years.filter((y) => f[y]?.preference).at(-1);
  const without = pref ? `<p class="small">Share capital and net worth count equity shares only. Preference capital of ₹${group(f[pref].preference, 2)} Cr (FY ${pref}) is left out.</p>` : "";
  return `<div class="scroll"><table class="figures"><thead><tr><th>₹ Cr</th>${years.map((y) => `<th>FY ${y}</th>`).join("")}</tr></thead><tbody>${body}${src}</tbody></table></div>${how}${without}`;
}

export { check, verdict, longDate, ROUTES };
