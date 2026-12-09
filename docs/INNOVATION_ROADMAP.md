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

## 3. Priority roadmap

### P0 — Finish the evidence-first release

These items should be completed before adding additional model families.

**A. Data intake and cohort preflight**

Build a guided CSV import flow for the Hospital and Fairness pages:
- infer likely column mappings while allowing the operator to confirm them;
- validate event coding, time units, missingness, duplicated rows, probability bounds and centre identifiers;
- show cohort counts, event counts, median follow-up, known horizon status and early censoring before an analysis runs;
- distinguish patient-level records from summary-level data;
- provide a privacy statement that files stay in the browser;
- create a data dictionary export without patient identifiers.

Acceptance: malformed or ambiguous files are refused with a field-level explanation; valid files produce identical results after export and re-import.

**B. Reproducible audit manifest**

Every downloadable audit should include:
- app version and Git commit;
- model identifier and model-file checksum;
- input-schema mapping and horizon;
- subgroup definitions and support thresholds;
- bootstrap seed and replicate count;
- event, censoring, cluster and known-status totals;
- metric definitions and analysis timestamps;
- a cryptographic fingerprint of the uploaded file where supported.

The manifest must never include raw patient rows, direct identifiers, or the uploaded file itself. A file hash is a provenance aid, not anonymisation.

Acceptance: the same inputs and configuration reproduce the same point estimates and deterministic simulation outputs; manifests differ when the model/configuration changes.

**C. Site and subgroup calibration atlas**

Extend the Evidence and Fairness pages with a shared comparison view:
- observed-versus-predicted risk bins;
- calibration-in-the-large, O/E and calibration slope;
- site-level estimates alongside the pooled estimate and prediction interval;
- intersectional subgroup calibration and event counts;
- decision-curve net benefit by subgroup at predeclared thresholds;
- exportable tables for every plotted point.

Acceptance: plots are generated from the same structured result object as the tables; uncertainty and bin counts are available for every displayed subgroup.

**D. Explanation and scenario comparison**

Build on the exact Cox decomposition:
- show the fitted log-hazard contribution for each predictor;
- compare the selected profile with the model reference profile;
- allow one-variable-at-a-time scenario changes and show the model-output difference;
- present a side-by-side profile comparison with a downloadable explanation sheet.

Scenario changes are mathematical model comparisons, not causal counterfactuals. The interface must say this compactly and consistently.

Acceptance: the total contribution equals the model linear predictor; scenario predictions match the core model implementation; no generated explanation changes the underlying numeric result.

**E. Report studio**

Create one-click HTML/PDF, CSV and JSON outputs:
- executive summary and dataset profile;
- model and version details;
- site-held-out performance;
- calibration and decision curves;
- subgroup/intersection tables;
- profile explanation;
- validation design and methodology appendix.

Acceptance: the report is generated entirely from the same versioned result object displayed on screen; tables and report values are covered by parity tests.

### P1 — Research-grade transportability innovation

**F. Calibration update laboratory**

Compare candidate updates on held-out local data:
1. no update;
2. baseline-hazard / calibration-in-the-large update;
3. calibration slope plus intercept;
4. horizon-specific recalibration where a defensible survival formulation exists.

Use cross-fitting or nested validation so the patients used to estimate the update are not also used to claim its performance. Show calibration and decision utility before and after, with intervals and sample-size requirements.

**G. Distribution-shift dashboard**

Compare training and evaluation feature distributions using:
- standardized mean differences for numeric variables;
- category prevalence and unseen-level counts;
- missingness shifts;
- population stability index and Jensen–Shannon distance as descriptive diagnostics;
- site, calendar-period and assay/source labels where available.

Do not use one arbitrary PSI cutoff as a clinical decision rule. Define reference distributions on training data and report the metric values and thresholds used.

**H. Temporal validation**

When a genuinely dated, sufficiently complete cohort is available, train/freeze on earlier records and evaluate on later records. Report the index date, data-availability date, predictor availability and possible look-ahead leakage. Do not infer temporal validation from repository commit dates or from a data-release label alone.

**I. Scenario-based stress laboratory**

Add deterministic simulation scenarios for:
- shorter follow-up and altered censoring distributions;
- prevalence and baseline-hazard shift;
- age and stage mix shift;
- unseen receptor categories;
- centre-level heterogeneity;
- changes in predictor missingness.

For each scenario, compare discrimination, calibration, censoring-aware Brier score and decision utility against known simulation truth. Make the data-generating process, random seed and number of replications visible.

**J. Fairness analysis expansion**

The current interface compares intersections. The next research layer should add:
- subgroup calibration slopes where event counts support estimation;
- threshold-based sensitivity, specificity, PPV and NPV with intervals;
- net-benefit curves by subgroup;
- prespecified absolute disparity summaries;
- multiplicity-aware interpretation or clearly labelled exploratory comparisons;
- sample-size planning for target confidence-interval widths.

Do not collapse these into one universal fairness score. Different metrics encode different trade-offs and may conflict.

### P2 — Advanced methods, only after validation

**K. Censoring-aware conformal survival inference**

The implemented split-conformal method is fixed-horizon classification among known-status observations. A survival-time conformal method that handles censoring requires a separate derivation, stated assumptions and dedicated simulations. Investigate censoring-weighted or conditional approaches only after establishing finite-sample or asymptotic validity for the selected setting. Never relabel the existing option as a general survival interval.

**L. Competing-risk endpoints**

Add breast-cancer-specific mortality only if cause-of-death data and competing events are available and consistently defined. Then compare cause-specific hazards and cumulative-incidence estimands. Overall survival must remain clearly distinguished from cancer-specific mortality.

**M. Model-family benchmarks**

Consider penalised Cox, random survival forest, gradient-boosted survival and neural survival models only when the sample size and event count justify them. Use identical inputs, identical site/temporal folds, frozen hyperparameter selection and paired comparisons. A larger model is not automatically an innovation.

**N. Post-deployment monitoring prototype**

For a local centre, add a browser-based monitoring workbook that accepts periodic aggregate or de-identified extracts and tracks:
- cohort mix and missingness;
- event and follow-up accumulation;
- calibration and discrimination over time;
- subgroup performance;
- prespecified review triggers and change log.

No patient-level monitoring data should be sent to a GDC Lens server. Recalibration or model changes require a versioned review and a fresh evaluation.

### P3 — Presentation and adoption

- **Interactive model card:** intended use, population, features, outcomes, data sources, performance, subgroup evidence, known limitations, version and update history.
- **Offline-ready application:** cache the static app and documentation for demonstrations where connectivity is unreliable; show the age of any cached GDC snapshot.
- **Reviewer workspace:** guided 5-minute demo mode, expandable technical mode, evidence downloads and clear citations.
- **Accessibility:** keyboard-first workflow, screen-reader labels for charts, high-contrast evidence tiers and responsive layouts.
- **Public reproducibility pack:** release-tagged source, model card, machine-readable results, checksums, setup script and a clean CI run.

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
