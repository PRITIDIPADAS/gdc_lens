# Advanced external-model audit extension

**Status:** Implementation added on the `feat/external-survival-fairness` branch. Research prototype only.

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

The censoring distribution is estimated within each subgroup. IPCW interpretation requires independent censoring within the audited group and adequate support through the horizon. Groups failing minimum N, event, non-event, or censoring-survival support receive an abstention status rather than metric values.

### Centre-cluster bootstrap

Uncertainty intervals resample whole centres, not individual patients. The default is at least eight independent centres and 500 requested replicates. When there are fewer centres, the report retains appropriately labelled descriptive estimates but returns `ABSTAIN_TOO_FEW_INDEPENDENT_CLUSTERS` and no confidence intervals. Six GDC Lens cohorts are not eight independent clusters.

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
