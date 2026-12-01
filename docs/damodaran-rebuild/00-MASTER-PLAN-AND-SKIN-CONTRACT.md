# Damodaran FCFF Valuation Pipeline Rebuild — Master Plan & Skin Preservation Contract

This specification suite governs the rebuild of Valuation Lab from its current fragmented, per-ticker-patched engines into a unified, rigorous **Aswath Damodaran `fcffginzu` valuation pipeline**, while preserving **100% of the approved Annual Report visual design, six color themes, typography, bilingual switcher, and interactive animations**.

---

## 1. Architecture Shift: From Fragmented Engines to a Unified 6-Stage Pipeline

### What Exists Today (Problems)
1. **Fragmented Engines:** `dist/engine.js` (scalar/historical), `dist/current-model.js` (Guided wrapper), `dist/research-model.js` (Year-by-year dispatcher), plus ~75 bespoke per-ticker JS files (`mcd-financial-engine.js`, `uber-financial-engine.js`, `nflx-financial-engine.js`, `arm-financial-engine.js`, `crdo-financial-engine.js`, etc.).
2. **Missing Accounting Clean-Up:** Operating leases (`PVOL`) are omitted from debt and EBIT even when `operatingLeaseLiabilityTotal` exists in JSON; R&D capitalization is absent despite 10-year `researchAndDevelopment` series in `company-history.json`; `IC_0` (opening invested capital) and noncurrent marketable securities are omitted from the core engine.
3. **Oversimplified WACC:** `waccWorksheet` in `current-model.js` adds `countryPremium` outside beta, has no Bottom-Up Beta builder, no Synthetic Credit Rating (`AAA`–`D`), applies `costOfDebt * (1 - tax)` unconditionally to money-losing firms, ignores synthetic bond market value of debt ($D_{\text{market}}$), holds WACC flat forever, and `engine.js` ignores time-varying terminal WACC.
4. **Missing Core Forecast Mechanics:** No effective-to-marginal tax fade, no NOL carryforward state machine, no `lag = 0 | 1` reinvestment timing, no open $N$-year horizon with custom explicit years + custom fade start, no $g_\infty \le R_f$ clamp, no No-Moat ($ROIC_\infty = WACC_\infty$) default, and a negative-$g_\infty$ bug (`1 - g/roic > 1`).
5. **Missing Equity Bridge & Companion Tools in Studio:** No probability-of-failure ($p_{\text{fail}}$) distress adjustment, no universal dilution-adjusted Black-Scholes employee options module, no `G-01`–`G-08` guardrails, no Reverse DCF in Studio, and no 2D 5×5 Sensitivity Heatmap.

### Target Architecture (6 Clean ES Modules in `dist/`)

```
  Raw Filing / TTM Snapshot + Reference Tables (dist/data/damodaran-reference-tables.json)
       │
       ▼
  1. dist/damodaran-cleanup.js      TTM flows, latest BS stocks, Operating Leases (PVOL),
       │                            R&D Capitalization (L = 2..10 yrs), SBC rule, Base IC_0
       ▼
  2. dist/damodaran-wacc.js         Currency-matched R_f, rev-weighted ERP_firm, Bottom-Up Beta,
       │                            Synthetic Rating k_d + low-EBIT shield proration,
       │                            Market D & E weights, Dynamic WACC fade (F -> M -> WACC_inf)
       ▼
  3. dist/damodaran-fcff.js         Open N-year horizon (default 10; any int 3..30),
       │                            Flexible custom years (1..K) + custom fade start (F -> M),
       │                            Tax fade + NOL State Machine, Lag 0/1 reinvestment,
       │                            Rolling IC_t & ROIC_t, Strict Terminal Value (Moat lock)
       ▼
  4. dist/damodaran-bridge.js       Distress truncation (p_fail), Market-Value Bridge,
       │                            Universal Dilution-Adjusted Black-Scholes Options,
       │                            Primary Shares + Unvested RSUs, Equity-as-Call-Option check
       ▼
  5. dist/damodaran-guardrails.js   Automated G-01..G-08 validation & warning system
       │
       ▼
  6. dist/damodaran-companions.js   Reverse DCF Bisection Solver, 5x5 Sensitivity Heatmap,
                                    and Monte Carlo adapter for dist/simulation.js
```

All six modules are orchestrated through a single pure entry point:
- **`dist/damodaran-engine.js`** exports `valueDamodaranCompany(snapshot, config, options)` returning a complete deterministic valuation, stage-by-stage audit trail, `guardrails`, and `equityBridge`.
- **Both** Studio **Guided** (`dist/guided.js`) and Studio **Year-by-year** (`dist/research-view.js`) call `valueDamodaranCompany` (with Year-by-year simply setting `mode: 'full-explicit'` for its editable table rows while inheriting the exact same Clean-Up, WACC, NOL, Terminal, Distress, Black-Scholes, and Guardrail logic).
- **Historical** mode (`dist/app.js` / `dist/engine.js` / `dist/data/companies.json` / `dist/data/research-versions/*`) remains untouched as the retrospective teaching lab, **except** fixing the `engine.js` bug where terminal value ignored `yearlyOverrides.at(-1).wacc` if explicitly provided, or keeping `engine.js` strictly isolated for Historical snapshots only.

---

## 2. Ordered 6-Phase Execution Plan

Follow `AGENTS.md` strictly on every phase:
- Run tests **only** via `npm run test:files -- <explicit test files>`.
- Never run bare `node --test`, never run overlapping test commands, and never increase concurrency/memory flags.

| Phase | Scope & Deliverables | Spec Doc | Verification Gate |
| :--- | :--- | :--- | :--- |
| **Phase 1** | Bundle `dist/data/damodaran-reference-tables.json`; enrich `current-universe.json` via `scripts/build-damodaran-universe.py`; implement & unit-test `dist/damodaran-cleanup.js`. | [01-DATA-AND-ACCOUNTING-CLEANUP.md](./01-DATA-AND-ACCOUNTING-CLEANUP.md) | `npm run test:files -- tests/damodaran-cleanup.test.mjs` |
| **Phase 2** | Implement & unit-test `dist/damodaran-wacc.js` (Bottom-Up Beta, rev-weighted ERP, Synthetic Rating, low-EBIT tax shield proration, synthetic bond $D_{\text{market}}$, fixed-point $PVOL \leftrightarrow k_d$, WACC fade). | [02-WACC-ENGINE-SPEC.md](./02-WACC-ENGINE-SPEC.md) | `npm run test:files -- tests/damodaran-wacc.test.mjs` |
| **Phase 3** | Implement & unit-test `dist/damodaran-fcff.js` (Open $N \in [3, 30]$ horizon, `resolveDriverPath` custom $1\dots K$ + fade-start $F \to M$, NOL state machine, `lag = 0 \| 1`, rolling $IC_t$/$ROIC_t$, strict Terminal Value + No-Moat/Durable-Moat). | [03-FCFF-NOL-AND-FLEXIBLE-HORIZON-SPEC.md](./03-FCFF-NOL-AND-FLEXIBLE-HORIZON-SPEC.md) | `npm run test:files -- tests/damodaran-fcff.test.mjs` |
| **Phase 4** | Implement & unit-test `dist/damodaran-bridge.js`, `dist/damodaran-guardrails.js`, and `dist/damodaran-engine.js` (distress $p_{\text{fail}}$, market bridge, Black-Scholes options, `G-01`..`G-08`, real-options distress check, golden vectors). | [04-DISTRESS-OPTIONS-AND-GUARDRAILS-SPEC.md](./04-DISTRESS-OPTIONS-AND-GUARDRAILS-SPEC.md) | `npm run test:files -- tests/damodaran-bridge.test.mjs tests/damodaran-guardrails.test.mjs tests/damodaran-goldens.test.mjs` |
| **Phase 5** | Implement `dist/damodaran-companions.js` (Reverse DCF, 5×5 Heatmap, Monte Carlo integration); wire into `dist/guided.js`, `dist/research-view.js`, `dist/simulation.js`, and `dist/i18n.js` (EN + 简体中文) honoring the Skin Contract below. | [05-STUDIO-UI-COMPANIONS-AND-GOLDEN-TESTS.md](./05-STUDIO-UI-COMPANIONS-AND-GOLDEN-TESTS.md) | `npm run test:files -- tests/damodaran-companions.test.mjs tests/simulation.test.mjs tests/approved-design.test.mjs tests/decimal-display.test.mjs` |
| **Phase 6** | Migrate all 14+ reviewed companies cleanly onto `damodaran-engine.js`, delete legacy per-ticker fork JS files listed in §4 below, verify `dist/` runs cleanly with zero dead imports. | §4 below + `AGENT-EXECUTION-PLAYBOOK.md` | `npm run test:files -- <all damodaran + UI tests>` |

---

## 3. DO-NOT-BREAK Skin, Theme & Animation Contract

The user explicitly loves the current **Annual Report visual style, 6 themes, typography, layout, and animations**. Every phase that touches UI markup (`Phase 5`–`Phase 6`) **must preserve** the presentation layer by obeying these exact contracts.

### 3.1 Untouched Presentation Files
Do **not** rewrite or restyle:
- `dist/skins/skin-loader.js`
- `dist/skins/skin-motion.js`
- `dist/skins/skin-base.css`
- `dist/skins/report-ux.js`
- `dist/skins/report-interactions.js`
- `dist/skins/report-simulation.js`
- `dist/skins/report-phases.js`
- `dist/skins/report-journey.js`
- `dist/skins/report-mc-guide.js`
- `dist/skins/report-reviewed.js`
- `dist/motion.js`
- `dist/theme-transition.js`
- `dist/approved-foundation.css`, `dist/approved-workspace.css`, `dist/studio.css`, `dist/simulation.css`, `dist/screen-workspace.css`

**Allowed minimal presentation edits:**
1. **`dist/skins/report.css`:** Only **additive** rules at the bottom of `report.css` for the new **Guardrail Pills/Banners** (`.dm-guardrails`, `.dm-guardrail-badge`) and **5×5 Sensitivity Heatmap** (`.dm-heatmap`, `.dm-heatmap-cell`), strictly using existing theme CSS custom properties (`var(--surface)`, `var(--surface-muted)`, `var(--text)`, `var(--muted)`, `var(--accent)`, `var(--chart-two)`, `var(--border)`, `var(--warning)`, `var(--danger)`). Never modify existing palette blocks (`[data-theme="forest|slate|midnight|sand|plum|ocean"]`), font stacks, spacing, or responsive breakpoints.
2. **`dist/skins/report-paths.js`:** Currently hardcodes `maxSet: 5` on `KINDS.growth` (line 58). Update `KINDS.growth.maxSet` to read dynamically from `Number(section.dataset.maxSet) || 30` (defaulting cleanly to the horizon $N$), and adjust `KINDS.growth.field` to match `#growth-year-${year}` for `year >= 2` so custom multi-year growth bar dragging works for any $K \le N$ (e.g., 10, 12, 15 years) with the exact same bar animation!

### 3.2 Required DOM Hooks & Events (Must Be Emitted by Studio Views)

| Skin Module | DOM Selector / Attribute / Event Watched | Required Contract in `guided.js` / `research-view.js` |
| :--- | :--- | :--- |
| `skin-motion.js` | `LISTS = 'body > aside nav, .mode-navigation, [role="tablist"], .workspace-mobile-tabs, .assumption-tabs'` + `SELECTED = ':is(.active, [aria-current="page"], [aria-selected="true"], [aria-pressed="true"])'` | Keep all tablists using `role="tablist"` and child `<button role="tab" aria-selected="true\|false" aria-controls="...">` so the sliding selection indicator (`--sk-ind-x/w`) glides smoothly. |
| `skin-motion.js` | `input[type="range"]` | Keep `min`, `max`, `step`, `value` attributes updated on range sliders so `--sk-fill` tracks the thumb fill. |
| `report-ux.js` | `CHOICES` `<select>` selector list (`#growth-maturity`, `#growth-path-mode`, `#guided-margin-mode`, `#guided-capital-mode`, etc.) | Keep `<select>` elements in the DOM for short discrete choices (e.g. lag `0 \| 1`, moat `no-moat \| durable-moat`, heatmap toggle) and trigger/listen to native `change` events. Add new compact `<select>` IDs to `CHOICES` only if pill conversion is desired, OR render inside standard `<details>` / `.driver-card`. |
| `report-ux.js` | `[role="tab"][aria-selected="true"]` + `aria-controls` | Switching tabs automatically triggers the `420ms cubic-bezier(.16, 1, .3, 1)` directional slide on the controlled `[role="tabpanel"]`. |
| `report-interactions.js` | `.guided-screen .driver-number input[type="number"]`, `.operating-timing-inputs input[type="number"]`, `.annual-growth-inputs input[type="number"]` + `precisionInputAttributes` | Use `precisionInputAttributes(val, scale)` and `bindPrecisionInputs(app)` from `dist/number-display.js` on all numeric inputs so click-drag scrubbing, floating value bubbles, and 2-decimal blur / full-precision focus keep working identically. |
| `report-paths.js` | `.growth-path-controls`, `.margin-phase-controls`, `.capital-phase-controls` with `data-path`, `data-start`, `data-mature`, `data-set-years` | Continue publishing `data-path` (JSON array of annual numbers), `data-start`, `data-mature`, and `data-set-years` on every calculation so the interactive bar-path charts stay synchronized. |
| `report-journey.js` | `#guided-results[data-bridge]` and `#guided-results[data-sensitivity]` | Continue writing the exact `data-bridge` JSON shape (`forecastPV`, `terminalPV`, `enterprise`, `equity`, `perShare`, `years`, `currency`, `revenue0`, `revenueN`, `ebit0`, `ebitN`, `reinvestment`) and `data-sensitivity` JSON array on `#guided-results` so the waterfall bridge, tornado chart, and reality check continue animating. |
| `report-simulation.js` & `simulation-view.js` | `#simulation-lab`, `#research-simulation-root`, `#mc-chart`, `#mc-particles`, `#mc-play`, `#mc-skip` | Never rename `#mc-*` IDs or `.mc-bin` classes; Monte Carlo results feed `mountSimulation` / `mountAnnualResearchSimulation` unchanged so the 6-second raindrop replay works identically. |
| `skin-motion.js` / `guided.js` | `window.dispatchEvent(new CustomEvent('valuation:guided-render'))` & `'valuation:tab-change'` | Keep dispatching both events on render and route changes. |

### 3.3 Six Themes & Bilingual Support
- Never hardcode hex colors in JS or HTML strings; always use theme semantic CSS variables.
- Every user-visible label, guardrail message, tooltip, and companion-module heading added in Phase 5 must include both **English (`en`)** and **Simplified Chinese (`zh-Hans`)** translations in `dist/locales/` and `data-i18n` attributes so the corner language button works without missing keys.

---

## 4. Legacy `dist/` Per-Ticker Fork Retirement Manifest (Execute in Phase 6)

**Do NOT delete these files until Phase 6**, after `dist/research-model.js` and `dist/research-view.js` have been migrated to `dist/damodaran-engine.js` and no remaining file imports them.

Once migrated, remove these obsolete per-ticker fork engines, claims overlays, and registries from `dist/`:
- `dist/amat-research-claims.js`, `dist/amat-research-registry.js`
- `dist/amd-operating.js`, `dist/amd-periods.js`, `dist/amd-research-registry.js`
- `dist/arm-error-pairs.js`, `dist/arm-financial-engine.js`, `dist/arm-messages.js`, `dist/arm-research-model.js`, `dist/arm-research-registry.js`, `dist/arm-validation.js`
- `dist/asml-research-claims.js`, `dist/asml-research-registry.js`
- `dist/camt-funding.js`, `dist/camt-research-registry.js`
- `dist/cdns-opening-stub.js`, `dist/cdns-research-claims.js`, `dist/cdns-research-registry.js`, `dist/cdns-research-view.js`
- `dist/ceva-error-pairs.js`, `dist/ceva-messages.js`, `dist/ceva-research-registry.js`, `dist/ceva-research-view.js`, `dist/ceva-valuation.js`
- `dist/crdo-financial-engine.js`, `dist/crdo-research-model.js`, `dist/crdo-research-registry.js`
- `dist/fn-operating-cash.js`, `dist/fn-option-allocation.js`, `dist/fn-research-claims.js`, `dist/fn-research-registry.js`
- `dist/incremental-messages.js`, `dist/incremental-registry.js`, `dist/incremental-research-claims.js`, `dist/incremental-research-identity.js`, `dist/incremental-research-registry.js`, `dist/incremental-research-view.js`, `dist/incremental-research.js`
- `dist/keys-error-pairs.js`, `dist/keys-financial-engine.js`, `dist/keys-messages.js`, `dist/keys-research-model.js`, `dist/keys-research-registry.js`, `dist/keys-research-view.js`, `dist/keys-validation.js`
- `dist/lrcx-research-claims.js`, `dist/lrcx-research-registry.js`
- `dist/mcd-financial-engine.js`, `dist/mcd-messages.js`, `dist/mcd-research-model.js`, `dist/mcd-research-registry.js`, `dist/mcd-research-view.js`
- `dist/mrvl-operating.js`, `dist/mrvl-research-registry.js`, `dist/mrvl-research-view.js`
- `dist/nflx-financial-engine.js`, `dist/nflx-messages.js`, `dist/nflx-research-model.js`, `dist/nflx-research-registry.js`, `dist/nflx-research-view.js`
- `dist/nvmi-conditional-allocation.js`, `dist/nvmi-conditional-view.js`, `dist/nvmi-funding.js`, `dist/nvmi-research-registry.js`
- `dist/onto-funding.js`, `dist/onto-research-registry.js`
- `dist/rmbs-financial-engine.js`, `dist/rmbs-messages.js`, `dist/rmbs-research-model.js`, `dist/rmbs-research-registry.js`, `dist/rmbs-research-view.js`
- `dist/sndk-financial-engine.js`, `dist/sndk-messages.js`, `dist/sndk-research-model.js`, `dist/sndk-research-registry.js`, `dist/sndk-research-view.js`
- `dist/snps-opening-stub.js`, `dist/snps-research-claims.js`, `dist/snps-research-registry.js`, `dist/snps-research-view.js`
- `dist/uber-financial-engine.js`, `dist/uber-messages.js`, `dist/uber-research-model.js`, `dist/uber-research-registry.js`, `dist/uber-research-view.js`
- `dist/umc-financial-engine.js`, `dist/umc-messages.js`, `dist/umc-research-model.js`, `dist/umc-research-registry.js`, `dist/umc-research-view.js`
- Legacy test files tied solely to those deleted per-ticker engines (`tests/arm-engine.test.mjs`, `tests/keys-engine.test.mjs`, `tests/mcd-engine.test.mjs`, `tests/nflx-financial-engine.test.mjs`, `tests/sndk-engine.test.mjs`, `tests/uber-financial-engine.test.mjs`, `tests/umc-engine.test.mjs`).

*(Verify zero imports remain across `dist/` and `tests/` with a script before deleting in Phase 6.)*
