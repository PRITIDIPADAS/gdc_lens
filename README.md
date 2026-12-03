# GDC Lens

**Does a breast cancer prognosis model that works in one cohort hold up in another hospital, and what should a hospital do before trusting it?**

GDC Lens answers with open data: TCGA-BRCA from the NCI Genomic Data Commons and five METABRIC cohorts. Every site is held out in turn, patients who are still alive are never labelled survivors, and every estimate carries a check on how much evidence stands behind it. Everything runs in the browser.

> **Research use only.** Not a medical device. Not for decisions about individual patients. Not validated prospectively.

**Site:** <https://pritidipadas.github.io/gdc_lens/>

| Page | What it does |
| :--- | :--- |
| Overview | Judge-facing entry point with the complete eight-tool directory immediately below the study facts, followed by held-out evidence, site calibration spread, the censoring example and research boundaries. |
| Predict | Risk of death by 3, 5 and 10 years from age, pT, pN, ER, PR and HER2, with the exact model contribution of each feature, a bootstrap-refit range, five profile evidence indicators, one-variable scenarios, a temporary side-by-side profile A/B comparison and an explicit explanation-sheet CSV export. |
| Evidence | Held-out performance at each of the six sites, pooled with a prediction interval, with calibration and decision curves. |
| Label audit | What treating censored patients as survivors, or dropping them, does to mortality estimates. Includes a simulation that runs in the tab. |
| Hospital | Load a CSV of a centre's own patients and get the same checks, a local correction, and a report. The file never leaves the browser. An example file is built in. |
| Fairness | Evaluate external survival-risk predictions across subgroup dimensions and intersections. Explore calibration, centre-level uncertainty, split-conformal sets, calibration updates, training-density support and distribution shift. Includes subgroup decision curves, within-variable disparity contrasts, centre-bootstrap intervals, Holm-adjusted p-values, an approximate binomial precision planner and a standard run manifest. Missing subgroup data are retained as an explicit category. |
| Live GDC | Re-runs the headline checks on the current GDC records with a model that never saw TCGA. |
| Research | Shared CSV preflight, Aalen–Johansen cumulative incidence, focused right-censoring lower-bound calibration, cause-specific Cox models, IPCW subgroup threshold metrics, deterministic transport stress tests and JSON/HTML/CSV reports. The cross-page portfolio combines aggregate results and standard run manifests from all routes. |
| Methods | The model, the measures, the audit of all 24,624 input profiles (re-derivable in the tab), limits, and published support for the methods. |

## What it found

Six sites: 2,811 patients, 1,175 deaths. Full tables are in [docs/RESULTS.md](docs/RESULTS.md).

- **Ranking transports.** Pooled Uno C on held-out sites is 0.69 (95% interval 0.65 to 0.73, prediction interval 0.62 to 0.76).
- **The level of risk does not.** Observed over expected 3-year deaths pools to 1.03 but ranges from 0.51 to 1.60 across sites (I-squared 81%, prediction interval 0.40 to 2.66).
- **Censored is not alive.** In TCGA, where median follow-up is 30 months and 56% of patients have no known 3-year status, counting them as survivors gives 3.8% 3-year mortality against 6.1% by Kaplan-Meier. Dropping them gives 8.6%.
- **A one-number local correction is not free.** Rescaling the baseline hazard from 100 local patients reduced the 3-year error at 2 of 6 sites and increased it at 4 where the model was already close.
- **Profile evidence and model calibration answer different questions.** The pre-specified profile indicators did not significantly distinguish calibration error across held-out sites (difference 2.0 points, permutation p = 0.40); the interface therefore presents both the profile indicators and site-level calibration.
- **The 5% target-risk threshold was evaluated on other sites.** Observed 3-year mortality among patients below the selected threshold was at or below 5% at 5 of 6 held-out sites.
- **The small Cox model is competitive for ranking.** A random survival forest and gradient-boosted survival model did not beat it on Uno C; the forest has the better Brier skill.

Pre-specified hypotheses, effect estimates and uncertainty are retained, including analyses that did not meet their criteria. Each hypothesis and its criterion were fixed in [docs/ANALYSIS_PLAN.md](docs/ANALYSIS_PLAN.md) before any cross-site model was fitted, and every later change is in [docs/DEVIATIONS.md](docs/DEVIATIONS.md).

## How it was checked

- Python, browser-unit and Playwright test counts are reported from the latest CI run and should be checked against the Actions summary before release.
- The browser code is compared with the Python code on the same inputs: Kaplan-Meier, censoring weights, Uno C, AUC, calibration, the local factor and its exact interval, the deployed model on 150 profiles, the audit counts on all 24,624 profiles, and the Hospital page on the example file.
- The Methods page re-derives the published audit in the viewer's browser.

## Documents

| File | Content |
| :--- | :--- |
| [docs/ANALYSIS_PLAN.md](docs/ANALYSIS_PLAN.md) | Questions, estimands, models and decision rules, written before the results |
| [docs/DEVIATIONS.md](docs/DEVIATIONS.md) | Every change since, and whether it was decided after seeing results |
| [docs/RESULTS.md](docs/RESULTS.md) | All result tables, built from the code |
| [docs/DATA.md](docs/DATA.md) | Sources, harmonisation, follow-up, and what the data lack (sex is empty in GDC release 46) |
| [docs/AJCC_CRITERIA.md](docs/AJCC_CRITERIA.md) | Self-assessment against the AJCC acceptance criteria for risk models |
| [docs/TRIPOD_PROBAST.md](docs/TRIPOD_PROBAST.md) | TRIPOD+AI reporting map and PROBAST+AI appraisal preparation notes |
| [docs/EXPERT_SUPPORT.md](docs/EXPERT_SUPPORT.md) | Published statements by methodologists and clinical bodies about these methods, and public ways to ask for a review |
| [docs/ADVANCED_AUDIT.md](docs/ADVANCED_AUDIT.md) | External-model IPCW fairness, intersectional calibration, row-level conformal prediction sets, centre-cluster uncertainty and provenance manifest |
| [docs/INNOVATION_ROADMAP.md](docs/INNOVATION_ROADMAP.md) | Ranked research, product and award-demo roadmap, with acceptance gates and proposed next innovations |
| [docs/CALIBRATION_UPDATE_LAB.md](docs/CALIBRATION_UPDATE_LAB.md) | Separate-split recalibration experiment, equations, interpretation and validation requirements |
| [docs/RELEASE_AUDIT.md](docs/RELEASE_AUDIT.md) | Repository inventory, interface lifecycle fixes, engineering audit and prioritised release/innovation gates |
| [docs/MODEL_CARD.md](docs/MODEL_CARD.md) | Intended use, model specification, cohort evidence, transportability results and versioned limitations |

## Run it

In a GitHub Codespace or any terminal, from the repository root:

```bash
bash run.sh setup   # install once
bash run.sh dev     # open the site
bash run.sh test    # web and Python tests
bash run.sh e2e     # browser tests
bash run.sh ship "what changed"   # test, commit and push
```

```bash
git clone https://github.com/PRITIDIPADAS/gdc_lens
cd gdc_lens
pip install -e ".[dev]"
python -m pytest                 # Python tests
python scripts/fetch_data.py     # optional: download the source tables again (public data)
python scripts/run_all.py        # every analysis, writes results/
python scripts/export_web.py     # writes the data the site loads
python scripts/make_results_md.py
cd web
npm ci
npm test                         # parity tests against the Python code
npm run build                    # static site in web/dist
npx vite preview                 # open the printed address
```

Browser tests: `npm i --no-save playwright && npx playwright install chromium && node tests/e2e.mjs` from `web/`. Seeds are fixed, so `run_all.py` reproduces the committed tables.

## Layout

```
gdclens/     Python package: data harmonisation, Cox model, censoring-aware measures,
             label audit, leave-one-site-out transport, profile evidence, target-risk threshold, audit
scripts/     fetch, run, export and document generators
tests/       Python tests
data/raw/    source tables (public downloads)
results/     tables written by run_all.py
web/         static site, plain JavaScript with Vite, no server; installable offline app shell
docs/        plan, deviations, results, data notes, review aids
```

## Try everything without data

Every tool runs in one tap on synthetic data. Press **✦ Features** in the header, or use the example cards at the top of the Hospital, Fairness and Research pages. Each of those pages also shows the raw example rows, lets you download them, and accepts pasted rows instead of a file.

## Offline demonstration

GDC Lens can be installed where the browser supports app installation. After the first successful online visit, the app shell and previously opened analysis resources are cached on the device. Re-opened pages and cached model data can then be used offline. The Live GDC page still needs a connection to request current public cases. The service worker caches same-origin app resources only; files selected from the user's computer are not uploaded or added to the cache.

## Research scope and intended use

The opening Overview and Research Lab routes provide a judge-facing summary and a reproducible workflow. Shared patient-level CSV preflight is used on the Research Lab, Hospital and Fairness pages; page-specific analysis checks remain in place after the common intake. Preflight checks mapping, time units, event coding, risk and observation-propensity bounds, duplicate rows, horizon status and likely aggregate-summary inputs. The Research Lab exports versioned JSON, print-ready HTML, metrics CSV and a data dictionary.

The Research page also provides a cross-page portfolio report. It collects aggregate snapshots from all nine routes in the current browser tab session and exports JSON, print-ready HTML or CSV, including common run manifests with the exact front-end dependency versions resolved from `package-lock.json`. The report includes the six held-out cohort summary, held-out site and pooled-model discrimination tables, and the 36-month censoring-bias table as public cohort aggregates. A source-separated evaluation atlas gives each captured result a common model, population, endpoint, horizon, validation-design and censoring-method context; it explicitly does not pool estimates across different models, cohorts or estimands. The sanitizer accepts only explicitly marked cohort-aggregate tables with scalar cells; patient-level rows, direct identifiers and uploaded source files are excluded. Predictor output is included only after explicit opt-in and stores aggregate model outputs/contributions, not exact profile inputs. The export still does not embed every chart or every user-uploaded subgroup detail.

The survival lower-bound calibration is an empirical focused-calibration selector for externally supplied candidate bounds, not a universal finite-sample certificate. Its stress scenarios are synthetic and are not validation evidence. Prospective and temporal validation, independent clinical/statistical review and any governance or regulatory processes still require external data and qualified reviewers.

GDC Lens is a research workspace for model exploration, reproducibility and external evaluation. The underlying cohorts are retrospective, treatment is not modelled, the deployed Cox model uses six predictors, TCGA follow-up is relatively short, and the primary endpoint is death from any cause. These design facts matter when interpreting the results; they are not hidden behind the interface. The external audit evaluates supplied predictions without retraining. Its split-conformal option is a binary fixed-horizon marginal method over known-status rows, not a censoring-adjusted event-time interval. The calibration-update laboratory is also a fixed-horizon known-status sensitivity analysis and is not an IPCW estimate. Centre-level confidence intervals are calculated only when the configured number of independent centres is represented. See [docs/ADVANCED_AUDIT.md](docs/ADVANCED_AUDIT.md) and [docs/CALIBRATION_UPDATE_LAB.md](docs/CALIBRATION_UPDATE_LAB.md).

## Feedback

Use the [clinical or statistical review form](https://github.com/PRITIDIPADAS/gdc_lens/issues/new/choose), or the ten-minute checklist in [docs/EXPERT_SUPPORT.md](docs/EXPERT_SUPPORT.md).

## Cite and licence

See [CITATION.cff](CITATION.cff). Code is MIT licensed ([LICENSE](LICENSE)). The site bundles the Fraunces, Inter and JetBrains Mono typefaces through Fontsource under the SIL Open Font License 1.1. Source data keep the terms of their providers (see [docs/DATA.md](docs/DATA.md)).

## Interface

Lavender paper with eosin pink and haematoxylin indigo, in light and dark. On wide screens the section bar follows you down the page and the predictor controls stay beside the estimates; on phones everything scrolls normally.
