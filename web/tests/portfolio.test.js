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

test('portfolio keeps the common run manifest and source hash but no uploaded rows', () => {
  clearPortfolioResults();
  const run_manifest = {
    schema: 'gdclens.run_manifest.v1',
    source: { kind: 'de-identified CSV', byte_length: 1000, row_count: 30, sha256: 'b'.repeat(64) },
    model: { identifier: 'external model', external_artifact_sha256: null, external_artifact_verified: false },
    privacy: { patient_level_rows_exported: false, exact_predictor_profile_inputs_stored: false },
  };
  recordPortfolioResult({
    id: 'run', route: 'hospital', title: 'Hospital run',
    summary: { rows_read: 30, patients_used: 28 },
    run_manifest,
  });
  const report = buildPortfolioReport();
  assert.equal(report.run_manifest_schema, 'gdclens.run_manifest.v1');
  assert.equal(report.manifest_coverage.sections_with_manifest, 1);
  assert.equal(report.included_sections[0].has_run_manifest, true);
  assert.equal(report.results[0].run_manifest.source.row_count, 30);
  assert.equal(report.results[0].run_manifest.source.sha256, 'b'.repeat(64));
  assert.equal(report.results[0].run_manifest.privacy.patient_level_rows_exported, false);
  assert.ok(portfolioReportHtml(report).includes('gdclens.run_manifest.v1'));
  assert.ok(portfolioReportCsv(report).includes('manifest_source_sha256'));
  assert.equal(report.results[0].run_manifest.privacy.exact_predictor_profile_inputs_stored, false);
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


test('portfolio embeds cohort aggregate tables but filters identifier and row-level columns', () => {
  clearPortfolioResults();
  recordPortfolioResult({
    id:'overview',route:'overview',title:'Held-out cohorts',
    summary:{cohorts:2,patients_analysed:80},
    aggregate_tables:{
      cohort_metrics:{
        scope:'cohort_aggregate',caption:'Retrospective cohort metrics',
        columns:['site','patients','observed_expected','patient_id','raw_record'],
        rows:[
          ['TCGA',40,.51,'DO_NOT_EXPORT',{secret:'value'}],
          ['METABRIC',40,1.12,'DO_NOT_EXPORT',{secret:'value'}],
        ],
      },
      unsafe_patient_rows:{
        scope:'patient_level',columns:['patient_id','risk'],rows:[['DO_NOT_EXPORT',.44]],
      },
    },
  });
  const report=buildPortfolioReport();
  const entry=report.results[0];
  assert.deepEqual(entry.aggregate_tables.cohort_metrics.columns,['site','patients','observed_expected']);
  assert.deepEqual(entry.aggregate_tables.cohort_metrics.rows,[['TCGA',40,.51],['METABRIC',40,1.12]]);
  assert.equal(entry.aggregate_tables.unsafe_patient_rows,undefined);
  const html=portfolioReportHtml(report);
  const csv=portfolioReportCsv(report);
  assert.ok(html.includes('Retrospective cohort metrics'));
  assert.ok(html.includes('METABRIC'));
  assert.ok(csv.includes('table_cohort_metrics_row_2_observed_expected'));
  assert.ok(!JSON.stringify(report).includes('DO_NOT_EXPORT'));
  assert.ok(!JSON.stringify(report).includes('secret'));
});

test('portfolio HTML escapes aggregate table values and drops non-scalar rows', () => {
  clearPortfolioResults();
  recordPortfolioResult({
    id:'overview-safe-table',route:'overview',title:'Public cohort table',
    aggregate_tables:{
      safe_table:{
        scope:'cohort_aggregate',caption:'Safe table',
        columns:['site','patients','annotation'],
        rows:[
          ['TCGA',50,'<img src=x onerror=alert(1)>'],
          ['INVALID',25,{nested:'object'}],
          ['METABRIC',75,'public aggregate'],
        ],
      },
    },
  });
  const report=buildPortfolioReport();
  const table=report.results[0].aggregate_tables.safe_table;
  assert.deepEqual(table.rows,[
    ['TCGA',50,'<img src=x onerror=alert(1)>'],
    ['METABRIC',75,'public aggregate'],
  ]);
  const html=portfolioReportHtml(report);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
});

test('portfolio creates a source-separated evaluation atlas without pooling unlike estimands', () => {
  clearPortfolioResults();
  recordPortfolioResult({
    id:'held-out-evidence',route:'evidence',title:'Held-out site evidence',
    evaluation_summary:{
      schema:'gdclens.evaluation_summary.v1',kind:'held_out_site_validation',
      model_identifier:'GDC Lens clinical Cox model',
      population:'Six public held-out cohorts',endpoint:'All-cause overall survival',
      horizon_months:36,validation_design:'Leave-one-cohort-out',
      censoring_method:'Censoring-aware Uno concordance',
      estimates:{pooled_uno_c:.693,lower_95:.654,upper_95:.731},
    },
  });
  recordPortfolioResult({
    id:'external-audit',route:'fairness',title:'External subgroup audit',
    evaluation_summary:{
      schema:'gdclens.evaluation_summary.v1',kind:'external_model_subgroup_audit',
      model_identifier:'External model version A',
      population:'Uploaded prediction cohort (N=900)',endpoint:'Event by fixed horizon',
      horizon_months:36,validation_design:'Subgroup and intersectional audit',
      censoring_method:'IPCW within subgroup',
      estimates:{estimable_subgroups:7,within_variable_contrasts:3},
    },
  });
  const report=buildPortfolioReport();
  assert.equal(report.evaluation_atlas.schema,'gdclens.evaluation_atlas.v1');
  assert.equal(report.evaluation_atlas.entries.length,2);
  assert.ok(report.evaluation_atlas.pooling_policy.includes('not pooled'));
  assert.equal(report.evaluation_atlas.entries[0].evaluation_summary.estimates.pooled_uno_c,.693);
  assert.equal(report.evaluation_atlas.entries[1].evaluation_summary.estimates.estimable_subgroups,7);
  const html=portfolioReportHtml(report);
  assert.ok(html.includes('Source-separated evaluation atlas'));
  assert.ok(html.includes('Leave-one-cohort-out'));
  assert.ok(html.includes('Uploaded prediction cohort (N=900)'));
  const csv=portfolioReportCsv(report);
  assert.ok(csv.includes('evaluation_metric_pooled_uno_c'));
  assert.ok(csv.includes('evaluation_target_population'));
});
