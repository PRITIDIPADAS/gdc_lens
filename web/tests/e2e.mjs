// End-to-end checks in a real browser against the built site.
//   npm run build && node tests/e2e.mjs
// Needs Playwright with Chromium (npm i --no-save playwright && npx playwright install chromium).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch {
  console.error('Playwright is not installed. Run: npm i --no-save playwright && npx playwright install chromium');
  process.exit(2);
}
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
if (!fs.existsSync(path.join(ROOT, 'index.html'))) { console.error('Build the site first: npm run build'); process.exit(2); }

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.csv': 'text/csv; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let file = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404).end('not found'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

// Synthetic GDC response: 420 usable cases and a few the page must leave out.
function fakeGdc() {
  let s = 20260101; const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const hits = [];
  for (let i = 0; i < 420; i++) {
    const dead = rnd() < 0.13, days = Math.floor(40 + rnd() * 2600);
    hits.push({ submitter_id: `SYN-${i}`, demographic: { vital_status: dead ? 'Dead' : 'Alive', days_to_death: dead ? days : null },
      diagnoses: [{ age_at_diagnosis: Math.floor((30 + rnd() * 55) * 365.25), ajcc_pathologic_t: pick(['T1', 'T1c', 'T2', 'T2', 'T3', 'T4b']), ajcc_pathologic_n: pick(['N0', 'N0', 'N1', 'N1a', 'N2', 'N3']), ajcc_pathologic_m: 'M0', days_to_last_follow_up: dead ? null : days }], follow_ups: [] });
  }
  const bad = (id, dx) => hits.push({ submitter_id: id, demographic: { vital_status: 'Alive' }, diagnoses: [{ age_at_diagnosis: 50 * 365.25, ajcc_pathologic_t: 'T2', ajcc_pathologic_n: 'N0', ajcc_pathologic_m: 'M0', days_to_last_follow_up: 400, ...dx }], follow_ups: [] });
  bad('SYN-tx', { ajcc_pathologic_t: 'TX' }); bad('SYN-m1', { ajcc_pathologic_m: 'M1' }); bad('SYN-noage', { age_at_diagnosis: null });
  return { data: { hits }, warnings: {} };
}

const results = [];
async function test(name, fn) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const problems = [];
  page.on('console', m => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
  const t0 = Date.now();
  try {
    await fn(page, ctx);
    const allowed = page.__allowedErrors || [];
    const real = problems.filter(p => !allowed.some(a => p.includes(a)));
    assert.deepEqual(real, [], 'unexpected browser errors');
    results.push({ name, ok: true, ms: Date.now() - t0 });
    console.log(`ok   ${name} (${Date.now() - t0} ms)`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL ${name}\n     ${String(e.message).split('\n').join('\n     ')}`);
  } finally { await ctx.close(); }
}
const go = async (page, route) => { await page.goto(`${BASE}#/${route}`); await page.waitForSelector('main#main .wrap h1, #main h1', { timeout: 15000 }); };
const hash = page => page.evaluate(() => decodeURIComponent(location.hash));
const radio = (page, group, v) => page.locator(`[role=radiogroup][aria-label="${group}"] [data-v="${v}"]`);

const browser = await chromium.launch();

await test('shared CSV preflight is applied to Hospital and Fairness before analysis', async page => {
  await go(page, 'hospital');
  await page.getByRole('button', { name: 'Use the example file' }).click();
  await page.waitForSelector('#hospital-shared-preflight');
  const hospitalPreflight = await page.locator('#hospital-shared-preflight').innerText();
  assert.match(hospitalPreflight, /READY|REVIEW/);
  assert.match(hospitalPreflight, /Rows[\s\S]*1,500/);
  assert.match(hospitalPreflight, /Known at horizon/);

  await go(page, 'fairness');
  await page.getByRole('button', { name: /Load 900-row synthetic demonstration/i }).click();
  await page.waitForSelector('#fairness-shared-preflight');
  const fairnessPreflight = await page.locator('#fairness-shared-preflight').innerText();
  assert.match(fairnessPreflight, /READY|REVIEW/);
  assert.match(fairnessPreflight, /900/);
  assert.match(fairnessPreflight, /Column map and data dictionary/);
});

await test('cross-page portfolio report collects aggregate Overview and Evidence results', async page => {
  await go(page, 'overview');
  await page.getByRole('heading', { name: /Does a breast-cancer prognosis model hold up/i }).waitFor();
  await go(page, 'evidence');
  await page.getByRole('heading', { name: 'What the evidence shows', level: 1 }).waitFor();
  await go(page, 'labels');
  await page.getByRole('heading', { name: 'How labels mislead when follow-up is short', level: 1 }).waitFor();
  await go(page, 'research');
  await page.getByRole('heading', { name: 'Cross-page research report', level: 2 }).waitFor();
  const summary = page.locator('#portfolio-summary');
  await summary.getByText('Held-out multi-cohort study evidence').first().waitFor();
  await summary.getByText('Held-out site evidence analysis').first().waitFor();
  await summary.getByRole('heading',{name:'Source-separated evaluation atlas'}).waitFor();
  assert.equal(await summary.getByText(/Six held-out public TCGA-BRCA \/ METABRIC cohorts/).count(),2,'Overview and Evidence each retain their own evaluation context');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download portfolio JSON' }).click(),
  ]);
  const body = fs.readFileSync(await download.path(), 'utf8');
  const report = JSON.parse(body);
  assert.equal(report.schema, 'gdclens.portfolio_report.v1');
  assert.equal(report.privacy.patient_level_rows_exported, false);
  assert.ok(report.results.some(x => x.route === 'overview'));
  assert.ok(report.results.some(x => x.route === 'evidence'));
  const overviewSection=report.results.find(x=>x.id==='overview-study');
  const evidenceSection=report.results.find(x=>x.id==='evidence');
  assert.equal(overviewSection.aggregate_tables.held_out_cohorts.rows.length,6);
  assert.equal(evidenceSection.aggregate_tables.held_out_site_discrimination.rows.length,6);
  assert.ok(report.results.find(x=>x.id==='labels').aggregate_tables.censoring_label_bias.rows.length>=2);
  assert.equal(report.run_manifest_schema,'gdclens.run_manifest.v1');
  assert.equal(report.manifest_coverage.sections_with_manifest,3);
  assert.ok(report.results.every(x=>x.run_manifest?.schema==='gdclens.run_manifest.v1'));
  assert.equal(report.evaluation_atlas.schema,'gdclens.evaluation_atlas.v1');
  assert.equal(report.evaluation_atlas.entries.length,3);
  assert.ok(report.evaluation_atlas.pooling_policy.includes('not pooled'));
  assert.ok(report.evaluation_atlas.entries.some(x=>x.evaluation_summary.kind==='held_out_site_validation'));
  assert.ok(report.evaluation_atlas.entries.some(x=>x.evaluation_summary.kind==='censoring_label_bias_comparison'));
  assert.equal(report.results[0].run_manifest.software.app_version,'1.1.0');
  assert.equal(report.results[0].run_manifest.software.dependency_versions.vite,'5.4.21');
  assert.ok(!body.includes('patient_id'));
  assert.ok(!body.includes('"profile_inputs":'), 'exact profile input object is never exported');
  assert.ok(body.includes('exact_predictor_profile_inputs_stored'), 'privacy attestation remains visible');
});

await test('overview: judges see the central result, data and research boundaries immediately', async page => {
  await go(page, 'overview');
  assert.ok(await page.locator('h1').innerText().then(x=>x.includes('Does a breast-cancer prognosis model hold up')));
  assert.ok(await page.locator('text=0.693').count()>=1);
  assert.ok(await page.locator('text=2,811').count()>=1);
  assert.ok(await page.locator('text=1,175').count()>=1);
  assert.ok(await page.locator('text=Ranking travels better than the risk estimate.').count()>=1);
  assert.ok(await page.locator('text=This is retrospective evidence, not clinical validation.').count()>=1);
  assert.equal(await page.locator('.overview-tool-index').count(), 1, 'the opening route directory is unique');
  const directoryPrecedesEvidence = await page.locator('.overview-tool-index').evaluate(index => {
    const finding = document.querySelector('.overview-finding');
    return !!finding && !!(index.compareDocumentPosition(finding) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  assert.ok(directoryPrecedesEvidence, 'the complete route directory appears before the detailed findings');
  for (const route of ['predict','evidence','labels','hospital','fairness','live','research','methods']) {
    assert.equal(await page.locator('.overview-tools a[href="#/' + route + '"]').count(), 1, route + ' is linked from the overview index');
  }
});

await test('installable app shell supports an offline research demo', async (page, context) => {
  await go(page, 'predict');
  const manifestPath = await page.locator('link[rel="manifest"]').getAttribute('href');
  assert.ok(manifestPath, 'web app manifest is linked');
  const manifestResponse = await page.request.get(new URL(manifestPath, BASE).href);
  assert.equal(manifestResponse.status(), 200);
  const manifest = await manifestResponse.json();
  assert.equal(manifest.name.startsWith('GDC Lens'), true);
  assert.equal(manifest.display, 'standalone');
  for (const [size, iconPath] of [[192, './icons/icon-192.png'], [512, './icons/icon-512.png']]) {
    assert.ok(manifest.icons.some(icon => icon.src === iconPath && icon.sizes === size + 'x' + size && icon.type === 'image/png'));
    const iconResponse = await page.request.get(new URL(iconPath, BASE).href);
    assert.equal(iconResponse.status(), 200);
    assert.equal(iconResponse.headers()['content-type'].split(';')[0], 'image/png');
    const dimensions = await page.evaluate(async path => {
      const response = await fetch(path);
      const bitmap = await createImageBitmap(await response.blob());
      return [bitmap.width, bitmap.height];
    }, iconPath);
    assert.deepEqual(dimensions, [size, size]);
  }

  await page.waitForSelector('.evidence-summary');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await page.waitForSelector('.evidence-summary');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('.evidence-summary', { timeout: 15000 });
  assert.equal(await page.locator('.evidence-summary').count(), 1, 'the cached app and prediction view render offline');
  await context.setOffline(false);
});

await test('every page loads with one heading and no errors', async page => {
  for (const r of ['overview', 'predict', 'evidence', 'labels', 'hospital', 'fairness', 'research', 'live', 'methods']) {
    await go(page, r);
    assert.equal(await page.locator('h1').count(), 1, `${r}: one h1`);
    assert.equal(await page.locator('.nav a[aria-current=page]').getAttribute('data-route'), r);
  }
});

await test('Predictor results index exposes every result section and preserves the live profile', async page => {
  await go(page, 'predict');
  const nav = page.getByRole('navigation', { name: 'Predictor results' });
  assert.equal(await nav.getByRole('button').count(), 8);
  const targets = ['predict-profile-evidence','predict-risk-estimate','predict-evidence-indicators','predict-feature-contributions','predict-profile-comparison','predict-one-variable-scenarios','predict-survival-curve','predict-risk-threshold'];
  for (const id of targets) assert.equal(await page.locator('#' + id).count(), 1, id + ' target exists');
  await page.locator('#age-num').fill('67');
  await page.locator('#age-num').dispatchEvent('change');
  const routeBefore = await page.evaluate(() => location.hash);
  await nav.getByRole('button', { name: 'Feature contributions' }).click();
  await page.waitForFunction(() => {
    const el = document.getElementById('predict-feature-contributions');
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.top >= 0 && rect.top < 110;
  }, null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => location.hash), routeBefore, 'result navigation preserves the current profile address');
  assert.equal(await page.inputValue('#age-num'), '67', 'result navigation keeps current inputs intact');
});

await test('predict: inputs update the estimate and the address', async page => {
  await go(page, 'predict');
  await page.waitForSelector('.evidence-summary');
  assert.equal(await page.locator('.impact-panel').count(), 1, 'exact model explanation panel is present');
  assert.ok((await page.locator('.impact-panel').innerText()).includes('Exact model decomposition'));
  assert.ok((await page.locator('.est-big').first().innerText()).length > 0, 'numeric model estimate is displayed with profile evidence');
  await radio(page, 'Tumour size', 3).click();
  await radio(page, 'Lymph nodes', 2).click();
  assert.match(await hash(page), /T=3/); assert.match(await hash(page), /N=2/);
  await page.fill('#age-num', '70'); await page.dispatchEvent('#age-num', 'change');
  assert.match(await hash(page), /age=70/);
  await page.reload(); await page.waitForSelector('.evidence-summary');
  assert.equal(await radio(page, 'Tumour size', 3).getAttribute('aria-checked'), 'true');
  assert.equal(await page.inputValue('#age-num'), '70');
  await page.click('text=Node-positive, triple negative');
  assert.match(await hash(page), /ER=neg/);
  const risk = async () => (await page.locator('.evidence-summary').count()) && (await page.locator('.est-big').first().innerText());
  assert.ok(await risk(), 'an estimate or a withheld notice is shown');
});

await test('predict: evidence indicator title, status and explanation never collide', async page => {
  for (const width of [1280, 960, 750, 600, 420, 390, 360]) {
    await page.setViewportSize({ width, height: 900 });
    await go(page, 'predict');
    await page.waitForSelector('.ledger-row');
    const layout = await page.locator('.ledger-row').evaluateAll(rows => rows.map(row => {
      const box = row.getBoundingClientRect();
      const label = row.querySelector('.evidence-pill').getBoundingClientRect();
      const name = row.querySelector('.ledger-name').getBoundingClientRect();
      const value = row.querySelector('.ledger-val').getBoundingClientRect();
      const intersects = (a,b) => Math.min(a.right,b.right) - Math.max(a.left,b.left) > 1 &&
        Math.min(a.bottom,b.bottom) - Math.max(a.top,b.top) > 1;
      return {
        titleReadable: name.width >= 40 && name.height > 0,
        statusVisible: label.width > 0 && label.height > 0 && label.left >= 0 && label.right <= window.innerWidth + 1,
        evidenceVisible: value.width > 0 && value.height > 0 && value.left >= 0 && value.right <= window.innerWidth + 1,
        insideRow: [name,label,value].every(r => r.left >= box.left - 1 && r.right <= box.right + 1),
        noCollisions: !intersects(name,label) && !intersects(name,value) && !intersects(label,value),
      };
    }));
    assert.ok(layout.length >= 5, 'all five evidence rows rendered');
    assert.ok(layout.every(row => row.titleReadable && row.statusVisible && row.evidenceVisible && row.insideRow && row.noCollisions),
      'indicator title, status wording and explanation stay readable and separate at width ' + width);
  }
});

await test('predict: two-profile comparison and explicit explanation export', async page => {
  await go(page, 'predict');
  await page.getByRole('button', { name: 'Save current as profile A' }).click();
  await page.locator('input[aria-label="Age slider"]').evaluate(el => {
    el.value = '70';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForFunction(() => document.querySelector('#age-num')?.value === '70');
  await page.waitForTimeout(100);
  await page.getByRole('button', { name: 'Save current as profile B' }).click();
  const comparison = page.locator('.profile-comparison');
  assert.ok((await comparison.innerText()).includes('Profile A: Age 58'));
  assert.ok((await comparison.innerText()).includes('Profile B: Age 70'));
  assert.ok(await comparison.locator('table tbody tr').count() >= 4);
  const [explanationDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download explanation sheet (CSV)' }).click(),
  ]);
  assert.equal(explanationDownload.suggestedFilename(), 'gdc_lens_profile_explanation.csv');
  const explanation = fs.readFileSync(await explanationDownload.path(), 'utf8');
  assert.ok(explanation.includes('age_years'));
  assert.ok(explanation.includes('feature contribution'));
  assert.ok(explanation.includes('70'), 'the explanation sheet is for the currently displayed profile B');
  await page.getByRole('button', { name: 'Add aggregate profile explanation to this tab report' }).click();
  await go(page, 'research');
  const summary = page.locator('#portfolio-summary');
  await summary.getByText('User-selected aggregate profile explanation').waitFor();
  const [portfolioDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download portfolio JSON' }).click(),
  ]);
  const report = JSON.parse(fs.readFileSync(await portfolioDownload.path(), 'utf8'));
  const predictor = report.results.find(item => item.id === 'predictor-profile');
  assert.ok(predictor);
  assert.equal(predictor.summary.patient_input_values_saved, false);
  assert.equal(predictor.run_manifest.schema, 'gdclens.run_manifest.v1');
  assert.ok(!JSON.stringify(predictor).includes('"age":58'));
  assert.ok(!JSON.stringify(predictor).includes('"age":70'));
});

await test('predict: keyboard moves a segmented control and a figure has a table view', async page => {
  await go(page, 'predict');
  await radio(page, 'Lymph nodes', 0).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await radio(page, 'Lymph nodes', 1).getAttribute('aria-checked'), 'true');
  const toggle = page.locator('figure.fig .fig-toggle').first();
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.ok(await page.locator('figure.fig .tbl-wrap:not([hidden]) table').count() >= 1, 'table view visible');
});

await test('predict: a local factor rescales the estimate', async page => {
  await go(page, 'predict');
  await page.click('text=Small, node-negative, hormone-receptor positive');
  const anyway = page.locator('text=Show the estimate anyway'); if (await anyway.count()) await anyway.click();
  const before = await page.locator('.est-big').first().innerText();
  await page.click('summary:has-text("Calibrate to a hospital")');
  await page.fill('input[aria-label="Local factor"], input[aria-label="Local calibration factor"]', '0.5');
  await page.dispatchEvent('input[aria-label="Local calibration factor"]', 'change');
  const anyway2 = page.locator('text=Show the estimate anyway'); if (await anyway2.count()) await anyway2.click();
  const after = await page.locator('.est-big').first().innerText();
  assert.notEqual(before, after);
  assert.ok(await page.locator('text=Local factor 0.50 applied.').count() === 1);
});

await test('evidence: the figures draw', async page => {
  await go(page, 'evidence');
  await page.waitForFunction(() => document.querySelectorAll('figure.fig svg').length >= 6, null, { timeout: 15000 });
});

await test('label audit: horizon switch and a browser simulation', async page => {
  await go(page, 'labels');
  await radio(page, 'Horizon', 60).click();
  assert.equal(await radio(page, 'Horizon', 60).getAttribute('aria-checked'), 'true');
  await page.click('button:has-text("Run 200 cohorts")');
  await page.waitForSelector('text=/Your run: 200 cohorts/', { timeout: 60000 });
});

await test('hospital: example file, report and predictions download', async page => {
  await go(page, 'hospital');
  await page.click('button:has-text("Use the example file")');
  await page.waitForFunction(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('Download the report')); return b && !b.disabled; }, null, { timeout: 60000 });
  const contents = page.getByRole('navigation', { name: 'On this page' });
  await contents.getByRole('button', { name: 'Does the ranking hold up?', exact: true }).waitFor({ timeout: 10000 });
  const routeBefore = await hash(page);
  await contents.getByRole('button', { name: 'Does the ranking hold up?', exact: true }).click();
  await page.waitForFunction(() => {
    const section = document.getElementById('ranking');
    if (!section) return false;
    const rect = section.getBoundingClientRect();
    return rect.top >= 0 && rect.top < 110;
  }, null, { timeout: 8000 });
  assert.equal(await hash(page), routeBefore, 'Hospital contents navigation does not change the route');
  const [d1] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Download the report")')]);
  assert.equal(d1.suggestedFilename(), 'gdc_lens_local_check.md');
  const text = fs.readFileSync(await d1.path(), 'utf8');
  assert.match(text, /Research use only/); assert.match(text, /Uno C/i);
  assert.match(text, /Reproducibility manifest/);
  assert.match(text, /gdclens.run_manifest.v1/);
  const [d2] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Download predictions (CSV)")')]);
  assert.equal(d2.suggestedFilename(), 'gdc_lens_predictions.csv');
  const lines = fs.readFileSync(await d2.path(), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1501, 'header plus 1,500 patients');
  await page.click('button:has-text("Remove the data from this page")');
  assert.equal(await page.locator('button:has-text("Download the report")').count(), 0);
  assert.equal(await page.getByRole('navigation', { name: 'On this page' }).count(), 0, 'contents links are removed with their local results');
  await page.click('button:has-text("Use the example file")');
  await page.waitForFunction(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('Download the report')); return b && !b.disabled; }, null, { timeout: 60000 });
  await contents.getByRole('button', { name: 'Does the ranking hold up?', exact: true }).click();
  await page.waitForFunction(() => {
    const section = document.getElementById('ranking');
    return !!section && section.getBoundingClientRect().top >= 0 && section.getBoundingClientRect().top < 110;
  }, null, { timeout: 8000 });
});

await test('hospital: a file missing a column is refused with a reason', async page => {
  await go(page, 'hospital');
  const f = path.join(os.tmpdir(), 'gdc_lens_e2e_bad.csv');
  fs.writeFileSync(f, 'age,pT\n50,T2\n61,T1\n');
  await page.setInputFiles('input[type=file]', f);
  await page.waitForSelector('text=/Missing required column/');
  assert.equal(await page.locator('button:has-text("Download the report")').count(), 0);
  fs.rmSync(f, { force: true });
});

await test('external fairness: synthetic predictions render intersectional calibration and row-level conformal exports', async page => {
  await go(page, 'fairness');
  await page.click('button:has-text("Load 900-row synthetic demonstration")');
  await page.waitForSelector('text=/Synthetic demonstration loaded/');
  const referenceFile = path.join(os.tmpdir(), `gdc-lens-reference-${process.pid}.csv`);
  const referenceRows = ['age,T,N,ER,PR,HER2'];
  for (let i = 0; i < 120; i++) {
    referenceRows.push([45 + (i % 30), String(1 + (i % 3)), String(i % 3), i % 4 === 0 ? 'neg' : 'pos', i % 5 === 0 ? 'neg' : 'pos', i % 6 === 0 ? 'unk' : 'neg'].join(','));
  }
  fs.writeFileSync(referenceFile, referenceRows.join('\n'));
  await page.locator('#f-reference').setInputFiles(referenceFile);
  await page.waitForSelector('text=/Training reference loaded/');
  await page.fill('#f-groups', 'ER, age_band, stage, HER2');
  await page.fill('#f-bins', '12');
  await page.fill('#f-bootstrap', '50');
  await page.click('button:has-text("Run external-model evaluation")');
  await page.waitForSelector('#fairness-results h2:has-text("External model evaluation")', { timeout: 60000 });
  await page.waitForSelector('#fairness-calibration-update h2:has-text("Calibration update laboratory")', { timeout: 15000 });
  await page.waitForSelector('#fairness-disparities h2:has-text("Within-variable subgroup disparity contrasts")', { timeout: 15000 });
  await page.waitForSelector('#fairness-decision-curves h2:has-text("Subgroup decision curves")', { timeout: 15000 });
  await page.waitForSelector('#fairness-precision-plan h2:has-text("Approximate subgroup precision planning")', { timeout: 15000 });
  assert.ok((await page.locator('#fairness-calibration-update').innerText()).includes('Intercept + slope update'));
  assert.ok((await page.locator('#fairness-calibration').innerText()).includes('Bin 12'), 'custom calibration-bin count is reflected in the atlas');
  assert.ok(await page.locator('#fairness-results table').count() >= 1, 'subgroup metric table visible');
  assert.ok(await page.locator('#fairness-disparities table tbody tr').count() > 0, 'within-variable disparity contrasts are visible');
  assert.ok(await page.locator('#fairness-decision-curves table tbody tr').count() > 0, 'subgroup decision-curve points are visible');
  assert.ok(await page.locator('#fairness-precision-plan table tbody tr').count() > 0, 'subgroup precision planning is visible');
  const [precisionDownload]=await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button',{name:'Download precision-planning table (CSV)'}).click(),
  ]);
  assert.equal(precisionDownload.suggestedFilename(),'gdc_lens_subgroup_precision_plan.csv');
  assert.match(fs.readFileSync(await precisionDownload.path(),'utf8'),/projected_total_patients/);
  assert.ok(await page.locator('#fairness-calibration table').count() >= 1, 'risk-bin calibration table visible');
  assert.equal(await page.locator('#fairness-calibration figure.fig').count(), 1, 'predicted-versus-observed calibration plot visible');
  await page.locator('#fairness-calibration button.fig-toggle').click();
  assert.ok(await page.locator('#fairness-calibration').innerText().then(t => t.includes('95% observed interval')), 'Greenwood uncertainty intervals appear in the calibration table');
  assert.ok(await page.locator('#fairness-density table').count() >= 1, 'feature-level training/evaluation shift table visible');
  assert.ok(await page.locator('#fairness-conformal').innerText().then(t => t.includes('Observed coverage')), 'conformal coverage is visible');
  assert.ok(await page.locator('#fairness-manifest').innerText().then(t => t.includes('SHA-256')), 'reproducibility manifest is visible');
  assert.ok(await page.locator('#fairness-manifest').innerText().then(t => t.includes('Training-reference SHA-256')), 'training reference fingerprint is visible');
  const [rowDownload] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Download row-level prediction sets")')]);
  assert.equal(rowDownload.suggestedFilename(), 'gdc_lens_conformal_prediction_sets.csv');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Download complete JSON report")')]);
  assert.equal(download.suggestedFilename(), 'gdc_lens_external_audit.json');
  const report = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.equal(report.report.audit_type, 'ipcw_survival_subgroup_fairness');
  assert.ok(report.subgroup_precision_plan.groups.length > 0, 'precision planning appears in JSON export');
  assert.equal(report.manifest.run_manifest.schema,'gdclens.run_manifest.v1');
  assert.equal(report.manifest.run_manifest.privacy.patient_level_rows_exported,false);
  assert.equal(report.manifest.run_manifest.software.dependency_versions.vite,'5.4.21');
  assert.ok(report.report.group_columns.includes('ER'));
  assert.ok(report.report.group_columns.includes('age_band'));
  assert.ok(report.report.groups.some(g => g.columns.length === 2), 'pairwise subgroup intersection calculated');
  assert.ok(report.report.groups.some(g => (g.decision_curve || []).length === 6), 'each estimable subgroup reports the fixed threshold-grid decision curve');
  assert.ok(report.report.within_attribute_contrasts.length > 0, 'within-variable contrasts are calculated');
  assert.ok(report.report.within_attribute_contrasts.some(g => Object.keys(g.holm_adjusted_p_values || {}).length > 0), 'Holm-adjusted p-values are included');
  assert.ok(report.subgroup_precision_plan.groups.length > 0, 'precision planning appears in JSON export');
  assert.equal(report.subgroup_precision_plan.target_half_width, 0.05);
  assert.ok(report.conformal.prediction_sets.length > 0, 'row-level conformal records exported');
  fs.rmSync(referenceFile, { force: true });
  assert.match(report.manifest.input.sha256, /^[a-f0-9]{64}$/, 'manifest includes SHA-256 input fingerprint');
  assert.equal(report.manifest.input.row_count, 900);
  assert.match(report.manifest.input.training_reference.sha256, /^[a-f0-9]{64}$/, 'manifest includes the training-reference fingerprint');
  assert.equal(report.manifest.input.training_reference.row_count, 120);
  assert.equal(report.feature_shift.features.length, 6, 'age and five categorical feature shifts are exported');
});

await test('Fairness retains missing subgroup values as an explicit analysis category', async page => {
  await go(page, 'fairness');
  let seed=20261210;
  const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const lines=['time_months,event,risk_36m,site,ER,age_band,stage'];
  for(let i=0;i<1200;i++){
    const missing=i%5===0;
    const er=missing?'':(i%2===0?'pos':'neg');
    const hazard=er==='neg'?.018:.014;
    const eventTime=-Math.log(Math.max(.0001,random()))/hazard;
    const censorTime=-Math.log(Math.max(.0001,random()))/.004;
    const time=Math.min(eventTime,censorTime);
    const event=eventTime<=censorTime?1:0;
    const risk=er==='neg'?.40:er==='pos'?.30:.34;
    lines.push([time.toFixed(4),event,risk,'Centre-'+(i%10),er,(i%3===0?'45-59':'60+'),(i%3===0?'II':'III')].join(','));
  }
  const source=path.join(os.tmpdir(),`gdc-lens-missing-groups-${process.pid}.csv`);
  fs.writeFileSync(source,lines.join(String.fromCharCode(10)));
  await page.locator('#fairness-file').setInputFiles(source);
  await page.waitForFunction(()=>document.querySelector('#fairness-load')?.textContent.includes('Loaded'));
  await page.locator('#f-groups').fill('ER');
  await page.locator('#f-bootstrap').fill('50');
  await page.getByRole('button',{name:'Run external-model evaluation'}).click();
  await page.waitForSelector('#fairness-results h2:has-text("External model evaluation")',{timeout:60000});
  const preflight=await page.locator('#fairness-shared-preflight').innerText();
  assert.match(preflight,/REVIEW/);
  assert.match(preflight,/Missing \/ not reported/);
  const tableText=await page.locator('#fairness-results').innerText();
  assert.match(tableText,/ER=Missing \/ not reported/);
  const [download]=await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button',{name:'Download complete JSON report'}).click(),
  ]);
  const report=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
  assert.ok(report.report.groups.some(group=>group.group==='ER=Missing / not reported'));
  assert.equal(report.report.summary.n_rows,1200);
});

await test('research lab: local preflight, survival methods, fairness, stress and exports', async page => {
  await go(page, 'research');
  let state=20261210;
  const rnd=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
  const pick=a=>a[Math.floor(rnd()*a.length)];
  const rows=['patient_id,site,age,T,N,ER,stage,risk_36m,time_months,event,cause,p_event_observed,lpb_10,lpb_20,lpb_30'];
  for(let i=0;i<1200;i++){
    const age=30+Math.floor(rnd()*55),er=pick(['pos','pos','pos','neg']),stage=pick(['I','II','III']);
    const risk=Math.min(.9,Math.max(.02,.08+.002*(age-40)+(stage==='III'?.18:stage==='II'?.07:0)+(er==='neg'?.05:0)));
    const eventTime=-40*Math.log(Math.max(.001,rnd()))/Math.max(.2,risk*2);
    const censor=-75*Math.log(Math.max(.001,rnd()));
    const time=Math.min(eventTime,censor),event=eventTime<=censor?1:0;
    const cause=event?pick(['breast_cancer','other_cause']):'';
    const propensity=(.62+.3*rnd()).toFixed(4);
    rows.push(['P-'+i,'Centre-'+(i%10),age,1+(i%3),i%4,er,stage,risk.toFixed(5),time.toFixed(3),event,cause,propensity,8,14,20].join(','));
  }
  await page.locator('#research-file').setInputFiles({
    name:'synthetic-research.csv',mimeType:'text/csv',buffer:Buffer.from(rows.join('\n')),
  });
  await page.getByRole('button',{name:'Run data preflight'}).click();
  await page.waitForSelector('#research-preflight');
  const preflightText=await page.locator('#research-preflight').innerText();
  assert.ok(preflightText.includes('READY'),'synthetic preflight is ready');

  await page.getByRole('button',{name:'Calculate cumulative incidence'}).click();
  await page.waitForSelector('#research-competing-risks');
  await page.locator('#r-cause-covariates').fill('age,T,N');
  await page.getByRole('button',{name:'Fit cause-specific Cox models'}).click();
  await page.waitForSelector('#research-cause-specific-cox');
  await page.getByRole('button',{name:'Calibrate survival lower bounds'}).click();
  await page.waitForSelector('#research-survival-conformal');
  await page.getByRole('button',{name:'Run subgroup fairness audit'}).click();
  await page.waitForSelector('#research-fairness-thresholds');

  await page.locator('#r-stress-n').fill('100');
  await page.locator('#r-stress-reps').fill('10');
  await page.getByRole('button',{name:'Run deterministic stress test'}).click();
  await page.waitForSelector('#research-transport-stress');
  await page.getByRole('button',{name:'Build report manifest'}).click();

  const [jsonDownload]=await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button',{name:'Download report JSON'}).click(),
  ]);
  const jsonPath=await jsonDownload.path();
  const report=JSON.parse(fs.readFileSync(jsonPath,'utf8'));
  assert.equal(report.schema,'gdclens.research_report.v3');
  assert.ok(report.cause_specific_cox.results.length>=2);
  assert.equal(report.provenance.run_manifest.schema,'gdclens.run_manifest.v1');
  assert.equal(report.provenance.run_manifest.software.dependency_versions.vite,'5.4.21');
  assert.ok(report.provenance.input.sha256);
  assert.ok(report.provenance.model.bundled_reference.sha256);
  assert.equal(report.provenance.model.audited_model_artifact_sha256,null);
  assert.ok(report.provenance.git_commit===null || /^[a-f0-9]{40}$/.test(report.provenance.git_commit));
  assert.equal(report.privacy.patient_rows_exported,false);
  assert.ok(!JSON.stringify(report).includes('P-0'),'patient rows are not embedded');

  const [htmlDownload]=await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button',{name:'Download report HTML'}).click(),
  ]);
  const htmlPath=await htmlDownload.path();
  const html=fs.readFileSync(htmlPath,'utf8');
  assert.ok(html.includes('gdclens.research_report.v3'));
  assert.ok(!html.includes('P-0'),'patient rows are not embedded in HTML');
});

await test('live GDC: reads the records and compares with the snapshot', async page => {
  const body = JSON.stringify(fakeGdc());
  await page.route('https://api.gdc.cancer.gov/**', route => {
    const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    if (route.request().url().includes('/status')) return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ status: 'OK', data_release: 'Data Release 46.0 - May 21, 2026', version: '6.2.0' }) });
    return route.fulfill({ status: 200, headers: cors, body });
  });
  await go(page, 'live');
  await page.waitForSelector('text=Patients analysed', { timeout: 30000 });
  assert.ok(await page.locator('text=Release 46.0').count() >= 1, 'release shown');
  assert.ok(await page.locator('table:has-text("Live now")').count() === 1, 'comparison table');
  const rows = await page.locator('table:has-text("Live now") tbody tr').allInnerTexts();
  assert.ok(rows.some(r => r.includes('Patients analysed') && r.includes('420')), 'analysed count');
});

await test('live GDC: falls back to the snapshot when the service is unreachable', async page => {
  await page.route('https://api.gdc.cancer.gov/**', route => route.abort());
  page.__allowedErrors = ['Failed to load resource', 'net::ERR', 'blocked', 'CORS'];
  await go(page, 'live');
  await page.waitForSelector('text=/The page is showing the repository snapshot recorded/', { timeout: 30000 });
  assert.ok(await page.locator('text=Snapshot values').count() >= 1);
});

await test('methods: the audit is re-derived in the browser', async page => {
  await go(page, 'methods');
  await page.click('button:has-text("Re-derive the audit here")');
  await page.waitForSelector('text=/Same result as the published audit/', { timeout: 60000 });
  assert.ok(await page.locator('blockquote.quote').count() >= 10, 'published statements are listed');
});

await test('phone navigation shows all nine routes in an unobstructed three-by-three grid', async page => {
  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, 'overview');
  const nav = page.getByRole('navigation', { name: 'Sections' });
  assert.equal(await nav.locator('a').count(), 9, 'all nine destinations remain directly visible');
  const layout = await nav.evaluate(el => ({
    columns: getComputedStyle(el).gridTemplateColumns.split(' ').length,
    rows: new Set([...el.querySelectorAll('a')].map(a => Math.round(a.getBoundingClientRect().top))).size,
    targets: [...el.querySelectorAll('a')].map(a => { const r=a.getBoundingClientRect(); return { width:r.width, height:r.height, visible:r.width>0 && r.height>0 }; }),
  }));
  assert.equal(layout.columns, 3);
  assert.equal(layout.rows, 3);
  assert.ok(layout.targets.every(t => t.visible && t.width >= 90 && t.height >= 38), 'each route has a usable tap target');
  assert.equal(await page.locator('#top').evaluate(el => getComputedStyle(el).position), 'relative', 'navigation does not overlay page content');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow');
});

await test('Research Lab jump access reaches every analysis and report without changing route', async page => {
  await go(page, 'research');
  const nav = page.getByRole('navigation', { name: 'Research Lab quick access' });
  assert.equal(await nav.getByRole('button').count(), 8);
  const targets = ['research-intake','research-action-competing','research-action-cox','research-action-conformal','research-action-fairness','research-action-stress','research-report-studio','research-portfolio'];
  for (const id of targets) assert.equal(await page.locator('#' + id).count(), 1, id + ' target exists');
  const routeBefore = await page.evaluate(() => location.hash);
  await nav.getByRole('button', { name: 'Cause-specific Cox' }).click();
  await page.waitForFunction(() => {
    const el = document.getElementById('research-action-cox');
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.height > 0 && rect.top >= 0 && rect.top < 110;
  }, null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => location.hash), routeBefore, 'jump navigation keeps the current Research run and route');
  // The first jump scrolls the quick-access bar out of view. Bring it back before
  // using the second control, just as a keyboard or touch user would after scrolling.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await nav.getByRole('button', { name: 'Cross-page report' }).click();
  await page.waitForFunction(() => {
    const el = document.getElementById('research-portfolio');
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
  }, null, { timeout: 8000 });
});

await test('the section bar stays reachable without covering page content', async page => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await go(page, 'evidence');

  const masthead = page.locator('#top > .top-in');
  const routeBand = page.locator('#top > .nav-band');
  const routeNav = page.getByRole('navigation', { name: 'Sections' });
  assert.equal(await masthead.count(), 1, 'brand and utility controls have their own masthead row');
  assert.equal(await routeBand.count(), 1, 'route navigation has a separate row');
  const geometry = await page.evaluate(() => {
    const head = document.querySelector('#top > .top-in').getBoundingClientRect();
    const band = document.querySelector('#top > .nav-band').getBoundingClientRect();
    const nav = document.querySelector('#top .nav');
    return {
      mastheadBottom: head.bottom,
      routeBandTop: band.top,
      routeColumns: getComputedStyle(nav).gridTemplateColumns.split(' ').length,
      topPosition: getComputedStyle(document.querySelector('#top')).position,
    };
  });
  assert.equal(geometry.routeColumns, 9, 'all routes are laid out in one quiet desktop index');
  assert.ok(geometry.routeBandTop >= geometry.mastheadBottom - 1, 'navigation never covers the masthead');
  assert.equal(geometry.topPosition, 'sticky', 'the section bar follows the reader on desktop');

  const index = page.getByRole('navigation', { name: 'On this page' });
  assert.ok(await index.locator('button').count() >= 8, 'long evidence pages expose a contents index');
  const routeBefore = await hash(page);
  await index.getByRole('button', { name: 'The six sites', exact: true }).click();
  await page.waitForFunction(() => {
    const section = document.getElementById('sites');
    if (!section) return false;
    const rect = section.getBoundingClientRect();
    return rect.top >= 0 && rect.top < 100;
  }, null, { timeout: 8000 });
  assert.equal(await hash(page), routeBefore, 'in-page navigation does not reset the active route');

  const visibleFixedLayers = await page.evaluate(() => [...document.querySelectorAll('body *')]
    .filter(el => {
      const style = getComputedStyle(el), rect = el.getBoundingClientRect();
      return style.position === 'fixed' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
    })
    .map(el => el.id || el.className));
  assert.deepEqual(visibleFixedLayers, [], 'no visible fixed panels or overlays sit above the page');

  await go(page, 'predict');
  const stickyLayers = await page.evaluate(() => ({
    composer: getComputedStyle(document.querySelector('.composer')).position,
    tableHeader: getComputedStyle(document.querySelector('.tbl thead th')).position,
  }));
  assert.equal(stickyLayers.composer, 'sticky', 'predictor controls stay beside the estimates');
  await page.evaluate(() => window.scrollTo(0, 900));
  await page.waitForTimeout(150);
  const stacked = await page.evaluate(() => ({
    navBottom: document.querySelector('#top > .nav-band').getBoundingClientRect().bottom,
    navTop: document.querySelector('#top > .nav-band').getBoundingClientRect().top,
    composerTop: document.querySelector('.composer').getBoundingClientRect().top,
  }));
  assert.ok(stacked.navTop >= -1 && stacked.navTop < 20, 'the section bar is still visible after scrolling');
  assert.ok(stacked.composerTop >= stacked.navBottom - 1, 'the section bar never covers the predictor controls');
  assert.equal(stickyLayers.tableHeader, 'static', 'table headers do not form a second sticky layer');
});

await test('theme toggle flips the colour scheme', async page => {
  await go(page, 'predict');
  const toggle = page.locator('button[aria-label^="Switch to"][aria-pressed]');
  const before = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const priorPressed = await toggle.getAttribute('aria-pressed');
  await toggle.click();
  const attr = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  assert.ok(attr === 'dark' || attr === 'light');
  assert.notEqual(await toggle.getAttribute('aria-pressed'), priorPressed, 'theme button exposes its updated pressed state');
  const after = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.notEqual(before, after);
});

await test('chart tooltips remain inside the viewport and dismiss on scroll/navigation', async page => {
  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, 'predict');
  await page.waitForSelector('svg.ch > rect[fill="transparent"]', { timeout: 30000 });
  const hitArea = page.locator('svg.ch > rect[fill="transparent"]').last();
  await hitArea.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'center' }));
  await hitArea.hover();
  await page.waitForFunction(() => document.getElementById('tip') && !document.getElementById('tip').hidden);
  const tipBox = await page.locator('#tip').boundingBox();
  assert.ok(tipBox && tipBox.x >= 0 && tipBox.y >= 0, 'tooltip has a visible viewport position');
  assert.ok(tipBox.x + tipBox.width <= 390, 'tooltip does not extend beyond the right edge');
  assert.ok(tipBox.y + tipBox.height <= 844, 'tooltip does not extend below the viewport');

  await page.evaluate(() => window.scrollTo(0, 500));
  await page.waitForFunction(() => document.getElementById('tip').hidden, { timeout: 5000 });
  await hitArea.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'center' }));
  await hitArea.hover();
  await page.waitForFunction(() => !document.getElementById('tip').hidden);
  await page.evaluate(() => { location.hash = '#/methods'; });
  await page.waitForSelector('text=Methods and model evidence', { timeout: 30000 });
  await page.waitForFunction(() => document.getElementById('tip').hidden);
});

await test('rapid route changes never mount a stale asynchronous page', async page => {
  // Delay the app's own fetch before it reaches the network. This remains deterministic
  // when the offline service worker is active and does not rely on network interception.
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    window.__releaseGdcLensModel = release;
    window.__gdcLensModelRequestStarted = false;
    window.fetch = (input, init) => {
      const requestUrl = typeof input === 'string' ? input : (input && input.url ? input.url : String(input));
      if (requestUrl.endsWith('/data/model.json')) {
        window.__gdcLensModelRequestStarted = true;
        return gate.then(() => originalFetch(input, init));
      }
      return originalFetch(input, init);
    };
  });

  await page.goto(BASE + '#/predict');
  await page.waitForFunction(() => window.__gdcLensModelRequestStarted === true);
  await page.evaluate(() => { location.hash = '#/evidence'; });
  await page.getByRole('heading', { name: 'What the evidence shows', level: 1 }).waitFor({ timeout: 30000 });

  await page.evaluate(() => window.__releaseGdcLensModel());
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#age-num').count(), 0, 'the abandoned prediction page never replaces the evidence page');
  assert.equal(await page.locator('#main .page-head h1').count(), 1, 'only the active page is mounted');
  assert.equal(await page.locator('#main').getAttribute('aria-busy'), null, 'the active page finishes loading');
});

await test('responsive geometry: no visible text collisions or control overlap across all routes', async page => {
  const routes = ['overview', 'predict', 'evidence', 'labels', 'hospital', 'fairness', 'research', 'live', 'methods'];
  const sizes = [
    { width: 1280, height: 900 },
    { width: 960, height: 900 },
    { width: 760, height: 900 },
    { width: 600, height: 844 },
    { width: 420, height: 844 },
    { width: 390, height: 844 },
    { width: 360, height: 800 },
  ];

  for (const size of sizes) {
    await page.setViewportSize(size);
    for (const route of routes) {
      await go(page, route);
      await page.evaluate(() => document.fonts?.ready?.then(() => true));
      await page.waitForTimeout(80);
      const geometry = await page.evaluate(() => {
        const intersects = (a, b, tolerance = 1) => {
          const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          return x > tolerance && y > tolerance;
        };
        const overlaps = [];
        const root = document.querySelector('#main');
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const fragments = [];
        let node;
        while ((node = walker.nextNode())) {
          if (!node.textContent.trim()) continue;
          const parent = node.parentElement;
          if (!parent || parent.closest('svg, .tip, [hidden], .visually-hidden, script, style')) continue;
          const closedDetails = parent.closest('details:not([open])');
          if (closedDetails && !parent.closest('summary')) continue;
          const computed = getComputedStyle(parent);
          if (computed.display === 'none' || computed.visibility === 'hidden') continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const rect of range.getClientRects()) {
            if (rect.width < 2 || rect.height < 2) continue;
            fragments.push({ parent, text: node.textContent.trim().replace(/\\s+/g, ' ').slice(0, 48), rect: {
              left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom
            } });
          }
        }
        for (let i = 0; i < fragments.length; i++) {
          for (let j = i + 1; j < fragments.length; j++) {
            const a = fragments[i], b = fragments[j];
            if (a.parent === b.parent || a.parent.contains(b.parent) || b.parent.contains(a.parent)) continue;
            if (intersects(a.rect, b.rect, 2)) {
              overlaps.push({ a: a.text, b: b.text, at: [Math.round(a.rect.left), Math.round(a.rect.top)] });
              if (overlaps.length >= 12) break;
            }
          }
          if (overlaps.length >= 12) break;
        }
        const rect = el => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left:r.left, right:r.right, top:r.top, bottom:r.bottom, width:r.width, height:r.height };
        };
        const brand = rect(document.querySelector('.brand'));
        const tools = rect(document.querySelector('.tools'));
        const number = rect(document.querySelector('.num-row input[type="number"]'));
        const range = rect(document.querySelector('.num-row input[type="range"]'));
        const headerOverlap = brand && tools && intersects(brand, tools, 1);
        const numberRangeOverlap = Boolean(number && range && intersects(number, range, 1));
        const segments = [...document.querySelectorAll('.seg')].map(seg => {
          const box = seg.getBoundingClientRect();
          const buttons = [...seg.querySelectorAll('button')].map(rect);
          return buttons.some(b => !b || b.left < box.left - 1 || b.right > box.right + 1 || b.top < box.top - 1 || b.bottom > box.bottom + 1) ||
            buttons.some((a,i) => buttons.slice(i+1).some(b => intersects(a,b,1)));
        });
        return {
          pageWidth: document.documentElement.scrollWidth,
          viewportWidth: innerWidth,
          textOverlaps: overlaps,
          headerOverlap,
          numberRangeOverlap,
          brokenSegments: segments.filter(Boolean).length,
        };
      });
      assert.ok(geometry.pageWidth <= geometry.viewportWidth + 1,
        `${route} at ${size.width}px has horizontal page overflow: ${geometry.pageWidth - geometry.viewportWidth}px`);
      assert.equal(geometry.headerOverlap, false, `${route} at ${size.width}px: brand and utility controls collide`);
      assert.equal(geometry.numberRangeOverlap, false, `${route} at ${size.width}px: age field and slider collide`);
      assert.equal(geometry.brokenSegments, 0, `${route} at ${size.width}px: segmented controls overflow or overlap`);
      assert.deepEqual(geometry.textOverlaps, [],
        `${route} at ${size.width}px has overlapping visible text: ${JSON.stringify(geometry.textOverlaps)}`);
    }
  }
});

await test('phone width: no sideways scrolling on any page', async (page, ctx) => {
  await page.setViewportSize({ width: 390, height: 800 });
  for (const r of ['overview', 'predict', 'evidence', 'labels', 'hospital', 'fairness', 'research', 'live', 'methods']) {
    await page.route('https://api.gdc.cancer.gov/**', route => route.abort());
    await go(page, r);
    await page.waitForTimeout(600);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(over <= 1, `${r}: ${over}px wider than the screen`);
  }
  page.__allowedErrors = ['Failed to load resource', 'net::ERR', 'blocked', 'CORS'];
});

let axeSource = null;
try { axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'); } catch { console.log('skip accessibility check: axe-core is not installed (npm i --no-save axe-core)'); }
if (axeSource) await test('accessibility: no automated violations on any page, in both themes and at phone width', async (page, ctx) => {
  await page.route('https://api.gdc.cancer.gov/**', route => route.abort());
  page.__allowedErrors = ['Failed to load resource', 'net::ERR', 'blocked', 'CORS'];
  const found = [];
  for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    for (const r of ['overview', 'predict', 'evidence', 'labels', 'hospital', 'fairness', 'research', 'live', 'methods']) {
      await go(page, r);
      await page.waitForTimeout(700);
      if (r === 'hospital') { await page.getByRole('button', { name: /example file/i }).click(); await page.waitForTimeout(2200); }
      for (const theme of ['light', 'dark']) {
        await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
        if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: axeSource });
        const res = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }));
        for (const v of res.violations) {
          for (const node of v.nodes) {
            const details = node.any?.[0]?.data || {};
            found.push(`${r} ${theme} ${size.width}px: ${v.id} ${node.target.join(' ')} fg=${details.fgColor||'n/a'} bg=${details.bgColor||'n/a'} ratio=${details.contrastRatio||'n/a'} expected=${details.expectedContrastRatio||'n/a'}`);
          }
        }
      }
    }
  }
  assert.deepEqual(found, [], 'accessibility violations');
});

await test('every one-tap example works with no data of your own', async page => {
  page.setDefaultTimeout(20000);
  await go(page, 'overview');
  await page.getByRole('button', { name: 'Features' }).click();
  assert.ok(await page.locator('dialog.launcher a').count() >= 15, 'the launcher lists every tool and example');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.launcher', { state: 'detached' });

  await go(page, 'predict?compare=1');
  await page.getByText('Compare two ready-made profiles').first().waitFor();

  for (const name of ['Whole sample hospital', 'Small clinic', 'Short follow-up']) {
    await go(page, 'overview'); await go(page, 'hospital');
    const before = (await page.locator('#main').innerText()).length;
    await page.locator('.starter .try-card', { hasText: name }).click();
    await page.waitForFunction(n => document.querySelector('#main').innerText.length > n + 2000, before);
  }
  await go(page, 'overview'); await go(page, 'hospital');
  await page.locator('.starter .try-card', { hasText: 'mistake' }).click();
  await page.getByText('Missing required column: Death indicator.').waitFor();

  await go(page, 'fairness?demo=run');
  await page.waitForFunction(() => document.querySelector('#fairness-output')?.innerText.length > 2000);

  await go(page, 'research?demo=all');
  await page.waitForFunction(() => document.querySelector('#main').innerText.length > 11000);

  await go(page, 'overview'); await go(page, 'research');
  await page.getByRole('button', { name: 'Fill this report with the study results' }).click();
  await page.getByRole('button', { name: 'Fill this report with the study results' }).waitFor({ state: 'detached' });

  await go(page, 'hospital');
  await page.getByText('See the raw example data').click();
  const rows = await page.locator('pre.raw').innerText();
  await page.getByText('Or paste rows instead of a file').click();
  await page.getByLabel('Paste CSV rows, header first').fill(rows);
  await page.getByRole('button', { name: 'Use pasted rows' }).click();
  await page.waitForTimeout(600);
});

await browser.close(); server.close();
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} passed`);
process.exit(failed.length ? 1 : 0);
