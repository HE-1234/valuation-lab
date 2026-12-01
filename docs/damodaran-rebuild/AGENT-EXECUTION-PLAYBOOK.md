# Agent Execution Playbook — Damodaran FCFF Rebuild (Codex & Claude Code)

Use this playbook to run the full Damodaran `fcffginzu` rebuild autonomously with **Codex** (using the Master Prompt below) or phase-by-phase with **Codex / Claude Code**.

---

## Mandatory Rules (Read First)
1. **Follow `AGENTS.md` strictly:**
   - Never run bare `node --test`.
   - Always run tests via `npm run test:files -- <explicit test files>` (runs 1 file at a time with 2 GiB heap limit and 120s timeout), and run `npm test` only once broad changes justify the full suite.
   - Never run overlapping test commands.
2. **Respect the Skin Preservation Contract (`docs/damodaran-rebuild/00-MASTER-PLAN-AND-SKIN-CONTRACT.md` §3):**
   - Do **not** replace `dist/skins/*`, theme CSS variables, fonts, `motion.js`, or `report-ux.js`/`report-simulation.js`/`report-interactions.js`.
   - Keep all `role="tablist"`, `aria-selected`, `CHOICES` `<select>`, `input[type="range"]`, `data-path`, `data-bridge`, `data-sensitivity`, and `#mc-*` contracts intact so the Annual Report style, 6 themes, sliding pills, bar scrubbers, and 6-second Monte Carlo rain animation continue working untouched.
3. **Refresh to Latest Data Without Fabricating Facts:**
   - Pull all newly filed SEC EDGAR `10-K`/`10-Q` (and foreign `20-F`/`6-K` IR releases), latest Treasury/sovereign yields, corporate bond spreads, and dated stock quotes through today's date. Missing undisclosed fields stay `null`—never invent numbers.

---

## Option A: Single End-to-End Master Prompt (For Autonomous Codex Runs)

Paste this prompt directly into Codex:

```text
Read `AGENTS.md`, `README.md`, and the entire specification suite in `docs/damodaran-rebuild/` (`00-MASTER-PLAN-AND-SKIN-CONTRACT.md` through `05-STUDIO-UI-COMPANIONS-AND-GOLDEN-TESTS.md`) before editing any code.

Your goal is to rebuild Valuation Lab's valuation pipeline to faithfully follow Aswath Damodaran's `fcffginzu` framework AND refresh all company/market data to the latest available filings and market rates as of today, while strictly preserving 100% of the existing Annual Report visual aesthetic, 6 color themes, typography, layout, and animations.

Non-negotiable constraints:
1. **Preserve the Visual Design & Animations (`00-MASTER-PLAN-AND-SKIN-CONTRACT.md` §3):** Do NOT alter the 6 themes, fonts, CSS palettes, `dist/skins/skin-loader.js`, `skin-motion.js`, `skin-base.css`, `report-ux.js`, `report-interactions.js`, `report-simulation.js`, `report-phases.js`, `report-journey.js`, or `motion.js`. Keep all `role="tablist"`, `CHOICES` `<select>`, `input[type="range"]`, `data-path`, `data-bridge`, `data-sensitivity`, and `#mc-*` DOM contracts working so sliding tabs/pills, numeric scrubbing, bar animations, and the 6-second Monte Carlo falling-rain replay work identically. Only add minimal theme-variable CSS at the bottom of `dist/skins/report.css` for `.dm-guardrails` and `.dm-heatmap`, and update `dist/skins/report-paths.js` so `KINDS.growth.maxSet` adapts dynamically to the open horizon `N`.
2. **Follow `AGENTS.md` Test Policy:** Run phase checks strictly with `npm run test:files -- <explicit test files>` (one process at a time, never bare `node --test`, never overlapping test runs). Run `npm test` once at the end of Phase 6.
3. **Refresh to Latest Data (`01-DATA-AND-ACCOUNTING-CLEANUP.md` §1–§2):** Query SEC EDGAR (with a proper `User-Agent` header at <= 5 req/s) and official issuer filings through today's date to update `scripts/guided-filing-data/*.json`, `dist/data/current-universe.json`, `dist/data/company-history.json` (if new FY 10-Ks/20-Fs were filed), `dist/data/current-market-references.json`, and `dist/data/damodaran-reference-tables.json` (latest 10Y yields, spreads, Damodaran sector betas/CRP, and dated `referenceQuote` share prices). Never fabricate undisclosed fields; keep unverified fields `null`.

Execute Phases 1 through 6 in order, passing each phase's `npm run test:files` gate before starting the next:
- **Phase 1:** Refresh data to latest filings/rates, build `dist/data/damodaran-reference-tables.json`, and implement `dist/damodaran-cleanup.js` (TTM, operating lease PVOL, R&D capitalization L=2..10, SBC expensed, IC_0) + `tests/damodaran-cleanup.test.mjs`.
- **Phase 2:** Implement `dist/damodaran-wacc.js` (currency-matched R_f, rev-weighted ERP_firm, cash-stripped multi-segment Bottom-Up Beta, Large/Small ICR synthetic ratings, low/negative-EBIT tax-shield proration, synthetic bond market debt D, k_d <-> PVOL fixed point, and dynamic WACC fade to WACC_inf) + `tests/damodaran-wacc.test.mjs`.
- **Phase 3:** Implement `dist/damodaran-fcff.js` (open integer horizon N=3..30 with 10 default, custom explicit years 1..K + custom fade-start F->M, NOL tax state machine, lag 0|1 reinvestment, rolling IC_t & ROIC_t, strict Terminal Value with g_inf <= R_f, negative-g RR_inf=0 fix, and No-Moat ROIC_inf=WACC_inf default vs. Durable-Moat) + `tests/damodaran-fcff.test.mjs`.
- **Phase 4:** Implement `dist/damodaran-bridge.js` (p_fail distress truncation, market-value bridge, universal dilution-adjusted Black-Scholes employee options, primary+RSU shares, Equity-as-a-Call-Option), `dist/damodaran-guardrails.js` (G-01..G-08), and unified `dist/damodaran-engine.js` + `tests/damodaran-bridge.test.mjs`, `tests/damodaran-guardrails.test.mjs`, and `tests/damodaran-goldens.test.mjs` (verifying all 5 Golden Vectors).
- **Phase 5:** Implement `dist/damodaran-companions.js` (Reverse DCF bisection solver, 5x5 sensitivity heatmap, Monte Carlo integration), wire into `dist/simulation.js`, `dist/guided.js`, `dist/research-view.js`, and EN + zh-Hans `dist/locales/`, preserving all skin DOM hooks.
- **Phase 6:** Migrate all companies cleanly onto `dist/damodaran-engine.js`, delete the legacy per-ticker fork files listed in `00-MASTER-PLAN-AND-SKIN-CONTRACT.md` §4, verify zero dead imports, verify all 6 themes + EN/zh-Hans + animations in the browser (`npm start`), and run `npm test`.
```

---

## Option B: Phase-by-Phase Prompts (For Step-by-Step Control)

### Phase 1: Latest Data Refresh & Accounting Clean-Up
> Read `AGENTS.md`, `docs/damodaran-rebuild/00-MASTER-PLAN-AND-SKIN-CONTRACT.md`, and `docs/damodaran-rebuild/01-DATA-AND-ACCOUNTING-CLEANUP.md`.
>
> Execute Phase 1:
> 1. Refresh `scripts/guided-filing-data/*.json`, `dist/data/current-universe.json`, `dist/data/company-history.json` (for any newly filed FY reports), and `dist/data/current-market-references.json` through today's date from SEC EDGAR / official filings & Treasury data.
> 2. Create `dist/data/damodaran-reference-tables.json` with Damodaran's ERP/CRP tables, industry pure-play betas & P/B & median ROICs, and Large/Small-cap ICR synthetic rating cutoff tables.
> 3. Write `scripts/build-damodaran-universe.py` to enrich `dist/data/current-universe.json` with `interestExpense`, `nolCarryforward`, `weightedDebtMaturityYears`, `damodaranMeta`, and dated `referenceQuote` metadata (leaving unknown values `null`, never fabricated).
> 4. Implement `dist/damodaran-cleanup.js` (`standardizeTTM`, `capitalizeOperatingLeases`, `capitalizeRnD`, `cleanBaseYear`) preserving SBC as an operating expense and computing `IC_0`.
> 5. Write comprehensive unit tests in `tests/damodaran-cleanup.test.mjs` and run `npm run test:files -- tests/damodaran-cleanup.test.mjs`.

### Phase 2: Dynamic WACC Engine
> Read `docs/damodaran-rebuild/02-WACC-ENGINE-SPEC.md`.
>
> Execute Phase 2:
> 1. Implement `dist/damodaran-wacc.js` (`computeBottomUpBeta`, `lookupSyntheticRating`, `marketValueOfDebt`, `computeWaccSchedule`).
> 2. Enforce currency matching ($R_f$ sovereign spread stripping for non-AAA currencies), revenue-weighted $ERP_{\text{firm}}$, cash-stripped multi-segment Bottom-Up Beta, Large/Small ICR synthetic ratings, low/negative-EBIT tax-shield proration, synthetic bond $D_{\text{market}}$, deterministic $k_d \leftrightarrow PVOL$ fixed point, and Years $F \to M$ convergence to $WACC_\infty$ (fixing terminal WACC).
> 3. Write unit tests in `tests/damodaran-wacc.test.mjs` (including Golden Vector 2, zero-EBIT and low-EBIT proration, boundary ICR tiers, and fixed-point convergence) and run `npm run test:files -- tests/damodaran-wacc.test.mjs`.

### Phase 3: Open-Horizon FCFF, Custom Fade-Start & NOL Engine
> Read `docs/damodaran-rebuild/03-FCFF-NOL-AND-FLEXIBLE-HORIZON-SPEC.md`.
>
> Execute Phase 3:
> 1. Implement `dist/damodaran-fcff.js` (`resolveDriverPath`, `forecastFCFF`).
> 2. Support open integer horizon $N \in [3, 30]$ (default 10), `hold-and-fade`, `custom-then-fade` (explicit Years $1..K$ + custom fade-start $F \to M$), and `full-explicit`.
> 3. Implement the NOL carryforward state machine, effective-to-marginal tax fade, `lag = 0 | 1` reinvestment, rolling $IC_t$ & implied $ROIC_t$, compounded $DF_t$, strict Terminal Value with `no-moat` ($ROIC_\infty = WACC_\infty$) vs. `durable-moat`, and $g_\infty \le 0 \implies RR_\infty = 0$.
> 4. Write unit tests in `tests/damodaran-fcff.test.mjs` (covering $N=10, 12, 15$, custom $K$ & $F$, Golden Vectors 3 and 4, `lag=1`, and dynamic WACC terminal value) and run `npm run test:files -- tests/damodaran-fcff.test.mjs`.

### Phase 4: Distress, Black-Scholes Bridge, Guardrails & Unified Engine
> Read `docs/damodaran-rebuild/04-DISTRESS-OPTIONS-AND-GUARDRAILS-SPEC.md`.
>
> Execute Phase 4:
> 1. Implement `dist/damodaran-bridge.js` (Layer 1 $p_{\text{fail}}$, Layer 2 market-value bridge with sector $P/B$ scaling, Layer 3 dilution-adjusted Black-Scholes employee options + primary+RSU denominator, and `equityAsCallOption`).
> 2. Implement `dist/damodaran-guardrails.js` (`G-01` through `G-08`).
> 3. Implement `dist/damodaran-engine.js` (`valueDamodaranCompany`) orchestrating Phases 1–4.
> 4. Write unit tests in `tests/damodaran-bridge.test.mjs`, `tests/damodaran-guardrails.test.mjs`, and `tests/damodaran-goldens.test.mjs` (all 5 Golden Vectors from `05-STUDIO-UI-COMPANIONS-AND-GOLDEN-TESTS.md`) and run `npm run test:files -- tests/damodaran-bridge.test.mjs tests/damodaran-guardrails.test.mjs tests/damodaran-goldens.test.mjs`.

### Phase 5: Companion Modules, Studio UI Integration & i18n
> Read `docs/damodaran-rebuild/00-MASTER-PLAN-AND-SKIN-CONTRACT.md` (§3) and `docs/damodaran-rebuild/05-STUDIO-UI-COMPANIONS-AND-GOLDEN-TESTS.md`.
>
> Execute Phase 5:
> 1. Implement `dist/damodaran-companions.js` (`solveReverseDCF`, `computeSensitivityHeatmap`).
> 2. Update `dist/simulation.js` so Monte Carlo trials execute `valueDamodaranCompany` (preserving Mulberry32 seeding, AR(1) paths, and 6-second falling-particle replay).
> 3. Wire the Accounting Clean-Up toggles, Bottom-Up WACC Builder, Open Horizon & Custom Fade-Start ($N, K, F, M$), Lag `0|1`, Moat toggle, Distress/Black-Scholes Bridge, Guardrails `G-01`–`G-08`, Reverse DCF, and 5×5 Heatmap into `dist/guided.js` and `dist/research-view.js`, plus bilingual `en` / `zh-Hans` strings in `dist/locales/`.
> 4. Update `dist/skins/report-paths.js` only so `KINDS.growth` dynamically adapts `maxSet` to horizon $N$, and add minimal CSS-variable-only styles at the bottom of `dist/skins/report.css` for `.dm-guardrails` and `.dm-heatmap`. Do not modify any theme palette, font, or motion behavior.
> 5. Run `npm run test:files -- tests/damodaran-companions.test.mjs tests/simulation.test.mjs tests/approved-design.test.mjs tests/decimal-display.test.mjs`.

### Phase 6: Final Cleanup & Verification
> Read `docs/damodaran-rebuild/00-MASTER-PLAN-AND-SKIN-CONTRACT.md` (§4).
>
> Execute Phase 6:
> 1. Verify all companies in Guided and Year-by-year run through `dist/damodaran-engine.js` with zero imports to the legacy per-ticker fork files listed in §4.
> 2. Delete the legacy per-ticker fork files in `dist/` and obsolete per-ticker fork tests listed in §4.
> 3. Start the local preview (`npm start`) and verify in the browser:
>    - All 6 themes (`Glacier`, `Cobalt Ledger`, `Night Edition`, `Graphite`, `Aubergine`, `Pine`),
>    - EN / 简体中文 corner toggle,
>    - Sliding tabs/pills, numeric scrubbing, path charts for $N=10, 12, 15$, and the 6-second Monte Carlo falling-rain replay.
> 4. Run the full remaining test suite via `npm test`.
