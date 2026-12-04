#!/usr/bin/env python3
"""Attach reviewed annual base schedules and regenerate their Guided rationale pairs.

The paired rationale input condenses Studio parameterRationale for renewed cases
and package prose for incremental cases. Each ticker's pairs follow RATIONALE_KEYS below.
Run after the scalar Guided case builders so their current snapshot IDs can be
matched without replacing the underlying scalar cases.
"""

import json
import math
import re
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
RENEWED = DIST / "data/renewed-research-2026-10-17/cases.json"
PRESETS = DIST / "data/studio-research-presets-2026-10-17-v1.json"
LIBRARY = DIST / "data/company-base-cases.json"
LOCALE = DIST / "locales/guided-case-pairs.js"
RATIONALE = ROOT / "scripts/guided-annual-rationale.json"
RATIONALE_KEYS = ("growth", "targetMargin", "tax", "salesCapital", "wacc", "terminal")
MAX_SET_YEARS = 15


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def annual_sources():
    renewed = read(RENEWED)
    presets = {p["ticker"]: p for p in read(PRESETS)["presets"]}
    for case in renewed["companies"]:
        preset = presets[case["ticker"]]
        if (preset["annualCase"]["scenario"] != case["scenario"]
                or not preset["parameterRationale"]):
            raise ValueError(f"{case['ticker']}: no matching Studio rationale")
        yield case, renewed["researchAsOf"]

    source_rows = (DIST / "annual-company-library.js").read_text(encoding="utf-8")
    packages = re.findall(r"^  \['([A-Z]+)', '\./(data/[^']+\.json)',", source_rows, re.M)
    if not packages:
        raise ValueError("No reviewed annual source packages found")
    for ticker, relative in packages:
        bundle = read(DIST / relative)
        record, = bundle["companies"]
        identity, case = record["identity"], record["annualCase"]
        if (bundle["schemaVersion"] != 1 or identity["packageVersion"] != bundle["version"]
                or identity["ticker"] != ticker or case["ticker"] != ticker or not record["prose"]):
            raise ValueError(f"{ticker}: invalid annual package identity or prose")
        yield case, identity["informationAsOf"]


def operating_basis(case, company):
    anchor = case["anchor"]
    kind = anchor["kind"].lower()
    period_end = anchor.get("periodEnd") or anchor.get("fiscalEnd")
    first_start = anchor.get("firstModeledPeriodStart")
    if period_end is None and first_start and "forecast" in kind:
        period_end = (date.fromisoformat(first_start) - timedelta(days=1)).isoformat()
    reported = "reported" in kind or kind.startswith("source_derived")
    mode = "ttm" if "ttm" in kind or "rolling" in anchor.get("classification", "").lower() else "annual-reference"
    explicit = re.search(r"reportedSnapshots\[id=([^\]]+)\]", anchor.get("provenance", {}).get("field", ""))
    matches = []
    if reported:
        for snapshot in company["snapshots"]:
            revenue = snapshot.get("facts", {}).get("revenue", snapshot.get("revenue"))
            if (snapshot.get("snapshotMode") == mode
                    and (snapshot.get("currency") or company["currency"]) == case["currency"]
                    and (period_end is None or snapshot["periodEnd"] == period_end)
                    and (not explicit or explicit[1] == snapshot["id"])
                    and isinstance(revenue, (float, int))
                    and abs(revenue - anchor["revenue"]) <= max(.001, anchor["revenue"] * 1e-7)):
                matches.append(snapshot)
    if len(matches) > 1:
        raise ValueError(f"{case['ticker']}: ambiguous annual operating baseline")
    if matches:
        snapshot = matches[0]
        return snapshot["id"], snapshot["periodEnd"], mode
    origin = case["valuationTiming"]["discountOrigin"]
    return f"{case['ticker']}-ANNUAL-RESEARCH-{period_end or origin}", period_end, "research-anchor"


def convert(case, as_of, company, reasons, pairs):
    source_rows = case["annual"]
    if len(source_rows) != case["forecastHorizonYears"] or any(
        row["year"] != year for year, row in enumerate(source_rows, 1)
    ):
        raise ValueError(f"{case['ticker']}: incomplete annual forecast")
    partial = bool(re.match(r"^(?:H[12]|[1-9]M)\s", source_rows[0]["period"], re.I))
    rows = source_rows[1:] if partial else source_rows
    count = len(rows)
    if not 3 <= count <= 30:
        raise ValueError(f"{case['ticker']}: unsupported annual forecast length")
    anchor, terminal = case["anchor"], case["terminal"]
    snapshot_id, period_end, mode = operating_basis(case, company)
    selected = rows[:MAX_SET_YEARS]
    revenues = [anchor["revenue"], *(row["revenue"] for row in selected)]
    growth = [end / start - 1 for start, end in zip(revenues, revenues[1:])]
    investments = [row["reinvestment"] for row in selected]
    ratios = [(b - a) / amount for a, b, amount in zip(revenues, revenues[1:], investments)
              if amount > 0 and b > a]
    capital_ratio = ratios[-1] if ratios else terminal["ROIC"] / (
        terminal["operatingMargin"] * (1 - terminal["taxRate"]) * (1 + terminal["growth"])
    )
    wacc = selected[0]["wacc"]
    fade_year = max(count, len(selected) + 1)

    rationale = {}
    for key, pair in zip(RATIONALE_KEYS, reasons, strict=True):
        english, chinese = pair
        if key == "wacc":
            english = f"Guided uses the first full year's WACC of {wacc*100:.8g}% throughout. {english}"
            chinese = f"引导式估值全程采用首个完整预测年度的资本成本 {wacc*100:.8g}%。{chinese}"
        if key == "terminal":
            rationale.update(terminalGrowth=english, terminalROIC=english)
        else:
            rationale[key] = english
        add_pair(pairs, english, chinese)

    english = f"The selected annual base case has {count} full forecast years."
    chinese = f"选定的年度基准情景包含 {count} 个完整预测年度。"
    if count > MAX_SET_YEARS:
        english += " Guided sets the first 15 years explicitly and fades to mature assumptions after year 15."
        chinese += " 引导式估值逐年设定前 15 年，随后向稳态假设过渡。"
    elif partial:
        english += " The opening partial year is excluded, and year-one growth is measured from the operating anchor."
        chinese += " 不计入开头的不足一年期间，首年增长率以经营基期为基准。"
    rationale["years"] = english
    add_pair(pairs, english, chinese)

    a = {"years": count, "growth": growth[0], "targetMargin": terminal["operatingMargin"],
         "tax": terminal["taxRate"], "salesCapital": capital_ratio, "wacc": wacc,
         "terminalGrowth": terminal["growth"], "terminalROIC": terminal["ROIC"]}
    margin = [row["operatingMargin"] for row in selected]
    tax = [row["taxRate"] for row in selected]
    if not all(math.isfinite(x) for x in [*growth, *margin, *tax, *investments, *a.values()]):
        raise ValueError(f"{case['ticker']}: nonfinite guided annual inputs")
    return {
        "snapshotId": snapshot_id, "asOf": as_of,
        "basis": {"periodEnd": period_end, "mode": mode, "label": anchor["period"],
                  "currency": case["currency"], "revenue": anchor["revenue"]},
        "assumptions": a,
        "operatingProfile": {"schemaVersion": 1, "id": "flexible-growth-v1", "mode": "annual",
                             "explicitYears": len(selected), "subsequentGrowth": growth[1:]},
        "marginPath": {"enabled": True, "version": "yearly-margin-path-v1",
                       "nearTermMargins": margin, "terminalYear": fade_year},
        "taxPath": {"enabled": True, "yearlyTaxRates": tax, "terminalYear": fade_year},
        "capitalPath": {"enabled": True, "mode": "direct", "yearlyReinvestment": investments,
                        "terminalYear": fade_year},
        "rationale": rationale,
    }


def add_pair(pairs, english, chinese):
    if pairs.setdefault(english, chinese) != chinese:
        raise ValueError(f"Conflicting Simplified Chinese translation: {english}")


def main():
    library = read(LIBRARY)
    universe = {c["ticker"]: c for c in read(DIST / "data/current-universe.json")["companies"]}
    reasons = read(RATIONALE)
    prefix, separator, content = LOCALE.read_text(encoding="utf-8").partition("export default ")
    if not separator or not content.rstrip().endswith(";"):
        raise ValueError("Expected a default-exported translation array")
    existing_pairs = json.loads(content.rstrip()[:-1])
    pairs = dict(existing_pairs)
    if len(pairs) != len(existing_pairs):
        raise ValueError("Duplicate existing Guided translation keys")
    slots = []
    seen = set()
    for case, as_of in annual_sources():
        ticker = case["ticker"]
        if ticker in seen or as_of > library["asOf"]:
            raise ValueError(f"{ticker}: duplicate case or information date after Guided library")
        seen.add(ticker)
        entry = library["companies"].get(ticker)
        if entry is None or ticker not in universe:
            print(f"{ticker}: skipped (no Guided company)")
            continue
        detail = convert(case, as_of, universe[ticker], reasons[ticker], pairs)
        by_snapshot = entry.get("bySnapshot", {})
        slots.extend((target, None) for target in [entry, *by_snapshot.values()])
        snapshot_id = detail["snapshotId"]
        target = by_snapshot.get(snapshot_id, entry)
        slots.append((target, detail))
        status = "matched" if target["snapshotId"] == snapshot_id else "retained off-baseline"
        print(f"{ticker}: {status} ({snapshot_id}, {detail['assumptions']['years']} years)")

    if set(reasons) - seen:
        raise ValueError(f"No annual source for rationale: {sorted(set(reasons) - seen)}")
    for target, detail in slots:
        target.pop("annualDetail", None)
        if detail is not None:
            target["annualDetail"] = detail
    LIBRARY.write_text(json.dumps(library, ensure_ascii=False, allow_nan=False, indent=2) + "\n", encoding="utf-8")
    LOCALE.write_text(prefix + separator + json.dumps(sorted(pairs.items()), ensure_ascii=False, indent=1) + ";\n",
                      encoding="utf-8")


if __name__ == "__main__":
    main()
