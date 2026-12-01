# Phase 3 Spec: Open-Horizon FCFF Engine, NOL State Machine & Terminal Value (`damodaran-fcff.js`)

Implements **Rulebook Section 3 (Core Operating Assumptions & Cash Flow Engine)** and **Section 4 (Terminal Value Engine)**, plus the user's explicit **Flexible Horizon & Custom Fade-Start** requirements.

---

## 1. Open Horizon & Custom Fade-Start Requirements

1. **Default Horizon:** $N = 10$ years.
2. **Open Horizon Choice ($N$):** Users can enter **any integer $N \in [3, 30]$** (e.g., `5` for mature firms, `10` default, `12`, `15`, `20`, or any custom integer), rather than being restricted to `[10, 15, 20]`.
3. **Custom Explicit Years + Custom Fade-Start ($K, F, M$):**
   For any operating driver (Revenue Growth, Pre-Tax Operating Margin, Tax Rate, Sales-to-Capital, and WACC), the user can:
   - Use **Damodaran Default (`hold-and-fade`)**: e.g. hold $g_{\text{high}}$ through Year $F$ (default Year 5 for $N=10$; configurable), then fade linearly to mature target by Year $M$ (default $M = N$).
   - **Custom Explicit Years up to Year $K$ (`custom-then-fade`)**: Type explicit annual values for Years $1 \dots K$ ($1 \le K \le N$), optionally hold Year-$K$ value through `fadeStartYear` $F$ ($K \le F \le M$), and linearly fade from Year $F$ down to the terminal/mature target by `maturityYear` $M$ ($F \le M \le N$). If $M < N$, hold the mature target for Years $M+1 \dots N$.
   - **Full Explicit (`full-explicit`)**: Set all Years $1 \dots N$ explicitly (used by Year-by-year table editing).

---

## 2. Unified `DriverPathSpec` & `resolveDriverPath` Algorithm

Every driver path uses a single pure schema:
```js
{
  mode: 'hold-and-fade' | 'custom-then-fade' | 'full-explicit',
  explicitYears: [/* values for Years 1..K */], // for hold-and-fade (length 1) or custom-then-fade (length K) or full-explicit (length N)
  fadeStartYear: 5,       // integer F in [0, N]; 0 means start fading immediately from startAnchor (e.g. margin from m_0)
  maturityYear: 10,       // integer M in [max(1, F), N]; year the path reaches targetValue
  targetValue: 0.025      // value at maturityYear and held through Year N
}
```

### Exact `resolveDriverPath(spec, N, startAnchor)` Rules
Let $K = \text{explicitYears.length}$, $F = \text{spec.fadeStartYear}$, $M = \text{spec.maturityYear}$, $V_{\text{target}} = \text{spec.targetValue}$.

- **Validation invariants:**
  - $N \in \mathbb{Z}$, $3 \le N \le 30$.
  - $0 \le F \le M \le N$.
  - If `mode === 'full-explicit'`: require $K === N$.
  - If `mode === 'custom-then-fade'`: require $1 \le K \le N$ and $F \ge K$.
  - If `mode === 'hold-and-fade'`: require `highValue` (or `explicitYears[0]`) if $F \ge 1$; if $F === 0$ (immediate start-to-target glide, e.g. margin starting from $m_0$), `anchorValue = startAnchor`.

- **Per-year calculation for $t = 1 \dots N$:**
  1. If `mode === 'full-explicit'`: `out[t-1] = spec.explicitYears[t-1]`.
  2. Else if $t \le K$: `out[t-1] = spec.explicitYears[t-1]`.
  3. Else if $t \le F$: `out[t-1] = spec.explicitYears[K - 1]` (holds the last custom/high year through Year $F$).
  4. Else if $t \le M$ (fade window, where $M > F$):
     Let $V_F = F === 0 ? \text{startAnchor} : \text{spec.explicitYears}[\min(K, F) - 1]$ (which equals `explicitYears[K - 1]` since $F \ge K$).
     $$\text{out}[t - 1] = V_F + (V_{\text{target}} - V_F) \cdot \frac{t - F}{M - F}$$
  5. Else ($t > M$):
     `out[t-1] = V_target`.

### Worked Off-by-One Verification Examples
- **Example A ($N = 10$, Growth `hold-and-fade`, $g_{\text{high}} = 0.20$, $K=1$, $F=5$, $M=10$, $g_\infty = 0.03$):**
  - Years 1–5: `[0.20, 0.20, 0.20, 0.20, 0.20]`
  - Years 6–10 ($t = 6..10$, $(t-5)/5 = 0.2, 0.4, 0.6, 0.8, 1.0$): `[0.166, 0.132, 0.098, 0.064, 0.030]`.
  - Notice Year 10 reaches $g_\infty = 0.030$ cleanly with zero jump to $R_{11}$!
- **Example B ($N = 12$, Custom 3 years `[0.30, 0.25, 0.20]`, hold until $F = 4$, fade to $M = 12$, $g_\infty = 0.03$):**
  - Years 1–3: `0.30, 0.25, 0.20` (custom)
  - Year 4: `0.20` (held at Year-3 value through $F=4$)
  - Years 5–12 ($8$ fade steps): linear fade from `0.20` down to `0.03` at Year 12.
- **Example C ($N = 15$, Operating Margin from $m_0 = -0.05$, $F = 0$, $M = 8$, $m_{\text{target}} = 0.20$):**
  - Year 1 ($t=1$): $-0.05 + (0.20 - (-0.05)) \cdot \frac{1}{8} = -0.01875$
  - Year 8 ($t=8$): $0.20$
  - Years 9–15: held at `0.20`.
- **Example D (Tax Rate $t_{\text{eff}} = 0.12$, $t_{\text{marginal}} = 0.25$, $N = 10$, $F = 5$, $M = 10$):**
  - Years 1–5: `0.12` (subject to NOL state machine below)
  - Years 6–10: linear fade `0.146, 0.172, 0.198, 0.224, 0.250`.

---

## 3. Annual Cash Flow, NOL & Invested Capital Loop

Given resolved arrays `growth[0..N-1]`, `margin[0..N-1]`, `taxRate[0..N-1]`, `salesCapital[0..N-1]`, `wacc[0..N-1]`, plus `cleanBase` (`revenue0`, `investedCapital0`) and `nol0` ($\ge 0$):

Initialize:
- `revenuePrev = cleanBase.revenue0`
- `icPrev = cleanBase.investedCapital0`
- `nolPrev = nol0`
- `discountFactor = 1.0`
- `pvExplicit = 0.0`

Pre-compute revenues $R_1 \dots R_N$ and $R_{N+1} = R_N \cdot (1 + g_\infty)$ so `lag = 1` can look ahead to $R_{t+1}$:
```js
const revenues = [];
let rev = cleanBase.revenue0;
for (let t = 1; t <= N; t++) {
  rev = rev * (1 + growth[t - 1]);
  revenues.push(rev);
}
const revenueTerminal = revenues[N - 1] * (1 + terminal.growth);
```

Now for each forecast year $t = 1 \dots N$:
1. **Revenue & EBIT:**
   - $R_t = \text{revenues}[t - 1]$
   - $EBIT_t = R_t \cdot m_t$
2. **NOL Tax State Machine (Rulebook §3.2):**
   - If $EBIT_t \le 0$:
     - $\text{Taxes}_t = 0$
     - $NOL_t = NOL_{t-1} + |EBIT_t|$
     - $\text{TaxableIncome}_t = 0$
   - Else if $EBIT_t > 0$ and $NOL_{t-1} > 0$:
     - $\text{TaxableIncome}_t = \max(0, EBIT_t - NOL_{t-1})$
     - $NOL_t = \max(0, NOL_{t-1} - EBIT_t)$
     - $\text{Taxes}_t = \text{TaxableIncome}_t \cdot t_t$
   - Else ($EBIT_t > 0$ and $NOL_{t-1} = 0$):
     - $\text{TaxableIncome}_t = EBIT_t$
     - $NOL_t = 0$
     - $\text{Taxes}_t = EBIT_t \cdot t_t$
   - After-tax operating income:
     $$NOPAT_t = EBIT_t - \text{Taxes}_t$$
3. **Reinvestment (Supporting `lag = 0` and `lag = 1`):**
   - Let `deltaRev`:
     - If `reinvestmentLag === 0` (default): $\Delta R_t = R_t - R_{t-1}$ (where $R_0 = \text{revenue0}$).
     - If `reinvestmentLag === 1` (infrastructure/capacity-first buildout): $\Delta R_t = R_{t+1} - R_t$ (where $R_{N+1} = \text{revenueTerminal}$).
   - Contraction handling:
     - If `contractionPolicy === 'zero-floor'` (Damodaran standard): $\text{Reinvestment}_t = \max\!\left(0,\; \frac{\Delta R_t}{StC_t}\right)$.
     - If `contractionPolicy === 'release-capital'` (explicit analyst option): $\text{Reinvestment}_t = \frac{\Delta R_t}{StC_t}$.
   - Optional explicit dollar investment override (`directReinvestment[t-1]` when user enters dollar CapEx/WC in Year-by-year mode): overrides $\Delta R_t / StC_t$ while computing `impliedSalesCapital = deltaRev / directReinvestment` as a diagnostic.
4. **FCFF, Rolling Invested Capital & Implied ROIC:**
   - $FCFF_t = NOPAT_t - \text{Reinvestment}_t$
   - $IC_t = IC_{t-1} + \text{Reinvestment}_t$
   - Implied Annual ROIC (diagnostic output):
     - $ROIC_{\text{end},t} = IC_t > 0 ? \frac{NOPAT_t}{IC_t} : \text{null}$
     - $ROIC_{\text{beg},t} = IC_{t-1} > 0 ? \frac{NOPAT_t}{IC_{t-1}} : \text{null}$
5. **Compounded Discount Factor (Supports Changing WACC):**
   - $DF_t = \prod_{i=1}^{t} \frac{1}{1 + WACC_i}$ (iteratively `discountFactor *= 1 / (1 + wacc[t - 1])`, stored as `df = 1 / cumulativeCompound` or direct product)
   - $PV_t = FCFF_t \cdot DF_t$
   - $PV_{\text{explicit}} += PV_t$

---

## 4. Terminal Value Engine (Year $N+1$ to $\infty$)

Implements **Rulebook Section 4** with strict mathematical discipline:

1. **Terminal Growth Cap (`G-01`):**
   $$g_\infty \le R_f$$
   If $g_\infty > R_f$, hard-block in `damodaran-guardrails.js` (`G-01`) with a 1-click "Clamp $g_\infty$ to $R_f$" helper.
2. **Gordon Growth Denominator (`G-02`):**
   Require $WACC_\infty > g_\infty$.
3. **Terminal Operating Income ($NOPAT_{N+1}$):**
   $$R_{N+1} = R_N \cdot (1 + g_\infty)$$
   $$NOPAT_{N+1} = R_{N+1} \cdot m_{\text{target}} \cdot (1 - t_\infty)$$
   *(Default $t_\infty = t_{\text{marginal}}$; if user overrides $t_\infty < t_{\text{marginal}}$, trigger warning `G-06`.)*
4. **Terminal Reinvestment Rate ($RR_\infty$) & Moat Mode:**
   - **Never** use an exit multiple.
   - **Moat Modes:**
     - `no-moat` (**Default**): Locks $ROIC_\infty = WACC_\infty$ (competition erodes excess returns). Note that when $ROIC_\infty = WACC_\infty$, terminal value mathematically equals $NOPAT_{N+1} / WACC_\infty$ regardless of $g_\infty$!
     - `durable-moat`: User sets explicit $ROIC_\infty$ (or $WACC_\infty + \text{spread}$, e.g. 12%–20%), checked against $ROIC_\infty > g_\infty$ and guardrail `G-04`.
   - **Negative/Zero Growth Edge Case (Fixes legacy `engine.js` bug):**
     $$RR_\infty = \begin{cases} 0 & \text{if } g_\infty \le 0 \\ \dfrac{g_\infty}{ROIC_\infty} & \text{if } g_\infty > 0 \end{cases}$$
   - **Guardrail `G-03`:** Block any state where $g_\infty > 0$ and $RR_\infty = 0$ (no free perpetual growth).
5. **Terminal Cash Flow & Present Value:**
   $$FCFF_{N+1} = NOPAT_{N+1} \cdot (1 - RR_\infty)$$
   $$TV_N = \frac{FCFF_{N+1}}{WACC_\infty - g_\infty}$$
   $$PV(TV) = TV_N \cdot DF_N$$
   $$\text{GoingConcernEV} = PV_{\text{explicit}} + PV(TV)$$

---

## 5. Exports (`dist/damodaran-fcff.js`)

```js
export function resolveDriverPath(spec, horizonYears, startAnchor)
export function forecastFCFF({ cleanBase, waccSchedule, operatingConfig, terminalConfig, nol0 })
```

Verify that `forecastFCFF` produces complete, finite year-by-year rows (`year`, `revenue`, `growth`, `margin`, `ebit`, `nolOpening`, `nolEnding`, `taxableIncome`, `taxRate`, `taxes`, `nopat`, `reinvestment`, `fcff`, `investedCapital`, `impliedROIC`, `salesCapital`, `wacc`, `discountFactor`, `pv`) plus `terminal`, `pvExplicit`, `pvTerminal`, `goingConcernEV`, and `tvShare`.
