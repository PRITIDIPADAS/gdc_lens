import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedCsvPreflight, retainMissingSubgroups } from '../src/lib/intake.js';

test('shared intake maps hospital profile columns and normalises time units', () => {
  const rows = [
    { age: 58, T: 'T1', N: 'N0', time_days: 365, event: 1, site: 'A' },
    { age: 63, T: 'T2', N: 'N1', time_days: 900, event: 0, site: 'B' },
  ];
  const result = sharedCsvPreflight(rows, { profile: 'hospital', horizon: 36 });
  assert.equal(result.status, 'READY');
  assert.equal(result.mapping.time, 'time_days');
  assert.equal(result.time_unit, 'days');
  assert.equal(result.summary.centres, 2);
  assert.equal(result.privacy.patient_rows_exported, false);
});

test('shared intake blocks invalid event coding, impossible probabilities and aggregate summaries', () => {
  const invalid = sharedCsvPreflight([
    { time_months: 12, event: 'maybe', risk_36m: 1.4 },
    { time_months: 24, event: 0, risk_36m: 0.2 },
  ], { profile: 'fairness', riskCol: 'risk_36m', timeUnit: 'months' });
  assert.equal(invalid.status, 'BLOCKED');
  assert.ok(invalid.errors.some(message => message.includes('event status')));
  assert.ok(invalid.errors.some(message => message.includes('[0,1]')));

  const summary = sharedCsvPreflight([
    { time_months: 12, event: 1, risk_36m: .2, mean_age: 51, median_followup: 30, sample_size: 200 },
    { time_months: 36, event: 0, risk_36m: .4, mean_age: 54, median_followup: 32, sample_size: 180 },
  ], { profile: 'fairness', riskCol: 'risk_36m', timeUnit: 'months' });
  assert.equal(summary.status, 'BLOCKED');
  assert.ok(summary.errors.some(message => message.includes('aggregate summary')));
});

test('shared intake reports duplicate rows and possible direct identifier headers without exporting values', () => {
  const rows = [
    { patient_id: 'SECRET-1', email: 'person@example.test', time_months: 24, event: 0, risk_36m: .2 },
    { patient_id: 'SECRET-1', email: 'person@example.test', time_months: 24, event: 0, risk_36m: .2 },
  ];
  const result = sharedCsvPreflight(rows, { profile: 'fairness', riskCol: 'risk_36m', timeUnit: 'months' });
  assert.equal(result.summary.exact_duplicate_rows, 1);
  assert.ok(result.warnings.some(message => message.includes('direct-identifier')));
  assert.ok(!JSON.stringify(result).includes('SECRET-1'));
  assert.ok(!JSON.stringify(result).includes('person@example.test'));
});

test('shared intake requires age, pT and pN fields for local hospital transport checks', () => {
  const result = sharedCsvPreflight([
    { time_months: 12, event: 1 },
    { time_months: 24, event: 0 },
  ], { profile: 'hospital', timeUnit: 'months' });
  assert.equal(result.status, 'BLOCKED');
  assert.ok(result.errors.some(message => message.includes('patient-level age')));
});

test('shared intake converts days and years into the common month-scale summary', () => {
  const days = sharedCsvPreflight([
    { time_days: 365.25, event: 1, risk_36m: .2, site: 'A', ER: 'pos' },
    { time_days: 1461, event: 1, risk_36m: .4, site: 'B', ER: 'neg' },
  ], {
    profile: 'fairness', timeCol: 'time_days', eventCol: 'event', riskCol: 'risk_36m',
    clusterCol: 'site', groupCols: ['ER'], timeUnit: 'days', horizon: 36,
  });
  assert.equal(days.status, 'READY');
  assert.equal(days.time_unit, 'days');
  assert.ok(Math.abs(days.summary.median_followup_months - 30) < 1);
  assert.equal(days.summary.events_by_horizon, 1);
  assert.equal(days.summary.known_horizon_status, 2);

  const years = sharedCsvPreflight([
    { time_years: 1, event: 1, risk_36m: .2, site: 'A', ER: 'pos' },
    { time_years: 4, event: 0, risk_36m: .4, site: 'B', ER: 'neg' },
  ], {
    profile: 'fairness', timeCol: 'time_years', eventCol: 'event', riskCol: 'risk_36m',
    clusterCol: 'site', groupCols: ['ER'], timeUnit: 'years', horizon: 36,
  });
  assert.equal(years.time_unit, 'years');
  assert.equal(years.summary.events_by_horizon, 1);
  assert.equal(years.summary.known_horizon_status, 2);
});

test('shared intake requires a centre column for centre-resampled fairness analysis', () => {
  const result = sharedCsvPreflight([
    { time_months: 12, event: 1, risk_36m: .2, ER: 'pos' },
    { time_months: 48, event: 0, risk_36m: .4, ER: 'neg' },
  ], {
    profile: 'fairness', riskCol: 'risk_36m', timeUnit: 'months', groupCols: ['ER'],
  });
  assert.equal(result.status, 'BLOCKED');
  assert.ok(result.errors.some(message => message.includes('centre / cluster column is required')));
});

test('shared intake retains missing selected subgroup values as a documented category and detects generic name columns', () => {
  const result = sharedCsvPreflight([
    { time_months: 12, event: 1, risk_36m: .2, site: 'A', ER: 'pos', name: 'Example Patient' },
    { time_months: 48, event: 0, risk_36m: .4, site: 'B', ER: '', name: 'Another Patient' },
  ], {
    profile: 'fairness', riskCol: 'risk_36m', timeUnit: 'months',
    clusterCol: 'site', groupCols: ['ER'],
  });
  assert.equal(result.status, 'REVIEW');
  assert.ok(result.warnings.some(message => message.includes('Missing / not reported')));
  assert.ok(result.warnings.some(message => message.includes('name')));
  assert.equal(result.summary.subgroup_missing_rows.ER, 1);
});

test('missing subgroup normalisation preserves every row under an explicit category', () => {
  const source = [
    { site: 'A', ER: 'pos', stage: 'I' },
    { site: 'B', ER: '', stage: 'II' },
    { site: 'C', ER: null, stage: 'III' },
  ];
  const prepared = retainMissingSubgroups(source, ['ER']);
  assert.equal(prepared.length, source.length);
  assert.equal(prepared[0].ER, 'pos');
  assert.equal(prepared[1].ER, 'Missing / not reported');
  assert.equal(prepared[2].ER, 'Missing / not reported');
  assert.equal(source[1].ER, '', 'source rows are not mutated');
  assert.equal(source[2].ER, null, 'source rows are not mutated');
});
