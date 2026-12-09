# GDC Lens: innovation and award-readiness roadmap

## Implementation update — research workbench and judge-facing interface (v1.1)

The feature branch now includes a dedicated Research Lab and an evidence-first Overview route. The Overview puts the research question, held-out cohort size, pooled discrimination, site-level observed/expected spread, the TCGA censoring example and research-use boundaries on the opening screen. Navigation is organised around the study and tools rather than a feature-card grid.

The Research Lab adds guided CSV preflight with explicit mapping, time-unit checks, event coding, probability and observation-propensity validation, duplicate detection, known-horizon counts, early-censoring counts and a de-identified data dictionary. It includes Aalen–Johansen cumulative incidence, focused calibration of externally supplied survival lower bounds under general right-censoring assumptions, IPCW subgroup threshold metrics with calibration diagnostics and uncertainty, and deterministic known-truth transport stress scenarios.

The report studio exports a versioned JSON report, print-ready HTML (which can be printed or saved as PDF from the browser), metrics CSV and data dictionary CSV. Its provenance records exact input bytes and SHA-256, application version, Git commit where supplied by the build, analysis mappings and configuration, seeds, runtime details and the checksum of the bundled GDC Lens reference model. An external model is not represented as checksummed unless its artifact is actually supplied; the operator-entered identifier remains explicitly unverified.

The Predictor now provides a one-variable-at-a-time comparison for age, pT, pN, ER, PR and HER2, with the same canonical model function used for the displayed risks. These are mathematical model comparisons, not causal counterfactuals. The browser survival reverse-KM helper uses a sorted curve and binary-search queries to avoid repeated full scans during bootstrap.

The interface has an editorial paper/charcoal/oxide/field-green palette, static navigation, no sticky prediction column, non-sticky table headers, restrained panels, responsive navigation and a judge-facing overview. The page-lifecycle and tooltip-dismissal fixes from the earlier engineering pass remain in place. New Node tests and Playwright coverage exercise the Research Lab and opening Overview.

**This does not make the project clinically validated.** The retrospective analysis remains retrospective. Prospective multi-centre validation, independent clinical/statistical review, and any required governance or regulatory process still need external data and people; they cannot be manufactured by interface or simulation code.

---

## Implementation update — calibration and subgroup expansion

The browser application now supports analyst-selected subgroup columns without a fixed three-field interface. It reports each selected attribute, all pairwise combinations and one joint intersection across the complete selected set. Calibration-bin count is configurable up to the number of input records. Centre-bootstrap replicate count is also exposed in the interface.

The Fairness page now includes a fixed-horizon calibration-update laboratory. It fits an intercept-only update and an intercept-plus-slope logistic update on rows marked `calibration`, then compares original and updated probabilities only on rows marked `evaluation`. The experiment exports evaluation-row predictions and is included in the audit JSON. Its complete-known-status estimand is explicitly separate from the primary censoring-aware survival metrics; it is not evidence of prospective benefit or a replacement for external validation.


## Implementation update — interface reliability and lifecycle hardening

The application now renders route changes into detached stages and mounts only the latest requested route. Page-scoped cleanup disconnects chart/table observers and cancels pending debounce callbacks. Shared chart tooltips are kept within the viewport and dismissed on scroll, resize, orientation changes, tab visibility changes, Escape and route disposal. Browser regression tests cover mobile tooltip geometry and rapid navigation during a delayed model load.

The daily review workflow also has an explicit successful owner-PR no-op path. This prevents a repository-owner pull request from producing an empty run when both the external-review and daily-audit jobs are intentionally ineligible.

The full engineering and research release audit is recorded in [RELEASE_AUDIT.md](RELEASE_AUDIT.md). Its completion table distinguishes work already implemented from the remaining data-preflight, report-studio, stress-validation and external-validation roadmap. Scientific validity requirements remain in force.

**Product direction:** GDC Lens is a browser-first breast-cancer prognosis transportability and model-assurance workbench. Its strongest differentiator is not another risk calculator. It is the end-to-end chain from multi-cohort evidence, to profile-level explanation, to local validation, to subgroup calibration and reproducible reporting.

This roadmap separates features already implemented on the innovation branch from research work that requires new data, derivations or external validation.

The application shell is also installable in supporting browsers and caches same-origin app resources for offline demonstrations after an initial online visit. Live GDC refresh remains network-dependent. A feature is not considered complete because it appears in the interface: it must have a defined estimand, independent tests, a reproducible example and a clear data/assumption statement.

## 1. Product north star

A reviewer should be able to answer these questions in one session:

1. **What does the model predict?** A fixed endpoint, time origin, horizon and target population.
2. **Why did this profile receive this score?** Exact contributions from the fitted model, not a free-text explanation invented after the fact.
3. **Does performance transport?** Site-held-out discrimination, calibration, uncertainty and clinical utility.
4. **Who is being represented?** Cohort composition, follow-up, censoring, subgroup counts and intersections.
5. **What changes across settings?** Calibration shift, covariate shift, centre effects and local recalibration.
6. **Can the analysis be reproduced?** Versioned model, dataset fingerprint, configuration, random seeds, software versions, tests and machine-readable outputs.

The design principle is **evidence first, not warning first**. The primary interface should lead with performance, explanation and data context. Detailed assumptions remain available in methods panels, the model card and the research documentation. Statistical thresholds and clinically important eligibility rules must never be hidden or bypassed.

## 2. Work already added on this branch

| Feature | Implementation | Acceptance check |
| :--- | :--- | :--- |
| Evidence-first prediction tiers | Replaced traffic-light verdict copy with Within range, Near boundary and Outside range evidence bands; the numeric model estimate remains visible for every profile and the manual show-anyway override is removed | Existing prediction tests plus browser interaction checks |
| Exact Cox feature decomposition | Age, pT, pN, ER, PR and HER2 contributions on the fitted log-hazard scale relative to the reference profile | Sum of contributions equals the model linear-predictor difference to numerical tolerance |
| Intersectional subgroup evaluation | External audit supports one-, two- and three-variable selections, reporting selected dimensions and pairwise intersections | Synthetic tests verify both individual and paired groups |
| Risk-bin calibration | Equal-sized predicted-risk bins with mean predicted risk, Kaplan-Meier observed risk, event count and early-censoring count | Bin counts sum to the full subgroup size |
| Row-level conformal export | Evaluation rows receive a prediction set and a source-row index that maps to the input CSV | CSV rows and reported marginal coverage match the JSON result |
| Centre-level uncertainty display | Whole-centre resampling and a neutral interval-status description | No interval is displayed when the pre-set centre requirement is not met |
| Calibration uncertainty | Greenwood-based observed-risk intervals accompany each overall risk-bin point and exact table row | Every bin has a finite interval containing its Kaplan–Meier estimate |
| Feature-level distribution shift | Age standardized mean difference plus categorical total variation and Jensen–Shannon distances, including unseen categories | Identical synthetic cohorts return zero categorical distances; shifted/unseen categories are identified in tests |
| Reproducibility manifest | Configuration, UTC timestamp, source size and row count, and SHA-256 input fingerprint in the JSON audit export | E2E verifies a 64-character fingerprint and absence of source patient rows |
| Expandable methodology | The interface foregrounds results and places detailed assumptions in a method panel | All scientific assumptions remain accessible in the page and documentation |

The model-contribution panel is a decomposition of the fitted equation. It is not a causal attribution, an estimate of treatment effect or a recommendation to change a clinical feature.

## 3. Completion status and remaining roadmap

### P0 — Research workbench foundations

**A. Guided data intake and cohort preflight — implemented in Research Lab.**

The Research Lab now infers unique field aliases, lets the analyst map columns, requires a time unit where it cannot be inferred, validates event coding and risk/observation-propensity bounds, identifies duplicates, and reports known-horizon status, early censoring, follow-up, centre counts and a data dictionary. The shared intake module is now also used before the Hospital and Fairness analyses. It applies the same time/event/risk/propensity checks, checks selected subgroup fields, flags duplicate rows and possible direct-identifier headers, and blocks files that look like aggregate summary tables rather than patient-level observations. The Hospital page retains its model-specific age/pT/pN and eligibility parser as a second validation layer; the Fairness page retains its full subgroup-audit checks. The shared intake returns aggregate metadata only and does not carry source patient rows into the portfolio export.

**B. Versioned provenance — shared run manifest implemented across all pages.**

The common `gdclens.run_manifest.v1` schema is attached to Overview, Predictor (only after explicit opt-in), Evidence, Label Audit, Hospital, Fairness, Live GDC, Research Lab and Methods snapshots. It records the app version, Git commit when injected by CI, exact lockfile-resolved browser dependency versions and build Node version, runtime/browser, source type, row/byte counts and SHA-256 when available, model identifier, model checksums only when the artefact is actually supplied, analysis configuration and explicit privacy attestations. Research Lab and Fairness also retain their richer analysis-specific manifests. SHA-256 is a reproducibility fingerprint, not anonymisation, authenticity proof or a substitute for data governance.

**C. Site and subgroup calibration atlas — source-context schema implemented; detailed cross-page atlas remains partial.**

Evidence and Fairness continue to calculate their own site and subgroup result objects. The cross-page portfolio now normalises their context through `gdclens.evaluation_summary.v1` and shows a Research-page evaluation atlas with model identity, target population, endpoint, horizon, validation design, censoring method and aggregate estimates. Overview, held-out Evidence, Label Audit, Hospital, external-model Fairness and live-GDC snapshots can each contribute a separate source-specific summary. The atlas deliberately keeps their estimates in separate rows and does not pool unlike populations, models or estimands.

Remaining work: align the full site-level and subgroup-level calibration-bin/uncertainty result structures and their downloadable tables without collapsing the distinction between internal leave-one-site-out validation and user-supplied external predictions. SVG/chart attachments and user-uploaded subgroup tables remain excluded from the portfolio.

**D. Scenario comparison — one-variable-at-a-time Predictor implemented.**

The Predictor now changes age, pT, pN, ER, PR or HER2 one at a time, calls the canonical model risk function, and shows the absolute three-year risk and change in percentage points. It is explicitly a mathematical model comparison, not a causal counterfactual.

Implemented: side-by-side temporary profile A/B comparison for the 3-, 5- and 10-year estimates and relative hazard, plus an explicit explanation-sheet CSV export from the same fitted model decomposition. The current page comparison stays in memory; exact profile inputs enter the cross-page report only as aggregate model-output/contribution values after the user explicitly clicks the save control.

**E. Research Lab and cross-page report studios — aggregate portfolio implemented.**

Research Lab exports a versioned JSON report, print-ready HTML (print/save as PDF through the browser), metrics CSV and data dictionary CSV. The report is built from the Research Lab analysis result object and excludes patient rows and direct identifiers.

Implemented: a cross-page aggregate portfolio report collects all nine routes. The Overview, Evidence and Label Audit attach the actual static cohort-level tables (six-site cohort characteristics, site/pooled Uno C and 36-month censoring-bias estimates). The browser-tab portfolio exports JSON, print-ready HTML and CSV and lists all contributing sections. Only explicitly tagged cohort aggregates with scalar cells are admitted by the table sanitizer. Patient-level rows, identifiers and uploaded files remain excluded; Predictor inputs are omitted, with aggregate output stored only after explicit opt-in. Not every original SVG/chart nor user-uploaded subgroup table is embedded. A server-side or generated binary PDF is not part of this static-browser implementation.

### P1 — Research-grade transportability and fairness

**F. Calibration update laboratory — implemented on Fairness page, fixed-horizon scope.**

The Fairness page already includes a separate calibration/evaluation split for fixed-horizon calibration updates. Its estimand and known-status limitation remain distinct from the IPCW survival audit.

Remaining work: compare additional survival-appropriate updates under censoring-aware evaluation and cross-fitting, with external validation before implying operational benefit.

**G. Distribution-shift dashboard — implemented on Fairness page.**

The existing dashboard reports numeric/categorical distribution differences, missing/unseen categories and training-reference support.

Remaining work: a shared cross-page shift summary and versioned monitoring over genuinely dated cohorts.

**H. Temporal validation — requires new data.**

A temporal validation cannot be derived from commit dates or data-release dates. It requires predictor-availability timestamps, a frozen development model, a later cohort and leakage review.

**I. Deterministic transport stress laboratory — implemented in Research Lab and Python utilities.**

Research Lab now runs seeded known-truth scenarios covering baseline, high/very-high censoring, baseline-hazard shift, case-mix shift, centre heterogeneity, informative censoring and missingness shift. Results label low-replication Monte Carlo summaries as coarse and state that simulation quantiles are not confidence intervals for a real population. Python utilities include corresponding transport-stress scenarios.

Remaining work: parity tests over common scenario fixtures, richer scenario-level diagnostics and sensitivity/decision-utility comparisons; synthetic stress tests do not substitute for new-cohort validation.

**J. Fairness validation expansion — implemented evaluation and planning tools; independent review remains.**

Research Lab and the Python audit report IPCW sensitivity, specificity, PPV, NPV and net benefit separately, with calibration intercept/slope diagnostics, support counts, centre- or row-resampling labels and intervals where estimable. Fairness now includes subgroup decision curves over a fixed threshold grid; within-variable contrasts against the largest observed category; centre-bootstrap percentile intervals; bootstrap tail probabilities and Holm adjustment by metric family; and CSV exports. Missing subgroup values are retained as an explicit `Missing / not reported` level.

A precision-planning panel now calculates a conservative worst-case binomial denominator for a user-selected 95% interval half-width, then inflates it by an operator-supplied ICC/mean-cluster-size design effect and the observed known-status/event mix. It is a planning reference, not a power calculation or a promise about IPCW, calibration, discrimination or centre-bootstrap interval width. The disparity contrasts and resampling method still need independent review; intervals are nominal rather than simultaneous. There is no single universal fairness score.

### P2 — Advanced methods requiring independent methodology review

**K. Censoring-aware survival lower-bound calibration — focused empirical selector implemented; broader guarantee not claimed.**

Research Lab implements a focused-calibration empirical selector for externally supplied candidate lower-bound columns using event-observation propensities and checks monotonicity of the candidate family. It requires those propensities and candidate bounds to be produced separately from the calibration outcomes.

The weighted empirical miscoverage reported by this implementation is not itself a finite-sample confidence certificate. The paper's full theoretical procedure and assumptions must be independently reviewed and separately validated before any stronger guarantee is claimed. This is not subgroup-conditional coverage or a general-purpose survival interval generator.

**L. Competing-risk analysis — Aalen–Johansen cumulative incidence implemented.**

Research Lab calculates cumulative incidence by observed cause while retaining competing causes in the risk process. This is not a Fine–Gray regression model. Cancer-specific claims still require consistently coded cause-of-death and competing-event data.

Implemented: the browser Research Lab now fits cause-specific Cox proportional-hazards models with Breslow ties, Newton optimisation, coefficient standard errors and hazard-ratio intervals; the Python and browser implementations are tested against one shared deterministic fixture. Other-cause events are censored at their occurrence for each cause-specific hazard. It remains distinct from Aalen–Johansen cumulative incidence and is not a Fine–Gray subdistribution-hazard model. Independent review of implementation assumptions and diagnostics remains appropriate before research claims beyond the tested fixture.

**M. Prospective multi-centre validation — not a software roadmap item.**

This requires a separately governed protocol, ethics/privacy review, a dated multi-centre cohort, external clinical/statistical reviewers and any applicable regulatory assessment. A code release or synthetic experiment cannot complete this requirement.

## 4. Technical architecture

Keep the architecture simple and auditable:

- **Python package:** canonical statistical definitions, data harmonisation, cohort analyses, simulations, exports and tests.
- **Static browser app:** profile exploration, local data processing, interactive charts, report generation and offline demonstration.
- **Shared result schemas:** define JSON contracts for prediction, transport, fairness, calibration and provenance; keep the browser and Python versions in numerical parity.
- **Versioned artefacts:** never overwrite a historical result set without a commit, model version and deviation entry.
- **No hidden server:** user-uploaded patient files remain client-side unless a separately reviewed architecture and consent process is introduced.

## 5. Validation gates for every innovation

A feature is ready for the main branch only when all applicable gates are complete:

1. **Definition:** endpoint, time origin, estimand, input schema and target population are explicit.
2. **Derivation:** equations or algorithm steps are documented and linked to authoritative methods.
3. **Simulation:** known-truth tests cover ideal conditions, failure conditions and edge cases.
4. **Parity:** Python and JavaScript outputs match on shared fixtures within specified numerical tolerances.
5. **User interface:** results are understandable without hiding counts, intervals or method details.
6. **Reproducibility:** deterministic seed, model version, test data and report are committed.
7. **Review:** no clinical-use claim, fairness certification or deployment readiness is inferred from software tests alone.

## 6. Competition demonstration narrative

A strong demonstration should tell one connected story, not list unrelated features:

1. **The problem:** a model can rank patients similarly across hospitals while its absolute risk estimates drift.
2. **The evidence:** open TCGA/METABRIC multi-cohort analysis, leave-one-site-out evaluation and calibration differences.
3. **The profile:** enter a profile and inspect the exact fitted model contributions and evidence indicators.
4. **The transport test:** show site-level calibration and the local recalibration laboratory.
5. **The equity test:** open the external audit, select age and receptor intersections, inspect risk-bin calibration and centre-level intervals.
6. **The reproducibility:** export row-level prediction sets and the audit manifest, then show Python/browser/Playwright CI.
7. **The research boundary:** explain what is supported by the data, what needs a newer cohort and what is deliberately not claimed.

A judge should be able to reproduce the central result and inspect the supporting file, rather than needing to trust a presentation slide.

## 7. Claims to avoid

Do not claim that the tool:
- is clinically validated, approved, deployed or safe for individual decisions;
- diagnoses cancer or recommends treatment;
- provides a causal explanation for an individual prognosis;
- guarantees fairness across all demographic groups;
- provides a general survival-time conformal interval;
- detects every form of distribution shift;
- proves prospective performance from retrospective cohorts.

Strong scientific positioning is specific: report the measured population, the held-out design, the metric, its interval and the conditions under which it was estimated.

## 8. Standards and technical references

- **TRIPOD+AI (BMJ, 2024):** updated reporting guidance for clinical prediction models using regression or machine learning. It supersedes the original TRIPOD checklist: https://www.bmj.com/content/385/bmj-2023-078378
- **External validation blueprint (European Heart Journal, 2026):** recommends representative multi-site/time cohorts, calibration with uncertainty, decision-analytic measures, subgroup analysis, shift tests and pre-specified update triggers: https://academic.oup.com/eurheartj/advance-article/doi/10.1093/eurheartj/ehag816/9005502
- **Performance-measure guidance for predictive AI (The Lancet Digital Health, 2025):** highlights smoothed calibration plots, risk-distribution plots and clinical utility alongside discrimination: https://doi.org/10.1016/j.landig.2025.100916
- **NCI Genomic Data Commons API:** official source for public GDC project records and release information: https://gdc.cancer.gov/developers/gdc-application-programming-interface-api

These references guide reporting and design; they do not validate GDC Lens or confer clinical approval.
