import { reverseKM, riskKM, km, unoCFast, tdAuc, brier, calibrationInTheLarge } from './stats.js';

export function parseCsv(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).filter(x => x.trim());
  if (lines.length < 2) throw new Error('CSV needs a header and at least one data row.');
  const line = value => {
    const out = []; let cell = '', quoted = false;
    for (let i = 0; i < value.length; i++) {
      const c = value[i];
      if (c === '"' && quoted && value[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = !quoted;
      else if (c === ',' && !quoted) { out.push(cell); cell = ''; }
      else cell += c;
    }
    if (quoted) throw new Error('Unclosed quoted CSV field.');
    out.push(cell); return out;
  };
  const header = line(lines[0]).map(x => x.trim());
  if (header.some(x => !x) || new Set(header).size !== header.length) throw new Error('CSV headers must be unique and non-empty.');
  return lines.slice(1).map((row, i) => {
    const values = line(row);
    if (values.length !== header.length) throw new Error('CSV row ' + (i + 2) + ' has the wrong number of columns.');
    return Object.fromEntries(header.map((x, j) => [x, values[j].trim()]));
  });
}

const number = (row, key) => {
  const v = Number(row[key]);
  if (!key || row[key] === undefined || row[key] === '' || !Number.isFinite(v)) throw new Error('Expected a finite number in column ' + key);
  return v;
};

export function knownHorizonLabel(row, timeCol, eventCol, horizon) {
  const t = number(row, timeCol), e = number(row, eventCol);
  if (t < 0 || ![0, 1].includes(e)) throw new Error('Follow-up must be non-negative and event must be 0 or 1.');
  if (e === 1 && t <= horizon) return 1;
  if (t > horizon) return 0;
  return null;
}

function survivalNetBenefit(time, event, risk, horizon, threshold) {
  const selected = risk.map((p, i) => p >= threshold ? i : -1).filter(i => i >= 0);
  const n = time.length;
  const pAll = riskKM(time, event, horizon);
  const pSelected = selected.length ? riskKM(selected.map(i => time[i]), selected.map(i => event[i]), horizon) : 0;
  const odds = threshold / (1 - threshold);
  return {
    model: pSelected * selected.length / n - (1 - pSelected) * selected.length / n * odds,
    all: pAll - (1 - pAll) * odds,
  };
}

function metricValues(rows, cfg, tau) {
  const time = rows.map(x => number(x, cfg.timeCol));
  const event = rows.map(x => number(x, cfg.eventCol));
  const risk = rows.map(x => number(x, cfg.riskCol));
  if (event.some(x => ![0, 1].includes(x)) || time.some(x => x < 0) || risk.some(x => x < 0 || x > 1)) {
    throw new Error('Events must be binary, times non-negative and risks probabilities in [0,1].');
  }
  const G = reverseKM(time, event);
  const cal = calibrationInTheLarge(time, event, risk, cfg.horizon);
  const br = brier(time, event, risk, cfg.horizon, G);
  const nb = survivalNetBenefit(time, event, risk, cfg.horizon, cfg.dcaThreshold);
  return {
    uno_c: unoCFast(time, event, risk, tau, G),
    td_auc: tdAuc(time, event, risk, cfg.horizon, G),
    brier: br.brier,
    brier_skill: br.skill,
    observed_risk_km: cal.obs,
    mean_predicted_risk: cal.exp,
    calibration_gap: cal.exp - cal.obs,
    observed_expected_ratio: cal.oe,
    net_benefit: nb.model,
    net_benefit_treat_all: nb.all,
    g_censoring_at_horizon: G.at(cfg.horizon),
  };
}

export function calibrationBins(rows, cfg, binCount = 5) {
  if (!Number.isInteger(binCount) || binCount < 2 || binCount > rows.length) throw new Error('Calibration bins must be an integer from 2 through the number of records.');
  const ranked = rows.map((row, index) => ({
    index, time: number(row, cfg.timeCol), event: number(row, cfg.eventCol), risk: number(row, cfg.riskCol),
  })).sort((a, b) => a.risk - b.risk || a.index - b.index);
  const out = [];
  for (let b = 0; b < binCount; b++) {
    const start = Math.floor(b * ranked.length / binCount);
    const end = Math.floor((b + 1) * ranked.length / binCount);
    const chunk = ranked.slice(start, end);
    if (!chunk.length) continue;
    const time = chunk.map(x => x.time), event = chunk.map(x => x.event), risk = chunk.map(x => x.risk);
    const known = chunk.filter(x => (x.event === 1 && x.time <= cfg.horizon) || x.time > cfg.horizon).length;
    const events = chunk.filter(x => x.event === 1 && x.time <= cfg.horizon).length;
    const earlyCensored = chunk.length - known;
    const survival = km(time, event);
    const observed = 1 - survival.at(cfg.horizon);
    const seObserved = Math.sqrt(Math.max(0, survival.variance(cfg.horizon)));
    const observedLo = Math.max(0, observed - 1.96 * seObserved);
    const observedHi = Math.min(1, observed + 1.96 * seObserved);
    const predicted = risk.reduce((a, x) => a + x, 0) / risk.length;
    out.push({
      bin: b + 1, n: chunk.length, events, known_horizon: known, early_censored: earlyCensored,
      mean_predicted: predicted, observed_km: observed, observed_km_lo: observedLo, observed_km_hi: observedHi,
      observed_km_se: seObserved, calibration_gap: predicted - observed,
      risk_min: risk[0], risk_max: risk[risk.length - 1],
    });
  }
  return out;
}

function clusterCI(rows, cfg, tau, reps = 120, minClusters = 8, seed = 20261209) {
  const ids = [...new Set(rows.map(x => String(x[cfg.clusterCol])))];
  if (ids.length < minClusters) return {
    status: 'TOO_FEW_CENTRES_FOR_INTERVAL',
    n_clusters: ids.length,
    minimum_clusters: minClusters,
    intervals_95: {},
  };
  if (reps < 50) return {
    status: 'BOOTSTRAP_REPLICATE_BUDGET_TOO_SMALL',
    n_clusters: ids.length,
    intervals_95: {},
  };
  let state = seed >>> 0;
  const rand = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  const by = new Map(ids.map(k => [k, rows.filter(x => String(x[cfg.clusterCol]) === k)]));
  const samples = {};
  for (let b = 0; b < reps; b++) {
    const sample = [];
    for (let i = 0; i < ids.length; i++) sample.push(...by.get(ids[Math.floor(rand() * ids.length)]));
    let metrics;
    try { metrics = metricValues(sample, cfg, tau); } catch { continue; }
    for (const [key, value] of Object.entries(metrics)) if (Number.isFinite(value)) (samples[key] ??= []).push(value);
  }
  const intervals = {};
  for (const [key, values] of Object.entries(samples)) {
    if (values.length >= Math.max(50, Math.floor(.8 * reps))) {
      values.sort((a, b) => a - b);
      intervals[key] = {
        lower: values[Math.floor((values.length - 1) * .025)],
        upper: values[Math.floor((values.length - 1) * .975)],
        valid_replicates: values.length,
      };
    }
  }
  return {
    status: Object.keys(intervals).length ? 'COMPLETED' : 'BOOTSTRAP_UNSTABLE',
    n_clusters: ids.length,
    intervals_95: intervals,
  };
}

function subgroupDecisionCurve(rows, cfg) {
  const time = rows.map(row => number(row, cfg.timeCol));
  const event = rows.map(row => number(row, cfg.eventCol));
  const risk = rows.map(row => number(row, cfg.riskCol));
  const thresholds = [0.05, 0.10, 0.15, 0.20, 0.25, 0.30];
  return thresholds.map(threshold => {
    const result = survivalNetBenefit(time, event, risk, cfg.horizon, threshold);
    return {
      threshold,
      net_benefit_model: result.model,
      net_benefit_treat_all: result.all,
      net_benefit_treat_none: 0,
    };
  });
}

const CONTRAST_METRICS = ['brier', 'observed_expected_ratio', 'calibration_gap', 'net_benefit'];

function bootstrapSubgroupContrast(allRows, cfg, column, targetValue, referenceValue, targetTau, referenceTau, reps, minClusters, seed, observed) {
  const ids = [...new Set(allRows.map(row => String(row[cfg.clusterCol])))];
  if (ids.length < minClusters) return { status:'TOO_FEW_CENTRES_FOR_INTERVAL', n_clusters:ids.length, intervals_95:{}, p_values:{} };
  if (!Number.isInteger(reps) || reps < 50) return { status:'BOOTSTRAP_REPLICATE_BUDGET_TOO_SMALL', n_clusters:ids.length, intervals_95:{}, p_values:{} };
  let state = seed >>> 0;
  const random = () => { state = (Math.imul(state,1664525)+1013904223)>>>0; return state/4294967296; };
  const byCentre = new Map(ids.map(id => [id, allRows.filter(row => String(row[cfg.clusterCol]) === id)]));
  const draws = Object.fromEntries(CONTRAST_METRICS.map(metric => [metric, []]));
  for (let b = 0; b < reps; b++) {
    const sample = [];
    for (let i = 0; i < ids.length; i++) sample.push(...byCentre.get(ids[Math.floor(random()*ids.length)]));
    const targetRows = sample.filter(row => String(row[column]) === targetValue);
    const referenceRows = sample.filter(row => String(row[column]) === referenceValue);
    if (targetRows.length < 2 || referenceRows.length < 2) continue;
    try {
      const target = metricValues(targetRows, cfg, targetTau);
      const reference = metricValues(referenceRows, cfg, referenceTau);
      for (const metric of CONTRAST_METRICS) {
        const difference = target[metric] - reference[metric];
        if (Number.isFinite(difference)) draws[metric].push(difference);
      }
    } catch {}
  }
  const intervals = {}, pValues = {};
  for (const metric of CONTRAST_METRICS) {
    const values = draws[metric];
    if (values.length < Math.max(50,Math.floor(.8*reps))) {
      intervals[metric] = null;
      pValues[metric] = null;
      continue;
    }
    const sorted = values.slice().sort((a,b)=>a-b);
    intervals[metric] = {
      lower: sorted[Math.floor((sorted.length-1)*.025)],
      upper: sorted[Math.floor((sorted.length-1)*.975)],
      valid_replicates: values.length,
      interval_type: 'nominal percentile 95% bootstrap interval',
    };
    const estimate = observed[metric];
    if (!Number.isFinite(estimate)) { intervals[metric] = null; pValues[metric] = null; continue; }
    const exceed = values.filter(value => Math.abs(value-estimate) >= Math.abs(estimate)).length;
    pValues[metric] = (exceed+1)/(values.length+1);
  }
  return {
    status: Object.values(intervals).some(Boolean) ? 'COMPLETED' : 'BOOTSTRAP_UNSTABLE',
    n_clusters: ids.length,
    valid_replicates: Math.min(...Object.values(draws).map(values=>values.length)),
    intervals_95: intervals,
    bootstrap_p_values: pValues,
  };
}

function applyHolmAdjustment(contrasts) {
  for (const metric of CONTRAST_METRICS) {
    const family = contrasts.map((item,index)=>({item,index,p:item.bootstrap_p_values?.[metric]}))
      .filter(entry=>Number.isFinite(entry.p)).sort((a,b)=>a.p-b.p);
    let running = 0;
    family.forEach((entry,rank)=>{
      const adjusted = Math.min(1,(family.length-rank)*entry.p);
      running = Math.max(running,adjusted);
      entry.item.holm_adjusted_p_values ??= {};
      entry.item.holm_adjusted_p_values[metric] = running;
    });
  }
}

function subgroupSpecs(columns) {
  const specs = columns.map(c => [c]);
  for (let i = 0; i < columns.length; i++) {
    for (let j = i + 1; j < columns.length; j++) specs.push([columns[i], columns[j]]);
  }
  if (columns.length > 2) specs.push([...columns]);
  return specs;
}

export function auditSurvivalSubgroups(rows, cfg) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Load a non-empty CSV first.');
  const groupCols = [...new Set((Array.isArray(cfg.groupCols) ? cfg.groupCols : [cfg.groupCol, cfg.group2Col, cfg.group3Col]).filter(Boolean).map(x => String(x).trim()).filter(Boolean))];
  const required = [cfg.riskCol, cfg.timeCol, cfg.eventCol, cfg.clusterCol, ...groupCols];
  for (const key of required) if (!key || !(key in rows[0])) throw new Error('Required column not found: ' + key);
  if (!groupCols.length) throw new Error('Choose at least one subgroup column.');
  if (!Number.isInteger(cfg.minN) || cfg.minN < 1 || !Number.isInteger(cfg.minEvents) || cfg.minEvents < 0 || !Number.isInteger(cfg.minNonevents) || cfg.minNonevents < 0) {
    throw new Error('Minimum subgroup size and event counts must be non-negative whole numbers; minimum N must be at least one.');
  }
  if (rows.some(row => !String(row[cfg.clusterCol] ?? '').trim() || groupCols.some(c => !String(row[c] ?? '').trim()))) {
    throw new Error('Centre and selected subgroup values must be present for all rows.');
  }

  const time = rows.map(x => number(x, cfg.timeCol));
  const event = rows.map(x => number(x, cfg.eventCol));
  const risk = rows.map(x => number(x, cfg.riskCol));
  if (time.some(x => x < 0) || event.some(x => ![0, 1].includes(x)) || risk.some(x => x < 0 || x > 1)) {
    throw new Error('Follow-up must be non-negative, event binary and risks probabilities in [0,1].');
  }
  if (!(cfg.horizon > 0) || !(cfg.dcaThreshold > 0 && cfg.dcaThreshold < 1)) throw new Error('Choose a positive horizon and a decision threshold between 0 and 1.');

  const known = rows.reduce((n, row, i) => n + (((event[i] === 1 && time[i] <= cfg.horizon) || time[i] > cfg.horizon) ? 1 : 0), 0);
  const eventsByHorizon = rows.reduce((n, row, i) => n + (event[i] === 1 && time[i] <= cfg.horizon ? 1 : 0), 0);
  const nonEventsByHorizon = rows.reduce((n, row, i) => n + (time[i] > cfg.horizon ? 1 : 0), 0);
  const allG = reverseKM(time, event);
  const sortedRisk = [...risk].sort((a, b) => a - b);
  const sortedTime = [...time].sort((a, b) => a - b);
  const q = (a, p) => a[Math.min(a.length - 1, Math.floor((a.length - 1) * p))];
  const summary = {
    n_rows: rows.length,
    n_centres: new Set(rows.map(x => String(x[cfg.clusterCol]))).size,
    events_by_horizon: eventsByHorizon,
    non_events_by_horizon: nonEventsByHorizon,
    known_horizon_status: known,
    early_censored: rows.length - known,
    known_status_fraction: known / rows.length,
    censoring_survival_at_horizon: allG.at(cfg.horizon),
    median_followup: (sortedTime[Math.floor((sortedTime.length - 1) / 2)] + sortedTime[Math.ceil((sortedTime.length - 1) / 2)]) / 2,
    predicted_risk_p10: q(sortedRisk, .10),
    predicted_risk_median: q(sortedRisk, .50),
    predicted_risk_p90: q(sortedRisk, .90),
  };

  const records = [];
  for (const columns of subgroupSpecs(groupCols)) {
    const grouped = new Map();
    for (const row of rows) {
      const values = columns.map(c => String(row[c]));
      const key = JSON.stringify(values);
      if (!grouped.has(key)) grouped.set(key, { values, rows: [] });
      grouped.get(key).rows.push(row);
    }
    for (const { values, rows: groupRows } of [...grouped.values()].sort((a, b) => a.values.join('|').localeCompare(b.values.join('|')))) {
      const label = columns.map((c, i) => c + '=' + values[i]).join(' × ');
      const gt = groupRows.map(x => number(x, cfg.timeCol));
      const ge = groupRows.map(x => number(x, cfg.eventCol));
      const knownN = groupRows.reduce((a, x, i) => a + (((ge[i] === 1 && gt[i] <= cfg.horizon) || gt[i] > cfg.horizon) ? 1 : 0), 0);
      const cases = ge.reduce((a, x, i) => a + (x === 1 && gt[i] <= cfg.horizon ? 1 : 0), 0);
      const controls = gt.reduce((a, x) => a + (x > cfg.horizon ? 1 : 0), 0);
      const G = reverseKM(gt, ge);
      const nClusters = new Set(groupRows.map(x => String(x[cfg.clusterCol]))).size;
      const record = {
        group: label, columns: [...columns], values: [...values], n: groupRows.length,
        known_horizon: knownN, censored_before_horizon: groupRows.length - knownN,
        events: cases, nonevents: controls, clusters: nClusters, metrics: null,
        calibration_bins: [], cluster_bootstrap: { status: 'NOT_RUN', intervals_95: {} },
      };
      if (groupRows.length < cfg.minN || cases < cfg.minEvents || controls < cfg.minNonevents) {
        records.push({ ...record, status: 'INSUFFICIENT_SUBGROUP_SUPPORT' });
        continue;
      }
      if (G.at(cfg.horizon) < .10) {
        records.push({ ...record, status: 'LIMITED_CENSORING_SUPPORT' });
        continue;
      }
      const eligible = G.t.filter((v, i) => G.S[i] >= .10 && v <= 60);
      const tau = eligible.length ? Math.max(...eligible) : 60;
      const metrics = metricValues(groupRows, cfg, tau);
      const clusterBootstrap = clusterCI(
        groupRows, cfg, tau, cfg.bootstrapReplicates || 120, cfg.minClusters || 8,
        (cfg.seed || 20261209) + records.length * 997,
      );
      records.push({
        ...record,
        status: 'METRICS_AVAILABLE',
        tau_months: tau,
        metrics,
        decision_curve: subgroupDecisionCurve(groupRows, cfg),
        calibration_bins: groupRows.length >= 2 ? calibrationBins(groupRows, cfg, Math.min(cfg.calibrationBins || 5, groupRows.length)) : [],
        cluster_bootstrap: clusterBootstrap,
      });
    }
  }

  const disparities = {};
  for (const metric of ['uno_c', 'td_auc', 'brier', 'observed_expected_ratio', 'calibration_gap', 'net_benefit']) {
    const items = records.filter(g => g.metrics && Number.isFinite(g.metrics[metric])).map(g => [g.group, g.metrics[metric]]).sort((a, b) => a[1] - b[1]);
    disparities[metric] = items.length < 2
      ? { range: null, groups_compared: items.length, interpretation: 'Not estimable from fewer than two groups with metrics.' }
      : {
          range: items.at(-1)[1] - items[0][1],
          lowest_group: items[0][0],
          highest_group: items.at(-1)[0],
          groups_compared: items.length,
          interpretation: 'Descriptive subgroup difference; interpret with event counts and calibration bins.',
        };
  }

  // Compare category levels only within the same selected variable. The most prevalent
  // level is the deterministic reference; intersections remain descriptive to avoid
  // comparing unlike group definitions. Holm adjustment controls the family-wise error
  // rate across all available contrasts for each reported metric.
  const withinAttributeContrasts = [];
  if ((cfg.bootstrapReplicates || 120) >= 50) {
    for (let c = 0; c < groupCols.length; c++) {
      const column = groupCols[c];
      const levels = records.filter(record => record.status === 'METRICS_AVAILABLE' && record.columns.length === 1 && record.columns[0] === column)
        .sort((a,b)=>b.n-a.n || a.values[0].localeCompare(b.values[0]));
      if (levels.length < 2) continue;
      const reference = levels[0];
      const referenceRows = rows.filter(row => String(row[column]) === reference.values[0]);
      for (const target of levels.slice(1)) {
        const targetRows = rows.filter(row => String(row[column]) === target.values[0]);
        const observed = Object.fromEntries(CONTRAST_METRICS.map(metric => [metric,target.metrics[metric]-reference.metrics[metric]]));
        const inference = bootstrapSubgroupContrast(
          rows,cfg,column,target.values[0],reference.values[0],
          target.tau_months,reference.tau_months,
          cfg.bootstrapReplicates || 120,cfg.minClusters || 8,
          (cfg.seed || 20261209) + 7919 + withinAttributeContrasts.length * 101,
          observed,
        );
        withinAttributeContrasts.push({
          variable:column,
          comparison:target.values[0]+' vs '+reference.values[0],
          target_group:target.group,
          reference_group:reference.group,
          target_n:target.n,
          reference_n:reference.n,
          reference_rule:'largest observed category within this variable',
          differences:observed,
          inference,
          bootstrap_p_values:inference.bootstrap_p_values || {},
          intervals_95:inference.intervals_95 || {},
        });
      }
    }
  }
  applyHolmAdjustment(withinAttributeContrasts);

  return {
    audit_type: 'ipcw_survival_subgroup_fairness',
    horizon_months: cfg.horizon,
    prediction_column: cfg.riskCol,
    endpoint: 'event by fixed horizon',
    group_columns: groupCols,
    cluster_column: cfg.clusterCol,
    cluster_predictions_declared_held_out: Boolean(cfg.heldOut),
    summary,
    groups: records,
    descriptive_disparities: disparities,
    within_attribute_contrasts: withinAttributeContrasts,
    decision_curve_method: 'Kaplan-Meier fixed-horizon net benefit; assumes independent censoring within the evaluated subgroup.',
    methodology: {
      censoring: 'Censored before the horizon is not a non-event; IPCW requires independent censoring within subgroup.',
      cluster_uncertainty: 'Whole-centre bootstrap; confidence intervals are calculated only when the minimum independent-centre count is met.',
      held_out_validation: 'The held-out-centre declaration is supplied by the operator and is not independently verified.',
      interpretation: 'Subgroup metrics are descriptive evaluation evidence, not a certification or clinical decision.',
      disparity_reference: 'Within each selected single variable, the largest observed category is used as the deterministic reference. Intersections are not mixed into these category contrasts.',
      multiplicity: 'Holm family-wise adjustment is applied separately to each metric across available within-variable contrasts. Bootstrap percentile intervals remain nominal 95% intervals and are not simultaneous intervals.',
      decision_curves: 'Group-level Kaplan-Meier fixed-horizon net benefit is evaluated over a pre-specified threshold grid; interpretation requires the stated independent-censoring assumption.',
    },
  };
}

export function approximateSubgroupPrecisionPlan(report, {
  targetHalfWidth = .05,
  intraclusterCorrelation = .01,
  meanClusterSize = 50,
  minimumCentres = 8,
  confidenceLevel = .95,
} = {}) {
  if (!(Number.isFinite(targetHalfWidth) && targetHalfWidth > 0 && targetHalfWidth < .5)) {
    throw new Error('Target confidence-interval half-width must be between 0 and 0.5.');
  }
  if (!(Number.isFinite(intraclusterCorrelation) && intraclusterCorrelation >= 0 && intraclusterCorrelation < 1)) {
    throw new Error('Intracluster correlation must be in [0,1).');
  }
  if (!(Number.isFinite(meanClusterSize) && meanClusterSize >= 1)) {
    throw new Error('Mean cluster size must be at least one.');
  }
  if (!Number.isInteger(minimumCentres) || minimumCentres < 2) {
    throw new Error('Minimum independent centres must be a whole number of at least two.');
  }
  if (!(confidenceLevel > 0 && confidenceLevel < 1)) throw new Error('Confidence level must be between 0 and 1.');
  const alpha = 1-confidenceLevel;
  const z = confidenceLevel === .95 ? 1.959963984540054 : normalQuantile(1-alpha/2);
  // Worst-case Bernoulli variance p(1-p)=0.25 gives a conservative SRS denominator.
  const simpleRandomPerClass = Math.ceil((z*z*.25)/(targetHalfWidth*targetHalfWidth));
  const designEffect = 1+(meanClusterSize-1)*intraclusterCorrelation;
  const requiredEvents = Math.ceil(simpleRandomPerClass*designEffect);
  const requiredNonevents = requiredEvents;
  const groups = (report?.groups || []).map(group => {
    const known = Number(group.known_horizon)||0;
    const events = Number(group.events)||0;
    const nonevents = Number(group.nonevents)||0;
    const knownFraction = group.n>0 ? known/group.n : 0;
    const eventFraction = known>0 ? events/known : 0;
    const noneventFraction = known>0 ? nonevents/known : 0;
    if (!(events>0 && nonevents>0 && known>0 && knownFraction>0)) {
      return {
        group:group.group,status:'NOT_ESTIMABLE_NO_KNOWN_EVENTS_OR_NON_EVENTS',
        current_patients:group.n,current_known_status:known,events,nonevents,
        required_events:requiredEvents,required_nonevents:requiredNonevents,
        projected_total_patients:null,additional_patients:null,projected_centres:null,
      };
    }
    const projectedKnown = Math.ceil(Math.max(requiredEvents/eventFraction,requiredNonevents/noneventFraction));
    const projectedTotal = Math.ceil(Math.max(projectedKnown/knownFraction,minimumCentres*meanClusterSize));
    const projectedCentres = Math.max(minimumCentres,Math.ceil(projectedTotal/meanClusterSize));
    return {
      group:group.group,
      status:'APPROXIMATE_BINOMIAL_PRECISION_REFERENCE',
      current_patients:group.n,current_known_status:known,events,nonevents,
      required_events:requiredEvents,required_nonevents:requiredNonevents,
      projected_known_status:projectedKnown,
      projected_total_patients:projectedTotal,
      additional_patients:Math.max(0,projectedTotal-group.n),
      current_centres:group.clusters,
      projected_centres:projectedCentres,
      additional_centres:Math.max(0,projectedCentres-(group.clusters||0)),
      known_status_fraction:knownFraction,
      observed_event_fraction_among_known:eventFraction,
    };
  });
  return {
    method:'conservative worst-case binomial margin-of-error planning with design-effect inflation',
    confidence_level:confidenceLevel,
    target_half_width:targetHalfWidth,
    simple_random_per_class:simpleRandomPerClass,
    required_events:requiredEvents,
    required_nonevents:requiredNonevents,
    intracluster_correlation:intraclusterCorrelation,
    assumed_mean_cluster_size:meanClusterSize,
    minimum_independent_centres:minimumCentres,
    design_effect:designEffect,
    groups,
    interpretation:[
      'Uses the worst-case Bernoulli variance p(1-p)=0.25 for sensitivity/specificity-style proportions.',
      'Applies a design effect 1 + (mean cluster size - 1) × ICC; both ICC and mean cluster size are operator-supplied assumptions.',
      'Projects total patients using each group’s observed known-status fraction and event/non-event mix.',
      'This is an approximate planning reference for unweighted binary proportions. It is not a power calculation, does not guarantee IPCW interval width, and does not replace centre-bootstrap uncertainty or external validation.',
      'Future event prevalence, censoring, centre heterogeneity, group allocation and data quality may differ from this cohort.',
    ],
  };
}

function normalQuantile(p) {
  // Acklam inverse-normal approximation; sufficient for planning margins, not inferential p-values.
  const a=[-39.69683028665376,220.9460984245205,-275.9285104469687,138.3577518672690,-30.66479806614716,2.506628277459239];
  const b=[-54.47609879822406,161.5858368580409,-155.6989798598866,66.80131188771972,-13.28068155288572];
  const c=[-0.007784894002430293,-0.3223964580411365,-2.400758277161838,-2.549732539343734,4.374664141464968,2.938163982698783];
  const d=[0.007784695709041462,0.3224671290700398,2.445134137142996,3.754408661907416];
  const plow=.02425, phigh=1-plow;
  if(p<plow){const q=Math.sqrt(-2*Math.log(p));return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);}
  if(p>phigh){const q=Math.sqrt(-2*Math.log(1-p));return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);}
  const q=p-.5,r=q*q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q/(((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}

export function splitConformal(rows, cfg, alpha = .10, minN = 50, minClass = 10) {
  const calibration = rows.map((row, index) => ({ row, index })).filter(x => String(x.row.split || '').toLowerCase() === 'calibration');
  const evaluation = rows.map((row, index) => ({ row, index })).filter(x => String(x.row.split || '').toLowerCase() === 'evaluation');
  const usable = calibration.map(x => ({
    p: number(x.row, cfg.riskCol), y: knownHorizonLabel(x.row, cfg.timeCol, cfg.eventCol, cfg.horizon),
  })).filter(x => x.y !== null);
  const events = usable.filter(x => x.y === 1).length;
  const nonevents = usable.length - events;
  if (usable.length < minN || Math.min(events, nonevents) < minClass) return {
    status: 'CALIBRATION_SAMPLE_INCOMPLETE',
    n_calibration: usable.length,
    events,
    nonevents,
    minimum_n: minN,
    minimum_per_class: minClass,
  };
  const scores = usable.map(x => x.y === 1 ? 1 - x.p : x.p).sort((a, b) => a - b);
  const k = Math.ceil((usable.length + 1) * (1 - alpha));
  const quantile = k > scores.length ? 1 : scores[k - 1];
  const evaluated = evaluation.map(x => ({
    ...x,
    p: number(x.row, cfg.riskCol),
    y: knownHorizonLabel(x.row, cfg.timeCol, cfg.eventCol, cfg.horizon),
  })).filter(x => x.y !== null);
  const records = evaluated.map(x => {
    const set = [...(x.p <= quantile ? [0] : []), ...(1 - x.p <= quantile ? [1] : [])];
    const label = set.length === 2 ? 'both' : set[0] === 1 ? 'event_by_horizon' : set[0] === 0 ? 'event_free_through_horizon' : 'empty';
    return {
      source_row: x.index + 2,
      predicted_risk: x.p,
      prediction_set: label,
      observed_event_by_horizon: x.y,
      covered: set.includes(x.y),
      set_size: set.length,
    };
  });
  return {
    status: 'FITTED',
    method: 'split conformal; absolute probability score',
    alpha,
    nominal_marginal_coverage: 1 - alpha,
    quantile,
    n_calibration: usable.length,
    calibration_events: events,
    calibration_nonevents: nonevents,
    n_evaluation_with_known_status: records.length,
    empirical_coverage: records.length ? records.filter(x => x.covered).length / records.length : null,
    mean_prediction_set_size: records.length ? records.reduce((a, x) => a + x.set_size, 0) / records.length : null,
    prediction_sets: records,
    assumptions: [
      'Calibration and evaluation observations must be exchangeable in the declared target population.',
      'Censored-before-horizon records are excluded, not relabelled.',
      'Coverage is marginal, not subgroup-conditional or event-time coverage.',
    ],
  };
}


function stableLogit(p) {
  const value = Math.max(1e-6, Math.min(1 - 1e-6, p));
  return Math.log(value / (1 - value));
}

function stableSigmoid(value) {
  if (value >= 0) {
    const z = Math.exp(-Math.min(value, 700));
    return 1 / (1 + z);
  }
  const z = Math.exp(Math.max(value, -700));
  return z / (1 + z);
}

function fitInterceptShift(points) {
  const target = points.reduce((sum, x) => sum + x.y, 0);
  let lo = -30, hi = 30;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    const predicted = points.reduce((sum, x) => sum + stableSigmoid(x.x + mid), 0);
    if (predicted > target) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

function fitLogisticRecalibration(points) {
  let intercept = 0, slope = 1;
  const loss = (a, b) => points.reduce((sum, x) => {
    const z = a + b * x.x;
    const softplus = z > 35 ? z : z < -35 ? Math.exp(z) : Math.log1p(Math.exp(z));
    return sum + softplus - x.y * z;
  }, 0);
  let currentLoss = loss(intercept, slope);
  for (let iteration = 0; iteration < 100; iteration++) {
    let g0 = 0, g1 = 0, h00 = 0, h01 = 0, h11 = 0;
    for (const x of points) {
      const p = stableSigmoid(intercept + slope * x.x);
      const residual = p - x.y, weight = p * (1 - p);
      g0 += residual;
      g1 += residual * x.x;
      h00 += weight;
      h01 += weight * x.x;
      h11 += weight * x.x * x.x;
    }
    const determinant = h00 * h11 - h01 * h01;
    if (!(determinant > 1e-12) || !Number.isFinite(determinant)) {
      throw new Error('The calibration predictors do not contain enough variation for a stable slope fit.');
    }
    const da = (h11 * g0 - h01 * g1) / determinant;
    const db = (-h01 * g0 + h00 * g1) / determinant;
    if (!Number.isFinite(da) || !Number.isFinite(db)) throw new Error('The logistic calibration fit was numerically unstable.');
    let scale = 1, nextIntercept = intercept, nextSlope = slope, nextLoss = currentLoss;
    while (scale >= 1 / 1024) {
      nextIntercept = intercept - scale * da;
      nextSlope = slope - scale * db;
      nextLoss = loss(nextIntercept, nextSlope);
      if (Number.isFinite(nextLoss) && nextLoss <= currentLoss + 1e-10) break;
      scale /= 2;
    }
    if (scale < 1 / 1024 || Math.abs(nextIntercept) > 25 || Math.abs(nextSlope) > 25) {
      throw new Error('The calibration slope fit did not converge to a stable solution.');
    }
    const delta = Math.max(Math.abs(nextIntercept - intercept), Math.abs(nextSlope - slope));
    intercept = nextIntercept;
    slope = nextSlope;
    currentLoss = nextLoss;
    if (delta < 1e-8) return { intercept, slope, converged: true, iterations: iteration + 1 };
  }
  throw new Error('The calibration slope fit did not converge within 100 iterations.');
}

/**
 * Fixed-horizon recalibration sensitivity analysis.
 * Fits only on rows marked "calibration" and scores only rows marked "evaluation".
 * Censored-before-horizon rows are excluded from this binary sensitivity analysis;
 * the primary survival audit remains censoring-aware and separate.
 */
export function calibrationUpdateLab(rows, cfg, options = {}) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Load a non-empty CSV first.');
  const minCalibration = options.minCalibration ?? 50;
  const minEvaluation = options.minEvaluation ?? 30;
  const minPerClass = options.minPerClass ?? 10;
  const splitRows = rows.map((row, index) => ({ row, index, split: String(row.split || '').trim().toLowerCase() }))
    .filter(x => x.split === 'calibration' || x.split === 'evaluation');
  const calibrSource = splitRows.filter(x => x.split === 'calibration');
  const evalSource = splitRows.filter(x => x.split === 'evaluation');
  const known = source => source.map(x => {
    const risk = number(x.row, cfg.riskCol);
    if (risk < 0 || risk > 1) throw new Error('Predicted risks must be probabilities in [0,1].');
    const y = knownHorizonLabel(x.row, cfg.timeCol, cfg.eventCol, cfg.horizon);
    return { source_row: x.index + 2, risk, y };
  });
  const calibration = known(calibrSource).filter(x => x.y !== null);
  const evaluation = known(evalSource).filter(x => x.y !== null);
  const classCounts = values => ({
    events: values.filter(x => x.y === 1).length,
    nonevents: values.filter(x => x.y === 0).length,
  });
  const calCounts = classCounts(calibration), evalCounts = classCounts(evaluation);
  const base = {
    method: 'fixed-horizon logistic recalibration on known-status rows',
    horizon_months: cfg.horizon,
    n_calibration_known: calibration.length,
    n_calibration_excluded_before_horizon: calibrSource.length - calibration.length,
    calibration_events: calCounts.events,
    calibration_nonevents: calCounts.nonevents,
    n_evaluation_known: evaluation.length,
    n_evaluation_excluded_before_horizon: evalSource.length - evaluation.length,
    evaluation_events: evalCounts.events,
    evaluation_nonevents: evalCounts.nonevents,
  };
  if (!calibrSource.length || !evalSource.length) {
    return { ...base, status: 'SPLIT_REQUIRED', reason: 'Add a split column with separate calibration and evaluation rows.' };
  }
  if (calibration.length < minCalibration || Math.min(calCounts.events, calCounts.nonevents) < minPerClass) {
    return { ...base, status: 'CALIBRATION_SAMPLE_INCOMPLETE', reason: 'The calibration split needs at least ' + minCalibration + ' known outcomes and ' + minPerClass + ' events and non-events.' };
  }
  if (evaluation.length < minEvaluation || Math.min(evalCounts.events, evalCounts.nonevents) < minPerClass) {
    return { ...base, status: 'EVALUATION_SAMPLE_INCOMPLETE', reason: 'The evaluation split needs at least ' + minEvaluation + ' known outcomes and ' + minPerClass + ' events and non-events.' };
  }

  try {
    const fitPoints = calibration.map(x => ({ x: stableLogit(x.risk), y: x.y }));
    const shift = fitInterceptShift(fitPoints);
    const slopeFit = fitLogisticRecalibration(fitPoints);
    const predictions = evaluation.map(x => ({
      source_row: x.source_row,
      observed_event_by_horizon: x.y,
      original_risk: x.risk,
      intercept_only_risk: stableSigmoid(stableLogit(x.risk) + shift),
      intercept_slope_risk: stableSigmoid(slopeFit.intercept + slopeFit.slope * stableLogit(x.risk)),
    }));
    const summarize = key => {
      const n = predictions.length;
      const meanPredicted = predictions.reduce((sum, x) => sum + x[key], 0) / n;
      const observed = predictions.reduce((sum, x) => sum + x.observed_event_by_horizon, 0) / n;
      const brierScore = predictions.reduce((sum, x) => sum + (x[key] - x.observed_event_by_horizon) ** 2, 0) / n;
      return {
        n,
        mean_predicted_risk: meanPredicted,
        observed_event_fraction: observed,
        calibration_gap: meanPredicted - observed,
        absolute_calibration_gap: Math.abs(meanPredicted - observed),
        brier: brierScore,
      };
    };
    return {
      ...base,
      status: 'FITTED',
      fits: {
        intercept_only_logit_shift: shift,
        logistic_intercept: slopeFit.intercept,
        logistic_slope: slopeFit.slope,
        logistic_iterations: slopeFit.iterations,
      },
      evaluation: {
        original: summarize('original_risk'),
        intercept_only: summarize('intercept_only_risk'),
        intercept_slope: summarize('intercept_slope_risk'),
      },
      predictions,
      assumptions: [
        'Calibration and evaluation splits are disjoint as declared in the input file.',
        'Only observations with known event status at the selected horizon enter this fixed-horizon analysis.',
        'The fixed-horizon known-status analysis is not an IPCW survival estimate and does not correct informative censoring.',
        'The calibration update is an exploratory sensitivity analysis; it does not establish deployment benefit.',
      ],
    };
  } catch (error) {
    return { ...base, status: 'FIT_UNSTABLE', reason: String(error.message || error) };
  }
}

function logSumExp(values) {
  const max = Math.max(...values);
  return max === -Infinity ? max : max + Math.log(values.reduce((sum, x) => sum + Math.exp(x - max), 0));
}

export function profileDensitySupport(reference, query, lowerTail = .01) {
  if (reference.length < 30) throw new Error('At least 30 training-reference profiles are required.');
  const age = row => number(row, 'age');
  const ages = reference.map(age);
  const sorted = [...ages].sort((a, b) => a - b);
  const n = ages.length;
  const q = p => sorted[Math.floor((n - 1) * p)];
  const mean = ages.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(ages.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  const robust = (q(.75) - q(.25)) / 1.349;
  const scale = robust > 0 && sd > 0 ? Math.min(sd, robust) : Math.max(sd, robust, 1);
  const bandwidth = Math.max(.5, 1.06 * scale * n ** (-1 / 5));
  const categories = ['T', 'N', 'ER', 'PR', 'HER2'];
  const levels = categories.map(c => [...new Set(reference.map(x => String(x[c] ?? '__MISSING__')))]);
  const lambda = .05;
  const score = (row, skip = -1) => {
    const parts = [];
    for (let i = 0; i < n; i++) {
      if (i === skip) continue;
      let value = -.5 * ((age(row) - ages[i]) / bandwidth) ** 2 - Math.log(bandwidth * Math.sqrt(2 * Math.PI));
      for (let j = 0; j < categories.length; j++) {
        const a = String(row[categories[j]] ?? '__MISSING__');
        const b = String(reference[i][categories[j]] ?? '__MISSING__');
        const k = levels[j].length;
        value += a === b ? (k <= 1 ? 0 : Math.log(1 - lambda)) : (k <= 1 ? 0 : Math.log(lambda / (k - 1)));
      }
      parts.push(value);
    }
    return logSumExp(parts) - Math.log(n - (skip >= 0 ? 1 : 0));
  };
  const loo = reference.map((row, i) => score(row, i)).sort((a, b) => a - b);
  const cutoffIndex = Math.floor((loo.length - 1) * lowerTail);
  const cutoff = loo[cutoffIndex];
  return query.map((row, index) => {
    const unseen = categories.some((c, j) => !levels[j].includes(String(row[c] ?? '__MISSING__')));
    const value = unseen ? -Infinity : score(row);
    const percentile = loo.filter(x => x <= value).length / loo.length;
    return {
      source_row: index + 2,
      log_density: value,
      density_cutoff: cutoff,
      training_density_percentile: percentile,
      density_status: unseen ? 'UNSEEN_CATEGORY' : value < cutoff ? 'LOW_TRAINING_DENSITY' : 'SUPPORTED_DENSITY',
    };
  });
}


export function compareFeatureDistributions(reference, evaluation) {
  if (!Array.isArray(reference) || !reference.length || !Array.isArray(evaluation) || !evaluation.length) {
    throw new Error('Training-reference and evaluation cohorts must both contain records.');
  }
  const required = ['age', 'T', 'N', 'ER', 'PR', 'HER2'];
  for (const name of required) {
    if (!(name in reference[0]) || !(name in evaluation[0])) {
      throw new Error('Both cohorts must contain the feature column: ' + name);
    }
  }
  const numericValues = rows => rows.map((row, index) => {
    const value = Number(row.age);
    if (!Number.isFinite(value)) throw new Error('Age must be numeric in both cohorts (row ' + (index + 2) + ').');
    return value;
  });
  const trainAge = numericValues(reference), evalAge = numericValues(evaluation);
  const mean = values => values.reduce((sum, x) => sum + x, 0) / values.length;
  const variance = values => values.length > 1
    ? values.reduce((sum, x) => sum + (x - mean(values)) ** 2, 0) / (values.length - 1)
    : 0;
  const trainMean = mean(trainAge), evalMean = mean(evalAge);
  const trainSd = Math.sqrt(variance(trainAge)), evalSd = Math.sqrt(variance(evalAge));
  const pooledSd = Math.sqrt(((trainAge.length - 1) * trainSd ** 2 + (evalAge.length - 1) * evalSd ** 2) /
    Math.max(1, trainAge.length + evalAge.length - 2));
  const rows = [{
    feature: 'age',
    type: 'continuous',
    training_n: trainAge.length,
    evaluation_n: evalAge.length,
    training_summary: { mean: trainMean, sd: trainSd },
    evaluation_summary: { mean: evalMean, sd: evalSd },
    standardized_mean_difference: pooledSd > 0 ? (evalMean - trainMean) / pooledSd : null,
    metric: 'standardized_mean_difference',
    interpretation: 'Mean difference divided by pooled standard deviation; descriptive covariate-shift measure.',
  }];
  const categorical = ['T', 'N', 'ER', 'PR', 'HER2'];
  for (const feature of categorical) {
    const key = row => String(row[feature] ?? '__MISSING__').trim() || '__MISSING__';
    const trainCounts = new Map(), evalCounts = new Map();
    for (const row of reference) trainCounts.set(key(row), (trainCounts.get(key(row)) || 0) + 1);
    for (const row of evaluation) evalCounts.set(key(row), (evalCounts.get(key(row)) || 0) + 1);
    const levels = [...new Set([...trainCounts.keys(), ...evalCounts.keys()])].sort();
    const p = levels.map(level => (trainCounts.get(level) || 0) / reference.length);
    const q = levels.map(level => (evalCounts.get(level) || 0) / evaluation.length);
    let js = 0, tv = 0;
    for (let i = 0; i < levels.length; i++) {
      const mid = (p[i] + q[i]) / 2;
      if (p[i] > 0) js += .5 * p[i] * Math.log2(p[i] / mid);
      if (q[i] > 0) js += .5 * q[i] * Math.log2(q[i] / mid);
      tv += .5 * Math.abs(p[i] - q[i]);
    }
    const unseen = levels.filter(level => (trainCounts.get(level) || 0) === 0 && (evalCounts.get(level) || 0) > 0);
    rows.push({
      feature,
      type: 'categorical',
      training_n: reference.length,
      evaluation_n: evaluation.length,
      training_prevalence: Object.fromEntries(levels.map((level, i) => [level, p[i]])),
      evaluation_prevalence: Object.fromEntries(levels.map((level, i) => [level, q[i]])),
      total_variation_distance: tv,
      jensen_shannon_distance: Math.sqrt(Math.max(0, js)),
      unseen_levels: unseen,
      metric: 'total_variation_and_jensen_shannon_distance',
      interpretation: 'Distributional distance on observed category proportions; descriptive and not a clinical action threshold.',
    });
  }
  return {
    n_training: reference.length,
    n_evaluation: evaluation.length,
    features: rows,
    methodology: 'Age standardized mean difference; categorical total variation distance and square-root Jensen-Shannon divergence using base-2 logarithms.',
  };
}
