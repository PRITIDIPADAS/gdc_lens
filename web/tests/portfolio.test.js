import test from 'node:test';
import assert from 'node:assert/strict';
import {
  recordPortfolioResult, getPortfolioResults, clearPortfolioResults,
  buildPortfolioReport, portfolioReportHtml, portfolioReportCsv,
} from '../src/lib/portfolio.js';

test('portfolio stores only sanitised aggregate snapshots and replaces a section by id', () => {
  clearPortfolioResults();
  recordPortfolioResult({
    id: 'hospital', route: 'hospital', title: 'Hospital validation',
    summary: { patient_count: 400, rows_read: 420, patient_id: 'SHOULD_NOT_EXPORT', records: [{ name: 'person' }] },
    metrics: { uno_c: .69 },
  });
  recordPortfolioResult({
    id: 'hospital', route: 'hospital', title: 'Hospital validation updated',
    summary: { patient_count: 410, rows_read: 430 },
    metrics: { uno_c: .71 },
  });
  const items = getPortfolioResults();
  assert.equal(items.length, 1);
  assert.equal(items[0].summary.patient_count, 410);
  assert.equal(items[0].summary.patient_id, undefined);
  assert.equal(items[0].summary.records, undefined);
});

test('portfolio JSON, HTML and CSV exclude individual rows and state external evidence gaps', () => {
  clearPortfolioResults();
  recordPortfolioResult({
    id: 'overview', route: 'overview', title: 'Held-out study evidence',
    summary: { patients_analysed: 2811, deaths_observed: 1175 },
    metrics: { pooled_uno_c: .693 },
  });
  const report = buildPortfolioReport({ appVersion: '1.1.0', gitCommit: 'abc123' });
  const serialized = JSON.stringify(report);
  assert.equal(report.schema, 'gdclens.portfolio_report.v1');
  assert.equal(report.privacy.patient_level_rows_exported, false);
  assert.ok(report.evidence_gaps.some(message => message.includes('Temporal validation')));
  assert.ok(!serialized.includes('private-patient'));
  assert.ok(portfolioReportHtml(report).includes('GDC Lens cross-page research report'));
  assert.ok(portfolioReportCsv(report).includes('pooled_uno_c'));
});

test('portfolio retains aggregate counters and privacy attestations but rejects row-level objects', () => {
  clearPortfolioResults();
  recordPortfolioResult({
    id: 'fairness', route: 'fairness', title: 'Subgroup audit',
    summary: {
      rows_read: 900,
      patients_analysed: 880,
      patient_id: 'NEVER-STORE',
      patient_rows: [{ patient_id: 'NEVER-STORE-ROW', risk: .42 }],
      source_file: 'private.csv',
    },
    metrics: { uno_c: .69 },
    notes: ['Aggregate-only run.'],
  });
  const report = buildPortfolioReport();
  const serialised = JSON.stringify(report);
  const entry = report.results[0];
  assert.equal(entry.summary.rows_read, 900);
  assert.equal(entry.summary.patients_analysed, 880);
  assert.equal(entry.summary.patient_id, undefined);
  assert.equal(entry.summary.patient_rows, undefined);
  assert.equal(entry.summary.source_file, undefined);
  assert.ok(!serialised.includes('NEVER-STORE'));
  assert.deepEqual(entry.notes, ['Aggregate-only run.']);
  assert.equal(report.privacy.patient_level_rows_exported, false);
});
