#!/usr/bin/env python3
"""Validate and apply the Guided research refresh JSON files."""

import argparse
from datetime import datetime
import json
import math
import os
from pathlib import Path
import re
import stat
import sys
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
INPUTS = ROOT / "scripts/guided-research-refresh"
LIBRARY = ROOT / "dist/data/company-base-cases.json"
UNIVERSE = ROOT / "dist/data/current-universe.json"
TRANSLATIONS = ROOT / "dist/locales/guided-case-pairs.js"
BUILDER = "guided-refresh-2026-12-03"
CASE_METADATA = ("name", "currency", "classification", "bridgePolicy",
                 "modelLimits", "modelSuitability")
ASSUMPTIONS = ("growth", "targetMargin", "tax", "salesCapital", "wacc",
               "terminalGrowth", "terminalROIC", "otherAssets", "otherClaims", "years")
NORMALIZATION_DEFAULTS = {
    "normalizationDelta": 0, "adjustmentReason": "", "adjustmentSource": "",
}
DATE_PATTERN = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}(?:T[0-9]{2}:[0-9]{2}"
    r"(?::[0-9]{2}(?:\.[0-9]+)?)?Z)?"
)


def nonblank(value):
    return isinstance(value, str) and bool(value.strip())


def finite(value):
    # Number.isFinite in the app excludes booleans and uses the double range.
    return type(value) in (int, float) and abs(value) <= sys.float_info.max


def valid_date(value):
    if not isinstance(value, str) or not DATE_PATTERN.fullmatch(value):
        return False
    try:
        datetime.fromisoformat(value[:-1] if value.endswith("Z") else value)
    except ValueError:
        return False
    return True


def https_url(value):
    if not isinstance(value, str) or not value.startswith("https://"):
        return False
    try:
        return bool(urlsplit(value).hostname) and not any(c.isspace() for c in value)
    except ValueError:
        return False


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key {key!r}")
        result[key] = value
    return result


def finite_float(text):
    value = float(text)
    if not math.isfinite(value):
        raise ValueError(f"non-finite JSON number {text}")
    return value


def read_json(text):
    return json.loads(text, object_pairs_hook=unique_object,
                      parse_float=finite_float, parse_constant=finite_float)


def same_json(left, right):
    """Use JSON equality, with JavaScript-style equality for numbers."""
    if type(left) is bool or type(right) is bool:
        return left is right
    if isinstance(left, dict) and isinstance(right, dict):
        return left.keys() == right.keys() and all(
            same_json(value, right[key]) for key, value in left.items()
        )
    if isinstance(left, list) and isinstance(right, list):
        return len(left) == len(right) and all(map(same_json, left, right))
    return left == right


def validate_assumptions(assumptions, error):
    if not isinstance(assumptions, dict):
        error("assumptions must be an object")
        return
    for key in ASSUMPTIONS:
        if not finite(assumptions.get(key)):
            error(f"assumptions.{key} must be a finite number")

    bounds = {
        "growth": (-0.5, 1), "targetMargin": (0, 1), "tax": (0, 0.6),
        "terminalGrowth": (0, 0.05), "years": (10, 10),
        "otherAssets": (0, math.inf), "otherClaims": (0, math.inf),
        "wacc": (-math.inf, 1),
    }
    for key, (minimum, maximum) in bounds.items():
        value = assumptions.get(key)
        if finite(value) and not minimum <= value <= maximum:
            if minimum == maximum:
                requirement = f"equal {minimum}"
            elif math.isinf(maximum):
                requirement = f"be at least {minimum}"
            elif math.isinf(minimum):
                requirement = f"be at most {maximum}"
            else:
                requirement = f"be between {minimum} and {maximum}, inclusive"
            error(f"assumptions.{key} must {requirement}")

    sales_capital = assumptions.get("salesCapital")
    if finite(sales_capital) and sales_capital <= 0:
        error("assumptions.salesCapital must be greater than 0")
    terminal_growth = assumptions.get("terminalGrowth")
    for key in ("wacc", "terminalROIC"):
        value = assumptions.get(key)
        if finite(value) and finite(terminal_growth) and value <= terminal_growth:
            error(f"assumptions.{key} must be greater than terminalGrowth")


def effective_normalization(normalization):
    result = dict(normalization or {})
    for key, default in NORMALIZATION_DEFAULTS.items():
        if result.get(key) is None:
            result[key] = default
    return result


def validate_normalization(normalization, error):
    if not isinstance(normalization, dict):
        error("normalization must be an object")
        return
    effective = effective_normalization(normalization)
    delta = effective["normalizationDelta"]
    reason = effective["adjustmentReason"]
    source = effective["adjustmentSource"]
    if not finite(delta):
        error("normalization.normalizationDelta must be a finite number")
    if not isinstance(reason, str) or (finite(delta) and delta != 0 and not nonblank(reason)):
        error("normalization.adjustmentReason must be a string and explain any nonzero adjustment")
    if (source != "" or (finite(delta) and delta != 0)) and not https_url(source):
        error("normalization.adjustmentSource must be an HTTPS URL when supplied or required")


def validate_source(source, as_of, label, error):
    if not isinstance(source, dict):
        error(f"{label} must be a source object")
        return
    if not nonblank(source.get("title")):
        error(f"{label}.title must be a non-empty string")
    if not https_url(source.get("url")):
        error(f"{label}.url must be an HTTPS URL")
    published = source.get("publishedAt")
    if not valid_date(published):
        error(f"{label}.publishedAt must be a valid date")
    elif valid_date(as_of) and published[:10] > as_of[:10]:
        error(f"{label}.publishedAt {published} is after asOf {as_of}")


def collect_sources(inputs, existing, report):
    sources = existing.copy()
    declarations = {}
    for path, data in inputs:
        new = data.get("newSources", {})
        if not isinstance(new, dict):
            report(path, "newSources must be an object")
            continue
        for source_id, source in new.items():
            label = f"newSources[{source_id!r}]"
            if not nonblank(source_id):
                report(path, "newSources contains an empty source ID")
            validate_source(source, data.get("asOf"), label,
                            lambda message: report(path, message))
            declarations.setdefault(source_id, []).append((path, source))
            sources.setdefault(source_id, source)

    for source_id, records in declarations.items():
        for path, source in records:
            label = f"newSources[{source_id!r}]"
            if source_id in existing and not same_json(existing[source_id], source):
                report(path, f"{label} conflicts with the library")
            conflicting = [other.name for other, value in records if not same_json(value, source)]
            if conflicting:
                report(path, f"{label} conflicts with {', '.join(conflicting)}")
    return sources


def validate_source_ids(ids, sources, as_of, label, error):
    if not isinstance(ids, list) or not ids:
        error(f"{label} must be a non-empty array")
        return
    for index, source_id in enumerate(ids):
        if not nonblank(source_id):
            error(f"{label}[{index}] must be a non-empty source ID")
        elif source_id not in sources:
            error(f"{label} references unknown source {source_id!r}")
        else:
            validate_source(sources[source_id], as_of, f"{label} source {source_id!r}", error)


def prose_pairs(data, error):
    pairs = []
    for field in ("summary", "summaryZh"):
        if not nonblank(data.get(field)):
            error(f"{field} must be a non-empty string")
    if nonblank(data.get("summary")) and nonblank(data.get("summaryZh")):
        pairs.append(("summary", data["summary"], data["summaryZh"]))

    english, chinese = data.get("rationale"), data.get("rationaleZh")
    for field, value in (("rationale", english), ("rationaleZh", chinese)):
        if not isinstance(value, dict):
            error(f"{field} must be an object")
    english = english if isinstance(english, dict) else {}
    chinese = chinese if isinstance(chinese, dict) else {}
    for key in sorted(set(ASSUMPTIONS) | english.keys() | chinese.keys()):
        en, zh = english.get(key), chinese.get(key)
        if not nonblank(en):
            error(f"rationale.{key} must be a non-empty string")
        if not nonblank(zh):
            error(f"rationaleZh.{key} must be a non-empty string")
        if nonblank(en) and nonblank(zh):
            pairs.append((f"rationale.{key}", en, zh))
    return pairs


def matching_case(entry, snapshot_id):
    nested = entry.get("bySnapshot", {}).get(snapshot_id)
    if isinstance(nested, dict):
        return nested if nested.get("snapshotId") == snapshot_id else None
    return entry if entry.get("snapshotId") == snapshot_id else None


def latest_case(entry, snapshots):
    def rank(case):
        snapshot_id = case["snapshotId"]
        period_end = snapshots.get(snapshot_id, {}).get("periodEnd")
        if not valid_date(period_end):
            period_end = snapshot_id[-10:]
        return period_end[:10], case["asOf"]

    # For otherwise identical dates, use the same precedence as the app.
    candidates = [*entry.get("bySnapshot", {}).values(), entry]
    return max(candidates, key=rank)


def validate_input(path, data, library, universe, sources, error):
    ticker = data.get("ticker")
    if ticker != path.stem:
        error(f"ticker must match the filename ({path.stem})")
    mode = data.get("mode")
    if mode not in ("refresh", "reasons-only"):
        error("mode must be 'refresh' or 'reasons-only'")
    as_of, snapshot_id = data.get("asOf"), data.get("snapshotId")
    if not valid_date(as_of):
        error("asOf must be a valid date")
    if not nonblank(snapshot_id):
        error("snapshotId must be a non-empty string")
    validate_assumptions(data.get("assumptions"), error)
    validate_normalization(data.get("normalization"), error)
    validate_source_ids(data.get("sourceIds"), sources, as_of, "sourceIds", error)
    pairs = prose_pairs(data, error)

    entry = library["companies"].get(path.stem)
    company = universe.get(path.stem)
    if not entry:
        error("ticker has no existing library case")
    if not company:
        error("ticker has no company in the current universe")
    snapshots = {snapshot["id"]: snapshot for snapshot in (company or {}).get("snapshots", [])}
    snapshot = snapshots.get(snapshot_id) if isinstance(snapshot_id, str) else None
    if company and nonblank(snapshot_id):
        if snapshot_id != company.get("currentSnapshotId"):
            error(f"snapshotId must match currentSnapshotId ({company.get('currentSnapshotId')})")
        if not snapshot:
            error(f"snapshotId {snapshot_id!r} was not found in the current universe")
        elif company.get("researchImported") is True or snapshot.get("researchImported") is True:
            error(f"snapshotId {snapshot_id!r} is unavailable for Guided research")
    snapshot = snapshot or {}
    available = (snapshot.get("availableFrom") or snapshot.get("acceptedAt")
                 or snapshot.get("filedAt") or snapshot.get("filingDate"))
    if available and (not valid_date(available) or
                      (valid_date(as_of) and available[:10] > as_of[:10])):
        error(f"snapshot availability {available!r} must be valid and on or before asOf")

    match = matching_case(entry, snapshot_id) if entry and nonblank(snapshot_id) else None
    if mode == "reasons-only":
        if match is None:
            error(f"no matching existing case for snapshotId {snapshot_id!r}")
        else:
            if match.get("ticker") != ticker or not valid_date(match.get("asOf")):
                error("matching case has an invalid ticker or asOf")
            validate_source_ids(match.get("sourceIds"), sources, match.get("asOf"),
                                "matching case sourceIds", error)
            # The app can use some existing cases as fallbacks when their date
            # predates exact snapshot availability. A prose edit leaves that date alone.
            if not same_json(data.get("assumptions"), match.get("assumptions")):
                error("reasons-only assumptions must equal the matching case's assumptions")
            normalization = data.get("normalization")
            stored_normalization = match.get("normalization")
            if isinstance(normalization, dict):
                if stored_normalization is None:
                    normalization = effective_normalization(normalization)
                    stored_normalization = NORMALIZATION_DEFAULTS
                if not same_json(normalization, stored_normalization):
                    error("reasons-only normalization must equal the matching case's normalization")
        return match, pairs

    if mode == "refresh":
        anchors = data.get("reportedAnchors")
        if not isinstance(anchors, list) or not all(isinstance(a, dict) for a in anchors):
            error("reportedAnchors must be an array of objects")
        if match and valid_date(as_of) and valid_date(match.get("asOf")) and as_of < match["asOf"]:
            error(f"asOf {as_of} predates the existing case for this snapshot ({match['asOf']})")
        return latest_case(entry, snapshots) if entry else None, pairs
    return None, pairs


def update_case(entry, baseline, data):
    if data["mode"] == "reasons-only":
        baseline.update(summary=data["summary"], rationale=data["rationale"])
        return

    case = {key: baseline[key] for key in CASE_METADATA if key in baseline}
    for key in ("ticker", "snapshotId", "asOf", "assumptions", "normalization",
                "summary", "rationale", "sourceIds", "reportedAnchors"):
        case[key] = data[key]
    case["builtBy"] = BUILDER
    entry.setdefault("bySnapshot", {})[data["snapshotId"]] = case


def add_preview(rows, data, baseline):
    old_assumptions, new_assumptions = baseline["assumptions"], data["assumptions"]
    old_reasons, new_reasons = baseline.get("rationale", {}), data["rationale"]
    reasons = sum(old_reasons.get(key) != new_reasons.get(key)
                  for key in old_reasons.keys() | new_reasons.keys())
    summary = int(baseline.get("summary") != data["summary"])
    changes = [
        (key, f"{old_assumptions[key]} -> {new_assumptions[key]}")
        for key in ASSUMPTIONS
        if old_assumptions[key] != new_assumptions[key]
    ]
    for index, (key, change) in enumerate(changes or [("(none)", "")]):
        rows.append((data["ticker"], data["mode"], key, change,
                     str(reasons) if index == 0 else "", str(summary) if index == 0 else ""))


def print_preview(rows, valid, selected):
    headings = ("Ticker", "Mode", "Key", "Old -> new", "Reasons changed", "Summary changed")
    widths = [max(map(len, column)) for column in zip(headings, *rows)]
    print("Dry run")
    for row in (headings, *rows):
        print("  ".join(cell.ljust(width) for cell, width in zip(row, widths)).rstrip())
    print(f"{valid} of {selected} selected refresh files passed validation.")


def load_translations(text):
    prefix, separator, body = text.partition("export default ")
    if not separator or not body.strip().endswith(";"):
        raise ValueError("expected an export default array in guided-case-pairs.js")
    pairs = read_json(body.strip()[:-1])
    if not isinstance(pairs, list) or any(
        not isinstance(pair, list) or len(pair) != 2
        or not all(isinstance(value, str) for value in pair)
        for pair in pairs
    ):
        raise ValueError("expected two-string pairs in guided-case-pairs.js")
    translations = dict(pairs)
    if len(translations) != len(pairs):
        raise ValueError("duplicate English keys in guided-case-pairs.js")
    return prefix + separator, translations


def bump_version(library):
    prior = library["version"]
    day = library["asOf"][:10]
    match = re.fullmatch(r"([0-9]{4}-[0-9]{2}-[0-9]{2})\.([0-9]+)", prior)
    sequence = 1
    if match and match[1] >= day:
        day, sequence = match[1], int(match[2]) + 1
    library["version"] = f"{day}.{sequence}"
    library["revision"] = {
        "priorVersion": prior,
        "summary": "Refreshed Guided research cases and English and Simplified Chinese rationale.",
    }


def write_outputs(outputs):
    """Stage both outputs before replacement. Publish translations before cases."""
    temporary = {}
    try:
        for path, (original, updated) in outputs.items():
            if original == updated:
                continue
            with NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as file:
                temporary[path] = Path(file.name)
                file.write(updated.encode("utf-8"))
                os.fchmod(file.fileno(), stat.S_IMODE(path.stat().st_mode))
        for path, (original, _) in outputs.items():
            if path.read_text(encoding="utf-8") != original:
                raise OSError(f"{path.relative_to(ROOT)} changed during the refresh; rerun the script")
        for path, staged in temporary.items():
            staged.replace(path)
    finally:
        for staged in temporary.values():
            staged.unlink(missing_ok=True)


def run(args, parser):
    paths = sorted(INPUTS.glob("*.json"))
    missing = set()
    if args.only is not None:
        tickers = {ticker.strip().upper() for ticker in args.only.split(",")}
        if "" in tickers:
            parser.error("--only requires a comma-separated list of tickers")
        missing = tickers - {path.stem for path in paths}
        for ticker in sorted(missing):
            print(f"{ticker}: no refresh file found", file=sys.stderr)
        paths = [path for path in paths if path.stem in tickers]

    if not paths:
        if args.dry_run:
            print_preview([], 0, 0)
        print("No refresh JSON files found in scripts/guided-research-refresh.")
        return int(bool(missing))

    problems = []

    def report(path, message):
        problems.append((path, message))

    inputs = []
    for path in paths:
        try:
            data = read_json(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            report(path, str(exc))
            continue
        if not isinstance(data, dict):
            report(path, "input must be a JSON object")
        else:
            inputs.append((path, data))

    library_text = LIBRARY.read_text(encoding="utf-8")
    library = read_json(library_text)
    if library.get("schemaVersion") != 1 or not valid_date(library.get("asOf")):
        raise ValueError("company-base-cases.json has an invalid schemaVersion or asOf")
    universe = {company["ticker"]: company for company in
                read_json(UNIVERSE.read_text(encoding="utf-8"))["companies"]}
    translation_text = TRANSLATIONS.read_text(encoding="utf-8")
    prefix, translations = load_translations(translation_text)
    sources = collect_sources(inputs, library["sources"], report)

    plans = []
    additions = {}
    for path, data in inputs:
        def error(message):
            report(path, message)

        baseline, pairs = validate_input(path, data, library, universe, sources, error)
        for label, en, zh in pairs:
            if en in additions and additions[en][0] != zh:
                _, prior_path, prior_label = additions[en]
                error(f"{label} has a different translation for the same English text as "
                      f"{prior_path.name} {prior_label}")
                if path != prior_path:
                    report(prior_path, f"{prior_label} conflicts with {path.name} {label}")
            else:
                additions.setdefault(en, (zh, path, label))
        plans.append((path, data, baseline))

    invalid = {path for path, _ in problems}
    if args.dry_run:
        rows = []
        for path, data, baseline in plans:
            if path not in invalid:
                add_preview(rows, data, baseline)
        print_preview(rows, len(paths) - len(invalid), len(paths))

    if problems or missing:
        print("Validation failed. No files written.", file=sys.stderr)
        for path, message in sorted(problems):
            print(f"{path.name}: {message}", file=sys.stderr)
        return 1

    changed = not same_json(library["sources"], sources)
    library["sources"] = sources
    as_of = max(library["asOf"], *(data["asOf"] for _, data, _ in plans))
    changed = changed or library["asOf"] != as_of
    library["asOf"] = as_of
    for _, data, baseline in plans:
        entry = library["companies"][data["ticker"]]
        if data["mode"] == "reasons-only":
            changed = changed or any(baseline.get(key) != data[key] for key in ("summary", "rationale"))
            update_case(entry, baseline, data)
        else:
            target = entry.get("bySnapshot", {}).get(data["snapshotId"])
            update_case(entry, baseline, data)
            changed = changed or not same_json(target, entry["bySnapshot"][data["snapshotId"]])

    translated = {en: item[0] for en, item in additions.items()}
    translation_changed = any(translations.get(en) != zh for en, zh in translated.items())
    if not changed and not translation_changed:
        print("Guided research refresh is already applied.")
        return 0

    bump_version(library)
    translations.update(translated)
    updated_translations = (prefix + json.dumps(sorted(translations.items()), ensure_ascii=False,
                                               indent=1) + ";\n"
                            if translation_changed else translation_text)
    updated_library = json.dumps(library, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    if args.dry_run:
        print(f"Would write library version {library['version']}. No files written.")
        return 0
    write_outputs({
        TRANSLATIONS: (translation_text, updated_translations),
        LIBRARY: (library_text, updated_library),
    })
    print(f"Applied {len(plans)} Guided research refresh files. Library version {library['version']}.")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="validate and preview without writing")
    parser.add_argument("--only", metavar="TICKER,...", help="limit the refresh to these tickers")
    args = parser.parse_args()
    try:
        return run(args, parser)
    except (OSError, ValueError) as exc:
        print(f"Guided research refresh failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
