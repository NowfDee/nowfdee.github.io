// Fetches one SME company from Screener.in when a visitor opens it: /api/company?id=KORE or ?id=543926
// Every answer is kept by Vercel for 3 days, so Screener is asked once per company, not once per visitor.
const SITE = "https://smemigration.github.io";
const DAY = 86400;
const state = globalThis.smeState ??= { ids: null, idsAt: 0, busyUntil: 0 };

const reply = (status, body, keep) => new Response(JSON.stringify(body), { status, headers: {
  "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": process.env.ALLOW_ORIGIN || SITE,
  "Cache-Control": keep ? "public, max-age=3600" : "no-store",
  ...(keep && { "Vercel-CDN-Cache-Control": `public, s-maxage=${keep}, stale-while-revalidate=${14 * DAY}` }) } });

/** Only companies of our own list are fetched, so nobody can use this as an open door to Screener. */
async function known(id) {
  if (!state.ids || Date.now() - state.idsAt > 6 * 36e5) {
    const r = await fetch(`${SITE}/search.json`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error("company list not available");
    state.ids = new Set((await r.json()).map((x) => String(x[0])));
    state.idsAt = Date.now();
  }
  return state.ids.has(id);
}

class Busy extends Error {}

async function page(id, group) {
  if (Date.now() < state.busyUntil) throw new Busy();
  const r = await fetch(`https://www.screener.in/company/${encodeURIComponent(id)}/${group ? "consolidated/" : ""}`,
    { headers: { "User-Agent": "smemigration.github.io", Accept: "text/html" }, signal: AbortSignal.timeout(12000) });
  if (r.status === 404) return null;
  if (!r.ok) { // leave Screener alone for a while when it says so
    state.busyUntil = Date.now() + Math.max(120, Number(r.headers.get("retry-after")) || 0) * 1000;
    throw new Busy(`Screener answered ${r.status}`);
  }
  return r.text();
}

const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;|\u00a0/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const number = (s) => { const t = (s || "").replace(/[₹,%\s]/g, ""); return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null; };

function table(html, id) {
  const start = html.search(new RegExp(`<section[^>]*id="${id}"`));
  if (start < 0) return null;
  const part = html.slice(start).match(/<table[\s\S]*?<\/table>/)?.[0];
  if (!part) return null;
  const rows = [...part.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((r) => [...r[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) => text(c[1])));
  const by = Object.fromEntries(rows.slice(1).map((r) => [r[0].replace(/\s*\+$/, "").toLowerCase(), r.slice(1)]));
  return { heads: rows[0].slice(1), by };
}

/** { "2026": 251, ... }; "Mar 2026 (S)" is a year for which only single-company accounts exist. A second year end in the same year (changed year) and TTM are left out. */
function years(t, ...names) {
  const row = names.map((n) => t?.by[n]).find(Boolean), out = {};
  t?.heads.forEach((h, i) => {
    const y = h.match(/^Mar (20\d\d)( \(S\))?$/)?.[1], v = number(row?.[i]);
    if (y && v !== null) out[y] = v;
  });
  return out;
}

export function parse(html) {
  const pl = table(html, "profit-loss"), bs = table(html, "balance-sheet"), sh = table(html, "shareholding");
  const equity = years(bs, "equity capital", "share capital"), reserves = years(bs, "reserves"), networth = {};
  for (const y of Object.keys(equity)) if (y in reserves) networth[y] = Math.round((equity[y] + reserves[y]) * 100) / 100;
  const newest = (t, name) => { const v = (t?.by[name] || []).map(number).filter((x) => x !== null); return v.length ? v.at(-1) : null; };
  const last = (name) => newest(sh, name);
  const box = (name) => number(html.match(new RegExp(`>\\s*${name}\\s*<\\/span>[\\s\\S]{0,200}?class="number">([^<]*)<`))?.[1]);
  const price = box("Current Price"), cap = box("Market Cap");
  const marks = (pl || bs)?.heads.filter((h) => /^Mar 20\d\d/.test(h)) || [];
  return { single: marks.length > 0 && marks.every((h) => h.endsWith("(S)")), revenue: years(pl, "sales", "revenue"), ebitda: years(pl, "operating profit", "financing profit"), pat: years(pl, "net profit"), networth,
    capital: newest(bs, "equity capital") ?? newest(bs, "share capital"), // the half-year column too: a bonus changes it
    shares: price && cap ? cap * 1e7 / price : null, promoter: last("promoters"), holders: last("no. of shareholders"), face: box("Face Value") };
}

export async function GET(request) {
  const query = [...new URL(request.url).searchParams], id = query[0]?.[1] || "";
  if (query.length !== 1 || query[0][0] !== "id" || !/^[A-Z0-9&-]{1,20}$/.test(id)) return reply(400, { error: "id" });
  try {
    if (!(await known(id))) return reply(404, { error: "unknown company" });
    let html = await page(id, true), got = html && parse(html), group = true;
    const empty = !got || got.single || (!Object.keys(got.revenue).length && !Object.keys(got.networth).length);
    if (empty || !got.face || !got.shares) { // no group accounts (the normal page is more exact), or no face value
      const alone = await page(id, false), other = alone && parse(alone);
      if (empty && other) [got, group] = [other, false];
      else if (other) Object.assign(got, { face: got.face ?? other.face, shares: got.shares ?? other.shares });
    }
    if (got) {
      // Today's shares by market cap and price must agree with the balance sheet; else a bonus or new issue came later.
      const now = got.shares && got.face ? got.shares * got.face / 1e7 : null;
      if (!now || !got.capital || Math.abs(now - got.capital) > 0.06 * now + (Number.isInteger(got.capital) ? 0.5 : 0)) got.capital = null;
      delete got.single;
      delete got.shares;
    }
    if (!got || (!Object.keys(got.revenue).length && !Object.keys(got.networth).length)) return reply(200, { id, found: false }, DAY);
    return reply(200, { id, found: true, ...got, url: `https://www.screener.in/company/${encodeURIComponent(id)}/${group ? "consolidated/" : ""}`,
      date: new Date(Date.now() + 198e5).toISOString().slice(0, 10) }, 3 * DAY);
  } catch (e) {
    return reply(503, { error: e instanceof Busy ? "busy" : "failed" });
  }
}
