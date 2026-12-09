# Prediction-model reporting and appraisal framework

This document maps GDC Lens to current reporting and critical-appraisal frameworks. It is a project-authored preparation document, not an independent review or a claim of full checklist compliance.

## Current frameworks

### TRIPOD+AI (2024): reporting

The [TRIPOD+AI statement](https://www.bmj.com/content/385/bmj-2023-078378) supersedes the 2015 TRIPOD checklist. It provides 27 main reporting items for studies developing or evaluating clinical prediction models using regression or machine-learning methods. It also provides a 13-item abstract checklist. TRIPOD+AI is a reporting guideline; it is not a quality-appraisal or risk-of-bias tool.

### PROBAST+AI (2025): quality, risk of bias and applicability

[PROBAST+AI](https://www.bmj.com/content/388/bmj-2024-082505) updates and extends PROBAST-2019. It separates model development from model evaluation, with 16 signalling questions for development and 18 for evaluation across four domains: participants and data sources, predictors, outcome, and analysis. This document does not assign a formal PROBAST+AI overall rating; that requires item-by-item appraisal and rationale, ideally by independent assessors.

### Additional clustered-data reporting

GDC Lens uses six cohorts/sites and evaluates each site after fitting on the other sites. Reporting should make the clustering, number of centres, site-level sample sizes, site-level event counts and the internal-external cross-validation design explicit. A site-held-out design should not be described as prospective external validation in a wholly independent health system.

## GDC Lens study classification

- **Development:** a compact Cox model is fitted using harmonised retrospective TCGA-BRCA and METABRIC data.
- **Performance evaluation:** leave-one-site-out / internal-external cross-validation repeats the fit across six held-out sites.
- **Deployment demonstration:** the shipped model is fitted on the available six-cohort dataset and can be explored in the browser.
- **External model evaluation:** the Fairness page evaluates predictions supplied by a user; it does not retrain or inspect the supplied model.

These stages have different purposes and should not be conflated in abstracts, posters or competition presentations.

## TRIPOD+AI preparation map

| Reporting area | GDC Lens evidence | Preparation status |
| :--- | :--- | :--- |
| Title and abstract | README summary and project description | A structured scientific abstract remains to be prepared for a manuscript or poster. |
| Background and objectives | [ANALYSIS_PLAN.md](ANALYSIS_PLAN.md) | Study question and hypotheses are documented. |
| Data sources and setting | [DATA.md](DATA.md) | Source datasets and harmonisation are documented; dates and eligibility need to be carried into the final manuscript. |
| Participants and sample size | [RESULTS.md](RESULTS.md) | Six sites, patient and event totals, and exclusions are reported. |
| Outcome and predictors | [DATA.md](DATA.md) | All-cause mortality from diagnosis and six predictor concepts are documented. Predictor availability timing needs emphasis. |
| Missing data | [RESULTS.md](RESULTS.md) | Core-field exclusions and explicit unknown receptor categories are described. |
| Model development | Python package, scripts and model artefacts | Cox model specification and fitting code are versioned; a final paper should list the exact development settings. |
| Performance evaluation | [RESULTS.md](RESULTS.md) and Evidence page | Discrimination, calibration, Brier measures, decision curves and site-level results are reported. |
| Subgroup performance | Fairness page and advanced audit | Intersectional subgroups, calibration bins and uncertainty are supported; real-world subgroup data and prespecified subgroup hypotheses are still required. |
| Model updating | [RESULTS.md](RESULTS.md), hypothesis 3 | Baseline-hazard correction is evaluated; the update procedure must remain separated from its evaluation sample. |
| Model presentation | Predict page and [MODEL_CARD.md](MODEL_CARD.md) | Coefficients, baseline hazard, profile estimates and exact model contributions are available. |
| Open science | GitHub repository, analysis plan, deviations and tests | Code and analysis materials are public; a formal data availability and model version statement should accompany any paper. |
| Patient/public involvement | Not documented as a formal study activity | Do not imply patient/public involvement unless it is actually conducted and recorded. |
| Funding and conflicts | Repository metadata | State the actual funding and conflict-of-interest position in a manuscript; do not infer a declaration from absent metadata. |

## PROBAST+AI preparation notes

The following are areas for critical appraisal, not formal signalling-question answers.

| Domain | Items requiring reviewer attention |
| :--- | :--- |
| Participants and data sources | Retrospective cohort selection, source-specific inclusion, tissue/record availability, site representativeness, calendar period and whether exclusions could alter the target population. |
| Predictors | Harmonisation across sources, assay/platform differences, unknown receptor categories, predictor timing and the fact that pT/pN may only be known after surgery. |
| Outcome | All-cause versus breast-cancer-specific mortality, source-specific vital-status ascertainment, time origin, follow-up completeness and censoring mechanisms. |
| Analysis | Events per parameter, functional forms, missing data, proportional-hazards assumptions, site-held-out design, model updating, calibration, uncertainty, subgroup analyses, multiplicity and leakage. |

A formal PROBAST+AI assessment should specify whether it appraises model development, model evaluation or both; record each signalling answer and rationale; and be completed by independent assessors where feasible. The six-site cross-validation is not a substitute for a recent prospective evaluation in the target clinical setting.

## Requirements before a manuscript or clinical translation claim

1. Prepare the 27-item TRIPOD+AI checklist against the final manuscript and supporting supplements.
2. Conduct a formal PROBAST+AI appraisal with item-level rationale.
3. Define the target population and intended use using population, index model, comparator, outcome, timing, setting and intended use.
4. Include source-specific flow diagrams, predictor availability, event and censoring summaries, model equations and complete performance uncertainty.
5. Include calibration plots across the full range of predicted risk, risk distributions, decision curves and pre-specified subgroup analyses.
6. Seek a recent, independent cohort with sufficient events, follow-up and predictor availability for prospective or temporally independent evaluation.
7. Document governance, privacy, data-sharing permissions and the clinical validation pathway before any clinical use.

## References

- Collins GS, Moons KGM, Dhiman P, et al. [TRIPOD+AI statement: updated guidance for reporting clinical prediction models that use regression or machine learning methods](https://www.bmj.com/content/385/bmj-2023-078378). *BMJ*. 2024;385:e078378.
- Moons KGM, Damen JA, Kaul T, et al. [PROBAST+AI: an updated quality, risk of bias, and applicability assessment tool for prediction models using regression or artificial intelligence methods](https://www.bmj.com/content/388/bmj-2024-082505). *BMJ*. 2025;388:e082505.
- Riley RD, et al. [Evaluation of clinical prediction models (part 2): how to undertake an external validation study](https://www.bmj.com/content/384/bmj-2023-074820). *BMJ*. 2024;384:e074820.

