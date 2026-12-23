// Every migration rule, in one place. Used to build the pages and by the "check a company" page.
// Rule numbers and limits follow the desktop app (check_nse, check_nse_other_sme,
// check_bse_dec2026 and check_bse in SME/app.py); tests/parity.py compares the two.

export const ROUTES = {
  "NSE>NSE": { from: "NSE SME", to: "NSE main board",
    source: "NSE circular 0680/2025 (NSE/CML/67671) of 24 April 2025, in force from 1 May 2025",
    doc: ["https://nsearchives.nseindia.com/content/circulars/CML67671.pdf", "NSE circular NSE/CML/67671 (PDF)"] },
  "NSE>BSE": { from: "NSE SME", to: "BSE main board",
    source: "BSE notice 20260223-19, Annexure A, in force from 1 March 2026 (direct listing)",
    doc: ["https://www.bseindia.com/downloads1/SME_companies_migration_to_Main_Board.pdf", "BSE eligibility criteria, 1 March 2026 (PDF)"],
    note: "Another way: if the company applies to the NSE main board and to BSE at the same time, BSE treats its own " +
          "migration criteria as met once NSE gives in-principle approval (BSE notice 20261202-11, note i)." },
  "BSE>NSE": { from: "BSE SME", to: "NSE main board",
    source: "NSE master circular of 30 April 2026, section 4.2 (circular NSE/SME/61057 of 7 March 2024), in force from 1 April 2024",
    doc: ["https://nsearchives.nseindia.com/content/circulars/SME61057.zip", "NSE circular NSE/SME/61057 (ZIP file, see part B of Annexure 1)"] },
  "BSE>BSE": { from: "BSE SME", to: "BSE main board",
    source: "BSE notice 20261202-11, in force from 2 December 2026",
    // BSE's own copy of the December notice has no working address yet; its PDF still shows the version before.
    older: ["https://www.bseindia.com/downloads1/SME_companies_migration_to_Main_Board.pdf", "BSE eligibility criteria, 1 March 2026 (PDF)",
      "This is the version before the notice of 2 December 2026, which changed some limits. BSE has no working link to the new one yet."] },
};

// ── Building blocks ─────────────────────────────────────────────────────────

function row(res, id, title, required, unit, note, actual, opt = {}) {
  const mode = opt.mode || "gte";
  let status = "MANUAL";
  if (actual !== null && actual !== undefined && required !== null) {
    const ok = mode === "gte" ? actual >= required : mode === "gt" ? actual > required : actual <= required;
    status = ok ? "PASS" : "FAIL";
  }
  const r = { id, title, required, unit, note, actual: actual ?? null, mode, status,
              parent: opt.parent || null, option: opt.option || null };
  if (opt.source) r.source = opt.source;
  res.push(r);
  return r;
}

const manual = (res, id, title, note, parent, option) => row(res, id, title, null, "", note, null, { parent, option });

function all(rows) {
  const st = rows.map((r) => r.status);
  if (!st.length) return "MANUAL";
  if (st.includes("FAIL")) return "FAIL";
  return st.includes("MANUAL") ? "MANUAL" : "PASS";
}

function either(a, b) {
  if (a === "PASS" || b === "PASS") return "PASS";
  return a === "FAIL" && b === "FAIL" ? "FAIL" : "MANUAL";
}

// Latest three full financial years, newest first.
export function last3(hist) {
  return Object.keys(hist || {}).sort().reverse().slice(0, 3)
    .filter((y) => hist[y] !== null && hist[y] !== undefined).map((y) => [y, hist[y]]);
}

// Rules about "the last financial year" must not fall back to an older year when the newest results are missing.
function lastYear(hist, d) {
  const [newest] = last3(hist);
  if (d.fy) return [String(d.fy), newest && newest[0] === String(d.fy) ? newest[1] : null];
  return newest || ["", null];
}

// "The last three years" are d.fy and the two before it. A missing one stays missing.
const YEARLY = ["revenue_history", "ebitda_history", "pat_history", "net_worth_history", "tangible_assets_history", "monetary_pct_history"];
function threeYearWindow(d) {
  if (!d.fy) return d;
  const inside = ([y]) => Number(y) > d.fy - 3 && Number(y) <= d.fy;
  return { ...d, ...Object.fromEntries(YEARLY.map((k) => [k, Object.fromEntries(Object.entries(d[k] || {}).filter(inside))])) };
}

const PRICE = "Worked out from the exchange's daily closing prices.";
const HOLDERS = "Public shareholders only; promoters are not counted.";
const threeYears = (iso) => `${Number(iso.slice(0, 4)) + 3}${iso.slice(4)}`.replace("-02-29", "-02-28");
const since = (d) => !d.first_trade_date ? "Listing date not found." : `Listed on ${longDate(d.first_trade_date)}.` +
  (d.data_until && threeYears(d.first_trade_date) > d.data_until ? ` Completes 3 years on ${longDate(threeYears(d.first_trade_date))}.` : "");

export function longDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
}

// ── NSE SME to NSE main board ───────────────────────────────────────────────

function nseOwn(d) {
  const res = [], R = (...a) => row(res, ...a);
  R("nse_1", "Paid-up equity capital", 10, "Cr", "Not less than ₹10 Cr.", d.paid_up_capital_cr);
  R("nse_2", "Average market capitalisation (3 months)", 100, "Cr",
    "Average of weekly high and low closing prices for 3 months before application × shares.",
    d.avg_mcap_3m_nse_cr, { source: PRICE });
  const rev = lastYear(d.revenue_history, d);
  R("nse_3", rev[0] ? `Revenue from operations (FY ${rev[0]})` : "Revenue from operations (last FY)", 100, "Cr",
    "Greater than ₹100 Cr in the last financial year.", rev[1], { mode: "gt" });
  const p = manual(res, "nse_4", "Operating profit (EBITDA)", "Positive in at least 2 of the last 3 financial years.");
  const eb = last3(d.ebitda_history);
  const st = eb.map(([y, v]) => R(`nse_4_${y}`, `EBITDA FY ${y}`, 0, "Cr", "Positive", v, { mode: "gt", parent: "nse_4" }).status);
  if (eb.length === 3) {
    const good = st.filter((s) => s === "PASS").length;
    p.status = good >= 2 ? "PASS" : "FAIL";
    Object.assign(p, { actual: good, unit: "yrs", required: 2 });
  }
  R("nse_5", "Listed on SME platform", 3, "yrs", "At least 3 years.", d.listed_years, { source: since(d) });
  R("nse_6", "Public shareholders", 500, "#", "At least 500 on the date of application.", d.public_shareholders, { source: HOLDERS });
  R("nse_7", "Promoter and promoter group holding", 20, "%", "At least 20% at the time of application.", d.promoter_holding_pct);
  const nw = lastYear(d.net_worth_history, d);
  R("nse_8", nw[0] ? `Net worth (FY ${nw[0]})` : "Net worth", 75, "Cr", "At least ₹75 Cr.", nw[1]);
  for (const [id, title, note] of [
    ["nse_9", "Promoter holding vs listing day", "Promoters still hold at least 50% of the shares they held on the date of listing."],
    ["nse_10", "No IBC / NCLT proceedings", "No IBC proceedings admitted against the company or promoting company; no winding-up petition admitted by NCLT."],
    ["nse_11", "No SEBI debarment", "Company, promoter and subsidiary company not debarred by SEBI."],
    ["nse_12", "No director disqualification", "No director disqualified or debarred by any regulator."],
    ["nse_13", "No pending SCORES complaints", "No pending investor complaints in SCORES."],
    ["nse_14", "No payment defaults", "No default in interest or principal to debenture, bond or FD holders by company, promoter or subsidiary."],
    ["nse_15", "Surveillance cooling-off", "2 months since the security came out of trade-to-trade or any surveillance action on other exchanges."],
    ["nse_16", "No material regulatory action", "No suspension of trading or similar action against company or promoter by any exchange in the past 3 years."],
  ]) manual(res, id, title, note);
  return res;
}

// ── BSE SME to NSE main board ───────────────────────────────────────────────

function nseOther(d) {
  const res = [], R = (...a) => row(res, ...a);
  R("nso_1", "Paid-up equity capital", 10, "Cr", "Not less than ₹10 Cr.", d.paid_up_capital_cr);
  R("nso_2", "Average market capitalisation (3 months)", 25, "Cr",
    "At least ₹25 Cr: average of weekly high and low closing prices for 3 months before application × shares.",
    d.avg_mcap_3m_nse_cr, { source: PRICE });
  const p = manual(res, "nso_3", "Operating profit (EBITDA)",
    "Positive EBITDA from operations in each of the 3 financial years before application.");
  const rows = last3(d.ebitda_history).map(([y, v]) =>
    R(`nso_3_${y}`, `EBITDA FY ${y}`, 0, "Cr", "Positive", v, { mode: "gt", parent: "nso_3" }));
  p.status = rows.length === 3 ? all(rows) : rows.some((r) => r.status === "FAIL") ? "FAIL" : "MANUAL";
  const pat = lastYear(d.pat_history, d);
  R("nso_4", pat[0] ? `Profit after tax (FY ${pat[0]})` : "Profit after tax (last FY)", 0, "Cr",
    "Positive in the financial year immediately before the application.", pat[1], { mode: "gt" });
  const nw = lastYear(d.net_worth_history, d);
  R("nso_5", nw[0] ? `Net worth (FY ${nw[0]})` : "Net worth", 75, "Cr", "At least ₹75 Cr (as defined in SEBI ICDR).",
    nw[1]);
  R("nso_6", "Listed on SME platform", 3, "yrs", "At least 3 years on the SME platform.", d.listed_years, { source: since(d) });
  R("nso_7", "Public shareholders", 1000, "#", "At least 1,000 on the last day of the quarter before the application.",
    d.public_shareholders, { source: HOLDERS });
  R("nso_8", "Promoter holding", 20, "%", "Promoters (3+ years in the same business) hold at least 20% of the equity.", d.promoter_holding_pct);
  for (const [id, title, note] of [
    ["nso_9", "No IBC / BIFR / NCLT proceedings", "Not referred to BIFR; no IBC proceedings admitted against the company or promoting companies; no winding-up petition admitted by NCLT."],
    ["nso_10", "Track record of 3 years", "3-year track record of the company, or of the promoters / promoting company."],
    ["nso_11", "Independent due diligence certificate", "From a peer-reviewed auditor, SEBI-registered credit rating agency or registered valuer; not older than 3 months."],
    ["nso_12", "Material litigation disclosed", "All material litigation, disputes and regulatory actions disclosed to the exchanges on time."],
    ["nso_13", "Surveillance cooling-off", "2 months since the share came out of trade-to-trade or any other surveillance action."],
    ["nso_14", "Investor grievance redressal", "A working investor grievance redressal mechanism."],
    ["nso_15", "Change in control / use of funds", "Details of any change in control and the use of funds raised from the public. NSE also asks for the PAN and DIN of the directors."],
  ]) manual(res, id, title, note);
  return res;
}

// ── BSE SME to BSE main board ───────────────────────────────────────────────

function bseOwn(d) {
  const res = [], R = (...a) => row(res, ...a);
  R("bsd_1", "Paid-up capital", 10, "Cr", "At least ₹10 Cr.", d.paid_up_capital_cr);
  R("bsd_2", "Average market capitalisation (3 months)", 100, "Cr", "Average of at least ₹100 Cr over the preceding 3 months.",
    d.avg_mcap_3m_cr, { source: PRICE });
  const rev = lastYear(d.revenue_history, d);
  R("bsd_3", rev[0] ? `Revenue from operations (FY ${rev[0]})` : "Revenue from operations (last FY)", 100, "Cr",
    "At least ₹100 Cr in the immediately preceding financial year.", rev[1]);
  const p = manual(res, "bsd_4", "Operating profit (EBITDA)", "At least ₹1 Cr in each of the preceding 3 full financial years.");
  const eb = last3(d.ebitda_history);
  const rows = eb.map(([y, v]) => R(`bsd_4_${y}`, `EBITDA FY ${y}`, 1, "Cr", "At least ₹1 Cr.", v, { parent: "bsd_4" }));
  if (eb.length < 3) rows.push(manual(res, "bsd_4_missing", "Fewer than 3 years of EBITDA found", "Check yourself.", "bsd_4"));
  p.status = all(rows);
  const nw = lastYear(d.net_worth_history, d);
  R("bsd_5", nw[0] ? `Net worth (FY ${nw[0]})` : "Net worth (last FY)", 75, "Cr",
    "At least ₹75 Cr in the immediately preceding financial year.", nw[1]);
  R("bsd_6", "Listing track record", 3, "yrs", "Listed for at least 3 years.", d.listed_years, { source: since(d) });
  R("bsd_7", "Public shareholders", 500, "#", "At least 500 in the latest shareholding pattern.", d.public_shareholders, { source: HOLDERS });
  R("bsd_8", "Promoter holding", 20, "%", "At least 20% at application (promoter group can cover a shortfall). The result covers the 20% only: check yourself that all promoter shares are in demat form. " +
    "Not applicable if there is no identifiable promoter.", d.promoter_holding_pct);
  manual(res, "bsd_9", "SEBI LODR compliance", "No outstanding non-compliance on the date of application.");
  group(res, "bsd_10", "Regulatory and insolvency bars", [
    ["bsd_10a", "No continuing SEBI debarment (company, promoters, group, directors, their companies)"],
    ["bsd_10b", "Company, promoters or directors not wilful defaulter / fraudulent borrower"],
    ["bsd_10c", "Promoters or directors not fugitive economic offenders"],
    ["bsd_10d", "No IBC proceedings pending against the company before NCLT"],
    ["bsd_10e", "Not currently suspended by BSE"]]);
  manual(res, "bsd_11", "Surveillance status", "Not under ESM / ASM / GSM or trade-to-trade when applying; 2-month cooling-off after leaving.");
  group(res, "bsd_12", "Debt defaults, complaints and audit", [
    ["bsd_12a", "No pending defaults on bonds / debt / FD by the company or its promoters"],
    ["bsd_12b", "No SCORES complaint pending for more than 21 days"],
    ["bsd_12c", "No audit qualification in the last FY (or the board justifies it)"]]);
  return res;
}

function group(res, id, title, points) {
  const p = manual(res, id, title, "Every point below must be clear.");
  p.status = all(points.map(([cid, t]) => manual(res, cid, t, "", id)));
  return p;
}

// ── NSE SME to BSE main board (direct listing) ──────────────────────────────

function bseDirect(d) {
  const res = [], R = (...a) => row(res, ...a);
  R("bse_1_paid_up", "Paid-up capital", 10, "Cr", "At least ₹10 Cr.", d.paid_up_capital_cr);

  // Rules 2 and 3 share one alternative: market cap AND liquidity, OR three years of revenue.
  const p2 = manual(res, "bse_2", "Market cap and trading, or revenue",
    "Option A: average 6-month market cap of ₹1,000 Cr and every trading condition. Option B: revenue.");
  const A = { parent: "bse_2", option: "A" }, B = { parent: "bse_2", option: "B" };
  const days = d.liq_total_days;
  const span = d.liq_from ? `${d.liq_traded_days} of ${days} trading days, ${longDate(d.liq_from)} to ${longDate(d.data_until)}.` : "";
  const a = [
    R("bse_2_mktcap", "Average market cap, last 6 months", 1000, "Cr", "Average daily closing price over 6 months × shares.", d.avg_mcap_6m_cr, A),
    R("bse_3a_shares_traded", "Shares traded in 6 months", 5, "%", "At least 5% of listed shares (current share count used).", d.liq_pct_shares, A),
    R("bse_3b_trading_days", "Days the share traded", 80, "%", `Trading on at least 80% of days. ${span}`, d.liq_pct_days, A),
    R("bse_3c_avg_turnover", "Average daily turnover", 10, "L", "Total turnover ÷ total trading days.", d.liq_avg_turnover_lakh, A),
    R("bse_3d_min_turnover", "Minimum daily turnover", 5, "L", "Lowest turnover on any day the share traded.", d.liq_min_turnover_lakh, A),
    R("bse_3e_avg_trades", "Average daily number of trades", 50, "#", "Total trades ÷ total trading days.",
      d.total_trades && days ? d.total_trades / days : null, A),
    R("bse_3f_min_trades", "Minimum daily number of trades", 25, "#", "Lowest number of trades on any day the share traded.", d.min_trades, A),
  ];
  const rev = last3(d.revenue_history);
  const b = rev.map(([y, v]) => R(`bse_2_rev_${y}`, `Revenue from operations FY ${y}`, 100, "Cr",
    "₹100 Cr or more in each of the preceding 3 full financial years.", v, B));
  if (rev.length < 3) b.push(manual(res, "bse_2_rev_missing", "Fewer than 3 years of revenue found",
    "Check revenue for each of the last 3 full years.", "bse_2", "B"));
  p2.a_status = all(a);
  p2.b_status = all(b);
  p2.status = either(p2.a_status, p2.b_status);

  const p4 = manual(res, "bse_4", "Operating profit (EBITDA)", "Average ₹15 Cr over 3 years, with at least ₹10 Cr in each year (restated consolidated).");
  const eb = last3(d.ebitda_history);
  const r4 = [R("bse_4a_ebitda_avg", "3-year average", 15, "Cr", "Average of the last 3 years.",
    eb.length === 3 ? (eb[0][1] + eb[1][1] + eb[2][1]) / 3 : null, { parent: "bse_4" })];
  for (const [y, v] of eb) r4.push(R(`bse_4_ebitda_${y}`, `EBITDA FY ${y}`, 10, "Cr", "At least ₹10 Cr.", v, { parent: "bse_4" }));
  if (eb.length < 3) r4.push(manual(res, "bse_4_missing", "Fewer than 3 years of EBITDA found", "Check yourself.", "bse_4"));
  p4.status = all(r4);
  // Conditional point: shown, but does not hold up the rule.
  manual(res, "bse_4c_name", "If the name changed in the last year: 50% of revenue from the new-name activity",
    "Only applies after a name change within the last one year.", "bse_4");

  const p5 = manual(res, "bse_5", "Net worth", "At least ₹1 Cr in each of the preceding 3 full years.");
  const nw = last3(d.net_worth_history);
  const r5 = nw.map(([y, v]) => R(`bse_5_nw_${y}`, `Net worth FY ${y}`, 1, "Cr", "At least ₹1 Cr.", v, { parent: "bse_5" }));
  if (nw.length < 3) r5.push(manual(res, "bse_5_missing", "Fewer than 3 years found", "Check yourself.", "bse_5"));
  p5.status = all(r5);

  const p6 = manual(res, "bse_6", "Net tangible assets", "At least ₹3 Cr in each of the preceding 3 full years, not more than 50% in monetary assets (above 50% is allowed only if the excess is used or firmly committed to the business).");
  const ta = last3(d.tangible_assets_history), mon = d.monetary_pct_history || {};
  const r6 = ta.map(([y, v]) => R(`bse_6_ta_${y}`, `Net tangible assets FY ${y}`, 3, "Cr", "Net worth minus intangible assets.", v, { parent: "bse_6" }));
  if (ta.length < 3) r6.push(manual(res, "bse_6_missing", "3 years of figures could not be read", "Check yourself.", "bse_6"));
  for (const [y] of ta) {
    const r = R(`bse_6_mon_${y}`, `Monetary assets FY ${y} (cash + investments)`, 50, "%",
      "Not more than 50% of net tangible assets. Above 50% is allowed only if the excess is used or firmly committed to the business.",
      mon[y], { mode: "lte", parent: "bse_6" });
    if (r.status === "FAIL") r.status = "MANUAL"; // the exception can still allow it
    r6.push(r);
  }
  p6.status = all(r6);

  R("bse_7_promoter_hold", "Promoter holding", 20, "%", "At least 20% at application; promoter group can cover a shortfall. Not applicable with " +
    "diversified holdings / no identifiable promoter for a company already listed nationwide.", d.promoter_holding_pct);
  manual(res, "bse_8_lock_in", "Lock-in of promoter shares", "6 months from listing on BSE. Not applicable if already listed on a nationwide exchange and all other criteria are met.");
  group(res, "bse_9", "Regulatory action", [
    ["bse_9a", "No continuing SEBI debarment (company, promoters, group, directors, their companies)"],
    ["bse_9b", "Company, promoters or directors not wilful defaulter / fraudulent borrower"],
    ["bse_9c", "Promoters or directors not fugitive economic offenders"],
    ["bse_9d", "Not admitted by NCLT for winding up or under IBC (CIRP)"],
    ["bse_9e", "Not suspended in last 12 months for LODR non-compliance or any other reason that is not just procedural"]]);
  manual(res, "bse_10", "Promoter shareholding in demat", "100% in demat form.");
  manual(res, "bse_11", "Compliance with SEBI LODR", "3-year track record with no pending non-compliance at application.");
  R("bse_12", "Listing track record", 3, "yrs", "Listed for at least 3 years.", d.listed_years, { source: since(d) });
  R("bse_13", "Public shareholders", 1000, "#", "At least 1,000 as per the latest shareholding pattern.", d.public_shareholders, { source: HOLDERS });
  group(res, "bse_14", "Other parameters", [
    ["bse_14a", "No pending defaults on bonds / debt / FD (company, promoters, group, subsidiaries)"],
    ["bse_14b", "CRA or auditor certificate on use of IPO and later issue proceeds"],
    ["bse_14c", "Not under ESM / ASM / GSM or T-to-T; 2-month cooling-off after leaving"]]);
  manual(res, "bse_15", "SCORES complaints", "No pending investor complaints on SCORES.");
  manual(res, "bse_16", "Business consistency", "Same line of business for 3 years, giving at least 50% of revenue from operations.");
  manual(res, "bse_17", "Audit qualification", "No continuing audit qualification on going concern or with material financial impact.");
  return res;
}

const CHECKS = { "NSE>NSE": nseOwn, "BSE>NSE": nseOther, "BSE>BSE": bseOwn, "NSE>BSE": bseDirect };
// Surveillance: what each circular says. BSE: "not under ESM, ASM, GSM or trade-to-trade for surveillance reasons".
// NSE: 2 months since "trade-to-trade or any other surveillance action, by other exchanges", so its own lists may not count.
const WATCH = {
  nse_15: { clear: "PASS", ask: "NSE's rule speaks of trade-to-trade or surveillance action “by other exchanges”. Ask NSE whether its own lists count." },
  nso_13: { clear: "PASS", t2t: "FAIL", listed: "FAIL" },
  bsd_11: { clear: "PASS", listed: "FAIL", ask: "Only trade-to-trade for surveillance reasons counts. The ASM, GSM and ESM lists on the BSE website show the reason." },
  bse_14c: { clear: "PASS", listed: "FAIL", ask: "Only trade-to-trade for surveillance reasons counts." },
};

// Answers read from official lists and filings (collect/compute.py): they replace "check yourself".
const OFFICIAL = { watch: ["nse_15", "nso_13", "bsd_11", "bse_14c"], ibc: ["nse_10", "nso_9", "bsd_10d", "bse_9d"],
  complaints: ["nse_13", "bsd_12b", "bse_15"], listing_day: ["nse_9"] };

function withOfficial(rows, official) {
  if (!official) return rows;
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  for (const [name, ids] of Object.entries(OFFICIAL)) {
    const a = official[name];
    for (const r of ids.map((id) => by[id]).filter((x) => a && x)) {
      const w = name === "watch" && WATCH[r.id], status = w ? w[a.state] || "MANUAL" : a.status;
      Object.assign(r, { status, shown: a.shown, from: a.from });
      if (w && status === "MANUAL" && ["t2t", "listed"].includes(a.state)) r.ask = w.ask;
      if (r.parent) by[r.parent].status = all(rows.filter((x) => x.parent === r.parent));
    }
  }
  return rows;
}

export const check = (route, data) => withOfficial(CHECKS[route](threeYearWindow(data)), data.official);

// ── Order on the page: rule number and group ────────────────────────────────

export const SECTIONS = {
  "NSE>NSE": [
    ["Money and size", [["nse_1", "1"], ["nse_2", "2"], ["nse_3", "3"], ["nse_4", "4", "Any 2 of 3 years"], ["nse_8", "5"]]],
    ["Listing and shareholding", [["nse_5", "6"], ["nse_6", "7"], ["nse_7", "8"], ["nse_9", "9"]]],
    ["Legal and regulatory", [["nse_10", "10"], ["nse_16", "11"], ["nse_11", "12"], ["nse_12", "13"], ["nse_13", "14"], ["nse_15", "15"], ["nse_14", "16"]]],
  ],
  "BSE>NSE": [
    ["Money and size", [["nso_1", "1"], ["nso_2", "2"], ["nso_3", "3", "All 3 years"], ["nso_4", "4"], ["nso_5", "5"]]],
    ["Listing and shareholding", [["nso_6", "6"], ["nso_7", "7"], ["nso_8", "8"], ["nso_10", "9"]]],
    ["Legal and documents", [["nso_9", "10"], ["nso_11", "11"], ["nso_12", "12"], ["nso_13", "13"], ["nso_14", "14"], ["nso_15", "15"]]],
  ],
  "BSE>BSE": [
    ["Money and size", [["bsd_1", "1"], ["bsd_2", "2"], ["bsd_3", "3"], ["bsd_4", "4", "Every year"], ["bsd_5", "5"]]],
    ["Listing and shareholding", [["bsd_6", "6"], ["bsd_7", "7"], ["bsd_8", "8"]]],
    ["Legal and compliance", [["bsd_9", "9"], ["bsd_10", "10", "All required"], ["bsd_11", "11"], ["bsd_12", "12", "All required"]]],
  ],
  "NSE>BSE": [
    ["Either / or: Option A or Option B is enough", [["bse_2", "2+3", "Either / or"]]],
    ["Money and size", [["bse_1_paid_up", "1"], ["bse_4", "4", "All required"], ["bse_5", "5", "Every year"], ["bse_6", "6", "Every year"]]],
    ["Listing and shareholding", [["bse_7_promoter_hold", "7"], ["bse_8_lock_in", "8"], ["bse_10", "10"], ["bse_12", "12"], ["bse_13", "13"]]],
    ["Legal and compliance", [["bse_9", "9", "All required"], ["bse_11", "11"], ["bse_14", "14", "All required"], ["bse_15", "15"], ["bse_16", "16"], ["bse_17", "17"]]],
  ],
};

/** {kind, failed, open, passed, total}: the overall answer for one route. */
export function verdict(route, results) {
  const by = Object.fromEntries(results.map((r) => [r.id, r]));
  const items = SECTIONS[route].flatMap(([, list]) => list).map(([id, no]) => ({ no, ...by[id] }));
  const pick = (s) => items.filter((r) => r.status === s);
  const failed = pick("FAIL"), open = pick("MANUAL"), passed = pick("PASS");
  return { kind: failed.length ? "FAIL" : open.length ? "MANUAL" : "PASS", failed, open, passed, total: items.length };
}

// ── Plain-words meaning of each rule (first match wins) ─────────────────────

const EXPLAIN = [
  [/vs listing day/i, "Promoters must still own at least half of the shares they had on the day the company was first listed."],
  [/net tangible|monetary/i, "Real assets you can value (not goodwill or software rights), after taking away what the company owes. ‘Monetary assets’ means cash and investments."],
  [/net worth/i, "The owners' money in the company: share capital plus saved profits."],
  [/profit after tax/i, "The final profit left after all costs, interest and tax."],
  [/operating profit|ebitda/i, "Profit from the main business, before interest, tax and wear on assets."],
  [/market cap/i, "Share price × number of shares: what the market says the whole company is worth. The rule uses an average over some months, not one day's price."],
  [/liquidity|trade[sd]?\b|turnover/i, "How actively the share is bought and sold: number of deals and money traded each day."],
  [/revenue/i, "Money earned from selling the company's goods or services. Other income (such as interest) is not counted."],
  [/due diligence/i, "A report by an independent auditor, rating agency or valuer who has checked the company."],
  [/business consistency/i, "The company has stayed in the same main business, and that business gives at least half of its revenue."],
  [/debt defaults|payment default/i, "The company has not missed paying back lenders, bond holders or fixed deposit holders."],
  [/public shareholders/i, "Number of investors other than the promoters."],
  [/demat/i, "Shares held electronically, not as paper certificates."],
  [/lock-in/i, "Promoters cannot sell these shares for a fixed time."],
  [/promoter/i, "Promoters are the founders or main owners. This is the share of the company they hold."],
  [/listing period|listing track|track record|listed on sme/i, "How long the company has already been listed or running."],
  [/paid-up|share capital/i, "The money shareholders actually paid for the shares, counted at face value."],
  [/ibc|nclt|insolvency/i, "No court case for insolvency (unable to pay debts) or closing down the company."],
  [/debarment/i, "SEBI has not banned these people or the company from the securities market."],
  [/disqualification/i, "No director has been banned from being a director."],
  [/scores|complaint|grievance/i, "SCORES is SEBI's website for investor complaints. Complaints should be solved."],
  [/surveillance/i, "Exchanges watch some shares closely (ASM, GSM, trade-to-trade). The company must be out of that list."],
  [/lodr/i, "LODR is SEBI's rule book for listed companies: reports and disclosures filed on time."],
  [/litigation/i, "Important court cases and disputes were told to the exchanges."],
  [/change in control/i, "Whether the owners in charge changed, and how money raised from the public was used."],
  [/audit/i, "The auditor has not raised a serious doubt about the accounts."],
  [/regulatory/i, "No ban, suspension or serious action by SEBI or a stock exchange."],
  [/other parameters/i, "Remaining checks: loan defaults, use of IPO money and surveillance status."],
];
export const explain = (title) => (EXPLAIN.find(([p]) => p.test(title)) || [])[1] || "";

// ── Only the rules that differ between the routes ───────────────────────────

export const DIFFERENCES = [
  ["Market cap", { "NSE>NSE": ["₹100 Cr or more (3 months). Compulsory.", "nse_2"], "BSE>NSE": ["₹25 Cr or more (3 months). Compulsory.", "nso_2"],
    "NSE>BSE": ["Option A: ₹1,000 Cr (6 months), together with the trading rules.", "bse_2_mktcap"], "BSE>BSE": ["₹100 Cr or more (3 months). Compulsory.", "bsd_2"] }],
  ["Revenue", { "NSE>NSE": ["More than ₹100 Cr in the last year. Compulsory.", "nse_3"],
    "NSE>BSE": ["Option B: ₹100 Cr or more in each of 3 years. Replaces all of option A.", "option_b"], "BSE>BSE": ["₹100 Cr or more in the last year. Compulsory.", "bsd_3"] }],
  ["Daily trades and liquidity", { "NSE>BSE": ["Option A, together with market cap: 5% of shares traded in 6 months, traded on 80% of days, turnover ₹10 lakh average and ₹5 lakh minimum, 50 trades average and 25 minimum.", "trading"] }],
  ["Operating profit (EBITDA)", { "NSE>NSE": ["Positive in any 2 of 3 years.", "nse_4"], "BSE>NSE": ["Positive in all 3 years.", "nso_3"],
    "NSE>BSE": ["3-year average ₹15 Cr, at least ₹10 Cr every year.", "bse_4"], "BSE>BSE": ["At least ₹1 Cr in each of 3 years.", "bsd_4"] }],
  ["Profit after tax", { "BSE>NSE": ["Positive in the last year.", "nso_4"] }],
  ["Net worth", { "NSE>NSE": ["₹75 Cr or more.", "nse_8"], "BSE>NSE": ["₹75 Cr or more.", "nso_5"],
    "NSE>BSE": ["₹1 Cr or more in each of 3 years.", "bse_5"], "BSE>BSE": ["₹75 Cr or more.", "bsd_5"] }],
  ["Net tangible assets", { "NSE>BSE": ["₹3 Cr or more in each of 3 years, not over half in cash and investments.", "bse_6"] }],
  ["Public shareholders", { "NSE>NSE": ["500 or more.", "nse_6"], "BSE>NSE": ["1,000 or more.", "nso_7"], "NSE>BSE": ["1,000 or more.", "bse_13"], "BSE>BSE": ["500 or more.", "bsd_7"] }],
  ["Promoter holding vs listing day", { "NSE>NSE": ["Still hold 50% of listing-day shares.", "nse_9"] }],
  ["Due diligence certificate", { "BSE>NSE": ["Needed, not older than 3 months.", "nso_11"] }],
  ["Business consistency", { "NSE>BSE": ["Same business for 3 years.", "bse_16"] }],
];

/** Status of one cell of the comparison: PASS, FAIL, MANUAL or SKIP (the other option already passes). */
export function differenceStatus(id, results) {
  const by = Object.fromEntries(results.map((r) => [r.id, r]));
  const choice = by.bse_2 || {};
  let status;
  if (id === "option_b") status = choice.b_status;
  else if (id === "trading") status = all(results.filter((r) => /^bse_3[a-f]_/.test(r.id)));
  else status = by[id]?.status;
  if (status !== "PASS" && ["bse_2_mktcap", "trading"].includes(id) && choice.b_status === "PASS") return "SKIP";
  if (status !== "PASS" && id === "option_b" && choice.a_status === "PASS") return "SKIP";
  return status || "MANUAL";
}
