#!/usr/bin/env python3
"""Refresh Guided 10-K and 10-Q snapshots from a SEC cache.

The cache contains TICKER-submissions.json and TICKER-facts.json. Make queries
with the User-Agent and rate specified in guided-filing-data/SCHEMA.md.
Optional TICKER-ACCESSION.htm files supply original-document facts for tags
that SEC Company Facts omits, and cross-check the standardized facts.
"""
import argparse
import copy
import json
import math
import re
from datetime import date, datetime, timezone
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / 'scripts/guided-filing-data'

FLOWS = {
    'revenue': ('RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax',
                'Revenues', 'SalesRevenueNet'),
    'operatingIncome': ('OperatingIncomeLoss',),
    'interestExpense': ('InterestExpenseNonoperating', 'InterestExpense', 'InterestExpenseDebt', 'InterestExpenseOperating',
                        'InterestExpenseBorrowings'),
    'netIncome': ('ProfitLoss', 'NetIncomeLoss'),
    'researchAndDevelopment': ('ResearchAndDevelopmentExpense', 'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost',
                               'ResearchAndDevelopmentExpenseSoftwareExcludingAcquiredInProcessCost'),
    'stockBasedCompensation': ('ShareBasedCompensation',),
    'pretaxIncome': ('IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest',
                     'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments'),
    'incomeTaxExpense': ('IncomeTaxExpenseBenefit',),
    'capitalExpenditure': ('PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'),
    'depreciationAmortization': ('DepreciationDepletionAndAmortization', 'DepreciationDepletionAndAmortizationPropertyPlantAndEquipment',
                                 'DepreciationAmortizationAndAccretionNet'),
    'operatingCashFlow': ('NetCashProvidedByUsedInOperatingActivities',),
}
BALANCES = {
    'cashAndEquivalents': ('CashAndCashEquivalentsAtCarryingValue',),
    'shortTermInvestments': ('ShortTermInvestments', 'MarketableSecuritiesCurrent', 'DebtSecuritiesCurrent',
                             'AvailableForSaleSecuritiesCurrent', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent',
                             'DebtSecuritiesHeldToMaturityAmortizedCostAfterAllowanceForCreditLossCurrent'),
    'marketableSecuritiesNoncurrent': ('MarketableSecuritiesNoncurrent', 'AvailableForSaleSecuritiesNoncurrent',
                                       'AvailableForSaleSecuritiesDebtSecuritiesNoncurrent'),
    'longTermInvestments': ('LongTermInvestments', 'LongTermInvestmentsNoncurrent'),
    'nonmarketableEquityInvestments': ('EquitySecuritiesWithoutReadilyDeterminableFairValueAmount',),
    'equityMethodInvestments': ('EquityMethodInvestments',),
    'nolCarryforward': ('OperatingLossCarryforwards',),
    'bookEquity': ('StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'StockholdersEquity'),
    'longTermDebtTotal': ('LongTermDebt',),
    'longTermDebtCurrent': ('LongTermDebtCurrent',),
    'longTermDebtNoncurrent': ('LongTermDebtNoncurrent',),
    'commercialPaper': ('CommercialPaper',),
    'shortTermBorrowings': ('ShortTermBorrowings',),
    'financeLeaseLiabilityTotal': ('FinanceLeaseLiability',),
    'financeLeaseLiabilityCurrent': ('FinanceLeaseLiabilityCurrent',),
    'financeLeaseLiabilityNoncurrent': ('FinanceLeaseLiabilityNoncurrent',),
    'operatingLeaseLiabilities': ('OperatingLeaseLiability',),
    'operatingLeaseLiabilityCurrent': ('OperatingLeaseLiabilityCurrent',),
    'operatingLeaseLiabilityNoncurrent': ('OperatingLeaseLiabilityNoncurrent',),
    'noncontrollingInterest': ('MinorityInterest',),
    'preferredEquity': ('PreferredStockValue', 'PreferredStockCarryingValue', 'PreferredStockIncludingAdditionalPaidInCapital',
                        'ConvertiblePreferredStockNonredeemableOrRedeemableIssuerOptionValue'),
    'unvestedRSUs': ('ShareBasedCompensationArrangementByShareBasedPaymentAwardEquityInstrumentsOtherThanOptionsNonvestedNumber',),
    'preferredShares': ('PreferredStockSharesOutstanding',),
}
OPTIONS = {
    'count': ('ShareBasedCompensationArrangementByShareBasedPaymentAwardOptionsOutstandingNumber',),
    'weightedExercisePrice': ('ShareBasedCompensationArrangementByShareBasedPaymentAwardOptionsOutstandingWeightedAverageExercisePrice',),
    'weightedRemainingYears': ('ShareBasedCompensationArrangementByShareBasedPaymentAwardOptionsOutstandingWeightedAverageRemainingContractualTerm',),
    'aggregateIntrinsicValue': ('ShareBasedCompensationArrangementByShareBasedPaymentAwardOptionsOutstandingIntrinsicValue',),
}
OPERATING_SUBTOTALS = {
    'COHR': [('CostOfGoodsAndServicesSold', -1), ('ResearchAndDevelopmentExpense', -1),
             ('SellingGeneralAndAdministrativeExpense', -1), ('RestructuringCharges', -1),
             ('ImpairmentOfLongLivedAssetsToBeDisposedOf', -1), ('GainLossOnSaleOfBusiness', 1)],
    'HOOD': [('OperatingExpenses', -1)],
    'KLAC': [('klac:CostOfRevenueAndOperatingExpense', -1)],
}


def day(value):
    return date.fromisoformat(value)


def records(submissions, cutoff):
    column_data = submissions['filings']['recent']
    for index, filed in enumerate(column_data['filingDate']):
        if filed <= cutoff:
            yield {name: values[index] for name, values in column_data.items()}


def document_url(cik, filing):
    return f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{filing['accessionNumber'].replace('-', '')}/{filing['primaryDocument']}"


class InlineFacts(HTMLParser):
    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.contexts = {}
        self.values = []
        self._context = None
        self._datum = None
        self._date = None
        self._member = None
        self.feed(html)
        self.by_tag = {}
        for fact in self.values:
            self.by_tag.setdefault(fact.get('name', '').lower(), []).append(fact)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        kind = tag.split(':')[-1]
        if kind == 'context':
            self._context = {'id': attrs.get('id'), 'members': {}}
        elif self._context is not None:
            if kind in {'startdate', 'enddate', 'instant'}:
                self._date = kind
            if kind in {'explicitmember', 'typedmember'}:
                self._member = attrs.get('dimension', kind)
        if kind == 'nonfraction':
            self._datum = {**attrs, 'text': ''}

    def handle_data(self, data):
        if self._date is not None:
            self._context[self._date] = self._context.get(self._date, '') + data.strip()
        if self._member is not None:
            members = self._context['members']
            members[self._member] = members.get(self._member, '') + data.strip()
        if self._datum is not None:
            self._datum['text'] += data

    def handle_endtag(self, tag):
        kind = tag.split(':')[-1]
        if kind in {'startdate', 'enddate', 'instant'}:
            self._date = None
        elif kind in {'explicitmember', 'typedmember'}:
            self._member = None
        elif kind == 'context' and self._context is not None:
            self.contexts[self._context['id']] = self._context
            self._context = None
        elif kind == 'nonfraction' and self._datum is not None:
            self.values.append(self._datum)
            self._datum = None

    def matching(self, tag, start, end, class_shares=False, any_end=False):
        for fact in self.by_tag.get(tag.lower(), []):
            context = self.contexts.get(fact.get('contextref'), {})
            members = context.get('members', {})
            fact_end = context.get('enddate', context.get('instant'))
            if context.get('startdate') != start or not fact_end:
                continue
            if fact_end != end and not (any_end and 0 <= (day(fact_end) - day(end)).days <= 45):
                continue
            if class_shares:
                if len(members) != 1 or not next(iter(members)).endswith('StatementClassOfStockAxis'):
                    continue
                member = next(iter(members.values()))
                if 'preferred' in member.lower():
                    continue
            elif members:
                continue
            raw_value = re.sub(r'[\s,()]', '', fact['text'])
            try:
                value = (0 if raw_value in {'-', '—', '–'} else float(raw_value)) * 10 ** int(fact.get('scale', 0))
            except ValueError:
                continue
            if fact.get('sign') == '-':
                value *= -1
            yield value, fact_end, fact['contextref'], next(iter(members.values()), None)


class Filing:
    def __init__(self, company, filing, raw_facts, cache):
        self.ticker = company['ticker']
        self.cik = company['cik']
        self.currency = company['currency']
        self.period = filing['reportDate']
        self.source_url = document_url(self.cik, filing)
        self.accession = filing['accessionNumber']
        self.filed_at = filing['filingDate']
        self.accepted_at = filing['acceptanceDateTime'] or None
        self.form = filing['form']
        self.facts = raw_facts['facts']
        filename = cache / f"{company['ticker']}-{self.accession}.htm"
        self.inline = InlineFacts(filename.read_text(errors='replace')) if filename.exists() else None

    def find(self, tags, start=None, end=None, unit=None, taxonomy='us-gaap', any_end=False):
        end = self.period if end is None else end
        unit = unit or self.currency
        for tag in tags:
            matches = [fact for fact in self.facts.get(taxonomy, {}).get(tag, {}).get('units', {}).get(unit, [])
                       if fact.get('accn') == self.accession and (any_end or fact['end'] == end)
                       and fact.get('start') == start]
            if any_end:
                matches = [fact for fact in matches if 0 <= (day(fact['end']) - day(end)).days <= 45]
            matches = {(r['end'], r['val']): r for r in matches}
            qualified_tag = f'{taxonomy}:{tag}'
            denominator = 1e6 if unit in {self.currency, 'shares'} else 1
            if len(matches) == 1:
                fact = next(iter(matches.values()))
                contexts = self.inline.matching(qualified_tag, start, fact['end']) if self.inline else ()
                context = next((ref for value, _, ref, _ in contexts
                                if math.isclose(value, fact['val'], rel_tol=1e-9, abs_tol=1e-9)), None)
                return fact['val'] / denominator, self.evidence(qualified_tag, start, fact['end'], context)
            if not matches and self.inline:
                inline = {(value, fact_end): ref for value, fact_end, ref, _
                          in self.inline.matching(qualified_tag, start, end, any_end=any_end)}
                if len(inline) == 1:
                    (value, fact_end), ref = next(iter(inline.items()))
                    return value / denominator, self.evidence(qualified_tag, start, fact_end, ref)
        return None, None

    def evidence(self, tag, start, end, context):
        return {
            'url': self.source_url, 'locator': tag, 'tag': tag, 'accession': self.accession,
            'filedAt': self.filed_at, 'periodStart': start, 'periodEnd': end,
            'originalDocumentVerified': context is not None, **({'contextRef': context} if context else {}),
        }

    def common_share_classes(self, tag, any_end=False):
        if not self.inline:
            return {}
        rows = list(self.inline.matching(tag, None, self.period, class_shares=True, any_end=any_end))
        if len({end for _, end, _, _ in rows}) != 1:
            return {}
        components = {}
        for value, end, ref, member in rows:
            shares = value / 1e6
            if member in components and components[member][0] != shares:
                return {}
            components[member] = (shares, self.evidence(tag, None, end, ref))
        return components

    def shares_outstanding(self):
        balance = self.common_share_classes('us-gaap:CommonStockSharesOutstanding')
        cover = self.common_share_classes('dei:EntityCommonStockSharesOutstanding', any_end=True)
        # A class-specific balance-sheet tag can omit other classes in the
        # same face statement. Use balance-sheet tags when the class set is
        # corroborated by the filing cover. Preserve each component date.
        if balance and cover and cover.keys() <= balance.keys():
            class_rows = balance
        else:
            consolidated = self.find(('CommonStockSharesOutstanding',), unit='shares')
            if consolidated[0] is not None:
                _, proof = consolidated
                if proof['originalDocumentVerified'] or len(cover) < 2:
                    return consolidated
            class_rows = cover
        if class_rows:
            parts = [(name, *row) for name, row in class_rows.items()]
            evidence = derived(self, 'Sum of common shares outstanding by class', parts)
            evidence['periodEnd'] = parts[0][2]['periodEnd']
            return math.fsum(shares for _, shares, _ in parts), evidence
        # Without a dated inventory of classes, a partial face tag cannot
        # stand in for an aggregate.
        return self.find(('EntityCommonStockSharesOutstanding',), unit='shares', taxonomy='dei', any_end=True)

    def flow(self, field, start, end):
        if not start or not end:
            return None, None
        result = self.find(FLOWS[field], start=start, end=end)
        if result[0] is not None or field != 'operatingIncome' or self.ticker not in OPERATING_SUBTOTALS:
            return result
        revenue = self.find(FLOWS['revenue'], start=start, end=end)
        parts = [('revenue', *revenue)]
        total = revenue[0]
        for tag, sign in OPERATING_SUBTOTALS[self.ticker]:
            taxonomy, _, tag = tag.rpartition(':')
            value, proof = self.find((tag,), start=start, end=end, taxonomy=taxonomy or 'us-gaap')
            if value is None or total is None:
                return None, None
            parts.append((tag, value, proof))
            total += sign * value
        formula = 'Revenue' + ''.join(f' {"+" if sign > 0 else "−"} {tag}' for tag, sign in OPERATING_SUBTOTALS[self.ticker])
        return total, derived(self, formula, parts)

    def revenue_periods(self):
        periods = set()
        tags = FLOWS['revenue']
        matches = self.facts.get('us-gaap', {})
        for tag in tags:
            for row in matches.get(tag, {}).get('units', {}).get(self.currency, []):
                if row.get('accn') == self.accession and row.get('start') and row['end'] <= self.period:
                    periods.add((row['start'], row['end']))
        return sorted(periods)


def dated_balance(filing, existing=None):
    result = {key: filing.find(tags) for key, tags in BALANCES.items() if key not in {'unvestedRSUs', 'preferredShares'}}
    result['unvestedRSUs'] = filing.find(BALANCES['unvestedRSUs'], unit='shares')
    result['preferredShares'] = filing.find(BALANCES['preferredShares'], unit='shares')
    if result['preferredShares'][0] == 0 and result['preferredEquity'][0] is None:
        result['preferredEquity'] = (0, result['preferredShares'][1])

    def sum_fields(*fields):
        components = [(key, *result[key]) for key in fields]
        if any(value is None for _, value, _ in components):
            return None, None
        return sum(value for _, value, _ in components), derived(filing, '+', components)

    if result['operatingLeaseLiabilities'][0] is None:
        result['operatingLeaseLiabilities'] = sum_fields('operatingLeaseLiabilityCurrent', 'operatingLeaseLiabilityNoncurrent')
    if result['financeLeaseLiabilityTotal'][0] is None:
        result['financeLeaseLiabilityTotal'] = sum_fields('financeLeaseLiabilityCurrent', 'financeLeaseLiabilityNoncurrent')
    if result['nonmarketableEquityInvestments'][0] is not None and result['equityMethodInvestments'][0] is not None:
        result['crossHoldings'] = sum_fields('nonmarketableEquityInvestments', 'equityMethodInvestments')

    result['sharesOutstanding'] = filing.shares_outstanding()

    # Retain previously reviewed fact mappings if they describe the exact same period and source.
    for key, value in (existing or {}).items():
        evidence = (existing or {}).get('evidence', {}).get(key)
        if key == 'sharesOutstanding' and evidence and evidence.get('locator') == 'Sum of disclosed common-class shares':
            continue
        if isinstance(value, (float, int)) and not isinstance(value, bool) and evidence:
            result[key] = (value, evidence)
    if (existing or {}).get('totalLeaseLiabilities') is not None and existing.get('operatingLeaseLiabilities') is None:
        # Preserve a reviewed combined lease balance when the filing tags it as operating only.
        result['operatingLeaseLiabilities'] = (None, None)
    for key, debt in funded_debt(filing, result).items():
        if result.get(key, (None, None))[0] is None:
            result[key] = debt
    return result


def funded_debt(filing, balances):
    def amount(field):
        return balances.get(field, (None, None))[0]

    def best_component(pool):
        known = [(key, value, evidence) for key, (value, evidence) in pool.items() if value is not None]
        return max(known, key=lambda row: row[1]) if known else None

    splits = {}
    for suffix in ('Current', 'Noncurrent'):
        field = 'debt' + suffix
        recorded = balances.get(field, (None, None))
        if recorded[0] is not None:
            splits[field] = recorded
            continue
        combined = filing.find((f'LongTermDebtAndCapitalLeaseObligations{suffix}', f'DebtAndCapitalLeaseObligations{suffix}'))
        if filing.ticker == 'TSLA':
            combined = filing.find((f'LongTermDebtAndFinanceLeases{suffix}',), taxonomy='tsla')
        if combined[0] is not None:
            splits[field] = combined
            continue

        # DebtCurrent is a wider reported balance than the current portion of long-term debt.
        # Do not count the same notes via multiple overlapping tags.
        principal = best_component({
            f'Debt{suffix}': filing.find((f'Debt{suffix}',)),
            f'longTermDebt{suffix}': balances[f'longTermDebt{suffix}'],
            **({'shortTermBorrowings': balances['shortTermBorrowings']} if suffix == 'Current' else {}),
        })
        components = [principal] if principal else []
        if suffix == 'Current' and principal and principal[0] == 'longTermDebtCurrent' and filing.ticker in {'AAPL', 'AMZN'}:
            other = 'commercialPaper' if filing.ticker == 'AAPL' else 'shortTermBorrowings'
            if amount(other) is not None:
                components.append((other, *balances[other]))
        if suffix == 'Noncurrent' and principal and filing.ticker == 'AAOI':
            convertible = filing.find(('ConvertibleLongTermNotesPayable',))
            if convertible[0] is not None:
                components.append(('ConvertibleLongTermNotesPayable', *convertible))
        lease_field = 'financeLeaseLiability' + suffix
        if amount(lease_field) is not None:
            components.append((lease_field, *balances[lease_field]))
        if principal:
            splits[field] = (sum(row[1] for row in components),
                             derived(filing, 'Reported funded debt components, excluding operating leases', components))
        else:
            splits[field] = (None, None)

    current = splits['debtCurrent'][0]
    noncurrent = splits['debtNoncurrent'][0]
    combined_total = filing.find(('DebtAndCapitalLeaseObligations', 'LongTermDebtAndCapitalLeaseObligations'))
    if current is not None and noncurrent is not None:
        parts = [(key, *fact) for key, fact in splits.items()]
        if (filing.ticker == 'MSFT' and amount('financeLeaseLiabilityTotal') is not None
                and amount('financeLeaseLiabilityCurrent') is None and amount('financeLeaseLiabilityNoncurrent') is None):
            parts.append(('financeLeaseLiabilityTotal', *balances['financeLeaseLiabilityTotal']))
        splits['bookDebtExLeases'] = (sum(part[1] for part in parts),
                                      derived(filing, 'Funded debt including separately identified finance leases', parts))
    elif combined_total[0] is not None:
        splits['bookDebtExLeases'] = combined_total
    elif amount('longTermDebtTotal') is not None:
        parts = [('longTermDebtTotal', *balances['longTermDebtTotal'])]
        if amount('financeLeaseLiabilityTotal') is not None:
            parts.append(('financeLeaseLiabilityTotal', *balances['financeLeaseLiabilityTotal']))
        splits['bookBorrowingsKnown'] = (sum(row[1] for row in parts),
                                         derived(filing, 'Disclosed borrowings subtotal; funded debt coverage may be incomplete', parts))
    else:
        parts = [(key, *fact) for key, fact in splits.items() if fact[0] is not None]
        if parts:
            splits['bookBorrowingsKnown'] = (sum(row[1] for row in parts),
                                             derived(filing, 'Disclosed borrowings subtotal; funded debt coverage may be incomplete', parts))
    splits.setdefault('bookDebtExLeases', (None, None))
    return splits


def lease_schedule(filing, annual_start):
    # Quarterly schedules often begin with a stub period, which the model
    # cannot discount as a full year.
    if not annual_start:
        return None, None
    tags = ('NextTwelveMonths', 'YearTwo', 'YearThree', 'YearFour', 'YearFive', 'AfterYearFive')
    components = [(tag, *filing.find(('LesseeOperatingLeaseLiabilityPaymentsDue' + tag,))) for tag in tags]
    if any(value is None for _, value, _ in components):
        return None, None
    expense, proof = filing.find(('OperatingLeaseCost',), start=annual_start)
    schedule = {'annualCommitments': [value for _, value, _ in components[:-1]],
                'thereafter': components[-1][1], 'reportedLeaseExpense0': expense, 'assetLifeYears': None}
    if proof:
        components.append(('operatingLeaseCost', expense, proof))
    return schedule, derived(filing, 'Undiscounted operating lease maturities and annual lease cost as reported', components)


def derived(filing, formula, components):
    return {
        'url': filing.source_url, 'locator': formula, 'formula': formula,
        'accession': filing.accession, 'filedAt': filing.filed_at,
        'components': {name: {'value': value, **(evidence or {})} for name, value, evidence in components},
        'originalDocumentVerified': all(evidence and evidence.get('originalDocumentVerified') for _, _, evidence in components),
    }


def build_snapshot(filing, annual_filing=None, existing=None, annual_source=None):
    if annual_filing is None:
        options = [(start, end) for start, end in filing.revenue_periods()
                   if end == filing.period and 330 <= (day(end) - day(start)).days <= 380]
        components = None
        annual_start = options[0][0] if options else None
    else:
        periods = filing.revenue_periods()
        ytd = [(start, end) for start, end in periods if end == filing.period and start > annual_filing.period]
        ytd = min(ytd, default=(None, filing.period))
        filing_length = (day(ytd[1]) - day(ytd[0])).days if ytd[0] else None
        prior_candidates = [(start, end) for start, end in periods
                            if filing_length is not None and 350 <= (day(ytd[1]) - day(end)).days <= 380
                            and abs((day(end) - day(start)).days - filing_length) <= 14]
        prior = min(prior_candidates, default=(None, None))
        components = {'ytdStart': ytd[0], 'ytdEnd': ytd[1], 'priorYtdStart': prior[0], 'priorYtdEnd': prior[1]}
        annual_start = None

    values = dated_balance(filing, existing)
    evidence = {key: proof for key, (_, proof) in values.items() if proof is not None}
    snapshot = {
        **copy.deepcopy(existing or {}),
        'periodEnd': filing.period,
        'label': f'TTM through {filing.period}' if annual_filing else f"FY ended {filing.period}",
        'form': filing.form, 'accession': filing.accession, 'filedAt': filing.filed_at,
        'acceptedAt': filing.accepted_at, 'sourceUrl': filing.source_url, 'ttmComponents': components,
        **{key: value for key, (value, _) in values.items()}, 'weightedDebtMaturityYears': None,
        'leaseSchedule': copy.deepcopy((existing or {}).get('leaseSchedule')),
        'sharesDate': evidence.get('sharesOutstanding', {}).get('periodEnd') or (existing or {}).get('sharesDate'),
        'options': copy.deepcopy((existing or {}).get('options', {})),
        'convertibles': copy.deepcopy((existing or {}).get('convertibles', [])),
        'otherClaims': copy.deepcopy((existing or {}).get('otherClaims', [])),
        'carriedFrom': copy.deepcopy((existing or {}).get('carriedFrom', {})),
        'evidence': {**copy.deepcopy((existing or {}).get('evidence', {})), **evidence},
        'note': (existing or {}).get('note', ''),
    }
    schedule, proof = lease_schedule(filing, annual_start)
    if schedule is not None:
        snapshot['leaseSchedule'] = schedule
        snapshot['evidence']['leaseSchedule'] = proof
    if existing is not None and existing.get('weightedDebtMaturityYears') is not None:
        snapshot['weightedDebtMaturityYears'] = existing['weightedDebtMaturityYears']
    if not existing:
        snapshot['note'] = 'SEC Company Facts, matched by filing accession, unit and period. Unmapped facts are unavailable pending filing-table review.'
    for key, tags in OPTIONS.items():
        unit = {'count': 'shares', 'weightedExercisePrice': filing.currency + '/shares',
                'weightedRemainingYears': 'pure', 'aggregateIntrinsicValue': filing.currency}[key]
        value, proof = filing.find(tags, unit=unit)
        if proof is not None and snapshot['options'].get(key) is None:
            snapshot['options'][key] = value
            snapshot['evidence']['options.' + key] = proof
        snapshot['options'].setdefault(key, None)
    if snapshot['options']['count'] is None and annual_filing and annual_source['options']['count'] is not None:
        snapshot['options'] = copy.deepcopy(annual_source['options'])
        snapshot['carriedFrom']['options'] = {
            'date': annual_source['periodEnd'], 'sourceUrl': annual_source['sourceUrl'],
            'why': 'Current filing did not expose the option inventory in standardized Company Facts.',
        }
    for field in FLOWS:
        if not annual_filing:
            value, proof = filing.flow(field, annual_start, filing.period)
        else:
            cap_name = field[0].upper() + field[1:]
            parts = [('annual' + cap_name, annual_source.get(field), annual_source['evidence'].get(field)),
                     ('ytd' + cap_name, *filing.flow(field, ytd[0], ytd[1])),
                     ('priorYtd' + cap_name, *filing.flow(field, prior[0], prior[1]))]
            for name, amount, source in parts:
                components[name] = amount
                if source:
                    snapshot['evidence'][name] = source
            if any(amount is None for _, amount, _ in parts):
                value, proof = None, None
            else:
                value = parts[0][1] + parts[1][1] - parts[2][1]
                proof = derived(filing, 'Annual + current YTD − prior-year YTD', parts)
        if existing is not None and existing.get(field) is not None:
            snapshot[field] = existing[field]
            if existing.get('ttmComponents') and components:
                for prefix in ('annual', 'ytd', 'priorYtd'):
                    component = prefix + field[0].upper() + field[1:]
                    if component in existing['ttmComponents']:
                        components[component] = existing['ttmComponents'][component]
        else:
            snapshot[field] = value
            if proof is not None:
                snapshot['evidence'][field] = proof
    return snapshot


def annual_as_ttm(annual):
    observation = copy.deepcopy(annual)
    observation['label'] = f"TTM through {annual['periodEnd']}"
    observation['ttmComponents'] = {}
    for field in FLOWS:
        name = field[0].upper() + field[1:]
        observation['ttmComponents'].update({'annual' + name: annual[field], 'ytd' + name: 0, 'priorYtd' + name: 0})
    observation['note'] += ' The latest filed annual observation also supplies trailing twelve-month flows.'
    return observation


def make_source(company, cache, cutoff):
    ticker = company['ticker']
    src = SOURCES / f'{ticker}.json'
    existing = json.loads(src.read_text()) if src.exists() else {}
    snapshots = existing.get('snapshots', {})
    submissions = cache / f'{ticker}-submissions.json'
    facts_file = cache / f'{ticker}-facts.json'
    if not submissions.exists() or not facts_file.exists():
        return None
    sub = json.loads(submissions.read_text())
    filings = [r for r in records(sub, cutoff) if r['reportDate']]
    annual = next((r for r in filings if r['form'] == '10-K'), None)
    if not annual or existing.get('filerType') == 'foreign':
        return None
    previous_annual = snapshots.get('annual')
    if previous_annual and previous_annual.get('form') == '10-K/A':
        reviewed_amendment = next((r for r in filings if r['accessionNumber'] == previous_annual['accession']
                                   and r['reportDate'] == annual['reportDate']), None)
        if reviewed_amendment is not None:
            annual = reviewed_amendment
    latest = next((r for r in filings if r['form'] == '10-Q' and r['reportDate'] > annual['reportDate']), None)
    facts = json.loads(facts_file.read_text())
    annual_filing = Filing(company, annual, facts, cache)
    if previous_annual and previous_annual.get('periodEnd') > annual_filing.period:
        return None
    same_annual = previous_annual if previous_annual and previous_annual.get('accession') == annual_filing.accession else None
    previous_ttm = snapshots.get('ttm')
    ttm_filing = Filing(company, latest, facts, cache) if latest else None
    same_ttm = previous_ttm if previous_ttm and ttm_filing and previous_ttm.get('accession') == ttm_filing.accession else None
    result = {
        'ticker': ticker, 'name': existing.get('name') or sub['name'], 'cik': company['cik'],
        'currency': company['currency'], 'filerType': 'domestic', 'shareBasis': 'ordinary-common',
        'adrRatio': 1, 'listedUnit': 'common share', **existing,
    }
    annual_out = build_snapshot(annual_filing, existing=same_annual)
    latest_end = ttm_filing.period if ttm_filing else annual_filing.period
    if previous_ttm and previous_ttm['periodEnd'] > latest_end:
        ttm_out = previous_ttm
    else:
        ttm_out = build_snapshot(ttm_filing, annual_filing, same_ttm, annual_out) if ttm_filing else annual_as_ttm(annual_out)
    result['snapshots'] = {'annual': annual_out, 'ttm': ttm_out}
    result['asOf'] = cutoff
    result['retrievedAt'] = datetime.fromtimestamp(max(submissions.stat().st_mtime, facts_file.stat().st_mtime),
                                                  tz=timezone.utc).isoformat()
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--cutoff', required=True, type=date.fromisoformat)
    parser.add_argument('--output', type=Path, default=SOURCES)
    parser.add_argument('--ticker', action='append')
    args = parser.parse_args()
    universe = json.loads((ROOT / 'dist/data/current-universe.json').read_text())
    args.output.mkdir(parents=True, exist_ok=True)
    for company in universe['companies']:
        ticker = company['ticker']
        if args.ticker and ticker not in args.ticker:
            continue
        try:
            source = make_source(company, args.cache, args.cutoff.isoformat())
        except (KeyError, TypeError, ValueError) as error:
            print(f'{ticker}: refresh withheld ({error})')
            continue
        if source is None:
            continue
        (args.output / f'{ticker}.json').write_text(json.dumps(source, indent=2, ensure_ascii=False) + '\n')
        print(ticker, *(f"{s['form']} {s['filedAt']} ({s['periodEnd']})" for s in source['snapshots'].values()))


if __name__ == '__main__':
    main()
