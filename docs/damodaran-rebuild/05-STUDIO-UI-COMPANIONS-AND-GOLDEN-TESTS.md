# Phase 5 Spec: Companion Modules, Studio UI Wiring & Golden Test Vectors

Implements **Rulebook Section 7 (Recommended App Modules Beyond the Single-Point DCF)**, maps every control cleanly into the existing Studio UI without breaking the Annual Report skin, and defines hand-verified **Golden Test Vectors** for automated verification.

---

## 1. Companion Modules (`dist/damodaran-companions.js`)

### 1.1 Reverse DCF Solver (`solveReverseDCF`)
Fix the output to `targetPrice = referenceQuote.price` (in reporting currency per primary share, or per-ADR adjusted) and solve via **bracketed bisection** (`maxIter = 80`, `tol = 1e-6`, `< 5ms` runtime) for what the current market price implies:
- **Solvable Targets (`solveFor`):**
  1. `'growth5Y'` (default): Solves for the Years 1–$F$ revenue growth rate (keeping fade to $g_\infty$, margins, StC, WACC fixed at user's base case).
  2. `'targetMargin'`: Solves for $m_{\text{target}}$ (keeping growth, StC, WACC fixed).
  3. `'salesCapital'`: Solves for initial/steady-state $StC$ (keeping growth, margin, WACC fixed).
- **Behavior & Output:**
  - Bracket bounds: `growth5Y` in `[-0.50, 2.00]`, `targetMargin` in `[-0.50, 0.90]`, `salesCapital` in `[0.10, 25.0]`.
  - If `f(lo)` and `f(hi)` do not bracket `targetPrice` (e.g., `targetPrice` is unreachable even at 200% growth or 90% margin), return `{ status: 'unbracketed', message, boundaryLowValue, boundaryHighValue }` cleanly without hanging.
  - When converged, return `{ status: 'solved', solveFor, impliedValue, baseCaseValue, delta, impliedYearNRevenue, impliedGuardrails }`, automatically running `evaluateGuardrails` on the market-implied scenario so the user sees if the stock price implies $R_{10} > TAM$ or $ROIC_{10} > 35\%$!

### 1.2 2D Sensitivity Heatmap (`computeSensitivityHeatmap`)
Compute a **5×5 grid** of `IntrinsicValuePerShare` around the user's current base case:
- **View 1 (`'margin-vs-wacc'`, default):**
  - Rows: `targetMargin` at `[-200 bps, -100 bps, 0, +100 bps, +200 bps]` (`[-0.02, -0.01, 0, +0.01, +0.02]`).
  - Columns: `waccShift` applied to `waccMature` (and parallel-shifted across the WACC curve) at `[-100 bps, -50 bps, 0, +50 bps, +100 bps]` (`[-0.01, -0.005, 0, +0.005, +0.01]`).
- **View 2 (`'stc-vs-growth'`, pill toggle):**
  - Rows: `salesCapital` scaled by `[0.75, 0.875, 1.0, 1.125, 1.25]` (clamped $> 0.05$).
  - Columns: Near-term `growth` shifted by `[-0.04, -0.02, 0, +0.02, +0.04]`.
- Each cell `(r, c)` returns `{ rowValue, colValue, perShare, rawPerShare, valid, error, vsPricePct, isCenter: r === 2 && c === 2 }`.

### 1.3 Monte Carlo Integration (`dist/simulation.js` + `dist/damodaran-companions.js`)
- Keep all existing `simulation.js` features (Triangular, Uniform, Bounded Normal, Independent vs. Operating-Linked Gaussian copula, Correlated AR(1) Annual Paths, Mulberry32 seeded PRNG, `4,000`–`10,000` trials, `simulation-view.js` + `report-simulation.js` 6-second falling-particle replay).
- Wire each Monte Carlo trial in Studio through `valueDamodaranCompany` so every trial automatically respects:
  - NOL carryforwards across loss/profit transitions,
  - Dynamic after-tax cost of debt when simulated margins flip EBIT positive/negative,
  - WACC convergence to $WACC_\infty$,
  - Terminal moat coupling ($ROIC_\infty = WACC_\infty$ in `no-moat` mode!),
  - Distress truncation ($p_{\text{fail}}$), and
  - Dilution-adjusted Black-Scholes employee option repricing (when using `intrinsic-fixed-point`).
- Ensure the simulation summary explicitly highlights **P10, P25, P50 (Median), P75, P90** alongside the entered/reference stock price and quote percentile.

---

## 2. Studio UI Wiring Map (Honoring `00-MASTER-PLAN-AND-SKIN-CONTRACT.md`)

### Guided Tab (`dist/guided.js`) — Preserving the 6-Step Damodaran Flow
1. **Top Toolbar:**
   - Keep `#current-company`, `#current-snapshot` (defaulting to **TTM** whenever newer than FY!), `#use-research`, `#undo-input`, and add a compact **Horizon ($N$) input** (`3–30`, default `10`) + **Dated Reference Price** indicator/editor in the context bar.
2. **Step 1 · Story (`#editor-group-1`):**
   - Keep `normalizationDelta` + thesis notes.
   - Add **Accounting Clean-Up Card** (`<details class="driver-card" open>`):
     - Toggle: **Capitalize Operating Leases** (ON by default when leases $> 0$, showing `PVOL` and `+$X m EBIT`).
     - Toggle: **Capitalize R&D** + integer **Amortizable Life $L$ (`2–10` yrs)** (showing auto-pulled $R\&D_{-1 \dots -L}$ from `company-history.json`, `Research Asset`, `Amortization_0`, and `+$X m EBIT`).
     - Read-only **Base Ledger**: `Revenue_0`, `EBIT_adj,0`, `IC_0`, `Base ROIC_0`, and *"SBC kept expensed in EBIT ($X m)"*.
     - Input: **Initial NOL Carryforward ($NOL_0$)** and **Total Addressable Market (TAM)** (optional, enables `G-05`).
3. **Step 2 · Growth (`#editor-group-2`):**
   - Keep `#growth-path-mode`, `.growth-path-controls` (`data-path`, `data-start`, `data-mature`, `data-set-years`, `data-max-set="${N}"`).
   - Replace hardcoded `[10, 15, 20]` `#growth-maturity` restriction with open integer inputs for **Horizon $N$**, **Explicit Years $K$**, and **Fade Start Year $F$**, while keeping a clean mode `<select>` (`hold-and-fade` / `custom-then-fade` / `full-explicit`) compatible with `report-ux.js` and `report-paths.js`.
4. **Step 3 · Profitability (`#editor-group-3`):**
   - Keep `targetMargin`, margin convergence window / custom fade start $F \to M$, and `effectiveTax` (Years 1–5) $\to$ `marginalTax` (fade to Year $N$) + live NOL status summary (`"NOL shelters taxes through Year X"`).
5. **Step 4 · Investment (`#editor-group-4`):**
   - Keep `salesCapital` & custom fade-start/maturity controls.
   - Add **Reinvestment Lag** selector (`lag = 0` same-year vs. `lag = 1` capacity-first buildout) and **Contraction Policy** (`zero-floor` vs. `release-capital`).
6. **Step 5 · Risk (`#editor-group-5`):**
   - Upgrade `.wacc-worksheet` to the **Damodaran Bottom-Up WACC Builder** (all inside native disclosures / `.driver-card` layout):
     - Currency & Risk-Free Rate ($R_f$, with AAA vs. sovereign-spread strip note),
     - Geographic Revenue Weights $\to$ Revenue-Weighted $ERP_{\text{firm}}$,
     - Peer Sector / Multi-Segment Selector $\to$ Pure-Play Beta $\to$ Levered $\beta_L$,
     - Interest Expense & Synthetic Rating Badge (`AAA`–`D`, Large vs. Small tier, low-EBIT tax-shield indicator),
     - Market Debt ($D_{\text{market}}$) & Market Equity ($E_{\text{market}}$),
     - **WACC Fade Controls:** Fade start Year $F$ (default 5) $\to$ Mature Year $M$ (default $N$), Mature $\beta_\infty$ (default `1.00`), Mature $D/(D+E)$ $\to$ $WACC_\infty$.
     - **Terminal Value Discipline Card:** $g_\infty$ (guarded $\le R_f$), **Terminal Moat Toggle** (`No Moat: ROIC_inf = WACC_inf` default vs. `Durable Moat: custom ROIC_inf`).
7. **Step 6 · Equity (`#editor-group-6`):**
   - **Distress Layer:** $p_{\text{fail}}$ (`0%` default + *"Suggest from Rating"* button) and distress proceeds mode.
   - **Market-Value Claims Bridge:** Cash + All Marketable Securities, Cross-Holdings (+ Sector $P/B$ scaling toggle), $-D_{\text{market}}$ (including $PVOL$), Minority Interests (+ Sector $P/B$ scaling toggle), Preferred/Convertibles.
   - **Employee Stock Options (Black-Scholes):** Count, Weighted Strike, Remaining Life, Volatility, Option Valuation Anchor (`market-price` vs. `intrinsic-fixed-point`), Primary Shares + Unvested RSUs.
8. **Results Stage (`#guided-results`, `#guided-pane-result`, `#guided-pane-tables`):**
   - **Guardrail Banner Strip (`.dm-guardrails`):** Shows blocking errors (`G-01`..`G-03`) with 1-click fix (e.g. clamp $g_\infty$ to $R_f$), warnings (`G-04`..`G-06`), info (`G-07`), and `G-08` Equity-as-a-Call-Option panel when equity hits `$0.00`.
   - **Reverse DCF Card** inside Forecast (`#guided-pane-result`) alongside quote comparison.
   - **5×5 Sensitivity Heatmap** inside Annual Tables (`#guided-pane-tables`) with the 2D mode toggle (`Margin × WACC` vs. `Sales/Capital × Growth`) and full year-by-year forecast table including `NOL`, `Rolling IC`, `Implied ROIC`, and `Dynamic WACC`.

### Year-by-year Tab (`dist/research-view.js`)
- Shares `dist/damodaran-engine.js` as its calculation core (retiring per-ticker forks in Phase 6), passing its explicit year-by-year arrays as `mode: 'full-explicit'` while exposing the exact same Clean-Up toggles, Dynamic WACC Builder, NOL State Machine, Distress/Black-Scholes Bridge, Guardrails, Reverse DCF, and 5×5 Heatmap.

### Bilingual Coverage (`dist/i18n.js` + `dist/locales/`)
- Add every new UI string, guardrail message, and heatmap/reverse-DCF label to both English (`en`) and Simplified Chinese (`zh-Hans`) catalogs.

---

## 3. Worked Numerical Golden Test Vectors (Required in `tests/damodaran-goldens.test.mjs`)

Claude Code **must** create `tests/damodaran-goldens.test.mjs` verifying all 5 vectors to within `1e-6` relative tolerance:

1. **Golden Vector 1 — Accounting Clean-Up (R&D + Operating Leases + $IC_0$):**
   - Inputs: `revenue0 = 1000`, `ebitReported = 120`, `bookEquity = 400`, `bookDebtExLeases = 100`, `cashTotal = 150`, `operatingLeaseLiabilities = 50` (balance-sheet mode, $k_{d,\text{pre-tax}} = 0.06$), `rdCurrent = 100`, `rdHistory (L=4) = [80, 60, 40, 20]`.
   - Expected:
     - `pvol = 50`, `leaseEbitDelta = 0.06 * 50 = 3.0`, `bookDebtAdj = 150`.
     - `rdAmortization0 = (80 + 60 + 40 + 20) / 4 = 50.0`.
     - `researchAsset = 100 + 80*(3/4) + 60*(2/4) + 40*(1/4) + 20*(0/4) = 100 + 60 + 30 + 10 + 0 = 200.0`.
     - `rdEbitDelta = 100 - 50 = 50.0`.
     - `ebitAdj = 120 + 3 + 50 = 173.0`.
     - `bookEquityAdj = 400 + 200 = 600.0`.
     - `investedCapital0 = 600 + 150 - 150 = 600.0`.

2. **Golden Vector 2 — Bottom-Up Beta, Synthetic Rating & Low-EBIT Tax Shield Proration:**
   - Inputs: Single segment ($\beta_{\text{reg}} = 1.20$, $t_{\text{sector}} = 0.25$, $(D/E)_{\text{sector}} = 0.25$, $(\text{Cash}/\text{FV})_{\text{sector}} = 0.10$); $R_f = 0.04$, $ERP_{\text{firm}} = 0.045$, $t_{\text{marginal}} = 0.25$; $E_{\text{market}} = 8000$ (Large tier), $BookDebt = 2000$, $InterestExpense = 100$, $T = 4$, $EBIT_{\text{adj}} = 60$ ($0 < EBIT < InterestExpense$).
   - Expected:
     - $\beta_u = 1.20 / (1 + 0.75 \times 0.25) = 1.20 / 1.1875 = 1.0105263158$.
     - $\beta_{\text{pure}} = 1.0105263158 / 0.90 = 1.1228070175$.
     - $ICR = 60 / 100 = 0.60 \implies$ Large-cap tier `0.20–0.65` $\implies$ Synthetic Rating **`C`**, `defaultSpread = 0.1250`, $k_{d,\text{pre-tax}} = 0.04 + 0.1250 = 0.1650$.
     - Prorated tax shield $= 0.25 \times (60 / 100) = 0.15 \implies k_{d,\text{after-tax}} = 0.1650 \times (1 - 0.15) = 0.14025$.
     - $D_{\text{market}} = 100 \cdot \frac{1 - 1.165^{-4}}{0.165} + \frac{2000}{1.165^4} = 277.081115 + 1085.751018 = 1362.832133$.
     - $\beta_L = 1.1228070175 \times (1 + 0.75 \times \frac{1362.832133}{8000}) = 1.26625989$.
     - $k_e = 0.04 + 1.26625989 \times 0.045 = 0.09698170$.

3. **Golden Vector 3 — 12-Year Custom Fade, NOL State Machine & No-Moat Terminal Value:**
   - Inputs: $N = 12$, `revenue0 = 100`, `ic0 = 50`, `nol0 = 20`, Growth `custom-then-fade` `[0.20, 0.15]` ($K=2$), hold to $F=4$ (`[0.20, 0.15, 0.15, 0.15]`), fade $4 \to 12$ to $g_\infty = 0.03$; Margin `[-0.10, 0.00, 0.10, ...]` (`EBIT_1 = -12`, `EBIT_2 = 0`, `EBIT_3 = 15.87`), `tax = 0.25` flat, `lag = 0`, `no-moat` ($ROIC_\infty = WACC_\infty = 0.09$).
   - Expected:
     - Year 1: $R_1 = 120$, $EBIT_1 = -12 \implies \text{Taxes}_1 = 0$, $NOL_1 = 20 + 12 = 32$.
     - Year 2: $R_2 = 138$, $EBIT_2 = 0 \implies \text{Taxes}_2 = 0$, $NOL_2 = 32$.
     - Year 3: $R_3 = 158.70$, $EBIT_3 = 15.87 \implies \text{TaxableIncome}_3 = 0$, $\text{Taxes}_3 = 0$, $NOL_3 = 32 - 15.87 = 16.13$.
     - Terminal: $RR_\infty = 0.03 / 0.09 = 1/3$, $TV_{12} = NOPAT_{13}(1 - 1/3)/(0.09 - 0.03) = NOPAT_{13} / 0.09$.

4. **Golden Vector 4 — Negative Terminal Growth Edge Case ($g_\infty \le 0$):**
   - Inputs: $NOPAT_{11} = 100$, $WACC_\infty = 0.09$, $g_\infty = -0.02$, $ROIC_\infty = 0.09$.
   - Expected: $RR_\infty = 0$ (NOT $-0.02 / 0.09$), $FCFF_{11} = 100$, $TV_{10} = 100 / (0.09 - (-0.02)) = 100 / 0.11 = 909.090909$.

5. **Golden Vector 5 — Distress Truncation + Dilution-Adjusted Black-Scholes Bridge:**
   - Inputs: `goingConcernEV = 1000`, `pFail = 0.20`, `proceedsFail = 200`, `cashTotal = 150`, `dMarket = 300`, `primaryShares = 90`, `unvestedRSUs = 10` ($N_{\text{primary}} = 100$), `options = { count: 10, strike: 5, years: 4, vol: 0.40 }`, `riskFreeRate = 0.04`, anchor $S = 8.00$.
   - Expected:
     - `valueOpAssets = 1000 * 0.8 + 200 * 0.2 = 840`.
     - `totalEquity = 840 + 150 - 300 = 690`.
     - $S_{\text{adj}} = (8 \times 100 + 5 \times 10) / 110 = 7.72727273$, $r = \ln(1.04) = 0.03922071$, Black-Scholes call on $(S_{\text{adj}}, K=5, T=4, r, \sigma=0.40) \times 10 \implies \text{ValueOfOptions}$, subtracted from `690`, divided by `100` primary+RSU shares.
