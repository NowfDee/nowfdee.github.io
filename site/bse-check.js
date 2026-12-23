// BSE SME companies: price figures are ready, the visitor adds results and shareholding.
import { routeView, verdict, check, verdictText, differences, fmt } from "./render.js";

const $ = (s) => document.querySelector(s);
const base = document.documentElement.dataset.base;
const form = $("#bse-form"), out = $("#answer");
const FIELDS = ["shares", "face", "listed", "holders", "promoter", "networth", "pat", "rev", "e1", "e2", "e3"];
const years = form.dataset.years.split(",");
let companies = {}, now = null;

const key = () => `bse:${now?.code || "own"}`;
const val = (n) => { const t = form.elements[n].value.replace(/,/g, "").trim(); return t === "" || Number.isNaN(Number(t)) ? null : Number(t); };

function figures() {
  const shares = val("shares"), face = val("face"), listed = form.elements.listed.value;
  const until = now?.data_until || document.documentElement.dataset.until, d = { data_until: until };
  const put = (name, v) => { if (v !== null && v !== undefined) d[name] = v; };
  const typed = val("mcap");
  if (shares) {
    if (face) d.paid_up_capital_cr = shares * face / 1e7;
    if (now?.avg_close_3m) {
      d.avg_mcap_3m_cr = shares * now.avg_close_3m / 1e7;
      d.avg_mcap_3m_nse_cr = shares * now.avg_close_3m_weekly / 1e7;
    }
  }
  if (typed !== null) d.avg_mcap_3m_cr = d.avg_mcap_3m_nse_cr = typed;
  if (listed) {
    d.first_trade_date = listed;
    d.listed_years = Math.round((Date.parse(until) - Date.parse(listed)) / 864e5 / 365.25 * 100) / 100;
  }
  put("public_shareholders", val("holders"));
  put("promoter_holding_pct", val("promoter"));
  const hist = (names) => Object.fromEntries(names.map((n, i) => [years[i], val(n)]).filter(([, v]) => v !== null));
  d.net_worth_history = hist(["networth"]);
  d.pat_history = hist(["pat"]);
  d.revenue_history = hist(["rev"]);
  d.ebitda_history = hist(["e1", "e2", "e3"]);
  return d;
}

function draw() {
  const d = figures(), open = document.querySelector('.routes [aria-selected="true"]')?.dataset.route || "bse";
  const tab = (id, route, title) => {
    const on = open === id;
    return `<button role="tab" type="button" id="t-${id}" data-route="${id}" aria-controls="p-${id}" aria-selected="${on}" tabindex="${on ? 0 : -1}">Move to<b>${title}</b>${verdictText(verdict(route, check(route, d)))}</button>`;
  };
  out.innerHTML = `<div class="routes" role="tablist">${tab("bse", "BSE>BSE", "BSE main board")}${tab("nse", "BSE>NSE", "NSE main board")}</div>
<div class="panel" id="p-bse" role="tabpanel" aria-labelledby="t-bse"${open === "bse" ? "" : " hidden"}>${routeView("BSE>BSE", d)}</div>
<div class="panel" id="p-nse" role="tabpanel" aria-labelledby="t-nse"${open === "nse" ? "" : " hidden"}>${routeView("BSE>NSE", d)}</div>
<h2>Where the two sets of rules differ</h2>${differences(["BSE>BSE", "BSE>NSE"], d)}`;
  document.dispatchEvent(new Event("drawn"));
}

function choose(code) {
  now = companies[code] || null;
  form.reset();
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(key()) || "{}"); } catch { /* nothing saved */ }
  for (const n of [...FIELDS, "mcap"]) form.elements[n].value = saved[n] || "";
  $("#bse-name").textContent = now ? now.name : "Check a BSE SME company";
  $("#bse-line").textContent = now ? `BSE SME, code ${now.code}. Last closing price ${fmt(now.last_close, "Rs")}.` +
    (now.avg_close_3m ? ` Average of the last 3 months ${fmt(now.avg_close_3m, "Rs")}.` : "") : "Search a company above, or type its figures below.";
  $("#bse-warn").hidden = !now?.warning;
  $("#bse-warn").textContent = now?.warning ? `${now.warning[0].toUpperCase()}${now.warning.slice(1)}. Please type the average market cap below.` : "";
  $("#mcap-box").hidden = Boolean(now?.avg_close_3m);
  $("#bse-links").hidden = !now;
  if (now) document.title = `${now.name}: main board check`;
  draw();
}

form.addEventListener("input", () => {
  const all = Object.fromEntries([...FIELDS, "mcap"].map((n) => [n, form.elements[n].value]));
  try { localStorage.setItem(key(), JSON.stringify(all)); } catch { /* private window */ }
  draw();
});
form.addEventListener("submit", (e) => { e.preventDefault(); $("#answer").scrollIntoView(); });

const code = new URLSearchParams(location.search).get("code");
try { companies = await (await fetch(`${base}bse.json`)).json(); } catch { /* the form still works without prices */ }
choose(code);
