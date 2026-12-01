# Phase 2 Spec: Discount Rate Engine — Deriving Dynamic WACC (`damodaran-wacc.js`)

Implements **Rulebook Section 2 (Discount Rate Engine: Deriving WACC)** with full currency consistency, geographic revenue-weighted ERP, Bottom-Up Beta, Synthetic Credit Ratings, low/negative-EBIT tax-shield proration, synthetic bond market value of debt, and configurable Years $F \to M$ convergence to mature $WACC_\infty$.

---

## 1. Two Operating Modes (Unified Under One Output Contract)

`computeWaccSchedule(inputs)` supports two modes:
1. **`mode: 'bottom-up'`** (New Damodaran default in WACC Builder): Computes $R_f$, $ERP_{\text{firm}}$, $\beta_L$, $k_e$, Synthetic Credit Rating, $k_{d,\text{pre-tax}}$, $k_{d,\text{after-tax}}$, $D_{\text{market}}$, $E_{\text{market}}$, $WACC_1$, and the dynamic $WACC_1 \dots WACC_N \to WACC_\infty$ curve.
2. **`mode: 'scalar-override'`**: Allows an analyst to type an explicit scalar `wacc1` (and optional `waccTerminal`, `fadeStartYear`, `maturityYear`) while retaining all currency and dynamic-fade capabilities.

---

## 2. Exact Mathematical Pipeline

### 2.1 Risk-Free Rate ($R_f$) — Currency-Matched
All inputs ($R_f$, $ERP$, $k_d$, cash flows) **must** match the snapshot's reporting `currency`.
- **AAA-Rated Sovereign Currency** (`USD`, `EUR`-Bund, `CHF`, etc.):
  $$R_f = \text{10Y Sovereign Government Bond Yield}$$
- **Non-AAA Sovereign Currency** (e.g., `TWD`, `BRL`, `INR`):
  $$R_{f,\text{local}} = \max\!\left(0,\; \text{10Y Local Gov Bond Yield} - \text{SovereignDefaultSpread}\right)$$
- **Guardrail:** Reject negative or non-finite $R_f$ (`R_f < 0` or `> 0.50`) and reject if `riskFreeCurrency !== snapshot.currency`.

### 2.2 Equity Risk Premium ($ERP_{\text{firm}}$) & Country Risk
Never use backward-looking historical stock-bond averages; anchor to forward-looking implied ERP (`ERP_mature = 0.0423` from Jan 2026 Damodaran data, editable).
- For multinational firms, compute **revenue-weighted ERP** by where the company *operates*:
  $$ERP_{\text{firm}} = \sum_{j} w_j \cdot \left(ERP_{\text{mature}} + CRP_j\right)$$
  where $\sum_j w_j = 1.0$ (auto-validate weights sum to `1.0 ± 1e-4`; normalize only if user clicks "Normalize weights").
- **Optional Lambda ($\lambda$) note:** Standard Damodaran revenue-weighted exposure is $\lambda = 1$ per region via $w_j$. No arbitrary flat `countryPremium` added outside $\beta$!

### 2.3 Cost of Equity ($k_e$) via Bottom-Up Beta
Reject single-stock historical regression betas. Compute Bottom-Up Beta in 5 exact steps:

1. **Unlever each peer sector's regression beta** (or read pre-computed `unleveredBeta` from `damodaran-reference-tables.json`, verifying exact formula consistency):
   $$\beta_{u,\text{sector}} = \frac{\beta_{\text{reg,sector}}}{1 + (1 - t_{\text{sector}}) \cdot (D/E)_{\text{sector}}}$$
2. **Strip out peer cash (Pure-Play Business Beta)** since cash has $\beta = 0$:
   $$\beta_{\text{pure,sector}} = \frac{\beta_{u,\text{sector}}}{1 - (\text{Cash}/\text{FirmValue})_{\text{sector}}}$$
   *(Validate $(\text{Cash}/\text{FirmValue})_{\text{sector}} < 1$.)*
3. **Weight across business segments** (weighted by segment value, or segment revenue/EBIT):
   $$\beta_{\text{pure,firm}} = \sum_{s} w_s \cdot \beta_{\text{pure},s} \quad \text{where } \sum_s w_s = 1$$
4. **Re-lever to the target company's market capital structure** using market-value $D_{\text{market}} / E_{\text{market}}$ and **marginal tax rate** $t_{\text{marginal}}$:
   $$\beta_L = \beta_{\text{pure,firm}} \cdot \left(1 + (1 - t_{\text{marginal}}) \cdot \frac{D_{\text{market}}}{E_{\text{market}}}\right)$$
   - **Edge case ($E_{\text{market}} \le 0$):** Fall back to explicit cap or fail closed (`E_market` must be positive to compute $D/E$).
5. **Compute Cost of Equity:**
   $$k_e = R_f + \beta_L \cdot ERP_{\text{firm}}$$

### 2.4 Cost of Debt ($k_d$) & Synthetic Credit Ratings
Never use historical book interest rate (`InterestExpense / BookDebt`). Compute today's market borrowing rate:

1. **Determine Rating & Company Default Spread:**
   - If the analyst supplies an **actual credit rating** override (`actualRating`), look up its `defaultSpread` directly.
   - Otherwise, compute **Interest Coverage Ratio**:
     $$ICR = \frac{EBIT_{\text{adj},0}}{\text{InterestExpense}_0}$$
     - **Edge case (`InterestExpense_0 === 0`):** If $EBIT_{\text{adj},0} > 0$, assign `AAA` (unless `debt === 0`, where weight $D/(D+E) = 0$ anyway); if $EBIT_{\text{adj},0} \le 0$, assign `CCC`/`D` based on `actualRating` or debt burden.
     - **Edge case (`InterestExpense_0 > 0` and `EBIT_adj,0 <= 0`):** Maps to `D` in the synthetic table unless analyst enters an actual rating or chooses a custom spread override.
   - Select **Market Cap Tier**: `large` if $E_{\text{market}}$ (converted to USD if needed) $> \$5{,}000\text{m}$, else `small` ($\le \$5{,}000\text{m}$).
   - Map `ICR` through `syntheticRatings` table (`AAA`–`D`) to get `syntheticRating` and `companyDefaultSpread`.
2. **Pre-Tax Cost of Debt:**
   $$k_{d,\text{pre-tax}} = R_f + \text{CompanyDefaultSpread} + \text{CountryDefaultSpread}_{\text{if exposed}}$$
   where $\text{CountryDefaultSpread}_{\text{if exposed}} = \sum_j w_j \cdot \text{SovereignDefaultSpread}_j$ (or explicit toggle `includeCountryDebtSpread`).
3. **After-Tax Cost of Debt (Money-Losing / Low-EBIT Rule):**
   Always use `t_marginal` (not `t_eff`), prorated when EBIT cannot cover interest:
   $$\text{EffectiveTaxShield}(EBIT) = \begin{cases} 0 & \text{if } EBIT \le 0 \\ t_{\text{marginal}} \cdot \dfrac{EBIT}{\text{InterestExpense}} & \text{if } 0 < EBIT < \text{InterestExpense} \\ t_{\text{marginal}} & \text{if } EBIT \ge \text{InterestExpense} \end{cases}$$
   $$k_{d,\text{after-tax}}(EBIT) = k_{d,\text{pre-tax}} \cdot \left(1 - \text{EffectiveTaxShield}(EBIT)\right)$$

### 2.5 Market Value Weights ($E$ and $D$) & Fixed-Point Coupling

- **Market Value of Equity ($E_{\text{market}}$):**
  - Primary: `E_market = referencePrice * totalCommonShares` (or user-entered `equityMarketValue` override).
  - Fallback if no quote is entered: allow user-supplied `equityMarketValue` or optional `solveIterativeEquityWeights` fixed-point mode (clearly labeled *"Intrinsic-weight proxy (no market quote)"*). Never silently invent a stock price!
- **Market Value of Debt ($D_{\text{market}}$):**
  Treat total book debt ex-leases ($FV = \text{BookDebt}_{\text{ex-leases}}$) as a single coupon bond paying annual coupon $C = \text{InterestExpense}_0$ over weighted average maturity $T$ (default `4.0` years if unavailable), discounted at $k_{d,\text{pre-tax}}$, plus $PVOL$:
  $$D_{\text{bond}} = \begin{cases} 0 & \text{if } FV = 0 \\ C \left[\dfrac{1 - (1 + k_{d,\text{pre-tax}})^{-T}}{k_{d,\text{pre-tax}}}\right] + \dfrac{FV}{(1 + k_{d,\text{pre-tax}})^T} & \text{if } FV > 0 \end{cases}$$
  $$D_{\text{market}} = D_{\text{bond}} + PVOL$$
  *(Special edge case: if $k_{d,\text{pre-tax}} === 0$, $D_{\text{bond}} = C \cdot T + FV$.)*
- **Capital Weights:**
  $$w_E = \frac{E_{\text{market}}}{D_{\text{market}} + E_{\text{market}}}, \quad w_D = \frac{D_{\text{market}}}{D_{\text{market}} + E_{\text{market}}}$$
- **Fixed-Point Resolution ($k_{d,\text{pre-tax}} \leftrightarrow PVOL \leftrightarrow EBIT_{\text{adj}} \leftrightarrow ICR$):**
  Because lease capitalization uses $k_{d,\text{pre-tax}}$ to discount lease commitments (if in schedule mode) and add $k_{d,\text{pre-tax}} \cdot PVOL$ to $EBIT_{\text{adj}}$, which affects $ICR \to k_{d,\text{pre-tax}}$:
  Run a deterministic fixed-point loop (`maxIter = 12`, `tol = 1e-9`) starting from initial $k_d^{(0)} = R_f + 0.015$ until $|k_d^{(m)} - k_d^{(m-1)}| < 10^{-9}$. (In rating step boundaries where $ICR$ sits right on a tier cutoff, dampen oscillation by clamping after 6 iterations and recording `ratingOscillationWarning`.)

### 2.6 Base WACC & Dynamic WACC Convergence (User-Configurable $F \to M$)
- **Year-1 WACC ($WACC_1$):**
  $$WACC_1 = k_e \cdot w_E + k_{d,\text{after-tax}}(EBIT_{\text{adj},0}) \cdot w_D$$
- **Dynamic Tax-Shield Step (Years $1 \dots F$):**
  Optional (default **`true`**): if a company starts money-losing ($EBIT_0 \le 0$) and becomes profitable in year $t \le F$, recompute $k_{d,\text{after-tax}}(EBIT_t)$ using year $t$'s projected EBIT so the tax shield turns on naturally as the business turns profitable, rather than staying $0\%$ until Year 6!
- **Mature-Company WACC ($WACC_\infty$):**
  Computed from mature parameters (all editable):
  - Mature Beta $\beta_\infty$: default `1.00` (user range `0.80 – 1.20` or custom)
  - Mature ERP: $ERP_{\text{firm}}$ (or mature ERP option)
  - Mature $k_{e,\infty} = R_f + \beta_\infty \cdot ERP_{\text{firm}}$
  - Mature $k_{d,\text{pre-tax},\infty}$: default $R_f + \text{matureSpread}$ (default `0.0107` / A-rated or industry norm, or user-selected)
  - Mature Debt Ratio $w_{D,\infty}$: default industry target debt ratio (or current $w_D$ if lower/mature)
  - Mature Tax Rate: always full $t_{\text{marginal}}$
  - $WACC_\infty = k_{e,\infty}(1 - w_{D,\infty}) + k_{d,\text{pre-tax},\infty}(1 - t_{\text{marginal}})w_{D,\text{infty}}$
- **Convergence Schedule (Supports Any Horizon $N$):**
  Using `fadeStartYear` $F$ (default `Math.min(5, N)` — Year 5 for a 10-year model) and `maturityYear` $M$ (default $N$):
  - For $t = 1 \dots F$: $WACC_t = WACC_1$ (with optional dynamic tax-shield update if enabled).
  - For $t = F+1 \dots M$: linear interpolation from $WACC_F$ to $WACC_\infty$:
    $$WACC_t = WACC_F + (WACC_\infty - WACC_F) \cdot \frac{t - F}{M - F}$$
  - For $t > M$: $WACC_t = WACC_\infty$.
  - **Terminal Value Discount Rate:** Strictly **$WACC_\infty$** (never a stale Year-1 scalar!).

---

## 3. Public API & Output Schema (`dist/damodaran-wacc.js`)

```js
export function computeBottomUpBeta({ segments, referenceTables, marketDebt, marketEquity, marginalTaxRate })
export function lookupSyntheticRating({ ebit, interestExpense, marketCapUsd, actualRating, referenceTables })
export function marketValueOfDebt({ bookDebtExLeases, interestExpense, weightedMaturityYears, pretaxCostOfDebt, pvol })
export function computeWaccSchedule(waccConfig, cleanBase, horizonYears, referenceTables, options)
```

Return object from `computeWaccSchedule`:
```js
{
  mode: 'bottom-up' | 'scalar-override',
  currency: 'USD',
  riskFreeRate: 0.0509,
  erpMature: 0.0423,
  erpFirm: 0.0461,
  betaPureFirm: 1.12,
  betaLevered: 1.18,
  costOfEquity: 0.1053,
  icr: 18.4,
  syntheticRating: 'AAA',
  companyDefaultSpread: 0.0059,
  countryDefaultSpread: 0.0,
  costOfDebtPretax: 0.0568,
  taxShieldFraction: 1.0,
  costOfDebtAfterTax: 0.0426,
  marketValueEquity: 3450000,
  marketValueDebtBond: 94120,
  pvol: 12490,
  marketValueDebtTotal: 106610,
  debtWeight: 0.030,
  equityWeight: 0.970,
  wacc1: 0.1034,
  waccMature: 0.0912,
  fadeStartYear: 5,
  maturityYear: 10,
  annualWacc: [/* length N */],
  waccTerminal: 0.0912,
  warnings: []
}
```
