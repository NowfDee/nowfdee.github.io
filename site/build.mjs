// Builds the website into ../dist from ../build/facts.json. Needs only Node, no packages.
//   node site/build.mjs            BASE_URL=https://name.github.io/ sets the public address
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { esc, fmt, mark, routeView, differences, history, inWords, verdictText, check, verdict, longDate, ROUTES } from "./render.js";
import { listing, watched, since, given, ruleData } from "./bse-check.js";

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, ".."), dist = join(root, "dist");
const facts = JSON.parse(readFileSync(join(root, "build", "facts.json"), "utf8"));
const SITE = (process.env.BASE_URL || "https://smemigration.github.io/").replace(/\/*$/, "/"); // may end in a sub-folder
const address = (path) => SITE + path.replace(/index\.html$/, "").split("/").map(encodeURIComponent).join("/");
const NAME = "SME Migration";
const list = Object.values(facts.nse), until = list[0].data_until;
if (list.length < 300) throw new Error(`Only ${list.length} companies: refusing to publish`);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
const FILES = ["style.css", "app.js", "render.js", "rules.js", "bse-check.js"];
const version = createHash("sha256").update(FILES.map((f) => readFileSync(join(here, f))).join("")).digest("hex").slice(0, 8);
mkdirSync(join(dist, "a", version), { recursive: true });
for (const f of FILES) copyFileSync(join(here, f), join(dist, "a", version, f)); // new folder per change: no stale cache

const ran = facts.run?.at; // missing until the first daily run
const updated = ran ? ` Last updated ${longDate(ran.slice(0, 10))}, ${ran.slice(11, 16)} (India time).` : "";
const pages = [];

function page(path, { title, description, body, scripts = "", noindex }) {
  const depth = path.split("/").length - 1, up = noindex ? new URL(SITE).pathname : "../".repeat(depth) || "./";
  const nav = [["", "Companies"], ["bse-check/", "BSE SME"], ["compare/", "NSE vs BSE"], ["rules/", "Rules"]]
    .map(([to, text]) => `<a href="${up}${to}"${path === `${to}index.html` ? ' aria-current="page"' : ""}>${text}</a>`).join("");
  const html = `<!DOCTYPE html>
<html lang="en-IN" data-base="${up}" data-until="${until}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${address(path)}">
<meta property="og:url" content="${address(path)}">`}
<meta property="og:type" content="website"><meta property="og:site_name" content="${NAME}"><meta property="og:locale" content="en_IN">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${SITE}icon.png"><meta property="og:image:width" content="512"><meta property="og:image:height" content="512"><meta name="twitter:card" content="summary">
<link rel="icon" href="${up}icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="${up}icon.png">
<link rel="stylesheet" href="${up}a/${version}/style.css">
<noscript><style>.search,.tools,.more,.show,.star{display:none!important}.panel[hidden]{display:block!important}#p-nse::before{content:"Move to NSE main board"}#p-bse::before{content:"Move to BSE main board"}</style></noscript>
</head>
<body>
<a class="jump" href="#main">Skip to the main part</a>
<header class="top"><div class="wrap"><a class="brand" href="${up}">${NAME}</a><nav aria-label="Main">${nav}</nav>${path === "index.html" || noindex ? "" : search("Search a company")}</div></header>
<main class="wrap" id="main" tabindex="-1">
${body}
</main>
<footer class="foot"><div class="wrap"><p>Prices up to ${longDate(until)}.${updated} Figures come from the files companies submit to NSE and from the daily files of NSE and BSE.</p>
<p>This website is not connected to NSE, BSE or SEBI, and nothing here is investment advice. The exchange makes the final decision on every application.</p></div></footer>
<script type="module" src="${up}a/${version}/app.js"></script>${scripts.replaceAll("{a}", `${up}a/${version}/`)}
</body>
</html>
`;
  const file = join(dist, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
  if (!noindex) pages.push(path.replace(/index\.html$/, ""));
}

function search(label, big) {
  return `<div class="search${big ? " big" : ""}"><input type="search" placeholder="${label}" aria-label="${label}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="hits"><ul class="hits" id="hits" role="listbox" aria-label="Companies found" hidden></ul><span class="sr" role="status"></span></div>`;
}

// ── One page per NSE SME company ────────────────────────────────────────────
const answers = new Map();
for (const d of list) {
  const own = verdict("NSE>NSE", check("NSE>NSE", d)), direct = verdict("NSE>BSE", check("NSE>BSE", d));
  answers.set(d.symbol, { own, direct });
  const lastOf = (h) => { const y = Object.keys(h || {}).sort().at(-1); return y ? [h[y], y] : [null, ""]; };
  const [rev, ry] = lastOf(d.revenue_history), [eb, ey] = lastOf(d.ebitda_history), [nw, ny] = lastOf(d.net_worth_history);
  const box = (name, v, unit) => `<div><dt>${name}</dt><dd>${v === null || v === undefined ? ((d.warnings || []).length ? "Not certain" : "Not found") : fmt(v, unit)}</dd></div>`;
  const tab = (id, title, v, on) => `<button role="tab" type="button" id="t-${id}" data-route="${id}" aria-controls="p-${id}" aria-selected="${on}" tabindex="${on ? 0 : -1}">Move to<b>${title}</b>${verdictText(v)}</button>`;
  const short = (v) => v.kind === "FAIL" ? `${v.failed.length} failed` : `none failed, ${v.open.length} to check`;
  const notes = (d.warnings || []).map((w) => `<li>${esc(w[0].toUpperCase() + w.slice(1))}.</li>`).join("");
  page(`company/${d.symbol}/index.html`, {
    title: `${d.name} (${d.symbol}): can it move to the main board?`,
    description: `${d.name}, NSE SME. NSE main board: ${short(own)}. BSE main board: ${short(direct)}. Every migration rule listed, and checked where published figures exist.`,
    body: `<h1>${esc(d.name)}</h1>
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
${history(d)}${d.holding_date ? `<p class="small">Shareholding pattern of ${longDate(d.holding_date)}: ${fmt(d.shares_outstanding, "#")} shares after any later bonus or split.</p>` : ""}`,
  });
}

// ── Home: every NSE SME company, closest to qualifying first ────────────────
const cell = (v) => v.kind === "FAIL" ? `<span class="res fail">${v.failed.length} failed</span>`
  : v.kind === "PASS" ? `<span class="res pass">All passed</span>` : `<span class="res manual">None failed, ${v.open.length} to check</span>`;
const rank = (d) => { const a = answers.get(d.symbol); return [a.own.failed.length, a.own.open.length, a.direct.failed.length, -(d.avg_mcap_3m_nse_cr || 0)]; };
const sorted = [...list].sort((a, b) => { const x = rank(a), y = rank(b); return x.map((v, i) => v - y[i]).find((n) => n) || 0; });
const usual = answers.get(sorted[0].symbol).own.open.length; // the example in the key matches the first row
const clear = sorted.filter((d) => !answers.get(d.symbol).own.failed.length).length;
page("index.html", {
  title: "SME Migration: which SME companies can move to the main board?",
  description: `All ${list.length} NSE SME companies checked against the NSE and BSE main board migration rules, updated every trading day.`,
  body: `<h1>Can this SME company move to the main board?</h1>
<p>Small companies are first listed on the SME section of NSE or BSE. To move to the main board they must meet the exchange's rules. Rules that use published figures are checked for you; the others are listed for you to check yourself.</p>
${search("Name, symbol or BSE code", true)}
<noscript><p>Search needs JavaScript. All NSE SME companies are in the list below.</p></noscript>
<h2>All NSE SME companies</h2>
<p>${clear} of ${list.length} companies have no failed rule for the NSE main board so far. None is confirmed yet: each one still has rules to check yourself. An NSE SME company that meets the NSE rules can apply to NSE and BSE together; BSE then accepts NSE's in-principle approval.</p>
<p>Prices up to ${longDate(until)}. Companies on the SME section of BSE are in <a href="bse-check/">their own list</a>.</p>
<dl class="key"><div><dt class="res fail">3 failed</dt><dd>3 rules are not met on the published figures.</dd></div>
<div><dt class="res manual">None failed, ${usual} to check</dt><dd>Nothing has failed. For ${usual} rules you still need a document, a missing figure or a website such as SEBI or NCLT. The company page lists them.</dd></div></dl>
<div class="tools"><label>Show <select id="filter"><option value="all">all companies</option><option value="nse">none failed for NSE main board</option><option value="bse">none failed for BSE main board</option><option value="age">listed for 3 years or more</option></select></label>
<label>Sort by <select id="sort"><option value="best">fewest failed, NSE main board</option><option value="bse">fewest failed, BSE main board</option><option value="size">highest market cap</option><option value="age">oldest listing</option><option value="name">name, A to Z</option></select></label><span id="count" role="status"></span></div>
<table class="list"><thead><tr><th>Company</th><th>Listed since</th><th class="n">Average market cap, 3 months</th><th>Move to NSE main board</th><th>Move to BSE main board</th></tr></thead><tbody>
${sorted.map((d) => { const a = answers.get(d.symbol); return `<tr data-size="${Math.round(d.avg_mcap_3m_nse_cr || 0)}" data-listed="${d.first_trade_date || "9"}"${d.listed_years >= 3 ? " data-old" : ""} data-nse="${a.own.failed.length}" data-bse="${a.direct.failed.length}"><td><a href="company/${encodeURIComponent(d.symbol)}/">${esc(d.name)}</a><span class="sym">${esc(d.symbol)}</span></td><td>${d.first_trade_date ? longDate(d.first_trade_date) : "Not found"}</td><td class="n">${d.avg_mcap_3m_nse_cr ? fmt(d.avg_mcap_3m_nse_cr, "Cr", 0) : "Not found"}</td><td>${cell(a.own)}</td><td>${cell(a.direct)}</td></tr>`; }).join("\n")}
</tbody></table>
<button class="more" type="button">Show more companies</button>`,
});

// ── BSE SME: the list, and the page of one company (filled in by bse-check.js) ──
const latest = list.map((d) => Object.keys(d.revenue_history || {}).sort().at(-1)).filter(Boolean).sort();
const lastFY = Number(latest[latest.length >> 1]); // the year most companies have filed, so it moves on in May, not with the first filing
const ys = [lastFY, lastFY - 1, lastFY - 2];
const field = (n, text, hint, kind = 'type="text" inputmode="decimal"') => `<div class="field"><label for="f-${n}">${text}</label><input id="f-${n}" name="${n}" ${kind} autocomplete="off" aria-describedby="h-${n}"><small id="h-${n}">${hint}</small></div>`;
const bse = Object.values(facts.bse).sort((x, y) => x.name.localeCompare(y.name)), done = bse.filter((b) => listing(b)?.done).length;
const soFar = (b) => {
  const l = listing(b);
  if (!l) return `<span class="res manual">Listing date not certain, please add it</span>`;
  if (!l.done) return `<span class="res fail">Not yet: 3 years on ${longDate(l.on)}</span>`;
  const fact = watched(b) ? `<span class="sym">${esc(watched(b).split(". ")[0])}</span>` : "";
  if (!b.figures) return `<span class="res manual">3 years done, figures needed</span>${fact}`;
  const d = ruleData(b, given(b, ys), ys, b.data_until);
  return ["BSE", "NSE"].map((to) => `${to} main board: ${cell(verdict(`BSE>${to}`, check(`BSE>${to}`, d)))}`).join("<br>") + fact;
};
// app.js filters the rows: "age" shows those with data-old (3 years done), "nse" those with data-nse="0" (here: not yet).
const bseRow = (b) => `<tr data-listed="${b.first_trade_date || "9"}"${listing(b)?.done ? " data-old" : listing(b) ? ' data-nse="0"' : ""}><td><a href="?code=${b.code}">${esc(b.name)}</a><span class="sym">${b.code}</span></td><td>${b.first_trade_date ? since(b) : "Not certain"}</td><td class="n">${fmt(b.last_close, "Rs")}</td><td>${soFar(b)}</td></tr>`;
const away = (id, url, text) => `<a${id} href="${url}" target="_blank" rel="noopener">${text}<span class="sr"> (opens in a new tab)</span></a>`;
page("bse-check/index.html", {
  title: "BSE SME companies: which can move to the main board?",
  description: `All ${bse.length} BSE SME companies: which have completed 3 years of listing, when the others will, and a check of the other main board rules.`,
  scripts: `<script type="module" src="{a}bse-check.js"></script>`,
  body: `<script>if (/[?&](code=[^&]|own)/.test(location.search)) document.documentElement.classList.add("one")</script>
<div id="bse-all">
<h1>BSE SME companies</h1>
<p>A company on the SME section of BSE can move to the main board of BSE or NSE only after 3 full years of listing. This list shows which companies have done that, and when the others will.</p>
<p>${done} of ${bse.length} companies have completed 3 years. Open a company to see its answer and to check the other rules. Prices up to ${longDate(until)}.</p>
<noscript><p>The page of a single company needs JavaScript.</p></noscript>
<div class="tools"><label>Show <select id="filter"><option value="all">all companies</option><option value="age">3 years completed</option><option value="nse">not yet 3 years</option></select></label>
<label>Sort by <select id="sort"><option value="best">name, A to Z</option><option value="age">oldest listing</option></select></label><span id="count" role="status"></span></div>
<table class="list bse"><thead><tr><th>Company</th><th>Listed since</th><th class="n">Last price</th><th>Answer so far</th></tr></thead><tbody>
${bse.map(bseRow).join("\n")}
</tbody></table>
<button class="more" type="button">Show more companies</button>
<h2>Company not in the list?</h2>
<p><a href="?own">Enter its figures yourself</a> to see which rules it passes.</p>
<p class="small">“Listed since” is the first day the share appears in BSE's daily files. BSE cuts long names after 30 letters.</p>
</div>
<div id="bse-one">
<p class="small"><a href="./">All BSE SME companies</a></p>
<h1 id="bse-name"></h1><p class="where" id="bse-line"></p>
<div id="bse-top" class="verdict manual" tabindex="-1" hidden></div>
<p class="small" id="bse-source" hidden></p><p class="notes" id="bse-warn" hidden></p>
<div id="bse-steps" hidden><button class="more" type="button" id="bse-open" aria-expanded="false" aria-controls="bse-form"></button>
<span id="bse-links">${away("", "https://www.bseindia.com/corporates/ann.html", "Company filings on BSE")} ${away(' id="bse-screener"', "https://www.screener.in/", "Look it up on Screener")}</span></div>
<form class="form" id="bse-form" data-years="${ys.join(",")}" novalidate hidden>
<p id="bse-how"></p>
<fieldset><legend>From the latest shareholding pattern</legend>
${field("shares", "Total number of shares", "Total shares held, in the row Total")}
${field("holders", "Public shareholders", "Number of shareholders in the row Public, at the end of the last quarter")}
${field("promoter", "Promoter holding, %", "Percentage of shares, in the row Promoter and Promoter Group")}
</fieldset>
<fieldset><legend>From the yearly results</legend>
<p class="small">Type amounts in ₹ crore. If the results are in lakh, divide by 100. Use the consolidated results if the company has them. For a loss, put a minus sign first.</p>
${field("rev", `Revenue FY ${ys[0]}, ₹ Cr`, "Revenue from operations, without other income")}
${field("pat", `Profit after tax FY ${ys[0]}, ₹ Cr`, "Profit or loss for the year, after tax")}
${field("networth", `Net worth FY ${ys[0]}, ₹ Cr`, "Balance sheet: share capital + reserves")}
${ys.map((y, i) => field(`e${i + 1}`, `Operating profit (EBITDA) FY ${y}, ₹ Cr`, `${i ? `FY ${y} results: profit` : "Profit"} before tax + finance cost + depreciation − other income`)).join("\n")}
${field("face", "Face value of one share, ₹", "Next to the share capital. Often 10.")}
</fieldset>
<fieldset><legend>About the share</legend>
${field("listed", "Date of listing on the SME board", "First day of trading, from the listing notice or the annual report", 'type="date"')}
${field("mcap", "Average market cap, 3 months, ₹ Cr", "Average closing price of the last 3 months × number of shares ÷ 1,00,00,000")}
</fieldset>
</form><div id="answer" hidden></div>
</div>`,
});

// ── Comparison and rules ────────────────────────────────────────────────────
page("compare/index.html", {
  title: "NSE and BSE main board migration rules compared",
  description: "The four ways an SME company can move to a main board, and the main differences between their rules.",
  body: `<h1>NSE and BSE rules compared</h1><p>An SME company can move to the main board of either exchange, so there are four sets of rules. The main differences are shown. Paid-up capital of ₹10 Cr, 3 years of listing and 20% promoter holding are the same everywhere. Smaller differences (complaints, audit remarks, lock-in, surveillance) are in the full rule list of each route.</p><p>An NSE SME company that meets the NSE rules can apply to NSE and BSE together; BSE then accepts NSE's in-principle approval.</p>${differences(Object.keys(ROUTES))}`,
});

page("rules/index.html", {
  title: "Migration rules, sources and how figures are worked out",
  description: "Which NSE and BSE circulars are used, where every figure comes from and how it is calculated.",
  body: `<h1>Rules and sources</h1>
<h2 id="documents">Official documents</h2>
<p>The rules on this website come from these documents of NSE and BSE. The links open the exchange's own copy. Before you apply, ask the exchange whether a newer one is out.</p>
<table class="diff docs"><thead><tr><th>Moving</th><th>Rules used</th><th>Document</th></tr></thead><tbody>${Object.values(ROUTES).map((r) => `<tr><th scope="row">${r.from} to ${r.to}</th><td data-l="Rules used">${esc(r.source)}.${r.note ? ` ${esc(r.note)}` : ""}</td><td data-l="Document">${r.doc ? `<a href="${esc(r.doc[0])}" target="_blank" rel="noopener">${esc(r.doc[1])}</a>` : `<a href="${esc(r.older[0])}" target="_blank" rel="noopener">${esc(r.older[1])}</a>. ${esc(r.older[2])}`}</td></tr>`).join("")}</tbody></table>
<h2>What the results mean</h2>
<table class="diff"><tbody><tr><th scope="row">${mark("PASS")}</th><td>The published figure meets the limit.</td></tr><tr><th scope="row">${mark("FAIL")}</th><td>The published figure does not meet the limit.</td></tr>
<tr><th scope="row">${mark("MANUAL")}</th><td>The rule needs a document or a search on another website, or the figure was not found. It is never guessed.</td></tr></tbody></table>
<h2>Where the figures come from</h2>
<table class="diff"><tbody>
<tr><th scope="row">Revenue, profit, net worth</th><td>Yearly results the company filed with NSE. Consolidated results are used where they exist, otherwise standalone. Each company page links to the filing.</td></tr>
<tr><th scope="row">Operating profit (EBITDA)</th><td>Profit before tax and exceptional items + finance cost + depreciation − other income, as filed. Other websites sometimes move costs between these heads, so their figure can differ.</td></tr>
<tr><th scope="row">Net worth</th><td>Share capital + reserves. Money received for share warrants is not counted.</td></tr>
<tr><th scope="row">Shares, promoters, public shareholders</th><td>Latest shareholding pattern filed with NSE, corrected for a later bonus or split.</td></tr>
<tr><th scope="row">Market cap averages</th><td>Daily closing prices, corrected for bonus and split, × today's number of shares. NSE rules use the middle of each week's highest and lowest close; BSE rules use the plain average.</td></tr>
<tr><th scope="row">Turnover and number of trades</th><td>NSE daily file, last 6 months.</td></tr>
<tr><th scope="row">Listing period</th><td>Date of listing in NSE's list of SME companies. For BSE SME companies, the first day the share appears in BSE's daily files.</td></tr>
<tr><th scope="row">Investor complaints</th><td>Complaints still open at the end of the quarter, from the statement each company files with NSE.</td></tr>
<tr><th scope="row">Surveillance</th><td>NSE's ASM, GSM and ESM lists, read every trading day, and the trade-to-trade series in the daily price files.</td></tr>
<tr><th scope="row">Promoter holding since listing</th><td>First shareholding pattern at listing against the latest one, corrected for every bonus and split in between.</td></tr></tbody></table>
<h2>Where to check the rest</h2>
<ul><li>Investor complaints: <a href="https://scores.sebi.gov.in/" rel="noopener">SEBI SCORES</a></li><li>Orders and debarments: <a href="https://www.sebi.gov.in/enforcement/orders.html" rel="noopener">SEBI orders</a></li><li>Insolvency cases: <a href="https://nclt.gov.in/" rel="noopener">NCLT</a></li><li>Company records: <a href="https://www.mca.gov.in/" rel="noopener">MCA</a></li></ul>
<p>Found a wrong figure? Compare it with the filing linked on the company page. If the filing itself is wrong, only the company can correct it with NSE.</p>`,
});

page("404.html", { title: `Page not found: ${NAME}`, description: "Page not found", noindex: true,
  body: `<h1>This page is not here</h1><p>The company may have moved to the main board already, or changed its symbol. Search by name, or see <a href="${new URL(SITE).pathname}">all NSE SME companies</a>.</p>${search("Name, symbol or BSE code", true)}` });

// ── Data files, icon, sitemap ───────────────────────────────────────────────
writeFileSync(join(dist, "search.json"), JSON.stringify([...list.map((d) => [d.symbol, d.name, "N"]), ...Object.values(facts.bse).map((b) => [b.code, b.name, "B"])]));
writeFileSync(join(dist, "bse.json"), JSON.stringify(facts.bse));
writeFileSync(join(dist, "icon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#14315c" d="M0 0h32v32H0z"/><path fill="#fff" d="M6 25v-6h6v6zm7 0V13h6v12zm7 0V7h6v18z"/></svg>`);
// The same picture as a 512 × 512 PNG, for phones and for links shared on WhatsApp and similar.
writeFileSync(join(dist, "icon.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAgAAAAIAAQMAAADOtka5AAAABlBMVEUUMVz///8gBP58AAAAdUlEQVR42u3MoQ0AAAjAMP5/GiwSQnCdXyMkSZIkSZIkSZIk6blsAQAAAAAAAAAAAAAAAAAAAAAAAAAATBYAAAAAAAAAAAAAAAAAAAAAAAAAAIDtAgAAAAAAAAAAAAAAAAAAAAAAAAAAIEmSJEmSJEmSJEnHCv5E5odlfo9TAAAAAElFTkSuQmCC", "base64"));
writeFileSync(join(dist, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${SITE}sitemap.xml\n`);
writeFileSync(join(dist, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((p) => `<url><loc>${address(p)}</loc><lastmod>${until}</lastmod></url>`).join("\n")}\n</urlset>\n`);
writeFileSync(join(dist, ".nojekyll"), "");
console.log(`${pages.length} pages, ${clear} companies with no failed NSE rule, prices up to ${until}`);
