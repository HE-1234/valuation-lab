# Phase 1 Spec: Data Enrichment & Accounting Clean-Up (`damodaran-cleanup.js`)

Implements **Rulebook Section 1 (Base Year Data & Accounting Clean-Up)** and prepares the bundled Damodaran reference tables and enriched company universe.

---

## 1. Existing Data Inventory & What Must Be Added

### Already Present in the Repository
- `dist/data/current-universe.json` and `scripts/guided-filing-data/*.json` (56 companies) already include:
  - `revenue`, `operatingIncome`, `researchAndDevelopment`, `stockBasedCompensation`, `incomeTaxExpense`, `pretaxIncome`, `capitalExpenditure`, `depreciationAmortization`
  - `cashAndEquivalents`, `marketableSecuritiesCurrent` / `shortTermInvestments`, `marketableSecuritiesNoncurrent` / `longTermInvestments`
  - `longTermDebtCurrent`, `longTermDebtNoncurrent`, `commercialPaper`, `shortTermBorrowings`, `operatingLeaseLiabilityTotal` / `operatingLeaseLiabilities`, `financeLeaseLiabilityTotal`
  - `bookEquity`, `noncontrollingInterest`, `preferredEquity`, `periodEndShares` / `sharesOutstanding`, `unvestedNonOptionAwards` / `unvestedRSUs`
  - `options` (`count`, `weightedExercisePrice`, `weightedRemainingYears`, `aggregateIntrinsicValue`)
- `dist/data/company-history.json` already contains up to 10 years of historical `researchAndDevelopment` (and `revenue`, `operatingIncome`, `bookEquity`, `incomeTaxExpense`, `pretaxIncome`) per company.

### Missing Fields to Add & Latest-Data Refresh (`scripts/build-damodaran-universe.py`)

#### Latest Filing & Market Data Refresh (Through Current Date)
Before running the rebuild calculations, refresh the repository datasets so every company and macro anchor reflects **the latest data available as of the rebuild date** (rather than stopping at the older `2026-10-17` / `2026-10-29` snapshot cutoff):
1. **SEC EDGAR & Issuer Filing Refresh (`scripts/guided-filing-data/*.json` → `dist/data/current-universe.json`):**
   - Query SEC EDGAR (`https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json` and `https://data.sec.gov/submissions/CIK##########.json`, sending an explicit `User-Agent` header and staying under `5` requests/sec per `scripts/guided-filing-data/SCHEMA.md`) plus official IR releases for foreign `20-F`/`6-K` issuers (`TSM`, `ASML`, `ARM`, `UMC`, `NBIS`).
   - Pull any newly filed `10-K`, `10-Q`, `20-F`, or `6-K` reports filed through the current run date (e.g. late-October and November 2026 earnings filings), recompute TTM flows ($X_{\text{TTM}} = X_{\text{Last10-K}} - X_{\text{PriorYTD10-Q}} + X_{\text{CurrentYTD10-Q}}$), and update balance-sheet stocks (`cash`, `debt`, `operatingLeaseLiabilities`, `bookEquity`, `sharesOutstanding`, `unvestedRSUs`, `options`, `convertibles`, `interestExpense`, `nolCarryforward`).
   - Whenever a company has filed a new full fiscal year `10-K`/`20-F`, also refresh `dist/data/company-history.json` via `scripts/build-company-history.py` so the 10-year `researchAndDevelopment`, margin, and revenue histories include the new fiscal year.
   - Update top-level `asOf` and `retrievedAt` timestamps and attach exact filing URLs, accession numbers, and locators for every updated fact. **Never fabricate undisclosed values**—keep missing fields `null`.
2. **Macro Rates, Spreads & Reference Quotes:**
   - Refresh `dist/data/current-market-references.json` and `dist/data/damodaran-reference-tables.json` (`usTreasury10Y`, non-USD sovereign 10Y yields, corporate default spreads, and latest Damodaran implied ERP if updated) with exact observation dates and source URLs.
   - Populate each company's `referenceQuote` (`price`, `date`, `currency`, `shareBasis`, `sourceUrl`) with the latest sourced closing share price as of the refresh date (clearly labeled in UI as a dated reference observation, always editable by the user).

Update/generate `dist/data/current-universe.json` (while preserving all existing provenance structure) so each company & snapshot supports:

```jsonc
{
  "interestExpense": 3850.0,               // TTM/FY interest expense (positive magnitude, millions); 0 if debt-free; null if undisclosed
  "nolCarryforward": 0.0,                  // Disclosed federal/state/foreign tax loss carryforward (NOL_0, millions); default 0
  "weightedDebtMaturityYears": 4.0,        // Weighted average debt maturity T (years); default 4.0 if schedule undisclosed
  "leaseSchedule": {                       // Optional explicit ASC 842 / IFRS 16 future minimum lease commitments
    "annualCommitments": [/* yr1..yr5 */],
    "thereafter": 0.0,
    "reportedLeaseExpense0": null,
    "assetLifeYears": null
  },
  "crossHoldings": 0.0,                    // Non-operating equity-method / minority cross-holdings (estimated MV or BV)
  "damodaranMeta": {
    "sector": "Software (System & Application)",
    "segmentWeights": [
      { "sector": "Software (System & Application)", "weight": 1.0 }
    ],
    "revenueByRegion": [
      { "region": "United States", "weight": 0.45 },
      { "region": "Europe", "weight": 0.25 },
      { "region": "China", "weight": 0.15 },
      { "region": "Rest of World", "weight": 0.15 }
    ],
    "tam": null,                           // Optional Total Addressable Market in reporting currency millions
    "actualCreditRating": null,            // Optional S&P/Moody's rating string ("AA+", "BBB", etc.) if known
    "marketCapTier": "large",              // "large" (> $5B USD equiv) or "small" (<= $5B USD equiv)
    "suggestedRdLifeYears": 5              // 3-5 for tech/semis/software, 10 for pharma/biotech, null if non-R&D
  },
  "referenceQuote": {                      // Dated reference stock price (NOT a live feed; always editable)
    "price": 230.00,
    "date": "2026-10-16",
    "currency": "USD",
    "shareBasis": "ordinary-common",
    "sourceUrl": "https://..."
  }
}
```

**Important data rules:**
1. Never invent missing `interestExpense` or `bookEquity` from thin air in the JSON file—if XBRL `us-gaap:InterestExpense` / `InterestExpenseDebt` is absent in the filing, store `null` and let the UI highlight the missing field (or allow user entry with `0` default only when debt = `0`).
2. `referenceQuote` is explicitly badged in UI as *"Dated reference price · editable"* and never auto-fetched from an external network API.

---

## 2. Reference Data Bundle: `dist/data/damodaran-reference-tables.json`

Create a single static, source-dated reference table bundle (anchored to Damodaran’s January 2026 annual data update + `dist/data/current-market-references.json`) containing:

1. **`macro`:**
   - `matureImpliedERP`: `0.0423` (Damodaran Jan 2026 U.S. Implied ERP, editable in UI)
   - `usTreasury10Y`: `0.0509` (from `current-market-references.json` as of `2026-10-16`, or matched currency yields)
   - `defaultMarginalTaxRate`: `0.25` (U.S. statutory federal + state)
   - `currencyRiskFree`: `{ "USD": { "yield10Y": 0.0509, "sovereignDefaultSpread": 0.0, "isAAA": true }, "EUR": { "yield10Y": 0.0235, "sovereignDefaultSpread": 0.0, "isAAA": true }, "TWD": { "yield10Y": 0.0165, "sovereignDefaultSpread": 0.0038, "isAAA": false } }`
2. **`countryRiskPremiums`:** Array/map of major regions & countries (`United States`: CRP `0.0`, defaultSpread `0.0`; `Western Europe`: CRP `0.0065`; `China`: CRP `0.0096`, defaultSpread `0.0070`; `Taiwan`: CRP `0.0085`, defaultSpread `0.0062`; `Emerging Markets`: CRP `0.0245`, defaultSpread `0.0180`; etc. — all editable by user).
3. **`industries`:** Damodaran sector table keyed by industry name, each entry having:
   - `regressionBeta`: $\beta_{\text{reg,sector}}$
   - `debtToEquity`: $(D/E)_{\text{sector}}$
   - `taxRate`: $t_{\text{sector}}$
   - `unleveredBeta`: $\beta_{u,\text{sector}}$
   - `cashToFirmValue`: $(\text{Cash}/\text{FirmValue})_{\text{sector}}$
   - `purePlayBeta`: $\beta_{\text{pure,sector}}$
   - `sectorPriceToBook`: $(P/B)_{\text{sector}}$ (used for scaling book value of cross-holdings / minority interests when market value is unavailable)
   - `medianROIC`: used for guardrail `G-04` ($ROIC_{10} > 2.5 \times \text{IndustryROIC}$)
   - `medianOperatingMargin`, `medianSalesToCapital`, `targetDebtWeight` (for mature WACC convergence)
4. **`syntheticRatings`:**
   - Exact 14-tier Damodaran ICR lookup table (Rulebook §2.4):

| Large Non-Financial Firm (`MktCap > $5B`) | Small / Riskier Firm (`MktCap <= $5B`) | Rating | Default Spread (`defaultSpread`) | 10Y Cum. Failure Prob (`defaultFailProb`) |
| :--- | :--- | :--- | :--- | :--- |
| `> 8.50` | `> 12.50` | `AAA` | `0.0059` | `0.0005` |
| `6.50 – 8.50` | `9.50 – 12.50` | `AA` | `0.0070` | `0.0020` |
| `5.50 – 6.50` | `7.50 – 9.50` | `A+` | `0.0092` | `0.0050` |
| `4.25 – 5.50` | `6.00 – 7.50` | `A` | `0.0107` | `0.0080` |
| `3.00 – 4.25` | `4.50 – 6.00` | `A-` | `0.0121` | `0.0120` |
| `2.50 – 3.00` | `3.50 – 4.50` | `BBB` | `0.0147` | `0.0250` |
| `2.00 – 2.50` | `3.00 – 3.50` | `BB` | `0.0240` | `0.0700` |
| `1.75 – 2.00` | `2.50 – 3.00` | `B+` | `0.0315` | `0.1200` |
| `1.50 – 1.75` | `2.00 – 2.50` | `B` | `0.0365` | `0.1800` |
| `1.25 – 1.50` | `1.50 – 2.00` | `B-` | `0.0450` | `0.2500` |
| `0.80 – 1.25` | `1.25 – 1.50` | `CCC` | `0.0725` | `0.4000` |
| `0.65 – 0.80` | `0.80 – 1.25` | `CC` | `0.0950` | `0.5500` |
| `0.20 – 0.65` | `0.50 – 0.80` | `C` | `0.1250` | `0.7000` |
| `< 0.20` | `< 0.50` | `D` | `0.1600` | `0.8500` |

*(Boundary convention: use `minIcr <= icr && icr <= maxIcr` top-down, i.e., `AAA: icr > 8.50`, `AA: 6.50 <= icr <= 8.50`, `A+: 5.50 <= icr < 6.50`, ..., `D: icr < 0.20` so boundary values never fall through cracks.)*

---

## 3. Module Specification: `dist/damodaran-cleanup.js`

### Exports
```js
export function standardizeTTM(annualFact, priorYtdFact, currentYtdFact)
export function capitalizeOperatingLeases(input)
export function capitalizeRnD(input)
export function cleanBaseYear(snapshot, historyAnnualRows, cleanupConfig, pretaxCostOfDebt)
```

### 3.1 TTM Standardization (`standardizeTTM`)
For any income statement flow item $X$:
$$X_{\text{TTM}} = X_{\text{Last10-K}} - X_{\text{PriorYTD10-Q}} + X_{\text{CurrentYTD10-Q}}$$
- **Rule:** Never anchor a DCF to an older FY 10-K if a newer eligible 10-Q exists by the valuation cutoff.
- **Stocks:** Always take `cashAndEquivalents`, `shortTermInvestments`, `marketableSecuritiesNoncurrent`, `debtCurrent`, `debtNoncurrent`, `operatingLeaseLiabilities`, `bookEquity`, `noncontrollingInterest`, `preferredEquity`, `sharesOutstanding`, `unvestedRSUs`, and `options` from the **most recent** balance sheet (`10-Q` or `10-K`).
- **Cash & Marketable Securities:**
  $$\text{CashTotal}_0 = \text{cashAndEquivalents} + \text{shortTermInvestments} + \text{marketableSecuritiesNoncurrent}$$
  - Guard against double-counting: if a snapshot's legacy `cash` already summed `cashAndEquivalents + shortTermInvestments`, read the component fields directly rather than adding both `cash` and `shortTermInvestments`.
  - Keep `nonmarketableEquityInvestments` / `equityMethodInvestments` separate in `crossHoldings` (not in operating cash).

### 3.2 Operating Lease Capitalization (`capitalizeOperatingLeases`)
Default: **`enabled: true`** whenever `operatingLeaseLiabilities > 0` or `leaseSchedule` is present (toggleable to `false` by analyst, with warning if disabled).

1. **Debt Value of Leases ($PVOL$):**
   - **If `leaseSchedule.annualCommitments` (Years $1 \dots m$) is supplied:**
     - Discount each explicit year $t \in [1, m]$ at $k_{d,\text{pre-tax}}$: $\sum_{t=1}^{m} \frac{\text{Commitment}_t}{(1 + k_{d,\text{pre-tax}})^t}$.
     - If `thereafter > 0`, compute implied remaining years $n_{\text{rem}} = \max\!\left(1, \text{round}\!\left(\frac{\text{thereafter}}{\text{Commitment}_m}\right)\right)$ (capped at `20` years if $\text{Commitment}_m$ is tiny), treat `thereafter / n_rem` as an ordinary annuity starting at year $m+1$ for $n_{\text{rem}}$ years, and discount back to $t=0$:
       $$PV_{\text{thereafter}} = \frac{\text{thereafter}/n_{\text{rem}}}{k_{d,\text{pre-tax}}} \left(1 - (1 + k_{d,\text{pre-tax}})^{-n_{\text{rem}}}\right) \cdot (1 + k_{d,\text{pre-tax}})^{-m}$$
     - $PVOL = PV_{\text{explicit}} + PV_{\text{thereafter}}$.
   - **Else (standard ASC 842 / IFRS 16 balance sheet):**
     - $PVOL = \text{operatingLeaseLiabilities}$ (current + noncurrent).
2. **Book Debt Adjustment (No Double-Counting):**
   - Separate reported debt into `bookDebtExLeases` (excluding operating leases; finance leases stay in debt).
   - $\text{BookDebt}_{\text{adj}} = \text{bookDebtExLeases} + (\text{enabled} ? PVOL : 0)$.
3. **Operating Income ($EBIT$) Adjustment:**
   - If `reportedLeaseExpense0` and `assetLifeYears > 0` are supplied:
     $$\Delta EBIT_{\text{lease}} = \text{reportedLeaseExpense}_0 - \frac{PVOL}{\text{assetLifeYears}}$$
   - Else (clean programmatic ASC 842 approximation):
     $$\Delta EBIT_{\text{lease}} = k_{d,\text{pre-tax}} \cdot PVOL$$
   - Note: Only add $\Delta EBIT_{\text{lease}}$ when `enabled === true`.

### 3.3 R&D Capitalization (`capitalizeRnD`)
Default: **`enabled: false`** by default on generic snapshots, OR **`enabled: true` with sector-suggested $L$** when `damodaranMeta.suggestedRdLifeYears` is set (and toggleable anytime by the analyst in Story / Accounting Clean-Up).
- **Inputs:**
  - `enabled`: boolean
  - `amortizableLife` ($L$): integer in $[2, 10]$ (default `5` for software/tech/semis, `10` for pharma/biotech). Throw validation error if $L < 2$ or $L > 10$ or non-integer.
  - `rdCurrent` ($R\&D_0$): TTM / current-year R&D expense ($\ge 0$).
  - `rdHistory` ($[R\&D_{-1}, R\&D_{-2}, \dots, R\&D_{-L}]$): pulled automatically from `company-history.json` (most recent $L$ annual rows strictly prior to base period), with any missing earlier year filled gracefully or flagged (`missingYearsCount`) and editable by user.
- **Exact Formulas (Rulebook §1.3):**
  1. **Unamortized Research Asset:**
     - Using the Rulebook convention where $R\&D_0$ is $100\%$ unamortized at period end and prior year $k \in \{1 \dots L\}$ has remaining unamortized fraction $\left(1 - \frac{k}{L}\right)$:
       $$\text{ResearchAsset} = R\&D_0 + \sum_{k=1}^{L} R\&D_{-k}\left(1 - \frac{k}{L}\right)$$
       *(Note: at $k = L$, $1 - L/L = 0$, so $R\&D_{-L}$ contributes $0$ to remaining asset while still contributing $1/L$ to current-year amortization.)*
  2. **Current-Year R&D Amortization:**
     $$\text{Amortization}_0 = \frac{1}{L} \sum_{k=1}^{L} R\&D_{-k}$$
  3. **Model Adjustments:**
     - $\Delta EBIT_{\text{R\&D}} = R\&D_0 - \text{Amortization}_0$
     - $\text{AdjustedNetCapEx}_0 = \text{NetCapEx}_0 + (R\&D_0 - \text{Amortization}_0)$
     - $\text{BookEquity}_{\text{adj}} = \text{BookEquity} + \text{ResearchAsset}$
     - **Invariance Check:** Verify $\text{Base } FCFF_0 = (EBIT_{\text{adj}})(1 - t) - \text{AdjustedNetCapEx}_0$ changes by $0$ (before tax shield difference on $\Delta EBIT$) relative to unadjusted $EBIT$ and $\text{NetCapEx}$, while $ROIC_0$ and $R_0 / IC_0$ reflect economic capital.

### 3.4 Stock-Based Compensation (SBC) Rule (§1.4)
- **Hard invariant:** `stockBasedCompensation` is **NEVER** added back to `EBIT` or `FCFF`. Leave SBC expensed inside $EBIT_{\text{reported}}$ and $EBIT_{\text{adj}}$.
- Record `sbcReported` for transparency in the Clean-Up ledger (`"SBC kept expensed in EBIT: $X m"`), and pass existing equity awards strictly to `damodaran-bridge.js` (§5.3).

### 3.5 Base Invested Capital ($IC_0$) & Effective Tax ($t_{\text{eff}}$) (§1.5)
- **Effective Tax Rate ($t_{\text{eff}}$):**
  - If `pretaxIncome > 0` and `incomeTaxExpense >= 0`: $t_{\text{eff}} = \min\!\left(0.60, \max\!\left(0, \frac{\text{incomeTaxExpense}}{\text{pretaxIncome}}\right)\right)$.
  - Else (pretax loss or tax benefit): $t_{\text{eff}} = 0.0$.
- **Base Invested Capital ($IC_0$):**
  $$\text{BookEquity}_{\text{adj}} = \text{BookEquity} + \text{ResearchAsset} + \text{analystEquityAdjustments}$$
  $$\text{BookDebt}_{\text{adj}} = \text{BookDebt}_{\text{ex-leases}} + PVOL$$
  $$IC_0 = \text{BookEquity}_{\text{adj}} + \text{BookDebt}_{\text{adj}} - \text{CashTotal}_0$$
  - Track `ic0Valid`: if `IC_0 <= 0` (e.g., massive share buybacks creating negative book equity like MCD or AAPL), preserve the exact number in the ledger and flag `baseROIC` as `'N/A (negative/zero invested capital)'` instead of dividing by a negative denominator!
- **Output of `cleanBaseYear(...)`:**
  ```js
  {
    revenue0,
    ebitReported,
    ebitAdj,                  // ebitReported + leaseEbitDelta + rdEbitDelta + analystNormalizationDelta
    adjustedMargin0,          // ebitAdj / revenue0
    effectiveTaxRate0,        // floored at 0
    cashTotal,                // cashAndEquivalents + shortTermInvestments + marketableSecuritiesNoncurrent
    bookDebtExLeases,
    pvol,
    bookDebtAdj,
    researchAsset,
    rdAmortization0,
    bookEquityReported,
    bookEquityAdj,
    investedCapital0,         // IC_0
    baseROIC,                 // ic0 > 0 ? (ebitAdj * (1 - effectiveTaxRate0)) / ic0 : null
    baseSalesToCapital,       // ic0 > 0 ? revenue0 / ic0 : null
    sbcKeptInEbit,
    auditLines: [ /* itemized Clean-Up bridge rows for UI display */ ]
  }
  ```
