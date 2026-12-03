# Advanced external-model audit extension

**Status:** Browser and Python implementations are included in the evidence-first innovation branch. Research and evaluation prototype.

This extension adds a browser-local **Fairness** page and a Python API for evaluating externally supplied survival-risk predictions. It does not inspect model weights, retrain the submitted model, or certify a model as safe or fair.

## 1. Prediction file

One row per patient. The browser page supports configurable columns for:
- a predicted event probability at a declared time horizon (0 to 1);
- observed follow-up time in months;
- event indicator (1 = event, 0 = censored/alive at last contact);
- subgroup (for example age band, receptor status, stage, or site);
- hospital/centre cluster identifier.

A row censored before the evaluation horizon does not have a known binary outcome at that horizon. The code never silently labels that row a non-event.

## 2. IPCW survival subgroup metrics

The Python API is `gdclens.advanced_audit.audit_external_survival_predictions`. It reports supported subgroup estimates for:
- Uno's censoring-weighted concordance;
- cumulative/dynamic time-dependent AUC;
- IPCW Brier score and Brier skill;
- Kaplan-Meier observed risk versus mean predicted risk, calibration gap and O/E;
- survival decision-curve net benefit against treat-all.

The censoring distribution is estimated within each subgroup. IPCW interpretation requires independent censoring within the audited group and adequate support through the horizon. Groups below minimum N, event, non-event or censoring-survival support receive a named support status and no subgroup metric values; the overall dataset summary and other supported groups remain available.

### Centre-cluster bootstrap

Uncertainty intervals resample whole centres, not individual patients. The default is at least eight independent centres and 500 requested replicates. When there are fewer centres, the report retains descriptive estimates but does not calculate centre-level confidence intervals. The browser report uses `TOO_FEW_CENTRES_FOR_INTERVAL` for this state. Six GDC Lens cohorts are not eight independent clusters.

The cluster bootstrap quantifies between-centre sampling uncertainty under the resampling design. It does not repair confounding, dependence between centres, non-representative centre selection, or incorrect predictions.

## 3. Split-conformal horizon prediction sets

`fit_split_conformal` and `apply_split_conformal` implement split conformal prediction for the binary endpoint “event by horizon”, using the absolute-probability nonconformity score. A separate calibration sample is required. The finite-sample quantile uses the conservative order statistic `ceil((n+1)(1-alpha))`.

For survival data, calibration/evaluation rows censored before the horizon are excluded because their horizon label is unknown. Consequently, the familiar exchangeability guarantee applies only to the retained known-status population when the split assumptions hold. It is **not** an IPCW conformal method, not a prediction interval for event time, and not a guarantee of conditional coverage in each subgroup. The browser UI reports marginal empirical coverage only.

Do not describe this as conformal survival inference under arbitrary censoring. A future IPCW-weighted conformal method needs its own validity derivation and simulation study.

## 4. Mixed-kernel density support

`MixedKernelDensity` uses a Gaussian kernel for age and categorical product kernels for T, N, ER, PR and HER2. Its low-support cutoff is the lower 1% tail of leave-one-out training-reference log-density scores. Profiles with categories not present in the reference set are explicitly flagged as `UNSEEN_CATEGORY`.

The cutoff is a relative support diagnostic conditional on the variables and bandwidths supplied. It is not a universal out-of-distribution test, a calibrated probability of distribution shift, or evidence of clinical safety. Reference features must come from the model's actual training/reference population and must not be confused with a validation or test set.

## 5. Browser privacy and use

The Fairness page reads files using the browser File API, computes all metrics in the tab, and exports JSON/CSV reports locally. It does not upload the selected rows. Use de-identified files and do not include names, MRNs, dates of birth or other direct identifiers.

## 6. Reproducible checks

The repository tests include:
- censoring-aware horizon labels;
- conformal finite-sample quantile and insufficient-support abstention;
- mixed-kernel density and unseen-category detection;
- IPCW subgroup metrics;
- cluster-bootstrap abstention for six-centre input;
- browser-side equivalents and E2E page coverage.

Run from the repository root:

```bash
pip install -e ".[dev]"
python -m pytest

cd web
npm ci
npm test
npm run build
npm install --no-save playwright axe-core
npx playwright install --with-deps chromium
node tests/e2e.mjs
```

The GitHub Actions workflow installs Chromium and runs the E2E script in CI. A local environment that blocks Chromium navigation to localhost may skip/fail the browser test; use Codespaces or GitHub Actions to run it in a normal browser-enabled runner.

## 7. Research interpretation

This is an audit aid, not an automated “fair/unfair” verdict. A subgroup metric gap is a signal for human review. Report the underlying counts, confidence intervals when estimable, censoring support, training-reference provenance, held-out-centre design, and limitations. A checkbox or user declaration that predictions were held out is not independently verifiable.

## 8. Intersectional subgroup comparisons and calibration atlas

The browser audit accepts up to three subgroup dimensions. It reports every selected single-variable subgroup and all pairwise intersections among the selected dimensions. For example, choosing ER and age band creates ER-specific, age-band-specific and ER-by-age-band groups. A subgroup is not silently merged with a neighbouring category to force a larger sample.

The overall calibration figure divides predictions into five equal-sized risk bins and plots mean predicted risk against observed Kaplan–Meier mortality. A diagonal reference line marks exact agreement. The plot has a table view with the exact risk range, sample count, event count and early-censored count for each bin. Subgroup-specific calibration-bin tables are also included.

The binning is a descriptive presentation of calibration. With only five bins, it is not a substitute for a flexible smoothed calibration curve and does not remove sampling uncertainty. The plot must be read with the cohort and follow-up counts.

## 9. Row-level conformal export

When a split column provides separate calibration and evaluation groups, the browser exports a row-level prediction-set CSV. It contains the input source-row number, predicted risk, prediction-set label, observed known horizon status, coverage flag and set size. This makes the marginal coverage calculation auditable without exporting patient identifiers or the original patient file.

The row index is the source CSV row number including the header row. It is a traceability aid for the local analysis session; it is not a persistent patient identifier.

## 10. Reproducibility manifest

The browser JSON report contains:
- audit schema and engine name;
- UTC generation timestamp;
- input source type, source row count and file size;
- SHA-256 fingerprint of the exact input CSV text where Web Crypto is available;
- the audit configuration, selected subgroup columns and horizon;
- overall and subgroup calibration bins;
- subgroup metrics, cluster uncertainty and row-level conformal results.

The input fingerprint can help determine whether two runs used identical input text. It does not anonymise the dataset and it is not an authenticity signature. The source file and patient rows are not embedded in the exported report.

## 11. Feature explanation

The Predict page displays the fitted model's numeric risk estimate with the bootstrap-refit range and the five profile evidence indicators. The evidence indicators are shown as measurements against their pre-specified ranges, not as a substitute for the estimate.

The per-feature explanation decomposes the difference in the fitted Cox linear predictor against the reference profile into age, pT, pN, ER, PR and HER2 terms. The sum of terms is tested against the model's own linear-predictor difference. It is an exact mathematical decomposition of that model, not a causal explanation or treatment effect.

## 12. Feature-level distribution shift

When a separate training-reference CSV is uploaded, GDC Lens reports feature-level differences between the reference and evaluation cohorts:
- age: difference in means divided by the pooled standard deviation (standardized mean difference);
- T, N, ER, PR and HER2: total variation distance and square-root Jensen–Shannon divergence on observed category proportions;
- unseen categories in the evaluation cohort.

The report displays training and evaluation sample sizes, category prevalence, distance measures and unseen levels. These are descriptive covariate-shift summaries. They are not calibrated probabilities of distribution shift, clinical action thresholds or evidence that the model has become invalid. The same training reference is also used by the mixed-kernel profile-density comparison; both methods depend on the reference dataset representing the model's actual training population.

## 13. Calibration uncertainty

Each equal-sized calibration bin includes a Greenwood-based standard error for the Kaplan–Meier observed risk and a displayed 95% normal-approximation interval. This interval is a within-bin descriptive uncertainty summary. It does not account for data-dependent bin boundaries, between-site heterogeneity or multiple comparisons across bins. It should be interpreted alongside the exact number of events, early-censored records and bin sample size.
