"""Advanced external-model audit utilities for GDC Lens.

Research-only methods: fixed-horizon IPCW subgroup metrics, cluster bootstrap,
split-conformal binary prediction sets, and mixed-kernel training-density support.
These utilities assess supplied predictions; they do not retrain or certify a model.
"""
from __future__ import annotations

from itertools import combinations
import math
import numpy as np
import pandas as pd
from scipy.special import logsumexp

from . import surv


def known_horizon_status(time, event, horizon):
    """1=event by horizon, 0=known event-free beyond horizon, NaN=censored earlier."""
    t = np.asarray(time, float)
    e = np.asarray(event, float)
    if t.ndim != 1 or e.ndim != 1 or len(t) != len(e):
        raise ValueError("time and event must be equal-length vectors")
    if not np.isfinite(t).all() or (t < 0).any() or not np.isin(e, [0, 1]).all():
        raise ValueError("time must be finite/non-negative and event must be binary")
    if not np.isfinite(horizon) or horizon <= 0:
        raise ValueError("horizon must be positive and finite")
    y = np.full(len(t), np.nan)
    y[(e == 1) & (t <= horizon)] = 1
    y[t > horizon] = 0
    return y


def fit_split_conformal(probabilities, labels, *, alpha=.10, min_n=50, min_per_class=10):
    """Split conformal for a binary event-by-horizon target.

    Calibration rows with unknown horizon status must be excluded before calling.
    Marginal exchangeability coverage is not conditional subgroup coverage and is
    not a full censored time-to-event prediction interval.
    """
    p = np.asarray(probabilities, float)
    y = np.asarray(labels, float)
    if p.ndim != 1 or not len(p) or not np.isfinite(p).all() or ((p < 0) | (p > 1)).any():
        raise ValueError("probabilities must be finite and in [0,1]")
    if y.ndim != 1 or len(y) != len(p) or not np.isin(y, [0, 1]).all():
        raise ValueError("labels must be binary and match probabilities")
    if not 0 < alpha < 1 or min_n < 1 or min_per_class < 1:
        raise ValueError("invalid alpha or minimum support")
    n1, n0 = int(y.sum()), int(len(y) - y.sum())
    out = {"method": "split_conformal_absolute_probability_score", "alpha": alpha,
           "nominal_marginal_coverage": 1-alpha, "n_calibration": len(y),
           "events": n1, "nonevents": n0, "quantile": None,
           "status": "ABSTAIN_INSUFFICIENT_CALIBRATION_SUPPORT",
           "assumptions": ["Calibration and evaluation records are exchangeable in the declared target population.",
                           "Censored before the horizon records are excluded, not treated as controls.",
                           "Marginal coverage does not guarantee subgroup-conditional coverage.",
                           "This is a binary horizon prediction set, not a survival-time interval."]}
    if len(y) < min_n or min(n0, n1) < min_per_class:
        return out
    scores = np.where(y == 1, 1-p, p)
    k = int(math.ceil((len(scores)+1)*(1-alpha)))
    q = 1.0 if k > len(scores) else float(np.partition(scores, k-1)[k-1])
    out.update(quantile=q, order_statistic=k, status="FITTED")
    return out


def apply_split_conformal(model, probabilities, labels=None):
    p = np.asarray(probabilities, float)
    if p.ndim != 1 or not np.isfinite(p).all() or ((p < 0) | (p > 1)).any():
        raise ValueError("probabilities must be finite and in [0,1]")
    if model.get("status") != "FITTED":
        return {"status": "NOT_AVAILABLE_CALIBRATION_ABSTAINED", "prediction_sets": None,
                "coverage": None, "mean_set_size": None}
    q = float(model["quantile"])
    sets = [[c for c, score in ((0, x), (1, 1-x)) if score <= q] for x in p]
    out = {"status": "APPLIED", "prediction_sets": sets,
           "mean_set_size": float(np.mean([len(s) for s in sets])), "coverage": None}
    if labels is not None:
        y = np.asarray(labels, float)
        if len(y) != len(p) or not np.isin(y, [0, 1]).all():
            raise ValueError("evaluation labels must be binary and match probabilities")
        out["coverage"] = float(np.mean([int(v) in s for v, s in zip(y, sets)]))
    return out


class MixedKernelDensity:
    """Product-kernel density for age and categorical tumour profile variables.

    The cutoff is the lower tail of leave-one-out training scores. Density is a
    relative-support diagnostic, not proof of transportability or safety.
    """
    def __init__(self, numeric=("age",), categorical=("T", "N", "ER", "PR", "HER2"),
                 lower_tail=.01, categorical_lambda=.05):
        self.numeric, self.categorical = tuple(numeric), tuple(categorical)
        self.lower_tail, self.categorical_lambda = lower_tail, categorical_lambda

    def fit(self, reference):
        if not 0 < self.lower_tail < .5 or not 0 < self.categorical_lambda < .5:
            raise ValueError("invalid density hyperparameters")
        cols = list(self.numeric) + list(self.categorical)
        missing = [c for c in cols if c not in reference]
        if missing:
            raise ValueError(f"training reference missing columns: {missing}")
        if len(reference) < 30:
            raise ValueError("at least 30 training profiles are required")
        self.xn = reference[list(self.numeric)].to_numpy(float)
        if not np.isfinite(self.xn).all():
            raise ValueError("numeric reference features must be complete and finite")
        self.xc = reference[list(self.categorical)].fillna("__MISSING__").astype(str).to_numpy()
        self.levels = [tuple(sorted(set(self.xc[:, j]))) for j in range(self.xc.shape[1])]
        n = len(reference)
        bws = []
        for j in range(self.xn.shape[1]):
            x = self.xn[:, j]
            sd = float(np.std(x, ddof=1))
            q25, q75 = np.quantile(x, [.25, .75])
            robust = float((q75-q25)/1.349)
            scale = min(sd, robust) if sd > 0 and robust > 0 else max(sd, robust)
            bws.append(max(.5, 1.06*(scale if scale > 0 else 1)*n**(-1/(4+self.xn.shape[1]))))
        self.bw = np.asarray(bws)
        self.training_scores = self._score(self.xn, self.xc, loo=True)
        finite = self.training_scores[np.isfinite(self.training_scores)]
        if len(finite) < 20:
            raise ValueError("too few leave-one-out reference scores")
        self.cutoff = float(np.quantile(finite, self.lower_tail, method="lower"))
        return self

    def _score(self, qn, qc, loo=False, block=128):
        out = np.empty(len(qn))
        lam = self.categorical_lambda
        nref = len(self.xn)
        for start in range(0, len(qn), block):
            stop = min(start+block, len(qn))
            logk = np.zeros((stop-start, nref))
            for j in range(qn.shape[1]):
                z = (qn[start:stop, j, None]-self.xn[None, :, j])/self.bw[j]
                logk += -.5*z*z - .5*np.log(2*np.pi) - np.log(self.bw[j])
            valid = np.ones(stop-start, bool)
            for j, levels in enumerate(self.levels):
                k = len(levels)
                match = 0.0 if k <= 1 else np.log(1-lam)
                mismatch = 0.0 if k <= 1 else np.log(lam/(k-1))
                known = np.isin(qc[start:stop, j], levels)
                valid &= known
                logk += np.where(qc[start:stop, j, None] == self.xc[None, :, j], match, mismatch)
            if loo:
                for i in range(stop-start):
                    logk[i, start+i] = -np.inf
                denom = nref-1
            else:
                denom = nref
            scores = logsumexp(logk, axis=1)-np.log(denom)
            scores[~valid] = -np.inf
            out[start:stop] = scores
        return out

    def assess(self, profiles):
        if not hasattr(self, "cutoff"):
            raise RuntimeError("fit() must be called first")
        cols = list(self.numeric)+list(self.categorical)
        missing = [c for c in cols if c not in profiles]
        if missing:
            raise ValueError(f"profiles missing columns: {missing}")
        qn = profiles[list(self.numeric)].to_numpy(float)
        if not np.isfinite(qn).all():
            raise ValueError("numeric profile features must be finite")
        qc = profiles[list(self.categorical)].fillna("__MISSING__").astype(str).to_numpy()
        scores = self._score(qn, qc)
        train = np.sort(self.training_scores[np.isfinite(self.training_scores)])
        pct = np.searchsorted(train, scores, side="right")/len(train)
        known = np.ones(len(profiles), bool)
        for j, levels in enumerate(self.levels):
            known &= np.isin(qc[:, j], levels)
        status = np.where(~known, "UNSEEN_CATEGORY",
                          np.where(scores < self.cutoff, "LOW_TRAINING_DENSITY", "SUPPORTED_DENSITY"))
        return pd.DataFrame({"log_density": scores, "density_cutoff": self.cutoff,
                             "training_density_percentile": pct, "density_status": status},
                            index=profiles.index)


def _metric_bundle(frame, risk_col, time_col, event_col, horizon, dca_threshold):
    t = pd.to_numeric(frame[time_col], errors="raise").to_numpy(float)
    e = pd.to_numeric(frame[event_col], errors="raise").to_numpy(float)
    p = pd.to_numeric(frame[risk_col], errors="raise").to_numpy(float)
    G = surv.reverse_km(t, e)
    ok = G.t[G.S >= .10]
    tau = float(min(60, ok.max() if len(ok) else 60))
    cal = surv.calibration_in_the_large(t, e, p, horizon)
    nb, nb_all = surv.net_benefit(t, e, p, horizon, [dca_threshold])
    return {"uno_c": surv.uno_c(t, e, p, tau, G),
            "td_auc": surv.td_auc(t, e, p, horizon, G),
            "ipcw_brier": surv.brier(t, e, p, horizon, G)["brier"],
            "ipcw_brier_skill": surv.brier(t, e, p, horizon, G)["skill"],
            "observed_risk_km": cal["obs"], "mean_predicted_risk": cal["exp"],
            "calibration_gap": cal["exp"]-cal["obs"], "observed_expected": cal["oe"],
            "net_benefit": float(nb[0]), "net_benefit_treat_all": float(nb_all[0]),
            "g_censoring_horizon": float(G.at(horizon)[0]), "tau_months": tau}


def _cluster_ci(frame, cols, horizon, dca_threshold, reps, seed, min_clusters):
    levels = frame[cols["cluster"]].astype(str).unique()
    if len(levels) < min_clusters:
        return {"status": "ABSTAIN_TOO_FEW_INDEPENDENT_CLUSTERS", "n_clusters": len(levels),
                "minimum_clusters": min_clusters, "intervals_95": {}}
    if reps < 50:
        return {"status": "ABSTAIN_TOO_FEW_BOOTSTRAP_REPLICATES", "n_clusters": len(levels),
                "intervals_95": {}}
    rng = np.random.default_rng(seed)
    by = {x: frame[frame[cols["cluster"]].astype(str) == x] for x in levels}
    samples = {}
    for _ in range(reps):
        draw = rng.choice(levels, len(levels), replace=True)
        boot = pd.concat([by[x] for x in draw], ignore_index=True)
        try:
            vals = _metric_bundle(boot, cols["risk"], cols["time"], cols["event"], horizon, dca_threshold)
        except Exception:
            continue
        for k, v in vals.items():
            if np.isfinite(v):
                samples.setdefault(k, []).append(float(v))
    intervals = {}
    for k, values in samples.items():
        if len(values) >= max(50, int(.8*reps)):
            lo, hi = np.quantile(values, [.025, .975])
            intervals[k] = {"lower": float(lo), "upper": float(hi), "valid_replicates": len(values)}
    return {"status": "COMPLETED" if intervals else "ABSTAIN_BOOTSTRAP_UNSTABLE",
            "n_clusters": len(levels), "intervals_95": intervals}


def audit_external_survival_predictions(frame, *, risk_col, time_col="time_months",
        event_col="event", subgroup_columns=("site", "age_band", "ER", "stage"),
        cluster_col="site", horizon=36, min_n=30, min_events=10, min_nonevents=10,
        min_clusters_for_ci=8, bootstrap_replicates=500, seed=20261209,
        include_intersections=True, dca_threshold=.10, held_out_clusters=False):
    """IPCW fairness audit for supplied fixed-horizon risks, stratified by groups.

    Cluster CIs are withheld by default when fewer than eight independent sites exist.
    A held-out-centre flag is a user declaration; it is not independently verified.
    """
    if frame.empty or not isinstance(frame, pd.DataFrame):
        raise ValueError("frame must be a non-empty DataFrame")
    if horizon <= 0 or not 0 < dca_threshold < 1:
        raise ValueError("invalid horizon or decision threshold")
    cols = {"risk": risk_col, "time": time_col, "event": event_col, "cluster": cluster_col}
    required = list(cols.values())+list(subgroup_columns)
    missing = sorted(set(required)-set(frame.columns))
    if missing:
        raise ValueError(f"missing columns: {missing}")
    t = pd.to_numeric(frame[time_col], errors="raise").to_numpy(float)
    e = pd.to_numeric(frame[event_col], errors="raise").to_numpy(float)
    p = pd.to_numeric(frame[risk_col], errors="raise").to_numpy(float)
    if not np.isfinite(t).all() or (t < 0).any() or not np.isin(e,[0,1]).all():
        raise ValueError("time must be non-negative finite and event binary")
    if not np.isfinite(p).all() or ((p < 0)|(p > 1)).any():
        raise ValueError("predicted risk must be in [0,1]")
    if frame[cluster_col].isna().any():
        raise ValueError("cluster column cannot be missing")
    columns = [(c,) for c in subgroup_columns]
    if include_intersections and len(subgroup_columns)>1:
        columns += list(combinations(subgroup_columns,2))
    records=[]
    for gi, group_cols in enumerate(columns):
        for values, g in frame.groupby(list(group_cols), dropna=False, sort=True):
            if not isinstance(values, tuple): values=(values,)
            label=" | ".join(f"{c}={v}" for c,v in zip(group_cols,values))
            gt=pd.to_numeric(g[time_col],errors="raise").to_numpy(float)
            ge=pd.to_numeric(g[event_col],errors="raise").to_numpy(float)
            known=((ge==1)&(gt<=horizon))|(gt>horizon)
            cases=int(((ge==1)&(gt<=horizon)).sum())
            controls=int((gt>horizon).sum())
            G=surv.reverse_km(gt,ge)
            ncluster=int(g[cluster_col].nunique())
            rec={"group":label,"columns":list(group_cols),"n":len(g),
                 "known_horizon":int(known.sum()),"censored_before_horizon":int((~known).sum()),
                 "events":cases,"nonevents":controls,"clusters":ncluster,
                 "held_out_cluster_declaration":bool(held_out_clusters),"metrics":None,
                 "cluster_bootstrap":{"status":"NOT_RUN","intervals_95":{}}}
            if len(g)<min_n or cases<min_events or controls<min_nonevents:
                rec.update(status="ABSTAIN_INSUFFICIENT_SUPPORT",flags=["MINIMUM_N_OR_CASE_CONTROL_SUPPORT"])
            elif G.at(horizon)[0] < .10:
                rec.update(status="ABSTAIN_HEAVY_CENSORING",flags=["CENSORING_SURVIVAL_LT_0_10"])
            else:
                rec.update(status="SUPPORTED_DESCRIPTIVE_AUDIT",
                           metrics=_metric_bundle(g,risk_col,time_col,event_col,horizon,dca_threshold),
                           flags=[])
                if known.sum()/len(g)<.8: rec["flags"].append("LOW_KNOWN_HORIZON_STATUS_FRACTION")
                if not held_out_clusters: rec["flags"].append("NOT_DECLARED_HELD_OUT_VALIDATION")
                rec["cluster_bootstrap"]=_cluster_ci(g,cols,horizon,dca_threshold,bootstrap_replicates,
                                                      seed+gi*997+len(records),min_clusters_for_ci)
                if rec["cluster_bootstrap"]["status"]!="COMPLETED":
                    rec["flags"].append(rec["cluster_bootstrap"]["status"])
            records.append(rec)
    return {"model_name":"external model","horizon_months":horizon,
            "prediction_column":risk_col,"endpoint":"event by fixed horizon",
            "clusters":int(frame[cluster_col].nunique()),
            "held_out_cluster_predictions_declared":bool(held_out_clusters),
            "cluster_bootstrap_minimum":min_clusters_for_ci,"groups":records,
            "limitations":["Supplied predictions are evaluated as received; no retraining occurs.",
                "Censored before the horizon is not treated as a non-event; IPCW assumes independent censoring within subgroup.",
                "Cluster bootstrap resamples whole institutions and requires enough independent clusters.",
                "A held-out declaration is not independently verified.",
                "Subgroup metrics are audit signals, not a fairness certificate or clinical decision."]}


def _weighted_threshold_values(frame, risk_col, time_col, event_col, horizon, threshold):
    """IPCW confusion metrics for the fixed-horizon estimand."""
    t = pd.to_numeric(frame[time_col], errors="raise").to_numpy(float)
    e = pd.to_numeric(frame[event_col], errors="raise").to_numpy(float)
    p = pd.to_numeric(frame[risk_col], errors="raise").to_numpy(float)
    if not np.isfinite(t).all() or (t < 0).any() or not np.isin(e, [0, 1]).all():
        raise ValueError("times must be finite/non-negative and event must be binary")
    if not np.isfinite(p).all() or ((p < 0) | (p > 1)).any():
        raise ValueError("predicted risks must be finite and in [0,1]")
    G = surv.reverse_km(t, e)
    weights = surv.ipcw_weights(t, e, horizon, G)
    y = ((e == 1) & (t <= horizon)).astype(int)
    pred = (p >= threshold).astype(int)
    tp = float(np.sum(weights * (y == 1) * (pred == 1)))
    fn = float(np.sum(weights * (y == 1) * (pred == 0)))
    tn = float(np.sum(weights * (y == 0) * (pred == 0)))
    fp = float(np.sum(weights * (y == 0) * (pred == 1)))
    positive = tp + fn
    negative = tn + fp
    predicted_positive = tp + fp
    predicted_negative = tn + fn
    odds = threshold / (1 - threshold)
    total = float(len(frame))
    return {
        "sensitivity": tp / positive if positive > 0 else np.nan,
        "specificity": tn / negative if negative > 0 else np.nan,
        "ppv": tp / predicted_positive if predicted_positive > 0 else np.nan,
        "npv": tn / predicted_negative if predicted_negative > 0 else np.nan,
        "net_benefit": (tp - fp * odds) / total,
        "weighted_tp": tp, "weighted_fp": fp, "weighted_tn": tn, "weighted_fn": fn,
        "known_horizon": int(np.sum(weights > 0)),
        "early_censored": int(np.sum(weights == 0)),
        "events_by_horizon": int(np.sum((e == 1) & (t <= horizon))),
        "nonevents_by_horizon": int(np.sum(t > horizon)),
        "censoring_survival_at_horizon": float(G.at(horizon)[0]),
        "weight_effective_sample_size": float(weights.sum() ** 2 / np.sum(weights ** 2)) if np.sum(weights ** 2) else 0.0,
    }


def _weighted_calibration_slope(frame, risk_col, time_col, event_col, horizon):
    """Weighted logistic calibration intercept/slope on known horizon outcomes."""
    from scipy.special import expit

    t = pd.to_numeric(frame[time_col], errors="raise").to_numpy(float)
    e = pd.to_numeric(frame[event_col], errors="raise").to_numpy(float)
    p = np.clip(pd.to_numeric(frame[risk_col], errors="raise").to_numpy(float), 1e-6, 1-1e-6)
    if not np.isfinite(t).all() or (t < 0).any() or not np.isin(e, [0, 1]).all():
        raise ValueError("invalid time/event columns")
    if not np.isfinite(p).all() or ((p < 0) | (p > 1)).any():
        raise ValueError("predicted risks must be in [0,1]")
    G = surv.reverse_km(t, e)
    weights = surv.ipcw_weights(t, e, horizon, G)
    known = weights > 0
    y = ((e[known] == 1) & (t[known] <= horizon)).astype(float)
    w = weights[known]
    z = np.column_stack([np.ones(known.sum()), np.log(p[known] / (1-p[known]))])
    if len(y) < 4 or len(np.unique(y)) < 2 or np.ptp(z[:, 1]) < 1e-10:
        return {"status": "NOT_ESTIMABLE", "intercept": None, "slope": None, "iterations": 0}
    beta = np.array([0.0, 1.0])
    for iteration in range(1, 101):
        mu = np.clip(expit(z @ beta), 1e-8, 1-1e-8)
        grad = z.T @ (w * (y-mu))
        hess = (z.T * (w*mu*(1-mu))) @ z
        try:
            step = np.linalg.solve(hess, grad)
        except np.linalg.LinAlgError:
            return {"status": "NOT_ESTIMABLE_SINGULAR", "intercept": None, "slope": None, "iterations": iteration}
        beta_new = beta + step
        if not np.isfinite(beta_new).all() or np.max(np.abs(beta_new)) > 50:
            return {"status": "NOT_ESTIMABLE_UNSTABLE", "intercept": None, "slope": None, "iterations": iteration}
        beta = beta_new
        if np.max(np.abs(step)) < 1e-8:
            return {"status": "ESTIMATED", "intercept": float(beta[0]), "slope": float(beta[1]), "iterations": iteration}
    return {"status": "NOT_ESTIMABLE_NO_CONVERGENCE", "intercept": None, "slope": None, "iterations": 100}


def audit_subgroup_threshold_metrics(frame, *, risk_col, group_columns, time_col="time_months",
        event_col="event", cluster_col=None, horizon=36, threshold=.10,
        bootstrap_replicates=500, seed=20261210, include_intersections=True):
    """Expand subgroup fairness evaluation with IPCW threshold metrics and calibration slope.

    Reports sensitivity, specificity, PPV, NPV and net benefit separately; it does not
    collapse them into a universal fairness score. Intervals resample whole clusters
    when a cluster column is supplied, otherwise patients. Fewer than eight clusters
    are explicitly labelled exploratory rather than silently treated as robust.
    """
    if not isinstance(frame, pd.DataFrame) or frame.empty:
        raise ValueError("frame must be a non-empty DataFrame")
    if not isinstance(bootstrap_replicates, (int, np.integer)) or bootstrap_replicates < 0:
        raise ValueError("bootstrap_replicates must be a non-negative integer")
    if not isinstance(seed, (int, np.integer)) or seed < 0:
        raise ValueError("seed must be a non-negative integer")
    if not 0 < threshold < 1 or not np.isfinite(horizon) or horizon <= 0:
        raise ValueError("threshold must be in (0,1) and horizon positive")
    group_columns = list(dict.fromkeys(group_columns))
    if not group_columns:
        raise ValueError("at least one subgroup column is required")
    required = {risk_col, time_col, event_col, *group_columns}
    if cluster_col:
        required.add(cluster_col)
    missing = sorted(required - set(frame.columns))
    if missing:
        raise ValueError(f"missing columns: {missing}")
    t = pd.to_numeric(frame[time_col], errors="raise").to_numpy(float)
    e = pd.to_numeric(frame[event_col], errors="raise").to_numpy(float)
    p = pd.to_numeric(frame[risk_col], errors="raise").to_numpy(float)
    if not np.isfinite(t).all() or (t < 0).any() or not np.isin(e, [0, 1]).all():
        raise ValueError("times must be non-negative finite and event binary")
    if not np.isfinite(p).all() or ((p < 0) | (p > 1)).any():
        raise ValueError("risks must be probabilities in [0,1]")

    dimensions = [(c,) for c in group_columns]
    if include_intersections and len(group_columns) > 1:
        dimensions.extend(combinations(group_columns, 2))
        if len(group_columns) > 2:
            dimensions.append(tuple(group_columns))
    output = []
    rng = np.random.default_rng(seed)
    for dim_index, dims in enumerate(dimensions):
        grouped = frame.groupby(list(dims), dropna=False, sort=True)
        for values, group in grouped:
            if not isinstance(values, tuple):
                values = (values,)
            label = " | ".join(f"{c}={v}" for c, v in zip(dims, values))
            try:
                point = _weighted_threshold_values(group, risk_col, time_col, event_col, horizon, threshold)
                slope = _weighted_calibration_slope(group, risk_col, time_col, event_col, horizon)
            except Exception as exc:
                output.append({"group": label, "columns": list(dims), "n": len(group),
                               "status": "NOT_ESTIMABLE", "reason": str(exc),
                               "metrics": None, "calibration": None, "intervals_95": {}})
                continue
            n_clusters = int(group[cluster_col].nunique()) if cluster_col else None
            unit_levels = group[cluster_col].astype(str).unique().tolist() if cluster_col else None
            source_units = unit_levels if unit_levels is not None else list(range(len(group)))
            unit_groups = ({x: group[group[cluster_col].astype(str) == x] for x in unit_levels}
                           if cluster_col else {i: group.iloc[[i]] for i in range(len(group))})
            boot = {key: [] for key in ("sensitivity", "specificity", "ppv", "npv", "net_benefit")}
            boot["calibration_intercept"] = []
            boot["calibration_slope"] = []
            if len(source_units) > 1 and bootstrap_replicates > 0:
                for b in range(bootstrap_replicates):
                    draw = rng.choice(source_units, len(source_units), replace=True)
                    sample = pd.concat([unit_groups[x] for x in draw], ignore_index=True)
                    try:
                        vals = _weighted_threshold_values(sample, risk_col, time_col, event_col, horizon, threshold)
                        for key in ("sensitivity", "specificity", "ppv", "npv", "net_benefit"):
                            if np.isfinite(vals[key]):
                                boot[key].append(float(vals[key]))
                        calibration = _weighted_calibration_slope(sample, risk_col, time_col, event_col, horizon)
                        if calibration["status"] == "ESTIMATED":
                            boot["calibration_intercept"].append(float(calibration["intercept"]))
                            boot["calibration_slope"].append(float(calibration["slope"]))
                    except Exception:
                        continue
            intervals = {}
            for key, values_boot in boot.items():
                if bootstrap_replicates >= 30 and len(values_boot) >= max(30, int(.7*bootstrap_replicates)):
                    lo, hi = np.quantile(values_boot, [.025, .975])
                    intervals[key] = {"lower": float(lo), "upper": float(hi),
                                      "valid_replicates": len(values_boot)}
            warnings = []
            if point["early_censored"]:
                warnings.append("EARLY_CENSORING_EXCLUDED_WITH_IPCW")
            if bootstrap_replicates == 0:
                warnings.append("NO_BOOTSTRAP_INTERVALS_REQUESTED")
            elif bootstrap_replicates < 30:
                warnings.append("FEWER_THAN_THIRTY_BOOTSTRAP_REPLICATES_INTERVALS_NOT_REPORTED")
            if not cluster_col:
                warnings.append("NO_CENTRE_COLUMN_BOOTSTRAP_RESAMPLES_INDIVIDUALS")
            if cluster_col and n_clusters < 8:
                warnings.append("FEWER_THAN_EIGHT_CLUSTERS_INTERVALS_EXPLORATORY")
            if point["censoring_survival_at_horizon"] < .10:
                warnings.append("HEAVY_CENSORING_AT_HORIZON")
            if slope["status"] != "ESTIMATED":
                warnings.append(slope["status"])
            output.append({
                "group": label, "columns": list(dims), "n": int(len(group)),
                "clusters": n_clusters, "status": "ESTIMATED",
                "metrics": {k: point[k] for k in ("sensitivity", "specificity", "ppv", "npv", "net_benefit")},
                "support": {k: point[k] for k in ("known_horizon", "early_censored", "events_by_horizon",
                                                    "nonevents_by_horizon", "weight_effective_sample_size",
                                                    "censoring_survival_at_horizon")},
                "calibration": slope,
                "resampling_unit": "whole centres" if cluster_col else "individual rows",
                "intervals_95": intervals, "warnings": warnings,
            })
    return {
        "method": "IPCW fixed-horizon subgroup threshold and calibration audit",
        "horizon_months": float(horizon), "threshold": float(threshold),
        "n_rows": int(len(frame)), "group_columns": group_columns,
        "groups": output,
        "interpretation": [
            "All reported threshold metrics use IPCW on records with known horizon status.",
            "Calibration intercept and slope are IPCW-weighted logistic diagnostics at the selected horizon.",
            "Intervals resample whole clusters when supplied, otherwise individual rows; with few centres, intervals are exploratory.",
            "Metrics describe different error/utility trade-offs and must not be collapsed into one fairness score.",
            "A held-out-centre claim must be established by the data-generation and model-development record, not a checkbox.",
        ],
    }
