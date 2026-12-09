# GDC Lens — engineering, interface and research release audit

**Audit date:** 10 December 2026 (Asia/Dhaka)
**Repository:** `PRITIDIPADAS/gdc_lens`
**Working branch:** `feat/research-workbench-v2`
**Scope:** repository inventory, application architecture, interface lifecycle, workflow reliability, scientific-method reporting and release gates.

## Repository baseline

GDC Lens is an existing research workbench, not an empty starter. The maintained project includes a Python analysis package, GDC TCGA-BRCA and METABRIC cohort inputs, generated results, methodology/model-card documentation, a static browser application, an offline app shell, unit/parity tests and Playwright browser tests.

The browser application has seven routes:

| Route | Existing capability |
| --- | --- |
| Predict | Fixed-horizon overall-survival estimates, 95% bootstrap-refit range, evidence indicators, exact Cox feature decomposition and receptor-status scenario comparison. |
| Evidence | Leave-one-site-out transport assessment, pooled estimates and prediction intervals, calibration, decision curves and sensitivity analyses. |
| Label audit | Censoring-label bias comparisons and a deterministic in-browser simulation. |
| Hospital | Browser-local CSV intake, cohort summary, model evaluation, local calibration experiment and report exports. |
| Fairness | External survival-model subgroup/intersection audits, IPCW metrics, calibration atlas, centre-cluster uncertainty, known-status split-conformal sets, calibration-update experiment, density support and distribution-shift summaries. |
| Live GDC | Current public GDC retrieval with a repository-snapshot fallback. |
| Methods | Model derivation, metric definitions, pre-specified audit re-derivation and published-method support. |

Python and browser implementations are tested for numerical parity. Public data and historical outputs are retained in the repository. The open launcher-icon pull request is preserved as the base for this commit.

## Interface and engineering defects addressed

| Finding | Correction | Regression protection |
| --- | --- | --- |
| An asynchronous page could finish after navigation and append stale content into the newly selected route. | Each route now renders into a detached page stage; only the current navigation token can mount that stage. | Playwright test blocks the model request, navigates to Evidence, releases the old request and verifies that the abandoned Predict page never appears. |
| Chart tooltips could remain visible after scrolling, resizing, orientation changes, tab hiding or route changes. | Shared tooltip placement is clamped to the viewport; tooltip dismissal is wired to those lifecycle events and Escape. | Playwright test checks mobile viewport bounds and dismissal after scroll/navigation. |
| Chart and scroll-region ResizeObservers could remain attached after their page was removed. | Page-scoped cleanup disconnects observers and cancels pending debounced callbacks when the stage is disposed. | Route lifecycle regression test exercises rapid navigation; cleanup is centralised for every chart and scrollable table. |
| A tooltip could be taller/wider than a small viewport. | Responsive maximum width/height, bounded placement, overflow handling and safe word wrapping. | Mobile 390 px viewport test verifies all tooltip edges. |
| Evidence-indicator status pills overlapped their titles at tablet widths because the status column was only 26 px wide. | The responsive ledger now gives the status label a real content-sized column and wraps description/value text without horizontal collision. | Playwright measures label/title/value bounding boxes at 1,280 px, 750 px and 390 px. |
| An owner-authored PR caused the maintenance workflow to start with no eligible jobs because the external review and daily-audit jobs both intentionally skipped that event. | A permission-minimal successful no-op job now records that owner PR review is intentionally skipped. | The next `pull_request_target` run should expose a completed job rather than an empty startup. |

## Scientific integrity and intended use

Engineering hardening does not change the model, endpoints, estimates, cohort selection, statistical thresholds or validation design. The following safeguards remain part of the product:

- Censored follow-up is not silently treated as a non-event or as survival beyond the censoring time.
- IPCW and Kaplan–Meier estimates remain conditional on their stated censoring and follow-up assumptions.
- Subgroup estimates and centre-level intervals retain minimum-support requirements; insufficient evidence is reported as unavailable rather than manufactured.
- The current split-conformal option remains a fixed-horizon binary prediction-set method on known-status observations. It is not relabelled as censoring-adjusted event-time inference.
- The fixed-horizon calibration-update experiment remains distinct from the censoring-aware survival audit.
- Overall survival remains distinct from breast-cancer-specific mortality; the latter needs consistently defined cause-of-death and competing-event data.
- The application remains a research and model-assurance workbench, not a medical device or an individual-patient decision system.

These are research-validity requirements, not interface restrictions to remove.

## Feature completion map

### Implemented in the existing repository

- Six-site leave-one-site-out transport evaluation and pooled/prediction-interval reporting.
- Censoring-aware survival metrics, endpoint/window sensitivity, label-bias audit and model-family comparison.
- Profile-specific model estimate, exact model contribution decomposition and pre-specified evidence indicators.
- Hospital-local validation workflow and an external-model fairness/subgroup audit.
- Configurable intersections, calibration bins, centre-level resampling and provenance manifests.
- Offline app shell and launcher-icon work already present on the open feature branch.
- Python tests, browser unit/parity tests, Playwright E2E coverage and CI build/test jobs.

### Added by this engineering pass

- Route-isolated rendering with stale-navigation protection.
- Explicit page-scoped observer cleanup and cancellable debounce callbacks.
- Tooltip placement and dismissal hardening across desktop and mobile viewport events.
- Regression tests for stale asynchronous page mounts and tooltip overlay behaviour.
- A successful, permission-minimal owner-PR workflow path.
- This durable repository audit and prioritised completion plan.

### Added by the Research Lab and interface redesign pass

- Evidence-first Overview with actual held-out results, site calibration spread, the censoring example, limitations and direct tool links.
- Research Lab route with guided CSV preflight, explicit event/time-unit mapping, observation-propensity checks, Aalen–Johansen CIF, focused survival lower-bound calibration, cause-specific Cox fitting and data-dictionary export.
- Shared `sharedCsvPreflight` contract on Hospital, Fairness and Research pages, including patient-level versus aggregate-summary detection, follow-up/event/risk checks, duplicate detection, possible identifier-header flags, time-unit inference and a common data-dictionary panel. Missing subgroup values are retained as an explicit category rather than silently discarded.
- Privacy-conscious tab-session portfolio report aggregating all nine routes into JSON, print-ready HTML and CSV. Public static cohort tables (six-site cohort characteristics, site/pooled Uno C and 36-month censoring-bias comparisons) are embedded as aggregate tables. A shared versioned run-manifest schema includes Git/build metadata, exact front-end lockfile versions, source fingerprints, model identifiers and privacy attestations. Predictor profile summaries are opt-in and never retain exact input values; uploaded files, direct identifiers and patient-level rows are not persisted in the portfolio.
- Aalen–Johansen cumulative-incidence analysis and focused general-right-censoring calibration of supplied lower bounds.
- IPCW subgroup threshold metrics, calibration intercept/slope diagnostics, centre-aware bootstrap intervals and explicit resampling-unit labels.
- Subgroup decision curves, within-variable disparity contrasts with nominal centre-bootstrap intervals, Holm-adjusted bootstrap tail probabilities, CSV exports and a conservative binomial precision-planning reference with explicit ICC/cluster-size assumptions.
- Cause-specific Cox proportional-hazards models in the browser Research Lab, with Breslow ties, HR uncertainty and a shared deterministic Python/browser parity fixture.
- Predictor side-by-side profile comparison and explicit explanation-sheet CSV export from the same fitted model decomposition.
- Deterministic synthetic transport stress testing with baseline, censoring, hazard, case-mix, centre, informative-censoring and missingness scenarios.
- Versioned JSON/HTML/CSV report studio with input fingerprint, Git commit metadata when supplied by CI, analysis configuration and software/runtime provenance.
- One-variable-at-a-time Predictor scenarios, tested against the canonical model implementation.
- Unified parchment, field-green and rust visual system with one stylesheet token set; separate masthead and nine-route navigation row; balanced 3×3 phone navigation; complete Overview tool directory before the detailed evidence narrative; in-page contents links on long routes; eight direct Predictor result jumps; eight direct Research Lab jumps; no fixed or sticky content panels (chart hover tooltip is the only transient viewport layer).
- Playwright smoke tests for the Overview and the end-to-end Research Lab workflow, alongside Node tests for the new statistical utilities.

### Remaining research/product work — not claimed as completed

| Priority | Work item | Completion gate |
| --- | --- | --- |
| P1 | Add further reviewed chart/table attachments to the portfolio. Overview, Evidence and Label Audit already export the public cohort-level tables through the cohort-aggregate sanitizer. The new `gdclens.evaluation_summary.v1` atlas also standardises model/population/endpoint/horizon/design context for Overview, Evidence, Label Audit, Hospital, Fairness and live GDC while keeping each source separate. Full SVG/chart attachments and uploaded Hospital/Fairness/Research tables remain excluded. | Each new attachment comes from the same result object as its page, carries its estimand/interval, passes the aggregate-only schema and privacy review, and is parity-tested in JSON/HTML/CSV. Detailed site/subgroup calibration rows retain separate estimands and cannot be silently pooled. |
| P1 | Independent methodological review of subgroup bootstrap disparity contrasts and tail-probability p-values and precision-planning assumptions; confirm reference-group rules and multiplicity families. | Review confirms the resampling unit, p-value interpretation, small-cluster behaviour, ICC/design-effect assumptions and prespecified primary comparisons. |
| P1 | Independent methodological review of cause-specific Cox implementation and diagnostics. A deterministic Python/browser parity fixture is now in CI; this does not replace review of ties, convergence, collinearity, proportional hazards and missing-data assumptions. | Reviewer examines the fitting algorithm, tie handling, uncertainty and diagnostics against trusted implementations and prespecified fixtures. |
| P1 | Independent method review and expanded simulation for the focused general-right-censoring survival lower-bound calibration implementation. | Review confirms the exact implemented selector, assumptions, positivity handling and any claim made; no finite-sample guarantee is claimed without the full theorem procedure. |
| P1 | Genuine temporal validation and versioned monitoring. | A dated external cohort with predictor-availability timestamps, leakage review and independent evaluation is available. |
| P2 | Additional model families. | Identical predictors, folds, hyperparameter governance and paired evaluation justify the extra complexity. |
| Release | Prospective, multi-centre validation, independent clinical/statistical review and governance/regulatory assessment where applicable. | A separately governed prospective protocol, ethics/privacy process, external cohort and relevant approvals are completed. |

## Release verification

- Latest PR CI: [run 48416496599](https://github.com/PRITIDIPADAS/gdc_lens/actions/runs/48416496599) completed successfully on commit `0ce98bebc623b176f42262f2986b750b7f3ec86a` (9 December 2026). Python: 51 passed; JavaScript: 78 passed, 0 failed; Vite production build: success; Playwright: 29 of 29 passed; deploy skipped because this is a pull request.
- New Node tests cover shared intake mapping, invalid statuses/probabilities, aggregate-summary detection, explicit missing-subgroup retention, identifier-value exclusion, common manifest metadata, portfolio sanitisation/exports, subgroup disparities/decision curves and cause-specific Cox parity against a shared Python/JavaScript fixture. The portfolio also has a source-separated evaluation atlas with a no-pooling rule, covered by unit and browser tests.
- New Playwright tests exercise the Hospital/Fairness shared preflight panels, cross-page aggregate portfolio exports, common manifests, predictor profile comparison and explanation download, Research Lab and Predictor jump access, the three-column evidence ledger at desktop/tablet/phone widths, phone navigation and no-sideways-scroll checks. The interface pass adds assertions for the separate masthead/route row, the Overview tool-directory order, the long-page contents index, in-flow Predictor/table controls, theme-toggle state, Predictor profile preservation during jumps and the absence of visible fixed overlays. The cross-page portfolio test asserts that the six-site cohort, six held-out site estimates and 36-month censoring-bias table appear as aggregate attachments.
- The selected segmented-control helper descriptions inherit the selected option's contrast-safe foreground; the final axe run specifically verifies this in both themes.
- The latest axe sweep found no automated accessibility violations across the nine routes in light and dark themes at desktop and phone widths.
- Source review and tests do not replace independent methodology review or prospective validation.
- The separate daily-maintenance workflow has previously reported an owner-PR `startup_failure` with no job logs; this is not the CI/deploy workflow used as the PR release gate, and its cause remains unestablished.

## Reproducible checks

From the repository root:

```bash
pip install -e ".[dev]"
python -m pytest
cd web
npm ci
npm test
npm run build
npm i --no-save playwright axe-core
npx playwright install chromium
node tests/e2e.mjs
```

## Release decision

The software-completable foundations on this branch include common data preflight, a tab-session portfolio report, shared run manifests, side-by-side profile comparison, Fairness subgroup decision curves and multiplicity-adjusted within-variable contrasts, and Python/browser cause-specific Cox parity tests. The remaining gates are primarily independent methodological review, wider reproducible chart attachments, and externally supplied temporal/prospective multi-centre evidence with governance. A passing engineering CI run demonstrates software behaviour on its test fixtures; it does not establish clinical validation, clinical benefit, fairness certification or deployment readiness.
