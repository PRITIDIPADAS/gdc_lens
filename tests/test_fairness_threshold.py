import numpy as np
import pandas as pd

from gdclens.advanced_audit import audit_subgroup_threshold_metrics


def sample(n=1200, centres=10, seed=72):
    rng = np.random.default_rng(seed)
    age = rng.normal(58, 12, n)
    er = rng.choice(["pos", "neg"], n, p=[.7, .3])
    stage = rng.choice(["I", "II", "III"], n)
    lp = .35 * ((er == "neg").astype(float)) + .25 * (stage == "III") + .01 * (age - 58)
    risk = 1 / (1 + np.exp(-(-2.4 + lp)))
    hazard = .015 * np.exp(lp)
    event_time = rng.exponential(1 / hazard)
    censor_time = rng.exponential(75, n)
    return pd.DataFrame({
        "site": [f"C{i % centres}" for i in range(n)],
        "ER": er, "stage": stage, "risk_36m": risk,
        "time_months": np.minimum(event_time, censor_time),
        "event": (event_time <= censor_time).astype(int),
    })


def test_ipcw_threshold_fairness_reports_distinct_metrics_and_calibration():
    result = audit_subgroup_threshold_metrics(
        sample(), risk_col="risk_36m", group_columns=["ER", "stage"],
        cluster_col="site", horizon=36, threshold=.15,
        bootstrap_replicates=50, seed=9,
    )
    assert len(result["groups"]) >= 4
    available = [g for g in result["groups"] if g["status"] == "ESTIMATED"]
    assert available
    metrics = available[0]["metrics"]
    assert set(metrics) == {"sensitivity", "specificity", "ppv", "npv", "net_benefit"}
    assert "slope" in available[0]["calibration"]
    assert available[0]["support"]["known_horizon"] > 0


def test_fewer_centres_are_reported_as_exploratory_not_silently_dropped():
    result = audit_subgroup_threshold_metrics(
        sample(900, 4), risk_col="risk_36m", group_columns=["ER"],
        cluster_col="site", horizon=36, threshold=.15,
        bootstrap_replicates=40, seed=10,
    )
    available = [g for g in result["groups"] if g["status"] == "ESTIMATED"]
    assert available
    assert "FEWER_THAN_EIGHT_CLUSTERS_INTERVALS_EXPLORATORY" in available[0]["warnings"]


def test_fairness_zero_bootstrap_is_allowed_and_reported():
    result = audit_subgroup_threshold_metrics(
        sample(500, 10), risk_col="risk_36m", group_columns=["ER"],
        cluster_col="site", horizon=36, threshold=.15,
        bootstrap_replicates=0, seed=22,
    )
    group = next(g for g in result["groups"] if g["status"] == "ESTIMATED")
    assert group["resampling_unit"] == "whole centres"
    assert "NO_BOOTSTRAP_INTERVALS_REQUESTED" in group["warnings"]
    assert group["intervals_95"] == {}
