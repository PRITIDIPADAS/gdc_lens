import { RUN_MANIFEST_BUILD } from './manifest.js';

const STORAGE_KEY = 'gdclens.portfolio.v1';
let memoryResults = [];

const SENSITIVE_TABLE_COLUMN = /(patient[_-]?(id|name|email)|subject|direct_identifier|email|phone|address|birth|dob|mrn|passport|national_id|(^|_)(record|records|row|rows|prediction|predictions|profile|profiles)(_|$))/i;

function cleanAggregateTables(tables) {
  if (!tables || typeof tables !== 'object' || Array.isArray(tables)) return undefined;
  const output = {};
  for (const [name, table] of Object.entries(tables)) {
    if (!table || table.scope !== 'cohort_aggregate' || !Array.isArray(table.columns) || !Array.isArray(table.rows)) continue;
    const selectedColumns = table.columns.map((column,index)=>({column,index}))
      .filter(item=>typeof item.column==='string' && !SENSITIVE_TABLE_COLUMN.test(item.column));
    if (!selectedColumns.length) continue;
    const rows = [];
    for (const row of table.rows) {
      if (!Array.isArray(row)) continue;
      const cells = selectedColumns.map(item=>row[item.index]);
      if (cells.some(value=>value!=null && !['string','number','boolean'].includes(typeof value))) continue;
      rows.push(cells.map(value=>typeof value==='number'&&!Number.isFinite(value)?null:value));
    }
    output[name] = {
      scope:'cohort_aggregate',
      caption:String(table.caption||name).slice(0,300),
      columns:selectedColumns.map(item=>item.column),
      rows,
    };
  }
  return Object.keys(output).length ? output : undefined;
}

function cleanValue(value, depth = 0) {
  if (depth > 4) return undefined;
  if (value == null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return value.slice(0, 500);
  if (Array.isArray(value)) {
    // Aggregate reports may contain short note/tag lists, never arrays of patient-like objects.
    if (value.some(item => item && typeof item === 'object')) return undefined;
    return value.slice(0, 30).map(item => cleanValue(item, depth + 1)).filter(item => item !== undefined);
  }
  if (typeof value === 'object') {
    const output = {};
    for (const [key, child] of Object.entries(value)) {
      if (key === 'aggregate_tables') {
        const safeTables = cleanAggregateTables(child);
        if (safeTables) output.aggregate_tables = safeTables;
        continue;
      }
      const policyAttestation = new Set(['patient_level_rows_exported','patient_rows_exported','patient_identifiers_exported','direct_identifier_values_exported','source_patient_files_embedded','patient_input_values_saved','exact_predictor_profile_inputs_stored','exact_predictor_profile_inputs_exported']).has(key);
      const aggregateCount = typeof child === 'number' && /^(patient_count|row_count|record_count|n_rows|n_records|sample_size|patients_(analysed|analyzed|used|observed)|rows_(read|analysed|analyzed|used|observed)|records_(read|analysed|analyzed|used|observed))$/i.test(key);
      const sensitive = /(patient[_-]?(id|name|email)|subject|direct_identifier|email|phone|address|birth|dob|mrn|passport|national_id|raw|source_file|file_name|uploaded_file|prediction_rows|patient_rows|patient_records|profile_inputs|(^|_)(record|records|row|rows|prediction|predictions|profile|profiles)(_|$))/i.test(key);
      if (sensitive && !policyAttestation && !aggregateCount) continue;
      const safe = cleanValue(child, depth + 1);
      if (safe !== undefined) output[key] = safe;
    }
    return output;
  }
  return undefined;
}

function readStored() {
  try {
    const parsed = JSON.parse(globalThis.sessionStorage?.getItem(STORAGE_KEY) || 'null');
    if (Array.isArray(parsed)) memoryResults = parsed;
  } catch {}
  return memoryResults;
}
function writeStored() {
  try { globalThis.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(memoryResults)); } catch {}
}

export function recordPortfolioResult(entry) {
  if (!entry || !entry.id || !entry.route || !entry.title) throw new Error('A report entry needs an id, route and title.');
  readStored();
  const result = cleanValue({
    id: entry.id,
    route: entry.route,
    title: entry.title,
    recorded_at: entry.recorded_at || new Date().toISOString(),
    summary: entry.summary || {},
    metrics: entry.metrics || {},
    aggregate_tables: entry.aggregate_tables || {},
    evaluation_summary: entry.evaluation_summary || null,
    notes: entry.notes || [],
    evidence_type: entry.evidence_type || 'locally generated analysis',
    run_manifest: entry.run_manifest || null,
  });
  memoryResults = memoryResults.filter(item => item.id !== result.id);
  memoryResults.push(result);
  memoryResults = memoryResults.slice(-20);
  writeStored();
  return result;
}

export function getPortfolioResults() {
  return readStored().map(item => cleanValue(item));
}

export function removePortfolioResult(id) {
  readStored();
  memoryResults = memoryResults.filter(item => item.id !== id);
  writeStored();
}

export function clearPortfolioResults() {
  memoryResults = [];
  try { globalThis.sessionStorage?.removeItem(STORAGE_KEY); } catch {}
}

export function buildPortfolioReport({ appVersion = RUN_MANIFEST_BUILD.appVersion || '1.1.0', gitCommit = RUN_MANIFEST_BUILD.gitCommit || null } = {}) {
  const results = getPortfolioResults();
  const evaluationAtlas = results
    .filter(item => item.evaluation_summary?.schema === 'gdclens.evaluation_summary.v1')
    .map(item => ({ id:item.id,route:item.route,title:item.title,recorded_at:item.recorded_at,evaluation_summary:item.evaluation_summary }));
  return {
    schema: 'gdclens.portfolio_report.v1',
    product: 'GDC Lens',
    generated_at: new Date().toISOString(),
    software: { app_version: appVersion, git_commit: gitCommit },
    run_manifest_schema: 'gdclens.run_manifest.v1',
    manifest_coverage: { sections_with_manifest: results.filter(item => item.run_manifest?.schema === 'gdclens.run_manifest.v1').length, total_sections: results.length },
    included_sections: results.map(item => ({ id: item.id, route: item.route, title: item.title, recorded_at: item.recorded_at, has_run_manifest: item.run_manifest?.schema === 'gdclens.run_manifest.v1', has_evaluation_summary:item.evaluation_summary?.schema === 'gdclens.evaluation_summary.v1' })),
    evaluation_atlas: {
      schema:'gdclens.evaluation_atlas.v1',
      pooling_policy:'Source-specific summaries are displayed separately. Estimates are not pooled across different models, target populations, endpoints or validation designs.',
      entries:evaluationAtlas,
    },
    results,
    evidence_gaps: [
      'Retrospective analyses do not establish prospective clinical performance or clinical utility.',
      'Temporal validation requires a frozen model and a genuinely later cohort with predictor-availability timestamps.',
      'Independent clinical and statistical review is not replaced by software tests.',
      'Synthetic stress scenarios are method checks, not external patient evidence.',
    ],
    privacy: {
      storage_scope: 'current browser tab session only',
      patient_level_rows_exported: false,
      direct_identifier_values_exported: false,
      source_patient_files_embedded: false,
    },
  };
}

const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export function portfolioReportHtml(report) {
  const atlasRows = (report.evaluation_atlas?.entries || []).map(item => {
    const e=item.evaluation_summary;
    const estimates=Object.entries(e.estimates||{}).map(([key,value])=>key.replaceAll('_',' ')+': '+String(value)).join('; ');
    return '<tr><td>'+esc(item.title)+'</td><td>'+esc(e.kind)+'</td><td>'+esc(e.model_identifier)+'</td><td>'+esc(e.population)+'</td><td>'+esc(e.endpoint)+'</td><td>'+esc(e.horizon_months==null?'not specified':e.horizon_months+' months')+'</td><td>'+esc(e.validation_design)+'</td><td>'+esc(estimates)+'</td></tr>';
  }).join('');
  const evaluationAtlas = '<section><h2>Source-separated evaluation atlas</h2><p>'+esc(report.evaluation_atlas?.pooling_policy || 'Evaluation summaries are displayed separately by source.')+'</p><table><thead><tr><th>Source</th><th>Type</th><th>Model</th><th>Population</th><th>Endpoint</th><th>Horizon</th><th>Design</th><th>Aggregate estimates</th></tr></thead><tbody>'+atlasRows+'</tbody></table></section>';
  const sections = report.results.map(item => {
    const fields = Object.entries(item.summary || {}).concat(Object.entries(item.metrics || {}))
      .map(([key,value]) => '<tr><th>' + esc(key.replaceAll('_',' ')) + '</th><td>' + esc(value) + '</td></tr>').join('');
    const notes = (item.notes || []).map(note => '<li>' + esc(note) + '</li>').join('');
    const aggregateTables = Object.entries(item.aggregate_tables || {}).map(([name,table]) => {
      const head = table.columns.map(column=>'<th scope="col">'+esc(column.replaceAll('_',' '))+'</th>').join('');
      const body = table.rows.map(row=>'<tr>'+row.map(value=>'<td>'+esc(value)+'</td>').join('')+'</tr>').join('');
      return '<h3>'+esc(name.replaceAll('_',' '))+'</h3><p>'+esc(table.caption)+'</p><table><thead><tr>'+head+'</tr></thead><tbody>'+body+'</tbody></table>';
    }).join('');
    const manifest = item.run_manifest
      ? '<details><summary>Standard run manifest</summary><pre>' + esc(JSON.stringify(item.run_manifest,null,2)) + '</pre></details>'
      : '<p>No standard run manifest was captured for this section.</p>';
    return '<section><h2>' + esc(item.title) + '</h2><p>' + esc(item.route) + ' · ' + esc(item.recorded_at) + '</p><table>' + fields + '</table>' + aggregateTables + '<ul>' + notes + '</ul>' + manifest + '</section>';
  }).join('');
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GDC Lens portfolio report</title><style>body{font:15px/1.55 system-ui;max-width:960px;margin:40px auto;padding:0 24px;color:#202922}h1,h2{line-height:1.2}section{break-inside:avoid;margin:28px 0}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:8px;border-bottom:1px solid #d7dcd2;vertical-align:top}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>GDC Lens cross-page research report</h1><p>Generated ' + esc(report.generated_at) + '</p><p>App version ' + esc(report.software.app_version) + ' · Git commit ' + esc(report.software.git_commit || 'not supplied') + '</p>' + evaluationAtlas + sections + '<h2>Evidence gaps and external gates</h2><ul>' + report.evidence_gaps.map(item => '<li>' + esc(item) + '</li>').join('') + '</ul><p>Patient-level rows and direct identifiers are excluded. Report entries are aggregate summaries from this browser session only.</p></html>';
}

export function portfolioReportCsv(report) {
  const rows = [['section','route','recorded_at','field','value']];
  for (const item of report.results) {
    for (const [field,value] of Object.entries(item.summary || {}).concat(Object.entries(item.metrics || {}))) {
      if (value == null || typeof value === 'object') continue;
      rows.push([item.title,item.route,item.recorded_at,field,value]);
    }
    for (const [tableName,table] of Object.entries(item.aggregate_tables || {})) {
      table.rows.forEach((row,index)=>row.forEach((value,columnIndex)=>{
        rows.push([item.title,item.route,item.recorded_at,'table_'+tableName+'_row_'+(index+1)+'_'+table.columns[columnIndex],value]);
      }));
    }
    const evaluation = item.evaluation_summary;
    if (evaluation?.schema === 'gdclens.evaluation_summary.v1') {
      const fields = {
        evaluation_kind:evaluation.kind, model_identifier:evaluation.model_identifier,
        target_population:evaluation.population, endpoint:evaluation.endpoint,
        horizon_months:evaluation.horizon_months, validation_design:evaluation.validation_design,
        censoring_method:evaluation.censoring_method,
      };
      for (const [field,value] of Object.entries(fields)) if (value != null) rows.push([item.title,item.route,item.recorded_at,'evaluation_'+field,value]);
      for (const [metric,value] of Object.entries(evaluation.estimates || {})) if (value != null && typeof value !== 'object') rows.push([item.title,item.route,item.recorded_at,'evaluation_metric_'+metric,value]);
    }
    const manifest = item.run_manifest;
    if (manifest) {
      const fields = {
        manifest_schema: manifest.schema,
        app_version: manifest.software?.app_version,
        git_commit: manifest.software?.git_commit,
        source_kind: manifest.source?.kind,
        source_byte_length: manifest.source?.byte_length,
        source_row_count: manifest.source?.row_count,
        source_sha256: manifest.source?.sha256,
        model_identifier: manifest.model?.identifier,
        patient_level_rows_exported: manifest.privacy?.patient_level_rows_exported,
        exact_predictor_profile_inputs_stored: manifest.privacy?.exact_predictor_profile_inputs_stored,
      };
      for (const [field,value] of Object.entries(fields)) if (value != null) rows.push([item.title,item.route,item.recorded_at,'manifest_'+field,value]);
    }
  }
  return rows.map(row => row.map(value => '"' + String(value ?? '').replaceAll('"','""') + '"').join(',')).join('\n');
}
