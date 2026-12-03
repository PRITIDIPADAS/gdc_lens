import json

import numpy as np
import pandas as pd
import pytest

from gdclens.research import (
    aalen_johansen,
    build_provenance_manifest,
    focused_conformal_survival_calibration,
    preflight_survival_csv,
    run_transport_stress_test,
)


def test_preflight_detects_months_and_reports_early_censoring():
    csv = (
        "patient_id,site,time_months,event,risk_36m\n"
        "P1,A,20,1,0.2\n"
        "P2,A,12,0,0.3\n"
        "P3,B,48,0,0.1\n"
        "P4,B,40,1,0.4\n"
    )
    report = preflight_survival_csv(csv, horizon_months=36)
    assert report["status"] == "READY"
    assert report["mapping"]["time"] == "time_months"
    assert report["summary"]["events_by_horizon"] == 1
    assert report["summary"]["known_horizon_status"] == 3
    assert report["summary"]["early_censored"] == 1
    assert report["summary"]["centres"] == 2


def test_preflight_requires_explicit_time_unit_when_header_is_ambiguous():
    report = preflight_survival_csv("duration,event\n12,1\n24,0\n")
    assert report["status"] == "BLOCKED"
    assert any("unit is ambiguous" in error for error in report["errors"])
    fixed = preflight_survival_csv("duration,event\n12,1\n24,0\n", time_unit="months")
    assert fixed["status"] == "READY"


def test_preflight_flags_ambiguous_mapping_and_duplicate_rows():
    csv = "time_months,os_months,event\n12,1,1\n12,1,1\n"
    report = preflight_survival_csv(csv)
    assert report["status"] == "BLOCKED"
    assert any("More than one possible time" in error for error in report["errors"])
    report = preflight_survival_csv(csv, column_map={"time": "time_months"})
    assert report["status"] == "REVIEW"
    assert report["summary"]["exact_duplicate_rows"] == 1


def test_manifest_is_versioned_and_excludes_identifying_configuration():
    raw = "time_months,event\n12,1\n".encode()
    manifest = build_provenance_manifest(
        input_bytes=raw,
        model_bytes=b"model-v1",
        model_id="research-model",
        git_commit="abc123",
        configuration={"horizon": 36, "patient_id": "MRN-123", "seed": 4},
        seeds={"bootstrap": 42},
    )
    assert manifest["schema"] == "gdclens.provenance.v2"
    assert len(manifest["input"]["sha256"]) == 64
    assert len(manifest["model"]["sha256"]) == 64
    assert "patient_id" not in manifest["configuration"]
    assert manifest["privacy"]["raw_rows_included"] is False
    assert json.dumps(manifest)


def test_aalen_johansen_keeps_competing_events_in_the_risk_process():
    # Four people: cause 1 at month 1; cause 2 at month 2; one censored at 3;
    # one cause 1 at month 4. The CIFs must sum to 1 - event-free survival.
    result = aalen_johansen(
        [1, 2, 3, 4],
        [1, 2, 0, 1],
        causes=[1, 2],
        horizons=[1, 2, 4],
    )
    at2 = result["cumulative_incidence_at_horizons"]["2.0"]
    assert np.isclose(at2["1"], 0.25)
    assert np.isclose(at2["2"], 0.25)
    final = result["timeline"][-1]
    cif_sum = sum(final["cumulative_incidence"].values())
    assert np.isclose(cif_sum, 1-final["event_free_survival"])
    assert result["censored"] == 1


def test_focused_general_right_censoring_conformal_calibration():
    time = np.array([10, 20, 30, 40, 50, 60], float)
    event = np.array([1, 1, 1, 0, 1, 0])
    propensity = np.array([.5, .5, .8, .8, .4, .4])
    bounds = {
        .1: np.array([5, 5, 5, 5, 5, 5], float),
        .2: np.array([15, 15, 15, 15, 15, 15], float),
        .3: np.array([25, 25, 25, 25, 25, 25], float),
    }
    result = focused_conformal_survival_calibration(
        time, event, propensity, bounds, alpha=.5
    )
    assert result["status"] == "CALIBRATED"
    assert result["selected_tau"] is not None
    assert result["n_observed_events"] == 4
    assert result["weight_effective_sample_size"] > 0
    assert "conditionally independent censoring" in result["validity_interpretation"]
    assert "not itself an independently computed finite-sample confidence certificate" in result["validity_interpretation"]


def test_focused_conformal_rejects_non_monotone_candidate_bounds():
    with pytest.raises(ValueError, match="non-decreasing"):
        focused_conformal_survival_calibration(
            [1, 2], [1, 1], [.8, .8],
            {.1: [5, 5], .2: [4, 6]},
        )


def test_transport_stress_test_is_deterministic_and_returns_all_scenarios():
    kwargs = dict(scenarios=["baseline", "informative_censoring"], n=300,
                  replicates=12, horizon=36, seed=1234)
    first = run_transport_stress_test(**kwargs)
    second = run_transport_stress_test(**kwargs)
    assert first == second
    assert first["scenario_count"] == 2
    assert all("true_population_risk" in x["summary"] for x in first["results"])
    assert "synthetic" in first["interpretation"][0]


def test_cause_specific_cox_matches_shared_browser_parity_fixture():
    from pathlib import Path
    from gdclens.research import cause_specific_cox

    frame = pd.read_csv(Path(__file__).parent / "fixtures" / "cause_specific_cox_parity.csv")
    result = cause_specific_cox(
        frame,
        time_col="time_months",
        status_col="status",
        covariate_columns=["x"],
    )
    by_cause = {entry["cause"]: entry for entry in result["results"]}
    assert by_cause["breast"]["cause_events"] == 318
    assert by_cause["other"]["cause_events"] == 228
    assert np.isclose(by_cause["breast"]["coefficients"][0]["log_hazard_ratio"], 0.387322600788, atol=2e-6)
    assert np.isclose(by_cause["other"]["coefficients"][0]["log_hazard_ratio"], -0.297420854861, atol=2e-6)
    assert np.isclose(by_cause["breast"]["coefficients"][0]["standard_error"], 0.050565531337, atol=2e-6)
    assert np.isclose(by_cause["other"]["coefficients"][0]["standard_error"], 0.061654847798, atol=2e-6)


def test_cause_specific_cox_reports_competing_events_and_separate_causes():
    rng = np.random.default_rng(2026)
    n = 500
    x = rng.normal(size=n)
    h1 = .012 * np.exp(.4*x)
    h2 = .008 * np.exp(-.2*x)
    e1 = rng.exponential(1/h1)
    e2 = rng.exponential(1/h2)
    censor = rng.exponential(100, n)
    time = np.minimum.reduce([e1, e2, censor])
    status = np.where((e1 <= e2) & (e1 <= censor), "breast", np.where((e2 < e1) & (e2 <= censor), "other", "0"))
    frame = pd.DataFrame({"time_months":time,"status":status,"x":x})
    from gdclens.research import cause_specific_cox
    result = cause_specific_cox(frame,time_col="time_months",status_col="status",covariate_columns=["x"])
    assert result["method"] == "cause-specific Cox proportional hazards"
    assert {x["cause"] for x in result["results"]} == {"breast","other"}
    assert all(x["status"] == "FITTED" for x in result["results"])
    assert all("hazard_ratio" in x["coefficients"][0] for x in result["results"])


def test_stress_missingness_scenario_changes_missingness_summary():
    from gdclens.research import run_transport_stress_test
    report = run_transport_stress_test(
        scenarios=["baseline","missingness_shift"], n=300, replicates=12, seed=991
    )
    baseline = report["results"][0]["summary"]["feature_missingness_fraction"]["mean"]
    shifted = report["results"][1]["summary"]["feature_missingness_fraction"]["mean"]
    assert baseline == 0
    assert shifted > .1


def test_preflight_does_not_count_missing_followup_as_early_censoring():
    csv = "time_months,event\n12,0\n,0\n48,0\n"
    report = preflight_survival_csv(csv, horizon_months=36)
    assert report["summary"]["missing_time_rows"] == 1
    assert report["summary"]["early_censored"] == 1
    assert report["summary"]["known_horizon_status"] == 1


def test_preflight_validates_event_observation_propensity():
    report = preflight_survival_csv(
        "time_months,event,p_event_observed\n12,1,0\n24,0,1.2\n",
    )
    assert report["status"] == "BLOCKED"
    assert any("propensities must lie in (0, 1]" in error for error in report["errors"])


def test_cause_specific_cox_matches_shared_browser_parity_fixture():
    import json
    from pathlib import Path
    from gdclens.research import cause_specific_cox

    fixture=json.loads((Path(__file__).parent/"fixtures"/"cause_specific_cox_parity.json").read_text())
    rows=fixture["rows"]
    frame=pd.DataFrame(rows)
    frame["status"]=frame.apply(lambda row: row["cause"] if int(row["event"])==1 else "0",axis=1)
    result=cause_specific_cox(
        frame,time_col="time_months",status_col="status",covariate_columns=["x","z"]
    )
    for cause,expected in fixture["expected"].items():
        fitted=next(item for item in result["results"] if item["cause"]==cause)
        assert fitted["status"]=="FITTED"
        assert fitted["cause_events"]==expected["n_events"]
        assert abs(fitted["log_likelihood"]-expected["log_likelihood"])<1e-6
        for index,coefficient in enumerate(fitted["coefficients"]):
            assert abs(coefficient["log_hazard_ratio"]-expected["log_hazard_ratio"][index])<1e-6
            assert abs(coefficient["hazard_ratio"]-expected["hazard_ratio"][index])<1e-6
            assert abs(coefficient["standard_error"]-expected["standard_error"][index])<1e-6
