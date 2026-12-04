# Valuation Lab

Buildless browser application for intrinsic equity valuation, served statically from `dist/` with no server credentials, broker connections, or external live-API dependencies.

## Quick Start

### Local Preview
```sh
npm start
# or explicitly loopback-only:
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```
Open <http://localhost:8080>. Use a separate browser profile for demonstrations to keep local drafts isolated.

### Testing (`AGENTS.md` Policy)
Both npm test scripts run **one test file at a time** (`--test-concurrency=1`, 2 GiB V8 old-space heap limit, 120-second timeout). Never run bare `node --test` or overlapping test processes.

```sh
# Focused checks (preferred during development)
npm run test:files -- tests/engine.test.mjs tests/approved-design.test.mjs tests/decimal-display.test.mjs tests/simulation.test.mjs

# Full suite (for broad changes or release sign-off)
npm test
```

## Architecture

- **`dist/index.html`**: Single-page Studio shell with Annual Report skin (`dist/skins/`), six persistent color themes (*Glacier, Cobalt Ledger, Night Edition, Graphite, Aubergine, Pine*), and English / Simplified Chinese localization (`dist/i18n.js`).
- **Studio Modes**:
  - **Guided valuation** (`dist/guided.js`, `dist/current-model.js`) follows six steps from Story to Equity. It uses the Damodaran FCFF engine with a selectable 3–30-year horizon, accounting and risk ledgers, and dated market comparisons. It includes Reverse DCF, 5×5 sensitivity, and Monte Carlo simulation. If required bridge inputs are unavailable, Guided can show operating value and leave per-share value blank. The company finder lists companies awaiting research as disabled entries.
  - The **Year-by-year** tab is retired. Old `#renewed` links open Guided at `#current`. The annual research modules remain available for explicit use without loading as part of the Studio.
  - **Historical** (`dist/app.js`, `dist/engine.js`): Point-in-time retrospective research laboratory (Microsoft FY2019 & NVIDIA FY2021–FY2024).
  - **Learn** (`dist/learn-view.js`, `dist/learn-quiz-view.js`): Interactive conceptual exercises and bilingual quiz deck.
- **Data & Sources (`dist/data/`)** include source-linked FY/TTM filings and dated closing quotes (`current-universe.json`), up to 10 years of annual history (`company-history.json`), and sourced rates, credit spreads, and Damodaran reference tables (`current-market-references.json`, `damodaran-reference-tables.json`). The shipped closing quotes are dated December 1, 2026.

---

## Damodaran `fcffginzu` Rebuild Specification (`docs/damodaran-rebuild/`)

The specification suite in `docs/damodaran-rebuild/` defines the full rebuild of the Studio calculation pipeline to follow Aswath Damodaran's intrinsic FCFF framework while preserving 100% of the existing Annual Report visual styling, themes, and animations:

1. [Master Plan & Skin Preservation Contract](docs/damodaran-rebuild/00-MASTER-PLAN-AND-SKIN-CONTRACT.md) — 6-phase architecture, DOM/animation contracts (`dist/skins/*`), and legacy per-ticker fork retirement manifest.
2. [Data Enrichment & Accounting Clean-Up](docs/damodaran-rebuild/01-DATA-AND-ACCOUNTING-CLEANUP.md) — TTM standardization, operating lease capitalization ($PVOL$), R&D capitalization ($L = 2\dots10$ yrs), SBC rule, base invested capital ($IC_0$), and bundled Damodaran reference tables.
3. [Dynamic WACC Engine](docs/damodaran-rebuild/02-WACC-ENGINE-SPEC.md) — Currency-matched $R_f$, revenue-weighted $ERP_{\text{firm}}$, cash-stripped multi-segment Bottom-Up Beta, Large/Small ICR synthetic ratings, low/negative-EBIT tax-shield proration, synthetic bond $D_{\text{market}}$, and configurable WACC fade.
4. [Open-Horizon FCFF, Custom Fade-Start & NOL Engine](docs/damodaran-rebuild/03-FCFF-NOL-AND-FLEXIBLE-HORIZON-SPEC.md) — Open horizon $N \in [3, 30]$ ($10$ default), custom explicit years $1\dots K$ + custom fade-start $F \to M$, NOL tax state machine, `lag = 0 | 1` reinvestment, rolling $IC_t$/$ROIC_t$, and strict Terminal Value with No-Moat / Durable-Moat lock.
5. [Distress, Black-Scholes Bridge & Guardrails](docs/damodaran-rebuild/04-DISTRESS-OPTIONS-AND-GUARDRAILS-SPEC.md) — Probability of failure ($p_{\text{fail}}$), market-value equity bridge, universal dilution-adjusted Black-Scholes employee options, Equity-as-a-Call-Option check, and Guardrails `G-01`–`G-08`.
6. [Companion Modules, Studio UI & Golden Vectors](docs/damodaran-rebuild/05-STUDIO-UI-COMPANIONS-AND-GOLDEN-TESTS.md) — Reverse DCF bisection solver, 5×5 2D Sensitivity Heatmap, Monte Carlo integration, UI wiring, and 5 worked numerical golden test vectors.
7. [Agent Execution Playbook](docs/damodaran-rebuild/AGENT-EXECUTION-PLAYBOOK.md) — Ready-to-run Codex master prompt and phase-by-phase execution prompts.
