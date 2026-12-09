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
  if (!Number.isInteger(binCount) || binCount < 2 || binCount > 10) throw new Error('Calibration bins must be between 2 and 10.');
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

function subgroupSpecs(columns) {
  const specs = columns.map(c => [c]);
  for (let i = 0; i < columns.length; i++) {
    for (let j = i + 1; j < columns.length; j++) specs.push([columns[i], columns[j]]);
  }
  return specs;
}

export function auditSurvivalSubgroups(rows, cfg) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Load a non-empty CSV first.');
  const groupCols = [...new Set([cfg.groupCol, cfg.group2Col, cfg.group3Col].filter(Boolean))];
  const required = [cfg.riskCol, cfg.timeCol, cfg.eventCol, cfg.clusterCol, ...groupCols];
  for (const key of required) if (!key || !(key in rows[0])) throw new Error('Required column not found: ' + key);
  if (!groupCols.length) throw new Error('Choose at least one subgroup column.');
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
      const key = values.join(' | ');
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
        calibration_bins: calibrationBins(groupRows, cfg, cfg.calibrationBins || 5),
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
    methodology: {
      censoring: 'Censored before the horizon is not a non-event; IPCW requires independent censoring within subgroup.',
      cluster_uncertainty: 'Whole-centre bootstrap; confidence intervals are calculated only when the minimum independent-centre count is met.',
      held_out_validation: 'The held-out-centre declaration is supplied by the operator and is not independently verified.',
      interpretation: 'Subgroup metrics are descriptive evaluation evidence, not a certification or clinical decision.',
    },
  };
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
