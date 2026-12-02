#!/usr/bin/env python3
"""Merge period-matched filing evidence and verified dated quotes into the Studio universe."""

import argparse
import json
import math
import runpy
import tempfile
from datetime import date
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'dist/data'
SECTORS = {
    'Advertising': 'APP',
    'Aerospace/Defense': 'RKLB',
    'Auto & Truck': 'TSLA',
    'Brokerage & Investment Banking': 'HOOD',
    'Computers/Peripherals': 'AAPL DELL',
    'Education': 'DUOL',
    'Electronics (General)': 'COHR FN KEYS LITE AAOI',
    'Entertainment': 'NFLX',
    'Financial Svcs. (Non-bank & Insurance)': 'MA V',
    'Green & Renewable Energy': 'BE',
    'Information Services': 'SPGI',
    'Investments & Asset Management': 'BAM',
    'Restaurant/Dining': 'MCD CMG',
    'Retail (General)': 'AMZN COST',
    'Semiconductor': 'ALAB AMD ARM AVGO CEVA CRDO MRVL MU NVDA QCOM RMBS SNDK TSM UMC',
    'Semiconductor Equip': 'AMAT ASML CAMT KLAC LRCX NVMI ONTO',
    'Shoe': 'NKE',
    'Software (Internet)': 'GOOG META RDDT',
    'Software (System & Application)': 'ADBE CDNS CRWD MSFT NBIS ORCL PANW SNOW SNPS',
    'Transportation': 'UBER',
}
TICKER_SECTORS = {ticker: sector for sector, tickers in SECTORS.items() for ticker in tickers.split()}
ALIASES = {
    'cashAndEquivalents': ('cashAndEquivalents',),
    'shortTermInvestments': ('shortTermInvestments', 'marketableSecuritiesCurrent'),
    'marketableSecuritiesNoncurrent': ('marketableSecuritiesNoncurrent',),
    'bookDebtExLeases': ('bookDebtExLeases', 'debt', 'mappedDebt'),
    'bookBorrowingsKnown': ('bookBorrowingsKnown',),
    'operatingLeaseLiabilities': ('operatingLeaseLiabilities', 'operatingLeaseLiabilityTotal'),
    'totalLeaseLiabilities': ('totalLeaseLiabilities',),
    'reportedLeaseExpense0': ('reportedLeaseExpense0',),
    'bookEquity': ('bookEquity',),
    'noncontrollingInterest': ('noncontrollingInterest',),
    'preferredEquity': ('preferredEquity',),
    'sharesOutstanding': ('sharesOutstanding', 'periodEndShares'),
    'unvestedRSUs': ('unvestedRSUs', 'unvestedNonOptionAwards'),
    'researchAndDevelopment': ('researchAndDevelopment',),
    'stockBasedCompensation': ('stockBasedCompensation',),
    'incomeTaxExpense': ('incomeTaxExpense',),
    'pretaxIncome': ('pretaxIncome',),
    'capitalExpenditure': ('capitalExpenditure',),
    'depreciationAmortization': ('depreciationAmortization', 'depreciationAndAmortization'),
    'interestExpense': ('interestExpense',),
    'nolCarryforward': ('nolCarryforward',),
    'weightedDebtMaturityYears': ('weightedDebtMaturityYears',),
    'crossHoldings': ('crossHoldings', 'nonmarketableEquityInvestments', 'equityMethodInvestments'),
    'crossHoldingsQuotedMarketValue': ('crossHoldingsQuotedMarketValue',),
    'crossHoldingsUnquotedBookValue': ('crossHoldingsUnquotedBookValue',),
}


def read(path, default=None):
    return json.loads(path.read_text()) if path.is_file() else default


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def facts_with_evidence(snapshot, filing, history):
    snapshot_evidence = snapshot.get('factEvidence', {})
    sources = [
        (filing or {}, (filing or {}).get('evidence', {}), 'filing'),
        (snapshot['facts'], snapshot_evidence, 'snapshot'),
        ({key: fact.get('value') for key, fact in history.items()}, history, 'history'),
    ]
    for output, aliases in ALIASES.items():
        for values, evidence, layer in sources:
            field = next((key for key in aliases if finite(values.get(key)) and evidence.get(key)), None)
            if field:
                source = evidence[field]
                if layer == 'snapshot' or source == snapshot_evidence.get(field):
                    source = {'factEvidenceField': field}
                yield output, values[field], source
                break
        else:
            yield output, None, None


def apply_input_review(snapshot, review, cutoff):
    if not review or review['periodEnd'] != snapshot['periodEnd'] or review.get('availableAt', snapshot['filedAt']) > cutoff:
        return

    estimates = {}
    evidence_map = snapshot['damodaranEvidence']
    for status in ('reported', 'estimated'):
        for field, entry in review.get(status, {}).items():
            if status == 'estimated' and field in review.get('reported', {}):
                continue
            value = entry['value']
            evidence = entry['evidence']
            url = evidence.get('sourceUrl') or evidence.get('url') or review.get('sourceUrl')
            if not (isinstance(url, str) and url.startswith('https://') and evidence.get('locator')):
                raise ValueError(f"{snapshot['id']} {field} requires a source URL and locator")
            if (evidence.get('filedAt') or snapshot['filedAt']) > cutoff:
                continue

            parent, _, child = field.partition('.')
            target = snapshot
            if child:
                if parent not in ('options', 'damodaranMeta'):
                    raise ValueError(f"Unsupported reviewed field: {field}")
                if snapshot.get(parent) is None:
                    snapshot[parent] = {}
                target = snapshot[parent]
            key = child or parent
            original = target.get(key)
            if original is not None and original != value and entry.get('replaces') != original:
                continue
            scalar = field in ALIASES or parent == 'options' and child != 'tranches'
            if value is None or scalar and not finite(value):
                raise ValueError(f"{snapshot['id']} {field} has an invalid reviewed value")
            proof = {**evidence, 'sourceUrl': url, 'status': status}
            if field not in ALIASES:
                proof['priorValue'] = original
            elif status == 'reported':
                proof['priorFact'] = {
                    'present': field in snapshot['facts'],
                    'value': snapshot['facts'].get(field),
                    'evidence': snapshot['factEvidence'].get(field),
                }
            target[key] = value
            evidence_map[field] = proof
            if status == 'reported' and field in ALIASES:
                snapshot['facts'][field] = value
                snapshot['factEvidence'][field] = proof
            if status == 'estimated':
                method = evidence.get('method', evidence['locator'])
                labels = estimates.setdefault(method, [])
                label = entry.get('label', field)
                if label not in labels:
                    labels.append(label)

    notes = [note for note in snapshot.get('reviewRequired', []) if not note.startswith('Model estimate: ')]
    snapshot['reviewRequired'] = notes + [f'Model estimate: {", ".join(labels)}. {method}' for method, labels in estimates.items()]


def clear_input_review(snapshot):
    # Restore the source inputs before applying the current review.
    for field, proof in snapshot.get('damodaranEvidence', {}).items():
        if 'priorValue' in proof:
            parent, _, child = field.partition('.')
            target = snapshot.get(parent) if child else snapshot
            target[child or parent] = proof['priorValue']
        prior = proof.get('priorFact')
        if prior:
            if prior['present']:
                snapshot['facts'][field] = prior['value']
            else:
                snapshot['facts'].pop(field, None)
            if prior['evidence'] is not None:
                snapshot['factEvidence'][field] = prior['evidence']
            else:
                snapshot['factEvidence'].pop(field, None)
    if 'reviewRequired' in snapshot:
        snapshot['reviewRequired'] = [note for note in snapshot['reviewRequired'] if not note.startswith('Model estimate: ')]


def remove_resolved_limit_notes(snapshot, quote):
    stale = set()
    if quote:
        stale.add('No verified current market quote; price-dependent conclusions require a dated same-basis quote.')
    debt = snapshot.get('bookDebtExLeases')
    if finite(debt) and (debt == 0 or finite(snapshot.get('interestExpense'))) and (
        finite(snapshot.get('cashTotal')) or (
            finite(snapshot.get('cashAndEquivalents')) and finite(snapshot.get('shortTermInvestments'))
        )
    ):
        stale.add('A cash or debt component is not disclosed for this base. The equity bridge is withheld rather than treating the missing amount as zero.')
    if finite(snapshot.get('marketableSecuritiesNoncurrent')):
        stale.add('Noncurrent investments exist but their separate carrying amount is unavailable. No value is added for this unquantified asset; this is an omission, not a reported zero.')
    for field in ('reviewRequired', 'valuationBlockers'):
        if field in snapshot:
            snapshot[field] = [note for note in snapshot[field] if note not in stale]


def latest_source_updates(company, source, make_snapshot, cutoff):
    if not source:
        return
    for kind in ('annual', 'ttm'):
        filing = source['snapshots'].get(kind)
        if not filing or filing['filedAt'] > cutoff:
            continue
        mode = 'ttm' if kind == 'ttm' else 'annual-reference'
        existing = [s for s in company['snapshots'] if s['snapshotMode'] == mode]
        latest = max(existing, key=lambda s: (s['periodEnd'], s['filedAt']), default=None)
        if kind == 'ttm' and filing['periodEnd'] == (source['snapshots'].get('annual') or {}).get('periodEnd'):
            continue
        if latest:
            filing_date = (filing['periodEnd'], filing['filedAt'])
            latest_date = (latest['periodEnd'], latest['filedAt'])
            if filing_date < latest_date or (filing_date == latest_date and latest.get('builtBy') != 'damodaran-filing-refresh'):
                continue
        normalized = dict(filing)
        for key in ('cashAndEquivalents', 'shortTermInvestments', 'longTermInvestments', 'debtCurrent',
                    'debtNoncurrent', 'operatingLeaseLiabilities', 'noncontrollingInterest', 'preferredEquity',
                    'sharesDate', 'sharesOutstanding'):
            normalized.setdefault(key, None)
        fresh = make_snapshot(company['ticker'], source, kind, normalized)
        fresh['builtBy'] = 'damodaran-filing-refresh'
        for key in ALIASES | {'netIncome': (), 'operatingCashFlow': (), 'marketableEquitySecurities': ()}:
            if key in filing:
                fresh['facts'][key] = filing[key]
                carried = filing.get('carriedFrom', {}).get(key)
                if finite(filing[key]) and key not in fresh['factEvidence'] and carried:
                    fresh['factEvidence'][key] = {
                        'sourceUrl': carried.get('sourceUrl'), 'locator': carried.get('why'),
                        'periodEnd': carried.get('date'), 'carried': True,
                    }
        fresh['missingFields'] = sorted(key for key, value in fresh['facts'].items() if value is None)
        company['snapshots'] = [s for s in company['snapshots'] if s['id'] != fresh['id']] + [fresh]
    eligible = (s for s in company['snapshots'] if s['snapshotMode'] in ('annual-reference', 'ttm'))
    current = max(eligible, key=lambda s: (s['periodEnd'], s['snapshotMode'] != 'ttm', s['filedAt']))
    company['currentSnapshotId'] = current['id']


def same_basis_quote(quote, company, cutoff):
    if not quote or not finite(quote.get('price')) or quote['price'] <= 0:
        return None
    required = ('date', 'currency', 'shareBasis', 'sourceUrl')
    if not all(quote.get(key) for key in required) or quote['date'] > cutoff:
        return None
    if quote['currency'] != company['currency']:
        return None
    if quote['shareBasis'].lower() in ('adr', 'ads') and quote.get('ordinarySharesPerAds') != 1:
        return None
    return quote


def build(cutoff):
    universe_path = DATA / 'current-universe.json'
    universe = read(universe_path)
    histories = read(DATA / 'company-history.json', {}).get('companies', {})
    reference_tables = read(DATA / 'damodaran-reference-tables.json', {})
    fx_to_usd = {'USD': 1, **reference_tables.get('macro', {}).get('fxToUsd', {})}
    quotes = read(ROOT / 'scripts/damodaran-reference-quotes.json', {})
    reviews = read(ROOT / 'scripts/damodaran-input-review.json', {})
    make_snapshot = runpy.run_path(str(ROOT / 'scripts/build-guided-reviewed-cases.py'))['snapshot']
    filings = ROOT / 'scripts/guided-filing-data'
    sources = []
    for company in universe['companies']:
        ticker = company['ticker']
        source = read(filings / f'{ticker}.json')
        if source:
            sources.append(source)
        for snapshot in company['snapshots']:
            clear_input_review(snapshot)
        latest_source_updates(company, source, make_snapshot, cutoff)
        if (source or {}).get('latestFilingCheck'):
            company['latestFilingCheck'] = source['latestFilingCheck']
        sector = TICKER_SECTORS[ticker]
        company['damodaranMeta'] = {
            'sector': sector,
            'segmentWeights': [{'sector': sector, 'weight': 1}],
            'sectorBasis': 'Analyst classification of principal business; editable peer proxy.',
            'revenueByRegion': (source or {}).get('revenueByRegion'),
            'revenueByRegionEvidence': (source or {}).get('revenueByRegionEvidence'),
            'tam': None,
            'actualCreditRating': (source or {}).get('actualCreditRating'),
            'actualCreditRatingEvidence': (source or {}).get('actualCreditRatingEvidence'),
            'marketCapTier': None,
            'suggestedRdLifeYears': 5 if sector.startswith(('Semiconductor', 'Software', 'Computers', 'Electronics')) else None,
        }
        quote = same_basis_quote(quotes.get(ticker), company, cutoff)
        existing_quote = same_basis_quote(company.get('referenceQuote'), company, cutoff)
        company['referenceQuote'] = max((q for q in (quote, existing_quote) if q),
                                        key=lambda q: q['date'], default=None)
        company_history = histories.get(ticker, {})
        annual_rows = {r['periodEnd']: r['facts'] for r in company_history.get('annual', [])}
        for snapshot in company['snapshots']:
            filing = next((s for s in (source or {}).get('snapshots', {}).values()
                           if s and s['periodEnd'] == snapshot['periodEnd']
                           and s.get('accession') == snapshot.get('accession')), None)
            history = annual_rows.get(snapshot['periodEnd'], {}) if snapshot['snapshotMode'] != 'ttm' else {}
            evidence_map = snapshot['damodaranEvidence'] = {}
            for key, value, evidence in facts_with_evidence(snapshot, filing, history):
                snapshot[key] = value
                if evidence:
                    evidence_map[key] = evidence
            if snapshot['interestExpense'] is None and snapshot['bookDebtExLeases'] == 0:
                snapshot['interestExpense'] = 0
                evidence_map['interestExpense'] = {
                    'formula': 'Zero borrowing interest assumed for zero reported debt',
                    'componentEvidenceFields': ['bookDebtExLeases'],
                }
            snapshot['leaseSchedule'] = (filing or {}).get('leaseSchedule')
            if filing:
                for key in ('options', 'convertibles', 'otherClaims', 'unvestedRSUsIncludedInShares',
                            'prefundedWarrantShares', 'preferredAsConvertedShares', 'preferredBridgeValue',
                            'mandatoryPreferred', 'cappedCallAsset', 'leaseEbitAlreadyCapitalized',
                            'originalFiling', 'amendmentScope'):
                    if key in filing:
                        snapshot[key] = filing[key]
                if 'rsusIncludedInShares' in filing:
                    snapshot['unvestedRSUsIncludedInShares'] = filing['rsusIncludedInShares']
            review = reviews.get(ticker, {}).get(snapshot['periodEnd'])
            apply_input_review(snapshot, review, cutoff)
            snapshot['missingFields'] = sorted(key for key, value in snapshot['facts'].items() if value is None)
            remove_resolved_limit_notes(snapshot, company['referenceQuote'])
            split = (company['referenceQuote'] or {}).get('split')
            if split and snapshot['periodEnd'] < split['effectiveDate'] <= cutoff and finite(split.get('ratio')):
                snapshot['shareBasisAdjustment'] = dict(split)
        current = next(s for s in company['snapshots'] if s['id'] == company['currentSnapshotId'])
        reference_quote = company['referenceQuote']
        fx_rate = fx_to_usd.get(company['currency'])
        if reference_quote and finite(current['sharesOutstanding']) and finite(fx_rate):
            split_ratio = current.get('shareBasisAdjustment', {}).get('ratio', 1)
            market_cap = reference_quote['price'] * current['sharesOutstanding'] * split_ratio * fx_rate
            company['damodaranMeta']['marketCapTier'] = 'large' if market_cap > 5000 else 'small'
    newest_filing = max(s['filedAt'] for c in universe['companies'] for s in c['snapshots'])
    newest_quote = max((c['referenceQuote']['date'] for c in universe['companies'] if c['referenceQuote']), default='')
    universe['asOf'] = max(universe['asOf'], newest_filing, newest_quote)
    universe['latestIncludedFilingDate'] = newest_filing
    universe['latestReferenceQuoteDate'] = newest_quote or None
    universe['status'] = 'Filing-based research universe with dated closing references; review missing inputs and claims.'
    retrievals = [source['retrievedAt'] for source in sources if source.get('retrievedAt')]
    if retrievals:
        universe['retrievedAt'] = max(retrievals)
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=DATA, delete=False) as out:
        json.dump(universe, out, ensure_ascii=False, indent=2)
        out.write('\n')
    temporary = Path(out.name)
    temporary.chmod(universe_path.stat().st_mode & 0o777)
    temporary.replace(universe_path)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cutoff', type=date.fromisoformat, default=date.today())
    build(parser.parse_args().cutoff.isoformat())
