# Phase 4 Spec: Distress, Equity Bridge, Black-Scholes Options & Guardrails (`damodaran-bridge.js` & `damodaran-guardrails.js`)

Implements **Rulebook Section 5 (Distress Adjustment & Equity Value Bridge)** and **Section 6 (Automated App Guardrails & Validation Rules)**.

---

## 1. Distress & Equity Value Bridge (`dist/damodaran-bridge.js`)

Convert `goingConcernEV = PV_explicit + PV(TV)` into Intrinsic Value per Share through three sequential layers.

### 1.1 Layer 1: Probability of Failure Adjustment (Rulebook §5.1)
WACC captures ongoing risk, not truncation (bankruptcy/liquidation) risk.
$$\text{Value}_{\text{OpAssets}} = \text{GoingConcernEV} \cdot (1 - p_{\text{fail}}) + \text{Proceeds}_{\text{fail}} \cdot p_{\text{fail}}$$
- **`pFail`** ($p_{\text{fail}} \in [0, 1]$):
  - Default `0` for cash-rich / investment-grade firms (`AAA`–`BBB`), or optional **"Auto-suggest from synthetic rating"** pill that fills `defaultFailProb` from `damodaran-reference-tables.json` (e.g., `CCC`: `40%`, `B-`: `25%`). Always editable by user.
- **`proceedsFailMode`**:
  - `'percent-of-ic0'`: $\text{Proceeds}_{\text{fail}} = \text{recoveryFraction} \cdot \max(0, IC_0)$ (default `0.50` = 50% of book capital).
  - `'percent-of-ev'`: $\text{Proceeds}_{\text{fail}} = \text{recoveryFraction} \cdot \max(0, \text{GoingConcernEV})$.
  - `'fixed-amount'`: user-entered dollar liquidation value ($\ge 0$).

### 1.2 Layer 2: Firm Value to Total Equity Value (Rulebook §5.2)
$$\text{TotalEquityValue} = \text{Value}_{\text{OpAssets}} + \text{CashTotal}_0 + \text{CrossHoldings}_{\text{mv}} - D_{\text{market}} - \text{MinorityInterests}_{\text{mv}} - \text{PreferredEquity}_{\text{mv}} + \text{OtherNonOpAssets} - \text{OtherClaims}$$

- **Market-Value Scaling Rule:** If the market value of `crossHoldings` or `minorityInterests` is unavailable and the user enters book value with `scaleBySectorPB: true`, scale by the sector's Price-to-Book ratio from `damodaran-reference-tables.json`:
  $$\text{MV} = \text{BV} \times (P/B)_{\text{sector}}$$
- **Debt ($D_{\text{market}}$):** Always use the market value of debt including capitalized operating leases ($D_{\text{bond}} + PVOL$) from `damodaran-wacc.js` (never raw book debt excluding leases, unless lease capitalization was explicitly toggled off).
- **Specialized Convertible / Mandatory Preferred Overlays:**
  Retain clean support for multi-series convertibles (e.g., AAOI / LITE) and mandatory preferreds (e.g., GOOG) inside `damodaran-bridge.js` using the same dilution-adjusted Black-Scholes / contractual-dividend-PV math—without needing separate per-ticker engine forks.

### 1.3 Layer 3: Employee Stock Options & Per-Share Value (Rulebook §5.3)
**Never** use the crude "fully diluted share count" shortcut (which ignores option time value and exercise proceeds).

1. **Dilution-Adjusted Black-Scholes Option Valuation (`priceEmployeeOptions`):**
   Inputs:
   - `optionCount` ($N_{\text{opt}}$, millions)
   - `strikePrice` ($K$, weighted average exercise price)
   - `remainingYears` ($T$, weighted average remaining maturity; optionally shortened for early-exercise factor e.g. $0.7 \times T_{\text{contract}}$)
   - `volatility` ($\sigma$, annualized stock volatility, e.g. `0.35`)
   - `riskFreeRate` ($R_f$, annual yield $\to$ continuous $r = \ln(1 + R_f)$)
   - `dividendYield` ($q$, continuous yield $\ln(1 + \text{divYield})$, default `0`)
   - `primaryShares` ($N_{\text{primary}} = \text{sharesOutstanding} + \text{unvestedRSUs}$)
   - **Stock Price Anchor ($S$) Modes:**
     - `'market-price'` (default when `referencePrice > 0`): Uses current stock price $S = \text{referencePrice}$ (Damodaran `opval` convention when pricing existing grants at market).
     - `'intrinsic-fixed-point'`: Solves fixed-point $S = \max(0, \text{TotalEquityValue} - V_{\text{opt}}(S)) / N_{\text{primary}}$ via bracketed bisection (`90` iterations, guaranteed monotonic convergence!) so options reprice dynamically in Monte Carlo trials and quote-free runs.
   - **Exact Dilution-Adjusted Formula:**
     $$S_{\text{adj}} = \frac{S \cdot N_{\text{primary}} + K \cdot N_{\text{opt}}}{N_{\text{primary}} + N_{\text{opt}}}$$
     If $S_{\text{adj}} \le 0$ or $N_{\text{opt}} === 0$: `optionValuePerShare = 0`.
     Else if $T \le 0$ or $\sigma === 0$: `optionValuePerShare = Math.max(0, S_adj * Math.exp(-q * T) - K * Math.exp(-r * T))`.
     Else:
     $$d_1 = \frac{\ln(S_{\text{adj}} / K) + (r - q + \frac{1}{2}\sigma^2)T}{\sigma \sqrt{T}}, \quad d_2 = d_1 - \sigma\sqrt{T}$$
     $$c_{\text{unit}} = S_{\text{adj}} e^{-q T} N(d_1) - K e^{-r T} N(d_2)$$
     $$\text{ValueOfEmployeeOptions} = N_{\text{opt}} \cdot c_{\text{unit}}$$
2. **Common Equity & Intrinsic Value per Share:**
   $$\text{ValueOfCommonEquity} = \text{TotalEquityValue} - \text{ValueOfEmployeeOptions}$$
   $$\text{TotalShareDenominator} = \text{PrimarySharesOutstanding} + \text{UnvestedRSUs}_{\text{if not in share count}}$$
   $$\text{RawPerShare} = \frac{\text{ValueOfCommonEquity}}{\text{TotalShareDenominator}}$$
   $$\text{IntrinsicValuePerShare} = \max(0,\; \text{RawPerShare})$$
   - If `adrRatio !== 1` (e.g. `TSM` with `5` ordinary shares per ADS when explicitly displaying ADS mode), report `perOrdinaryShare` and optional `perAdr = perOrdinaryShare * adrRatio` clearly labeled.

### 1.4 Equity-as-a-Call-Option Real-Options Check (For Distressed / Negative-Equity Firms, `G-08`)
Exports `equityAsCallOption({ firmValue, debtFaceValue, weightedDebtMaturityYears, riskFreeRate, assetVolatility })`:
- Treats equity in a heavily indebted distressed firm as a European call option on `firmValue` ($\text{Value}_{\text{OpAssets}} + \text{CashTotal}_0$) with strike $K = \text{TotalDebtFaceValue}$ and maturity $T = \text{weightedDebtMaturityYears}$, using asset volatility $\sigma_V$ (default `0.40`, editable).
- Returns `{ callEquityValue, callPerShare, probabilityInTheMoney: N(d2) }` whenever `G-08` triggers (`TotalEquityValue < 0`), surfaced cleanly in UI as an optional educational/distress lens.

---

## 2. Automated App Guardrails (`dist/damodaran-guardrails.js`)

Exports `evaluateGuardrails(context)` returning `{ hasBlockingErrors, errors, warnings, infos, all }` implementing **every rule from Rulebook Section 6**:

| Rule ID | Condition Checked | Severity | Action / UI Behavior |
| :--- | :--- | :--- | :--- |
| **`G-01`** | $g_\infty > R_f$ | **Error (Block)** | Block valuation display; offer 1-click **"Clamp $g_\infty$ to $R_f$"** button. Perpetual growth cannot exceed the nominal risk-free rate. |
| **`G-02`** | $WACC_\infty \le g_\infty$ | **Error (Block)** | Block valuation display. Gordon Growth denominator $(WACC_\infty - g_\infty)$ breaks (infinite or negative terminal value). |
| **`G-03`** | $g_\infty > 0$ and $RR_\infty = 0$ | **Error (Block)** | Block "free perpetual growth." Enforce $RR_\infty = g_\infty / ROIC_\infty$ (and $ROIC_\infty > g_\infty$). |
| **`G-04`** | $ROIC_N > 2.5 \times \text{IndustryROIC}$ (when industry ROIC is known) OR $ROIC_N > 0.35$ OR $ROIC_\infty > 0.35$ | **Warning** | Flag likely over-optimism in Target Operating Margin, Sales-to-Capital Ratio, or Durable-Moat $ROIC_\infty$. |
| **`G-05`** | $TAM > 0$ and $R_N > TAM$ | **Warning** | Force a TAM sanity warning showing implied market share $R_N / TAM > 100\%$ whenever $N$-year compounding exceeds addressable market. |
| **`G-06`** | $t_N < t_{\text{marginal}}$ or $t_\infty < t_{\text{marginal}}$ | **Warning** | Remind analyst that temporary tax breaks/deferrals cannot persist in perpetuity without structural geographic justification. |
| **`G-07`** | $\text{Value}_{\text{OpAssets}} > 0$ and $\frac{PV(TV)}{\text{GoingConcernEV}} > 0.85$ | **Info / Flag** | Highlight high sensitivity to $WACC_\infty$, $m_{\text{target}}$, and $ROIC_\infty$; include link to inspect the **5×5 Sensitivity Heatmap**. |
| **`G-08`** | $\text{TotalEquityValue} < 0$ (or $\text{ValueOfCommonEquity} < 0$) | **Clamp to $0** | Clamp displayed `IntrinsicValuePerShare` to `$0.00`, preserve signed `rawPerShare`, and surface the **Equity-as-a-Call-Option** real-options panel. |

**Note on `G-01`..`G-03`:** In `damodaran-engine.js`, if `hasBlockingErrors === true`, throw a structured `DamodaranValidationError(guardrails.errors)` (carrying `guardrails` so the UI renders the structured error banner + 1-click fix buttons instead of a generic crash string).
