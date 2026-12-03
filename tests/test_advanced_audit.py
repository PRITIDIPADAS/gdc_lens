import numpy as np
import pandas as pd

from gdclens.advanced_audit import (
    MixedKernelDensity, apply_split_conformal, audit_external_survival_predictions,
    fit_split_conformal, known_horizon_status,
)


def sample_frame(n=1200, centres=10, seed=4):
    rng = np.random.default_rng(seed)
    age = rng.normal(58, 12, n).clip(25, 90)
    stage = rng.choice(["I", "II", "III"], n, p=[.35, .45, .20])
    er = rng.choice(["pos", "neg"], n, p=[.7, .3])
    risk = np.clip(.05 + .002 * (age - 40) + .08 * (stage == "III") + .05 * (er == "neg") + rng.normal(0, .04, n), .01, .9)
    event_time = rng.exponential(45 / np.maximum(risk * 2, .1), n)
    censor = rng.exponential(70, n)
    return pd.DataFrame({
        "site": [f"S{i % centres}" for i in range(n)], "age": age, "stage": stage, "ER": er,
        "PR": er, "HER2": rng.choice(["pos", "neg", "unk"], n),
        "T": rng.choice(["1", "2", "3"], n), "N": rng.choice(["0", "1", "2"], n),
        "risk_36m": risk, "time_months": np.minimum(event_time, censor),
        "event": (event_time <= censor).astype(int),
    })


def test_horizon_status_excludes_early_censoring():
    status = known_horizon_status([10, 40, 50, 20], [0, 0, 1, 1], 36)
    assert np.isnan(status[0])
    assert status[1] == 0 and status[2] == 0 and status[3] == 1


def test_split_conformal_finite_sample_order_statistic_and_coverage():
    rng = np.random.default_rng(42)
    p = rng.uniform(.05, .95, 160)
    y = rng.binomial(1, p)
    fitted = fit_split_conformal(p, y, alpha=.10, min_n=50, min_per_class=10)
    assert fitted["status"] == "FITTED"
    assert fitted["order_statistic"] == int(np.ceil(161 * .9))
    applied = apply_split_conformal(fitted, p[:20], y[:20])
    assert applied["status"] == "APPLIED"
    assert 0 <= applied["coverage"] <= 1
    assert applied["mean_set_size"] >= 1


def test_conformal_abstains_for_small_calibration_support():
    fitted = fit_split_conformal([.2] * 20, [0, 1] * 10)
    assert fitted["status"] == "ABSTAIN_INSUFFICIENT_CALIBRATION_SUPPORT"
    assert apply_split_conformal(fitted, [.2])["status"] == "NOT_AVAILABLE_CALIBRATION_ABSTAINED"


def test_mixed_kernel_density_leave_one_out_and_unseen_category():
    data = sample_frame(150, 10)
    estimator = MixedKernelDensity().fit(data)
    assessment = estimator.assess(data.iloc[:5])
    assert len(assessment) == 5
    assert assessment["density_status"].isin(["SUPPORTED_DENSITY", "LOW_TRAINING_DENSITY"]).all()
    query = data.iloc[[0]].copy()
    query.loc[:, "ER"] = "new_category"
    assert estimator.assess(query)["density_status"].iloc[0] == "UNSEEN_CATEGORY"


def test_survival_fairness_ipcw_metrics_and_cluster_bootstrap():
    data = sample_frame()
    report = audit_external_survival_predictions(
        data, risk_col="risk_36m", subgroup_columns=("ER",), cluster_col="site",
        min_n=30, min_events=5, min_nonevents=5, min_clusters_for_ci=8,
        bootstrap_replicates=50, horizon=36,
    )
    groups = [g for g in report["groups"] if g["status"] == "SUPPORTED_DESCRIPTIVE_AUDIT"]
    assert len(groups) >= 2
    assert "td_auc" in groups[0]["metrics"]
    assert "observed_expected" in groups[0]["metrics"]
    assert groups[0]["cluster_bootstrap"]["status"] in {"COMPLETED", "ABSTAIN_BOOTSTRAP_UNSTABLE"}


def test_six_site_data_withholds_cluster_bootstrap_intervals():
    data = sample_frame(900, 6)
    report = audit_external_survival_predictions(
        data, risk_col="risk_36m", subgroup_columns=("ER",), cluster_col="site",
        min_n=30, min_events=3, min_nonevents=3, min_clusters_for_ci=8,
        bootstrap_replicates=30, horizon=36,
    )
    groups = [g for g in report["groups"] if g["status"] == "SUPPORTED_DESCRIPTIVE_AUDIT"]
    assert groups
    assert groups[0]["cluster_bootstrap"]["status"] == "ABSTAIN_TOO_FEW_INDEPENDENT_CLUSTERS"
    assert groups[0]["cluster_bootstrap"]["intervals_95"] == {}
