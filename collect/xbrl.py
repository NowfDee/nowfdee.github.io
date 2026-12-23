"""Read the figures out of the XBRL files companies file with NSE. Amounts are in rupees."""
import re
from datetime import date

_CONTEXT = re.compile(r'<(?:\w+:)?context\s+id="([^"]+)"[^>]*>(.*?)</(?:\w+:)?context>', re.S)
_DATE = re.compile(r"<(?:\w+:)?(startDate|endDate|instant)>\s*([\d-]{10})")
_FACT = re.compile(r'<[\w.-]+:(\w+)\s([^>]*?)>([^<]*)</')
_REF = re.compile(r'contextRef="([^"]+)"')

# our name -> tags that can carry it, in order of preference
YEAR_TAGS = {
    "revenue": ["RevenueFromOperations"],
    "other_income": ["OtherIncome"],
    "finance": ["FinanceCosts"],
    "depreciation": ["DepreciationAndAmortisationExpense", "DepreciationDepletionAndAmortisationExpense",
                     "DepreciationAmortisationAndImpairment"],
    "expenses": ["Expenses"],
    "pbt": ["ProfitBeforeExceptionalAndExtraordinaryItemsAndTax", "ProfitBeforeExceptionalItemsAndTax",
            "ProfitLossBeforeExceptionalAndExtraordinaryItemsAndTax", "ProfitBeforeTax"],
    # whole group, before the part that belongs to outside owners of subsidiaries
    "pat": ["ProfitLossForPeriodBeforeMinorityInterest", "ProfitLossForThePeriod", "ProfitLossForPeriod",
            "ProfitLossForPeriodFromContinuingOperations", "ProfitLossForThePeriodFromContinuingOperations"],
    "pat_owners": ["ProfitOrLossAttributableToOwnersOfParent", "ProfitLossForThePeriod", "ProfitLossForPeriod"],
    "paid_up": ["PaidUpValueOfEquityShareCapital"],
    "reserves_note": ["ReserveExcludingRevaluationReserves"],
    "tci": ["ComprehensiveIncomeForThePeriodAttributableToOwnersOfParent", "ComprehensiveIncomeForThePeriod"],
    "issued": ["ProceedsFromIssuingShares", "ProceedsFromIssuingSharesClassifiedAsFinancingActivities"],  # new share money, from the cash flow statement
    "dividend": ["DividendsPaidClassifiedAsFinancingActivities"],
}
DAY_TAGS = {
    "share_capital": ["EquityShareCapital", "ShareCapital"],
    "reserves": ["ReservesAndSurplus", "OtherEquity"],
    "intangible": ["IntangibleAssets", "OtherIntangibleAssets"],
    "goodwill": ["Goodwill"],
    "intangible_wip": ["IntangibleAssetsUnderDevelopmentOrWorkInProgress", "IntangibleAssetsUnderDevelopment"],
    "cash": ["CashAndCashEquivalents"],
    "bank": ["BankBalanceOtherThanCashAndCashEquivalents"],
    "inv_long": ["NoncurrentInvestments"],
    "inv_short": ["CurrentInvestments"],
    "assets": ["Assets"],
}


def _number(text):
    try:
        v = float(text.strip().replace(",", ""))
        return v if abs(v) < 1e15 else None  # also refuses "NaN" and "Infinity", which would break every page
    except ValueError:
        return None


def read(text):
    """({context id: (start or None, end)} without breakdown contexts, {(tag, context id): text})."""
    contexts = {}
    for cid, body in _CONTEXT.findall(text):
        if "explicitMember" in body or "typedMember" in body:
            continue
        d = dict(_DATE.findall(body))
        if "instant" in d:
            contexts[cid] = (None, d["instant"])
        elif "startDate" in d and "endDate" in d:
            contexts[cid] = (d["startDate"], d["endDate"])
    facts = {}
    for tag, attrs, value in _FACT.findall(text):
        ref = _REF.search(attrs)
        if ref and value.strip():
            facts.setdefault((tag, ref.group(1)), value.strip())
    return contexts, facts


def _stated_year(facts):
    """Files from before 2025 leave out the date blocks and state the period as ordinary facts instead."""
    if facts.get(("ReportingQuarter", "OneD"), "").lower() != "yearly":
        return None
    for kind, who in (("ReportingPeriod", "FourD"), ("FinancialYear", "OneD")):
        try:
            start, end = (date.fromisoformat(facts[(f"DateOf{x}Of{kind}", who)]) for x in ("Start", "End"))
        except (KeyError, ValueError):
            continue
        if 350 <= (end - start).days <= 380 and any(_number(facts.get((t, "FourD"), "")) is not None
                                                    for t in YEAR_TAGS["pbt"]):
            return "FourD", end.isoformat()
    return None


def annual(text):
    """Figures for the full financial year in a results file, or None if it holds no full year."""
    contexts, facts = read(text)
    full = None
    for cid, (start, end) in contexts.items():
        if start and 350 <= (date.fromisoformat(end) - date.fromisoformat(start)).days <= 380:
            if any(_number(facts.get((t, cid), "")) is not None for t in YEAR_TAGS["pbt"]):
                full = (cid, end)
                break
    full = full or _stated_year(facts)
    if not full:
        return None
    cid, end = full
    if not any(_number(facts.get((t, cid), "")) for t in ("RevenueFromOperations", "OtherIncome", "Expenses", *YEAR_TAGS["pbt"])):
        return None  # an empty form: every amount is zero
    out = {"end": end}
    for name, tags in YEAR_TAGS.items():
        for tag in tags:
            v = _number(facts.get((tag, cid), ""))
            if v is not None:
                out[name] = v
                break
    # Some files repeat the profit on several lines, one of them empty or in another unit.
    # The right one equals profit before tax, minus tax, plus the result of a business given up.
    def at(tag):
        return _number(facts.get((tag, cid), ""))

    lines = [v for t in YEAR_TAGS["pat"] if (v := at(t))]
    before, tax = at("ProfitBeforeTax"), at("TaxExpense")
    if lines:
        aim = None
        if before is not None and tax is not None:
            aim = before - tax + (at("ProfitLossFromDiscontinuingOperationAfterTax") or 0)
        out["pat"] = min(lines, key=lambda v: abs(v - aim)) if aim else lines[0]
        outside = at("ProfitOrLossAttributableToNonControllingInterests")
        if outside is not None and abs(outside) < abs(out["pat"]):  # Ind AS: often left at zero or mistyped
            if abs(out["pat"] - outside - out.get("pat_owners", 0)) > 0.02 * abs(out["pat"]):
                out["pat_owners"] = out["pat"] - outside
        elif abs(out.get("pat_owners", 0)) < abs(out["pat"]) / 1000:
            out["pat_owners"] = out["pat"]
    whole = at("ComprehensiveIncomeForThePeriod")
    if whole and lines and abs(out.get("tci", 0) - whole) > 0.02 * abs(whole):
        outside = at("ComprehensiveIncomeForThePeriodAttributableToOwnersOfParentNonControllingInterests") or \
            at("ProfitOrLossAttributableToNonControllingInterests") or 0
        if abs(whole - outside - out.get("tci", 0)) > 0.02 * abs(whole):
            out["tci"] = whole - outside
    # The same sales and profit for the year and for its last half or quarter: one of the columns was copied.
    for part in {c for c, (s, e) in contexts.items() if s and e == end and c != cid} | ({"OneD"} - {cid}):
        if out.get("revenue") and all(_number(facts.get((t, part), "")) == _number(facts.get((t, cid), "x"))
                                      for t in ("RevenueFromOperations", "ProfitBeforeTax", "Expenses")):
            out["repeat"] = True
    for name, tags in DAY_TAGS.items():
        for tag in tags:
            found = [_number(facts[(tag, c)]) for c, (s, e) in contexts.items()
                     if s is None and e == end and (tag, c) in facts]
            found = [v for v in found if v is not None]
            if found:
                out[name] = found[0]
                break
    face = _number(facts.get(("FaceValueOfEquityShareCapital", cid), ""))
    if face:
        out["face"] = face
    return out


def holding(text):
    """Total shares, public shareholders and promoter share from a shareholding pattern file."""
    _, facts = read(text)

    def pick(tag, who):
        for (t, c), v in facts.items():
            if t == tag and re.fullmatch(who + r"(_ContextI|I|_I)?", c):
                return _number(v)
        return None

    total = pick("NumberOfShares", "ShareholdingPattern") or pick("NumberOfFullyPaidUpEquityShares",
                                                                  "ShareholdingPattern")
    promoter = "ShareholdingOfPromoterAndPromoterGroup"
    p_shares = pick("NumberOfShares", promoter)
    out = {
        "shares": total,
        "holders": pick("NumberOfShareholders", "ShareholdingPattern"),
        "public_holders": pick("NumberOfShareholders", "PublicShareholding"),
        "promoter_shares": p_shares,
        "promoter_pct": pick("ShareholdingAsAPercentageOfTotalNumberOfShares", promoter),
    }
    if out["promoter_pct"] is not None and out["promoter_pct"] <= 1:
        out["promoter_pct"] = round(out["promoter_pct"] * 100, 4)
    return {k: v for k, v in out.items() if v is not None}


def open_complaints(text):
    """Investor complaints not yet settled at the end of the quarter, or None."""
    _, facts = read(text)
    n = _number(facts.get(("NoOfInvestorComplaints", "MainI"), ""))
    return int(n) if n is not None and n >= 0 else None
