# GDC Lens model card

**Product:** GDC Lens  
**Model family:** Cox proportional hazards regression  
**Target condition:** Breast cancer prognosis  
**Model type:** Retrospective research model; not a clinical device  
**Status:** Research and evaluation prototype

## 1. Model summary

GDC Lens studies whether a compact breast-cancer survival model transports across cohorts and hospital settings, and how local performance should be examined before a model is considered for use.

The core Cox model uses six predictor concepts:
- age, modelled with a smooth function;
- pathological tumour size (pT);
- pathological lymph-node status (pN);
- oestrogen receptor (ER);
- progesterone receptor (PR);
- HER2 status.

Receptor unknowns are represented as explicit model categories. The Predict page shows the fitted model output, bootstrap-refit range, profile-level evidence indicators and an exact additive decomposition of the Cox linear predictor across the six input concepts. The decomposition describes the fitted equation and must not be interpreted as a causal effect.

## 2. Intended use

**Intended:** research, education, model evaluation, transportability studies, statistical demonstrations and local assessment workflows using appropriately governed, de-identified data.

**Not intended:** diagnosis, individual treatment selection, patient triage, treatment withholding, clinical reassurance, automated clinical decisions or replacement of a clinician's judgement.

The application is not approved or prospectively validated as a medical device. Its displayed predictions should not be used to make decisions about individual patients.

## 3. Development and evaluation data

The core cross-cohort analysis uses:
- TCGA-BRCA from the National Cancer Institute Genomic Data Commons;
- five METABRIC cohorts accessed through cBioPortal.

The committed analysis reports six sites, 2,811 patients and 1,175 deaths. Each site is held out in turn; the model is fitted on the remaining sites and evaluated on the site left out. The shipped model is subsequently fitted on all six sites for demonstration.

The data are retrospective and span historical treatment eras. Treatment is not modelled. Predictor definitions and data harmonisation are documented in [DATA.md](DATA.md). Cohort counts and performance tables are in [RESULTS.md](RESULTS.md).

## 4. Outcome and time origin

The primary endpoint is death from any cause, measured from diagnosis. It is not breast-cancer-specific mortality. The displayed horizon estimates are probabilities of death by 3, 5 and 10 years after diagnosis, as estimated by the fitted survival model.

pT and pN are generally derived from surgical pathology and are not available at diagnosis for every patient. The evaluated population therefore reflects people with the required source data and does not represent all newly diagnosed patients.

## 5. Reported performance

The existing cross-site analysis reports:
- pooled Uno C on held-out sites: 0.69 (95% interval 0.65 to 0.73; prediction interval 0.62 to 0.76);
- pooled observed/expected ratio for 3-year deaths: 1.03;
- site-specific observed/expected values range from 0.51 to 1.60, with I-squared 81% and a prediction interval from 0.40 to 2.66;
- in TCGA, median follow-up is about 30 months and 56% of patients have unknown 3-year status.

The results show why discrimination and calibration are distinct. Ranking can be broadly similar across sites while the absolute level of predicted risk varies substantially. Full estimates, subgroup tables, definitions and uncertainty are in [RESULTS.md](RESULTS.md).

## 6. Evidence indicators and model explanation

The Predict page contains five profile evidence indicators:
1. support from similar training profiles;
2. stability across held-out sites;
3. precision of the estimate;
4. held-out evidence;
5. consistency with pre-specified model rules.

Each indicator displays its value and relationship to its pre-specified range. All model profiles display the model-estimated probability and refit range, alongside these indicators.

The feature-contribution panel decomposes the difference in fitted log-hazard relative to the reference profile into age, pT, pN, ER, PR and HER2 terms. A unit test verifies that the contributions sum to the model linear-predictor difference within numerical tolerance. This is model transparency, not causal inference.

## 7. External-model evaluation module

The Fairness page evaluates externally supplied fixed-horizon survival predictions. It does not retrain or inspect model weights. Features include:
- IPCW subgroup Uno C, time-dependent AUC, Brier score and skill, calibration-in-the-large, O/E and net benefit;
- one-variable subgroup analyses and pairwise subgroup intersections;
- equal-sized risk-bin calibration, with observed risk estimated by Kaplan–Meier;
- centre-level cluster bootstrap uncertainty;
- split-conformal prediction sets for a binary event-by-horizon outcome on known-status calibration/evaluation rows;
- mixed-kernel density comparison against a separately supplied training-reference dataset;
- a local run manifest with configuration and SHA-256 input fingerprint.

The split-conformal option is not a general censoring-adjusted event-time interval. Early-censored records do not have a known binary outcome at the horizon and are not relabelled as non-events. Centre-level confidence intervals are only produced when the configured independent-centre requirement is met.

See [ADVANCED_AUDIT.md](ADVANCED_AUDIT.md) for definitions, assumptions, file schemas and reproduction commands.

## 8. Known limitations

- Retrospective public cohorts represent older clinical practice and treatment eras.
- Treatment and important tumour or genomic variables are not part of the compact deployed model.
- The endpoint is all-cause mortality, not cancer-specific mortality.
- TCGA follow-up is limited for long-horizon prediction.
- Censoring-aware estimation relies on assumptions that may not hold if censoring is informative within a subgroup.
- Site-held-out evaluation covers the six available cohorts; it does not establish prospective performance in a new health system.
- The external Fairness page evaluates supplied predictions and cannot verify the model's training history or the operator's held-out-centre declaration.
- A relative density score is not proof that a patient is or is not represented by a model.
- The split-conformal guarantee is marginal under exchangeability for the retained known-status observations; it does not imply subgroup-conditional coverage.
- The feature decomposition is not causal and does not estimate the effect of changing a predictor.

## 9. Governance, privacy and reproducibility

The static browser application processes uploaded files in the user's browser. The external audit exports aggregate and row-indexed analytical outputs, but not the original uploaded patient file. Use appropriately de-identified files and follow the data-sharing and governance requirements of the source institution.

The code, analysis plan, deviations, results, tests and roadmap are versioned in this repository. The external audit's JSON report includes its configuration and an input fingerprint to assist reproducibility without embedding the source dataset.

## 10. Reporting and appraisal references

- [TRIPOD+AI statement (BMJ, 2024)](https://www.bmj.com/content/385/bmj-2023-078378) provides current reporting recommendations for clinical prediction model development and evaluation using regression or machine learning methods.
- [PROBAST+AI (BMJ, 2025)](https://www.bmj.com/content/388/bmj-2024-082505) updates the risk-of-bias and applicability appraisal for model development and evaluation.
- [External validation guidance (BMJ, 2024)](https://www.bmj.com/content/384/bmj-2023-074820) describes the design and analysis of external validation studies.

This model card is a project-authored description. It is not an independent quality appraisal, regulatory clearance or clinical endorsement.
