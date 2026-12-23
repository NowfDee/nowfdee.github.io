// The page of one NSE SME company, and how gaps are filled from Screener.in when someone opens it.
// Used by build.mjs and, for companies with gaps, by the browser (fill.js).
import { esc, fmt, routeView, differences, history, inWords, verdictText, check, verdict, longDate } from "./render.js";

export function companyBody(d) {
  const own = verdict("NSE>NSE", check("NSE>NSE", d)), direct = verdict("NSE>BSE", check("NSE>BSE", d));
  const lastOf = (h) => { const y = Object.keys(h || {}).sort().at(-1); return y ? [h[y], y] : [null, ""]; };
  const [rev, ry] = lastOf(d.revenue_history), [eb, ey] = lastOf(d.ebitda_history), [nw, ny] = lastOf(d.net_worth_history);
  const box = (name, v, unit) => `<div><dt>${name}</dt><dd>${v === null || v === undefined ? ((d.warnings || []).length ? "Not certain" : "Not found") : fmt(v, unit)}</dd></div>`;
  const tab = (id, title, v, on) => `<button role="tab" type="button" id="t-${id}" data-route="${id}" aria-controls="p-${id}" aria-selected="${on}" tabindex="${on ? 0 : -1}">Move to<b>${title}</b>${verdictText(v)}</button>`;
  const notes = (d.warnings || []).map((w) => `<li>${esc(w[0].toUpperCase() + w.slice(1))}.</li>`).join("");
  return `<h1>${esc(d.name)}</h1>
<p class="where">Listed on NSE SME, symbol ${esc(d.symbol)}${d.first_trade_date ? `, since ${longDate(d.first_trade_date)} (${fmt(d.listed_years, "yrs")})` : ""}${/^S[TZ]$/.test(d.series) ? `. Now in the trade-to-trade series (${d.series})` : ""}</p>
<dl class="facts">${box("Market cap", d.market_cap_cr, "Cr")}${box(`Revenue${ry ? `, FY ${ry}` : ""}`, rev, "Cr")}${box(`EBITDA${ey ? `, FY ${ey}` : ""}`, eb, "Cr")}${box(`Net worth${ny ? `, FY ${ny}` : ""}`, nw, "Cr")}${box("Paid-up capital", d.paid_up_capital_cr, "Cr")}${box("Promoter holding", d.promoter_holding_pct, "%")}${box("Public shareholders", d.public_shareholders, "#")}${box("Last price", d.last_close, "Rs")}</dl>
${notes ? `<div class="notes"><p>Please note:</p><ul>${notes}</ul></div>` : ""}
<div class="routes" role="tablist" aria-label="Where to move">${tab("nse", "NSE main board", own, true)}${tab("bse", "BSE main board", direct, false)}</div>
<div class="panel" id="p-nse" role="tabpanel" aria-labelledby="t-nse">${routeView("NSE>NSE", d)}</div>
<div class="panel" id="p-bse" role="tabpanel" aria-labelledby="t-bse" hidden>${routeView("NSE>BSE", d)}</div>
<h2 id="compare">NSE or BSE: where the rules differ</h2>
<p class="small">Paid-up capital of ₹10 Cr, 3 years of listing and 20% promoter holding are the same everywhere.</p>
${differences(["NSE>NSE", "NSE>BSE"], d)}
<h2 id="history">Financial history</h2>
<p>${esc(inWords(d))}</p>
${history(d)}${d.holding_date ? `<p class="small">Shareholding pattern of ${longDate(d.holding_date)}: ${fmt(d.shares_outstanding, "#")} shares after any later bonus or split.</p>` : ""}`;
}

// ── Screener.in: only for what NSE does not give ────────────────────────────

const LIMITS = { revenue: [100], ebitda: [0, 1, 10, 15], pat: [0], networth: [1, 75], capital: [10], promoter: [20] };
const YEARLY = [["revenue", "revenue_history", "sales"], ["ebitda", "ebitda_history", "operating profit"], ["pat", "pat_history", "profit"], ["networth", "net_worth_history", "net worth"]];

/** Screener rounds large companies to whole crores, so a figure right at a limit cannot decide a rule. */
const clear = (name, v) => v !== null && v !== undefined && LIMITS[name].every((x) => Math.abs(v - x) > (name === "promoter" || !Number.isInteger(v) ? 0 : 0.5));

/** What is missing for the last 3 financial years: [[Screener's name, our name, year or null, words]]. */
export function gaps(d) {
  if (!d.fy) return [];
  const out = [], doubt = (d.warnings || []).some((w) => /do not agree|rights issue/.test(w));
  for (const [name, key, words] of YEARLY) for (const y of [d.fy, d.fy - 1, d.fy - 2].map(String)) {
    // The last year's net worth is left out on purpose when the filing itself is unclear.
    if (d[key]?.[y] === undefined && !(name === "networth" && y === String(d.fy) && d.filings?.[y])) out.push([name, key, y, `${words} FY ${y}`]);
  }
  if (!doubt && d.promoter_holding_pct === undefined) out.push(["promoter", "promoter_holding_pct", null, "promoter holding"]);
  if (!doubt && d.paid_up_capital_cr === undefined) out.push(["capital", "paid_up_capital_cr", null, "paid-up capital"]);
  return out;
}

/** A copy of the company with its gaps filled, or null when Screener has nothing that fits. */
export function filled(d, s) {
  if (!s?.found) return null;
  // The same company? Sales of a shared year must agree with the filing.
  const shared = Object.entries(d.revenue_history || {}).filter(([y, v]) => v > 5 && s.revenue[y]);
  if (shared.length && !shared.some(([y, v]) => Math.abs(v - s.revenue[y]) <= 0.03 * v + 0.5)) return null;
  const out = structuredClone(d), used = [];
  for (const [name, key, y, words] of gaps(d)) {
    const v = y ? s[name]?.[y] : s[name];
    if (!clear(name, v)) continue;
    if (y) out[key] = { ...out[key], [y]: v }; else out[key] = v;
    used.push(words);
  }
  if (!used.length) return null;
  out.warnings = [...(d.warnings || []), `from Screener.in (${longDate(s.date)}), because NSE has no usable figure: ${used.join(", ")}`];
  return out;
}

/** The figures the BSE page asks for. BSE itself gives none of them to programs. */
export function bseFigures(s, average) {
  if (!s?.found) return null;
  const year = (name) => Object.fromEntries(Object.entries(s[name]).filter(([, v]) => clear(name, v)));
  const f = { revenue: year("revenue"), ebitda: year("ebitda"), pat: year("pat"), networth: year("networth"), source: "Screener.in", date: s.date };
  if (s.face) f.face = s.face;
  if (s.face && clear("capital", s.capital)) {
    const shares = Math.round(s.capital * 1e7 / s.face), cap = shares * (average || 0) / 1e7, off = (Number.isInteger(s.capital) ? 0.5 : 0.005) / s.capital;
    if ([25, 100].every((x) => Math.abs(cap - x) > off * cap)) f.shares = shares; // rounding must not move the market cap across a limit
  }
  if (clear("promoter", s.promoter)) f.promoter = s.promoter;
  // Screener counts all shareholders, promoters too, so a number just above a limit is not certain.
  if (s.holders && ![500, 1000].some((x) => s.holders >= x && s.holders < x + 50)) f.holders = s.holders;
  return f;
}

/** Asks our small server for one company. null when it cannot help now. */
export async function ask(id) {
  const api = document.documentElement.dataset.api;
  if (!api) return null;
  try {
    const r = await fetch(`${api}/api/company?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(20000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
