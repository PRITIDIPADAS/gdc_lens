"""Research-workbench utilities for preflight, provenance, survival methods and stress tests.

These functions operate on de-identified research tables. They do not certify a
model, establish prospective validity, or replace a pre-specified validation plan.
"""
from __future__ import annotations

from datetime import datetime, timezone
from hashlib import sha256
from io import StringIO
import os
import platform
import re
from importlib.metadata import PackageNotFoundError, version

import numpy as np
import pandas as pd

from . import surv


_ALIASES = {
    "time": ("time_months", "time_month", "os_months", "overall_survival_months",
             "followup_months", "follow_up_months", "time_days", "os_days",
             "followup_days", "time_years", "followup_years", "duration"),
    "event": ("event", "event_observed", "death", "vital_status", "status", "outcome"),
    "risk": ("risk_36m", "risk", "predicted_risk", "predicted_probability", "probability"),
    "site": ("site", "centre", "center", "hospital", "institution", "cluster"),
    "patient_id": ("patient_id", "pid", "submitter_id", "case_id", "record_id", "id"),
    "cause": ("cause", "cause_of_death", "event_cause", "event_type", "failure_type"),
    "propensity": ("p_event_observed", "event_propensity", "prob_event_observed", "propensity_observed", "event_observed_probability", "observation_propensity"),
}
_FORBIDDEN_MANIFEST_KEYS = ("patient", "phi", "identifier", "filepath", "filename",
                            "raw_data", "records", "patient_rows", "subject_name")


def _token(value):
    return re.sub(r"[^a-z0-9]", "", str(value).lower())


def _json_safe(value):
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(v) for v in value]
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating,)):
        return float(value) if np.isfinite(value) else None
    if isinstance(value, (np.bool_,)):
        return bool(value)
    if isinstance(value, np.ndarray):
        return [_json_safe(v) for v in value.tolist()]
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    return str(value)


def _parse_event(series):
    text = series.astype("string").str.strip().str.lower()
    numeric = pd.to_numeric(series, errors="coerce")
    result = pd.Series(np.nan, index=series.index, dtype=float)
    result[numeric.isin([0, 1])] = numeric[numeric.isin([0, 1])]
    positive = text.isin(["dead", "death", "died", "event", "yes", "true", "1", "1.0"])
    negative = text.isin(["alive", "censored", "no", "false", "0", "0.0"])
    result[positive] = 1.0
    result[negative] = 0.0
    return result


def _infer_time_unit(column, explicit):
    if explicit is not None:
        unit = str(explicit).strip().lower()
        if unit not in {"months", "days", "years"}:
            raise ValueError("time_unit must be months, days or years")
        return unit
    token = _token(column)
    if "day" in token:
        return "days"
    if "year" in token:
        return "years"
    if "month" in token:
        return "months"
    return None


def preflight_survival_csv(source, *, column_map=None, time_unit=None, horizon_months=36):
    """Inspect a de-identified patient-level CSV without silently coercing ambiguity.

    Returns a JSON-safe report. Time columns without an explicit unit in their
    header require time_unit. Input rows are never included in the report.
    """
    if not np.isfinite(horizon_months) or horizon_months <= 0:
        raise ValueError("horizon_months must be positive and finite")
    if isinstance(source, pd.DataFrame):
        frame = source.copy()
    elif isinstance(source, bytes):
        frame = pd.read_csv(StringIO(source.decode("utf-8-sig")))
    elif isinstance(source, str):
        frame = pd.read_csv(StringIO(source.lstrip("\ufeff")))
    else:
        raise TypeError("source must be CSV text, bytes or a pandas DataFrame")
    errors, warnings = [], []
    if frame.empty:
        return {"status": "BLOCKED", "errors": ["CSV contains no data rows."],
                "warnings": [], "mapping": {}, "summary": {}, "data_dictionary": []}
    frame.columns = [str(c).strip() for c in frame.columns]
    normalized = {}
    for col in frame.columns:
        normalized.setdefault(_token(col), []).append(col)

    mapping = {}
    supplied = dict(column_map or {})
    for canonical, aliases in _ALIASES.items():
        chosen = supplied.get(canonical)
        if chosen is not None:
            if chosen not in frame.columns:
                errors.append(f"Mapped {canonical} column '{chosen}' was not found.")
            else:
                mapping[canonical] = chosen
            continue
        candidates = []
        for alias in aliases:
            candidates.extend(normalized.get(_token(alias), []))
        candidates = list(dict.fromkeys(candidates))
        if len(candidates) == 1:
            mapping[canonical] = candidates[0]
        elif len(candidates) > 1:
            errors.append(f"More than one possible {canonical} column was found: {candidates}. Select one explicitly.")
    for required in ("time", "event"):
        if required not in mapping:
            errors.append(f"Required {required} column could not be identified.")

    report = {
        "status": "BLOCKED", "errors": errors, "warnings": warnings,
        "mapping": mapping, "row_count": int(len(frame)), "horizon_months": float(horizon_months),
        "summary": {}, "data_dictionary": [],
    }
    if errors:
        return report

    unit = _infer_time_unit(mapping["time"], time_unit)
    if unit is None:
        report["errors"].append(
            "Follow-up unit is ambiguous. Rename the column with _months/_days/_years or set time_unit explicitly."
        )
        return report
    report["time_unit_input"] = unit

    time_raw = pd.to_numeric(frame[mapping["time"]], errors="coerce")
    event_raw = _parse_event(frame[mapping["event"]])
    n_missing_time = int(time_raw.isna().sum())
    n_invalid_event = int(event_raw.isna().sum())
    if n_missing_time:
        errors.append(f"{n_missing_time} rows have missing or non-numeric follow-up time.")
    if n_invalid_event:
        errors.append(f"{n_invalid_event} rows have missing or unrecognised event status.")
    if (time_raw.dropna() < 0).any():
        errors.append("Follow-up time contains negative values.")
    time_months = time_raw.copy()
    if unit == "days":
        time_months = time_months / 30.4375
    elif unit == "years":
        time_months = time_months * 12.0

    if "risk" in mapping:
        risk = pd.to_numeric(frame[mapping["risk"]], errors="coerce")
        if risk.isna().any():
            warnings.append(f"{int(risk.isna().sum())} rows have missing/non-numeric predictions.")
        if ((risk.dropna() < 0) | (risk.dropna() > 1)).any():
            errors.append("Predicted risks must lie in [0, 1].")
    if "propensity" in mapping:
        propensity = pd.to_numeric(frame[mapping["propensity"]], errors="coerce")
        if propensity.isna().any():
            warnings.append(f"{int(propensity.isna().sum())} rows have missing/non-numeric event-observation propensities.")
        if ((propensity.dropna() <= 0) | (propensity.dropna() > 1)).any():
            errors.append("Event-observation propensities must lie in (0, 1].")
    if "patient_id" in mapping:
        ids = frame[mapping["patient_id"]].astype("string")
        duplicate_ids = int(ids.duplicated(keep=False).sum())
        if duplicate_ids:
            warnings.append(f"{duplicate_ids} rows belong to repeated patient identifiers. Review whether records are one row per patient.")

    duplicate_rows = int(frame.duplicated().sum())
    if duplicate_rows:
        warnings.append(f"{duplicate_rows} exact duplicate rows were detected.")
    known = ((event_raw.eq(1) & time_months.le(horizon_months)) | time_months.gt(horizon_months))
    events = event_raw.eq(1) & time_months.le(horizon_months)
    complete = time_months.notna() & event_raw.notna()
    early_censored = complete & (~known) & event_raw.eq(0)
    site_count = int(frame[mapping["site"]].nunique(dropna=True)) if "site" in mapping else None
    summary = {
        "rows": int(len(frame)),
        "complete_time_event_rows": int(complete.sum()),
        "events_by_horizon": int(events.sum()),
        "known_horizon_status": int(known.sum()),
        "early_censored": int(early_censored.sum()),
        "known_horizon_fraction": float(known.sum() / complete.sum()) if complete.any() else None,
        "median_followup_months": float(time_months.median()) if time_months.notna().any() else None,
        "centres": site_count,
        "exact_duplicate_rows": duplicate_rows,
        "missing_time_rows": n_missing_time,
        "invalid_event_rows": n_invalid_event,
    }
    dictionary = []
    for canonical, column in mapping.items():
        dictionary.append({
            "canonical_field": canonical, "source_column": column,
            "dtype": str(frame[column].dtype), "missing": int(frame[column].isna().sum()),
        })
    report.update(status="BLOCKED" if errors else ("REVIEW" if warnings else "READY"),
                  errors=errors, warnings=warnings, summary=summary,
                  data_dictionary=dictionary)
    return report


def build_provenance_manifest(*, input_bytes, model_bytes=None, model_id="unspecified",
                              app_version="1.1.0", git_commit=None, configuration=None,
                              metric_definitions=None, seeds=None, software=None):
    """Create a PHI-free, version-aware manifest for a reproducible audit."""
    raw = input_bytes.encode("utf-8") if isinstance(input_bytes, str) else bytes(input_bytes)
    model = None if model_bytes is None else (
        model_bytes.encode("utf-8") if isinstance(model_bytes, str) else bytes(model_bytes)
    )
    safe_config = {}
    for key, value in (configuration or {}).items():
        if any(term in str(key).lower() for term in _FORBIDDEN_MANIFEST_KEYS):
            continue
        safe_config[str(key)] = _json_safe(value)
    try:
        pkg_version = version("gdclens")
    except PackageNotFoundError:
        pkg_version = "1.0.0"
    return {
        "schema": "gdclens.provenance.v2",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "app_version": str(app_version),
        "package_version": pkg_version,
        "git_commit": git_commit or os.environ.get("GDC_LENS_GIT_COMMIT") or None,
        "model": {"identifier": str(model_id),
                  "sha256": sha256(model).hexdigest() if model is not None else None},
        "input": {"byte_length": len(raw), "sha256": sha256(raw).hexdigest()},
        "configuration": safe_config,
        "metric_definitions": _json_safe(metric_definitions or {}),
        "random_seeds": _json_safe(seeds or {}),
        "software": _json_safe(software or {
            "python": platform.python_version(), "numpy": np.__version__, "pandas": pd.__version__,
        }),
        "privacy": {
            "raw_rows_included": False,
            "direct_identifiers_included": False,
            "hash_is_anonymisation": False,
        },
    }


def aalen_johansen(time, status, *, causes=None, horizons=(12, 36, 60)):
    """Non-parametric cumulative-incidence estimates with right censoring.

    status is 0 for censored and a positive integer/string for each event cause.
    Competing causes are events, not censoring.
    """
    t = np.asarray(time, dtype=float)
    raw_status = np.asarray(status)
    if t.ndim != 1 or raw_status.ndim != 1 or len(t) != len(raw_status) or not len(t):
        raise ValueError("time and status must be non-empty equal-length vectors")
    if not np.isfinite(t).all() or (t < 0).any():
        raise ValueError("time must be finite and non-negative")
    if pd.isna(raw_status).any():
        raise ValueError("status cannot be missing")
    if any(float(h) < 0 or not np.isfinite(float(h)) for h in horizons):
        raise ValueError("horizons must be finite and non-negative")
    status_values = raw_status.astype(str)
    censor_tokens = {"0", "0.0", "censored", "alive", "none", ""}
    event_status = np.array([None if str(x).strip().lower() in censor_tokens else str(x) for x in status_values], dtype=object)
    observed_causes = sorted({x for x in event_status if x is not None}, key=str)
    if causes is None:
        causes = observed_causes
    else:
        causes = [str(x) for x in causes]
        if any(c not in observed_causes for c in causes):
            raise ValueError("requested cause is not present in status")
    if not causes:
        raise ValueError("at least one observed event cause is required")
    if len(set(causes)) != len(causes):
        raise ValueError("causes must be unique")
    censor = np.array([x is None for x in event_status])
    n = len(t)
    survival = 1.0
    cif = {cause: 0.0 for cause in causes}
    timeline = []
    for event_time in np.sort(np.unique(t[~censor])):
        at_risk = int(np.sum(t >= event_time))
        at_time = t == event_time
        d_by = {cause: int(np.sum(at_time & (np.asarray(event_status, dtype=object) == cause))) for cause in observed_causes}
        d_all = sum(d_by.values())
        if at_risk <= 0 or d_all > at_risk:
            raise ArithmeticError("invalid event risk set")
        before = survival
        for cause in causes:
            cif[cause] += before * d_by[cause] / at_risk
        survival *= 1.0 - d_all / at_risk
        timeline.append({
            "time": float(event_time), "at_risk": at_risk,
            "events_by_cause": d_by, "censored_at_time": int(np.sum(at_time & censor)),
            "event_free_survival": float(survival),
            "cumulative_incidence": {k: float(v) for k, v in cif.items()},
        })
    def at(h):
        j = np.searchsorted([x["time"] for x in timeline], h, side="right") - 1
        if j < 0:
            return {c: 0.0 for c in causes}
        return dict(timeline[j]["cumulative_incidence"])
    horizon_results = {str(float(h)): at(float(h)) for h in horizons}
    return {
        "method": "Aalen-Johansen cumulative incidence",
        "n": n, "causes": causes,
        "censored": int(censor.sum()), "events": int((~censor).sum()),
        "timeline": timeline, "cumulative_incidence_at_horizons": horizon_results,
        "assumptions": [
            "Independent right censoring for the target cumulative-incidence estimand.",
            "Event causes are mutually exclusive and exhaust the observed first-event categories.",
            "Aalen-Johansen estimates cumulative incidence; competing events are not treated as ordinary censoring.",
        ],
    }


def focused_conformal_survival_calibration(time, event_observed, propensity_observed,
                                             candidate_lower_bounds, *, alpha=0.10):
    """Focused calibration for lower predictive bounds with general right censoring.

    Implements the focused-calibration estimating step described by Davidov et al.
    (ICLR 2025). Propensities must be estimated out-of-sample or by cross-fitting;
    candidate quantile functions must be trained without the calibration rows.
    """
    t = np.asarray(time, dtype=float)
    e = np.asarray(event_observed, dtype=int)
    p = np.asarray(propensity_observed, dtype=float)
    if t.ndim != 1 or e.ndim != 1 or p.ndim != 1 or not len(t) or not (len(t) == len(e) == len(p)):
        raise ValueError("time, event_observed and propensity must be non-empty equal-length vectors")
    if not np.isfinite(t).all() or (t < 0).any() or not np.isin(e, [0, 1]).all():
        raise ValueError("time must be finite/non-negative and event_observed binary")
    if not np.isfinite(p).all() or (p <= 0).any() or (p > 1).any():
        raise ValueError("observation propensities must be finite and in (0, 1]")
    if not 0 < alpha < 1:
        raise ValueError("alpha must be in (0,1)")
    bounds = {float(k): np.asarray(v, dtype=float) for k, v in candidate_lower_bounds.items()}
    taus = sorted(bounds)
    if not taus:
        raise ValueError("at least one candidate lower-bound function is required")
    if any(not np.isfinite(bounds[q]).all() or bounds[q].shape != t.shape for q in taus):
        raise ValueError("every candidate bound must be finite and match calibration rows")
    matrix = np.column_stack([bounds[q] for q in taus])
    if np.any(np.diff(matrix, axis=1) < -1e-10):
        raise ValueError("candidate lower bounds must be non-decreasing across tau for every row")

    observed = e == 1
    n_observed = int(observed.sum())
    if not n_observed:
        return {"status": "NOT_ESTIMABLE_NO_OBSERVED_EVENTS", "selected_tau": None,
                "candidates": [], "n_calibration": len(t), "n_observed_events": 0}
    weights = 1.0 / p[observed]
    ess = float(weights.sum() ** 2 / np.sum(weights ** 2))
    denominator = float(weights.sum())
    candidate_rows = []
    miscoverage = []
    for j, tau in enumerate(taus):
        misses = t[observed] < matrix[observed, j]
        value = float(np.sum(weights * misses) / denominator)
        miscoverage.append(value)
        candidate_rows.append({
            "tau": tau, "weighted_miscoverage": value,
            "weighted_coverage_lower_bound_estimate": 1.0 - value,
            "selected": False,
        })
    running_max = np.maximum.accumulate(miscoverage)
    valid = np.flatnonzero(running_max <= alpha)
    selected_index = int(valid[-1]) if len(valid) else None
    selected_tau = taus[selected_index] if selected_index is not None else None
    if selected_index is not None:
        candidate_rows[selected_index]["selected"] = True
    return {
        "status": "CALIBRATED" if selected_index is not None else "NO_CANDIDATE_MEETS_TARGET",
        "method": "focused_calibration_general_right_censoring",
        "reference": "Davidov et al., ICLR 2025",
        "alpha": float(alpha), "nominal_marginal_coverage": float(1-alpha),
        "selected_tau": selected_tau,
        "selected_calibration_lower_bound": matrix[:, selected_index].tolist() if selected_index is not None else None,
        "candidates": candidate_rows,
        "n_calibration": len(t), "n_observed_events": n_observed,
        "n_censored": int((~observed).sum()),
        "weighting": "inverse P(event observed | covariates)",
        "observation_propensity_min": float(p.min()),
        "observation_propensity_max": float(p.max()),
        "weight_effective_sample_size": ess,
        "max_inverse_weight": float(weights.max()),
        "validity_interpretation": (
            "This implements the focused-calibration empirical selector from Davidov et al. The weighted "
            "empirical miscoverage is not itself an independently computed finite-sample confidence "
            "certificate. The paper's theoretical guarantee requires its full assumptions and procedure, "
            "including conditionally independent censoring, positivity and proper separation of model "
            "fitting and calibration. This is not subgroup-conditional coverage."
        ),
        "assumptions": [
            "Calibration observations are independent and representative of the declared target population.",
            "The event-observation propensity was estimated out of sample or by cross-fitting.",
            "Candidate lower-bound functions were trained without using these calibration outcomes.",
            "Censoring is conditionally independent of the event time given supplied covariates.",
            "Positivity: every calibration profile has a non-zero probability of an observed event.",
        ],
    }


def _one_stress_replicate(rng, *, n, horizon, scenario):
    x_shift = 0.8 if scenario == "case_mix_shift" else 0.0
    x = rng.normal(x_shift, 1.0, n)
    centre = rng.integers(0, 12, n)
    centre_re = rng.normal(0, 0.12 if scenario == "centre_heterogeneity" else 0.0, 12)[centre]
    baseline_shift = 1.8 if scenario == "baseline_hazard_shift" else 1.0
    hazard = 0.012 * baseline_shift * np.exp(0.65*x + centre_re)
    event_time = rng.exponential(1.0 / hazard)
    censor_scale = {
        "baseline": 85.0, "high_censoring": 24.0, "very_high_censoring": 10.0,
        "baseline_hazard_shift": 85.0, "case_mix_shift": 85.0,
        "centre_heterogeneity": 85.0, "informative_censoring": 85.0,
        "missingness_shift": 85.0,
    }.get(scenario, 85.0)
    if scenario == "informative_censoring":
        censor_rate = (1.0 / censor_scale) * np.exp(0.7*x)
        censor_time = rng.exponential(1.0 / censor_rate)
    else:
        censor_time = rng.exponential(censor_scale, n)
    followup = np.minimum(event_time, censor_time)
    event = (event_time <= censor_time).astype(int)
    missing = (rng.random(n) < (0.15 + 0.45 / (1 + np.exp(-x)))) if scenario == "missingness_shift" else np.zeros(n, dtype=bool)
    model_x = x.copy()
    model_x[missing] = 0.0
    training_hazard = 0.012 * np.exp(0.65*model_x)
    predicted = 1.0 - np.exp(-training_hazard*horizon)
    true_risk = 1.0 - np.exp(-hazard*horizon)
    true_mean = float(np.mean(true_risk))
    km_observed = float(1.0 - surv.km(followup, event).at(horizon)[0])
    G = surv.reverse_km(followup, event)
    try:
        brier = surv.brier(followup, event, predicted, horizon, G)
    except (ValueError, ZeroDivisionError, FloatingPointError):
        brier = {"brier": np.nan, "skill": np.nan}
    try:
        auc = surv.td_auc(followup, event, predicted, horizon, G)
    except (ValueError, ZeroDivisionError, FloatingPointError):
        auc = np.nan
    return {
        "true_population_risk": true_mean,
        "predicted_population_risk": float(np.mean(predicted)),
        "km_observed_risk": km_observed,
        "km_absolute_bias": abs(km_observed-true_mean),
        "mean_absolute_calibration_gap": abs(float(np.mean(predicted))-true_mean),
        "ipcw_brier": float(brier["brier"]),
        "ipcw_brier_skill": float(brier["skill"]),
        "td_auc": float(auc),
        "censoring_fraction": float(np.mean(event == 0)),
        "known_horizon_fraction": float(np.mean(((event == 1)&(followup <= horizon)) | (followup > horizon))),
        "feature_missingness_fraction": float(np.mean(missing)),
    }


def run_transport_stress_test(*, scenarios=None, n=1200, replicates=100, horizon=36, seed=20261210):
    """Deterministic known-truth simulations; Monte Carlo quantiles are not clinical CIs."""
    scenarios = list(scenarios or [
        "baseline", "high_censoring", "very_high_censoring",
        "baseline_hazard_shift", "case_mix_shift", "centre_heterogeneity",
        "informative_censoring", "missingness_shift",
    ])
    valid = {"baseline", "high_censoring", "very_high_censoring",
             "baseline_hazard_shift", "case_mix_shift", "centre_heterogeneity",
             "informative_censoring", "missingness_shift"}
    if not set(scenarios) <= valid:
        raise ValueError(f"unknown scenarios: {sorted(set(scenarios)-valid)}")
    if (not isinstance(n, (int, np.integer)) or n < 1
            or not isinstance(replicates, (int, np.integer)) or replicates < 1
            or not isinstance(seed, (int, np.integer)) or seed < 0
            or not np.isfinite(horizon) or horizon <= 0):
        raise ValueError("n/replicates must be positive integers, seed non-negative and horizon positive")
    results = []
    root = np.random.SeedSequence(seed)
    children = root.spawn(len(scenarios))
    for scenario, child in zip(scenarios, children):
        rng = np.random.default_rng(child)
        per_rep = [_one_stress_replicate(rng, n=n, horizon=horizon, scenario=scenario)
                   for _ in range(replicates)]
        summary = {}
        for key in per_rep[0]:
            values = np.asarray([x[key] for x in per_rep], float)
            finite = values[np.isfinite(values)]
            summary[key] = {
                "mean": float(np.mean(finite)) if len(finite) else None,
                "median": float(np.median(finite)) if len(finite) else None,
                "p05": float(np.quantile(finite, .05)) if len(finite) else None,
                "p95": float(np.quantile(finite, .95)) if len(finite) else None,
                "valid_replicates": int(len(finite)),
            }
        results.append({"scenario": scenario, "n": n, "replicates": replicates,
                        "seed": int(seed), "summary": summary})
    return {
        "method": "deterministic_known_truth_transport_stress_simulation",
        "horizon_months": float(horizon), "seed": int(seed),
        "scenario_count": len(results), "results": results,
        "warnings": (["N_BELOW_100_MONTE_CARLO_SUMMARIES_ARE_COARSE"] if n < 100 else [])
                    + (["FEWER_THAN_50_REPLICATES_MONTE_CARLO_QUANTILES_ARE_COARSE"] if replicates < 50 else []),
        "interpretation": [
            "All generated records are synthetic; this is a software/method stress test, not clinical validation.",
            "Monte Carlo quantiles describe simulation variability, not confidence intervals for a real population.",
            "Informative censoring is deliberately included to expose the failure of marginal censoring corrections.",
            "Risk transport scenarios preserve a fixed prediction rule while changing the data-generating process.",
        ],
    }


def cause_specific_cox(frame, *, time_col, status_col, covariate_columns, causes=None):
    """Fit cause-specific Cox models; competing causes are censored at their event time.

    This estimates cause-specific hazards, not the Fine-Gray subdistribution hazard.
    Categorical covariates must be one-hot encoded by the analyst before fitting.
    """
    from . import cox

    columns = list(covariate_columns)
    required = [time_col, status_col, *columns]
    missing = [c for c in required if c not in frame]
    if missing:
        raise ValueError(f"missing columns: {missing}")
    if not columns:
        raise ValueError("at least one numeric or one-hot covariate is required")
    time = pd.to_numeric(frame[time_col], errors="raise").to_numpy(float)
    if not np.isfinite(time).all() or (time < 0).any():
        raise ValueError("follow-up time must be finite and non-negative")
    status = frame[status_col].astype(str).str.strip()
    censor_tokens = {"0", "0.0", "censored", "alive", "none", ""}
    observed = sorted(set(status) - censor_tokens)
    selected = list(map(str, causes)) if causes is not None else observed
    if not selected or any(c not in observed for c in selected):
        raise ValueError("requested event causes are not all present in the status column")
    X = frame[columns].apply(pd.to_numeric, errors="raise").to_numpy(float)
    if not np.isfinite(X).all():
        raise ValueError("covariates must be finite; encode missingness explicitly before fitting")
    results = []
    for cause in selected:
        event = (status.to_numpy() == cause).astype(int)
        if event.sum() < 2:
            results.append({"cause": cause, "status": "NOT_ESTIMABLE_FEWER_THAN_TWO_CAUSE_EVENTS",
                            "n": len(frame), "events": int(event.sum()), "coefficients": []})
            continue
        model = cox.fit(X, time, event)
        coefficients = []
        for j, name in enumerate(columns):
            beta = float(model.beta[j])
            se = float(model.se[j]) if len(model.se) > j and np.isfinite(model.se[j]) else None
            coefficients.append({
                "feature": name, "log_hazard_ratio": beta,
                "hazard_ratio": float(np.exp(beta)),
                "standard_error": se,
                "hr_95_lower": float(np.exp(beta-1.96*se)) if se is not None else None,
                "hr_95_upper": float(np.exp(beta+1.96*se)) if se is not None else None,
            })
        results.append({
            "cause": cause, "status": "FITTED", "n": len(frame),
            "cause_events": int(event.sum()), "competing_events_censored": int(((status != cause) & (~status.isin(censor_tokens))).sum()),
            "coefficients": coefficients, "log_likelihood": float(model.loglik),
        })
    return {
        "method": "cause-specific Cox proportional hazards",
        "results": results,
        "interpretation": [
            "Each model estimates the instantaneous cause-specific hazard among people still event-free.",
            "Competing events are censored at their occurrence for this cause-specific hazard estimand.",
            "Cause-specific hazard ratios are not cumulative-incidence ratios and do not replace Aalen-Johansen estimates.",
            "This is not a Fine-Gray subdistribution-hazard model.",
            "Proportional hazards, correct event coding, independent censoring and prespecified covariate coding remain necessary.",
        ],
    }
