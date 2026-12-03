# Calibration update laboratory

## Purpose

The Fairness page includes a reproducible sensitivity experiment for a model that has a declared calibration split and a separate evaluation split. It answers a narrow question: how do two familiar fixed-horizon logistic recalibration updates change probability agreement on an evaluation subset that was not used to fit the updates?

The experiment is supplementary. The primary external survival audit continues to use time-to-event methods and censoring-aware metrics.

## Required input columns

The uploaded CSV must include the configured prediction-risk, follow-up-time and event columns, plus a `split` column with rows labelled `calibration` or `evaluation`.

For the selected horizon:

- an event at or before the horizon is labelled 1;
- follow-up beyond the horizon is labelled 0;
- censoring before the horizon is excluded from this fixed-horizon experiment.

Events must be coded 1, non-events 0, follow-up must be non-negative, and predicted risks must lie in [0, 1]. The calibration and evaluation partitions must be disjoint and drawn from the same target population if the fitted update is to be interpreted as transportable to the evaluation split.

## Updates

Let (p_i) be the original model probability and (z_i = log{p_i/(1-p_i)}), with probabilities numerically clipped to [10^-6, 1−10^-6].

**Intercept-only update**

Fit a scalar (alpha) on the calibration rows so that:

[
sum_{i in C} operatorname{logit}^{-1}(z_i+alpha)
=
sum_{i in C} y_i.
]

The interface obtains the root by bisection. This changes the calibration-in-the-large while preserving the original logit slope.

**Intercept-plus-slope update**

Fit (a) and (b) using logistic likelihood on the calibration rows:

[
Pr(Y_i=1mid z_i)=operatorname{logit}^{-1}(a+bz_i).
]

The implementation uses a two-parameter Newton update with a backtracking loss check. Singular, divergent or non-convergent fits are reported as unstable rather than exported as usable updates.

## Evaluation

The fitted coefficients are frozen. Original, intercept-only and intercept-plus-slope risks are computed for evaluation rows with known status at the horizon. For each version the report shows:

- number of evaluation records;
- mean predicted risk;
- observed event fraction;
- mean prediction gap (mean predicted minus observed);
- Brier score.

The row-level CSV contains only source-row numbers, the binary known-status outcome, and the three probabilities. The JSON report includes the fit coefficients, calibration/evaluation sample counts and the analysis assumptions.

## Interpretation

This is a **fixed-horizon known-status sensitivity analysis**, not a censoring-adjusted survival recalibration estimate. Censored-before-horizon observations are excluded, and that exclusion can change the population represented by the analysis. The method does not correct informative censoring and does not estimate an event-time distribution. A lower Brier score or smaller calibration gap in one evaluation sample does not prove that an update will improve performance elsewhere.

Do not deploy an update based on this experiment alone. A defensible deployment study needs an independent, appropriately timed validation cohort, a pre-specified update strategy, sufficient events, uncertainty intervals, monitoring and clinical/statistical review. Any local update must be versioned and re-evaluated after implementation.

## Reproducibility

The run manifest records the selected horizon, input fingerprint, row count and all analysis configuration values. The exported JSON contains the fitted parameters and evaluation summaries. Uploaded files and patient rows remain in the browser; the input fingerprint does not anonymise the data or authenticate its origin.
