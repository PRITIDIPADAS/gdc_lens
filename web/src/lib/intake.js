const ALIASES = {
  time: ['time_months','os_months','followup_months','survival_months','time','duration','months','time_days','os_days','followup_days','survival_days','days','time_years','os_years','followup_years','survival_years','years'],
  event: ['event','event_observed','death','vital_status','status','outcome','deceased','mortality'],
  risk: ['risk_36m','risk','predicted_risk','predicted_probability','probability','prediction'],
  site: ['site','centre','center','hospital','institution','cluster'],
  patient_id: ['patient_id','pid','submitter_id','case_id','record_id','subject_id','participant_id'],
  age: ['age','age_years','age_at_diagnosis','age_at_diagnosis_years','age_dx','age_days'],
  T: ['t','pt','t_stage','t_category','pathologic_t','ajcc_pathologic_t'],
  N: ['n','pn','n_stage','n_category','pathologic_n','ajcc_pathologic_n'],
  propensity: ['p_event_observed','event_propensity','prob_event_observed','propensity_observed','event_observed_probability','observation_propensity'],
};

const token = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const finite = value => value !== '' && value != null && Number.isFinite(Number(value));
const eventValue = value => {
  const valueText = String(value ?? '').trim().toLowerCase();
  if (['1','1.0','dead','death','deceased','died','event','yes','true','y'].includes(valueText)) return 1;
  if (['0','0.0','alive','living','censored','no','false','n'].includes(valueText)) return 0;
  return null;
};
const categoryValue = (value, field) => {
  const v = String(value ?? '').trim().toLowerCase();
  if (field === 'T') return /^t?[1-4](?:[a-d])?$/.test(v);
  if (field === 'N') return /^n?[0-3](?:[a-c])?$/.test(v);
  return false;
};

function resolve(headers, explicit, aliases, label, errors, warnings) {
  if (explicit) {
    if (headers.includes(explicit)) return explicit;
    errors.push('The selected ' + label + ' column "' + explicit + '" is not present in this CSV.');
    return null;
  }
  const accepted = new Set(aliases.map(token));
  const matches = headers.filter(header => accepted.has(token(header)));
  if (matches.length > 1) warnings.push('More than one possible ' + label + ' column was found: ' + matches.join(', ') + '. Select the intended column explicitly.');
  return matches.length === 1 ? matches[0] : null;
}

function inferTimeUnit(column, requested, profile) {
  if (['months','days','years'].includes(requested)) return requested;
  const name = token(column);
  if (name.endsWith('days') || name === 'days' || name.endsWith('day')) return 'days';
  if (name.endsWith('years') || name === 'years' || name.endsWith('year')) return 'years';
  if (name.endsWith('months') || name === 'months' || name.endsWith('month')) return 'months';
  return profile === 'hospital' || profile === 'fairness' ? 'months' : 'unknown';
}

export function sharedCsvPreflight(rows, options = {}) {
  const sourceRows = Array.isArray(rows) ? rows : [];
  const headers = Object.keys(sourceRows[0] || {});
  const errors = [], warnings = [], mapping = {};
  const profile = options.profile || 'research';
  const time = resolve(headers, options.timeCol, ALIASES.time, 'follow-up time', errors, warnings);
  const event = resolve(headers, options.eventCol, ALIASES.event, 'event status', errors, warnings);
  const risk = options.profile === 'fairness'
    ? resolve(headers, options.riskCol, ALIASES.risk, 'predicted risk', errors, warnings)
    : resolve(headers, options.riskCol, ALIASES.risk, 'predicted risk', errors, warnings);
  const site = options.clusterCol && !headers.includes(options.clusterCol)
    ? (warnings.push('The optional cluster column "' + options.clusterCol + '" is unavailable; interval resampling may fall back to rows.'), null)
    : resolve(headers, options.clusterCol, ALIASES.site, 'centre / cluster', errors, warnings);
  const patientId = resolve(headers, null, ALIASES.patient_id, 'patient identifier', [], warnings);
  const age = resolve(headers, null, ALIASES.age, 'age', [], warnings);
  const T = resolve(headers, null, ALIASES.T, 'pT category', [], warnings);
  const N = resolve(headers, null, ALIASES.N, 'pN category', [], warnings);
  const propensity = resolve(headers, options.propensityCol, ALIASES.propensity, 'observation propensity', errors, warnings);
  Object.assign(mapping, { time, event, risk, site, patient_id: patientId, age, T, N, propensity });

  if (!sourceRows.length) errors.push('The CSV has no data rows.');
  if (!time) errors.push('A follow-up time column is required.');
  if (!event) errors.push('An event / censoring status column is required.');
  if (profile === 'fairness' && !risk) errors.push('A predicted-risk probability column is required for the external-model fairness audit.');
  if (profile === 'fairness' && !site) errors.push('A centre / cluster column is required because this audit estimates uncertainty by resampling whole centres.');
  if (profile === 'hospital') {
    for (const field of ['age','T','N']) if (!mapping[field]) errors.push('The Hospital check requires a patient-level ' + field + ' column.');
  }
  for (const column of options.groupCols || []) {
    if (column && !headers.includes(column)) errors.push('Selected subgroup column "' + column + '" is not present in this CSV.');
  }
  const groups = (options.groupCols || []).filter(Boolean);
  for (const column of groups) mapping['group:' + column] = column;

  const timeUnit = time ? inferTimeUnit(time, options.timeUnit || 'infer', profile) : 'unknown';
  if (time && timeUnit === 'unknown') errors.push('The follow-up time unit cannot be inferred. Choose months, days or years.');
  const horizon = Number(options.horizon ?? 36);
  if (!(horizon > 0 && Number.isFinite(horizon))) errors.push('The analysis horizon must be a positive number.');

  let missingTime = 0, invalidTime = 0, nonpositiveTime = 0, invalidEvent = 0, usableTimeEvent = 0;
  let missingRisk = 0, invalidRisk = 0, outOfRangeRisk = 0;
  let missingPropensity = 0, invalidPropensity = 0, outOfRangePropensity = 0;
  let invalidAge = 0, invalidT = 0, invalidN = 0;
  const seen = new Set();
  let duplicates = 0, eventsByHorizon = 0, earlyCensored = 0, knownHorizon = 0;
  const validTimes = [], centres = new Set(), knownGroups = Object.fromEntries(groups.map(group => [group, new Set()]));
  const missingGroupRows = Object.fromEntries(groups.map(group => [group, 0]));
  const aggregateMarkers = headers.filter(header => /^(n_?patients|patient_?count|sample_?size|mean_|median_|sd_|se_|ci_|lower_|upper_|rate_|proportion_)/i.test(header));
  const patientLike = Boolean(patientId || (age && T && N));
  const summaryLike = aggregateMarkers.length >= 2 && !patientLike;
  if (summaryLike) errors.push('This file looks like an aggregate summary table, not one patient per row. The analyses on this page require patient-level observations.');

  for (let i = 0; i < sourceRows.length; i++) {
    const row = sourceRows[i] || {};
    const duplicateKey = JSON.stringify(headers.map(header => row[header] ?? ''));
    if (seen.has(duplicateKey)) duplicates++;
    seen.add(duplicateKey);

    const rawTime = time ? row[time] : null;
    const valueTime = finite(rawTime) ? Number(rawTime) : NaN;
    if (!finite(rawTime)) missingTime++;
    else if (!Number.isFinite(valueTime)) invalidTime++;
    else if (valueTime < 0) invalidTime++;
    else {
      if (valueTime === 0) nonpositiveTime++;
      const months = timeUnit === 'days' ? valueTime / 30.4375 : timeUnit === 'years' ? valueTime * 12 : valueTime;
      validTimes.push(months);
      const status = event ? eventValue(row[event]) : null;
      if (status === 1 && months <= horizon) eventsByHorizon++;
      if (months > horizon || (status === 1 && months <= horizon)) knownHorizon++;
      else if (status === 0 && months <= horizon) earlyCensored++;
    }

    const status = event ? eventValue(row[event]) : null;
    if (status == null) invalidEvent++;
    if (Number.isFinite(valueTime) && valueTime >= 0 && status != null) usableTimeEvent++;
    if (risk) {
      if (!finite(row[risk])) missingRisk++;
      else if (!Number.isFinite(Number(row[risk]))) invalidRisk++;
      else if (Number(row[risk]) < 0 || Number(row[risk]) > 1) outOfRangeRisk++;
    }
    if (propensity) {
      if (!finite(row[propensity])) missingPropensity++;
      else if (!Number.isFinite(Number(row[propensity]))) invalidPropensity++;
      else if (Number(row[propensity]) <= 0 || Number(row[propensity]) > 1) outOfRangePropensity++;
    }
    if (age && !finite(row[age])) invalidAge++;
    if (T && !categoryValue(row[T], 'T')) invalidT++;
    if (N && !categoryValue(row[N], 'N')) invalidN++;
    if (site && String(row[site] ?? '').trim()) centres.add(String(row[site]).trim());
    for (const group of groups) {
      const value = String(row[group] ?? '').trim();
      if (value) knownGroups[group].add(value);
      else missingGroupRows[group]++;
    }
  }

  if (missingTime || invalidTime) errors.push((missingTime + invalidTime) + ' rows have missing, nonnumeric or negative follow-up time.');
  if (invalidEvent) errors.push(invalidEvent + ' rows have an unrecognized event status. Use 0/1 or a supported Alive/Dead label.');
  if (risk && (invalidRisk || outOfRangeRisk)) errors.push('Predicted risks must be numeric probabilities within [0,1]. Invalid: ' + invalidRisk + '; outside range: ' + outOfRangeRisk + '.');
  if (profile === 'fairness' && missingRisk) errors.push(missingRisk + ' rows have missing predicted-risk values.');
  if (propensity && outOfRangePropensity) errors.push(outOfRangePropensity + ' observation propensities are outside (0,1].');
  if (profile === 'research' && propensity && invalidPropensity) warnings.push(invalidPropensity + ' observation propensities are missing or nonnumeric.');
  if (profile !== 'research' && propensity && (missingPropensity || invalidPropensity)) warnings.push((missingPropensity + invalidPropensity) + ' rows have missing or nonnumeric observation propensities.');
  if (risk && profile !== 'fairness' && missingRisk) warnings.push(missingRisk + ' rows have missing predicted-risk values.');
  if (duplicates) warnings.push(duplicates + ' exact duplicate rows were detected; review duplicates before interpreting estimates.');
  if (nonpositiveTime) warnings.push(nonpositiveTime + ' rows have zero follow-up time. The Hospital parser excludes nonpositive follow-up.');
  if (invalidAge) warnings.push(invalidAge + ' rows have missing or nonnumeric age values.');
  if (invalidT) warnings.push(invalidT + ' rows have unrecognized pT categories.');
  if (invalidN) warnings.push(invalidN + ' rows have unrecognized pN categories.');
  for (const [group, count] of Object.entries(missingGroupRows)) {
    if (count) warnings.push(count + ' rows have missing values in the selected subgroup column "' + group + '". They will be retained as an explicit "Missing / not reported" category, not silently dropped.');
  }

  const directIdentifiers = headers.filter(header => {
    const name = token(header);
    return ['name','firstname','lastname','givenname','familyname','surname'].includes(name)
      || /(patientname|fullname|email|phone|address|dob|birthdate|mrn|medicalrecordnumber|nationalid|passport)/i.test(name);
  });
  if (directIdentifiers.length) warnings.push('Possible direct-identifier columns are present (' + directIdentifiers.join(', ') + '). Remove them before using a governed research dataset; this app does not transmit the file.');

  const dictionary = Object.entries(mapping).filter(([,column]) => column).map(([field,column]) => ({
    field, column, missing: sourceRows.filter(row => row[column] == null || String(row[column]).trim() === '').length,
  }));
  const rowCount = sourceRows.length;
  const usable = usableTimeEvent;
  const median = values => {
    if (!values.length) return null;
    const ordered = values.slice().sort((a,b)=>a-b), mid = Math.floor(ordered.length / 2);
    return ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2;
  };
  const groupsSummary = Object.fromEntries(Object.entries(knownGroups).map(([key,set]) => [key, set.size]));
  return {
    schema: 'gdclens.csv_preflight.v1',
    profile,
    status: errors.length ? 'BLOCKED' : warnings.length ? 'REVIEW' : 'READY',
    errors,
    warnings,
    mapping,
    time_unit: timeUnit,
    horizon_months: horizon,
    summary: {
      rows: rowCount,
      usable_time_event_rows: usable,
      events_by_horizon: eventsByHorizon,
      known_horizon_status: knownHorizon,
      early_censored: earlyCensored,
      median_followup_months: median(validTimes),
      centres: site ? centres.size : null,
      subgroup_columns: groups.length,
      subgroup_levels: groupsSummary,
      subgroup_missing_rows: missingGroupRows,
      exact_duplicate_rows: duplicates,
      summary_like: summaryLike,
    },
    data_dictionary: dictionary,
    privacy: { patient_rows_exported: false, direct_identifier_values_exported: false },
  };
}


export function retainMissingSubgroups(rows, columns, label = 'Missing / not reported') {
  const fields = [...new Set((columns || []).filter(Boolean))];
  return (rows || []).map(row => {
    const copy = { ...row };
    for (const column of fields) {
      if (!String(copy[column] ?? '').trim()) copy[column] = label;
    }
    return copy;
  });
}
