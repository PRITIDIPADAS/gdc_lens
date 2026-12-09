import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRunManifest, sha256Text,
} from '../src/lib/manifest.js';

test('common run manifest validates hashes and preserves aggregate configuration only', async () => {
  const inputHash = await sha256Text('synthetic,rows\n1,2\n');
  assert.match(inputHash, /^[a-f0-9]{64}$/);
  const manifest = createRunManifest({
    route: 'hospital',
    engine: 'browser-local Hospital transport check',
    sourceKind: 'synthetic patient-level CSV',
    sourceBytes: 20,
    sourceRows: 300,
    sourceSha256: inputHash,
    modelIdentifier: 'GDC-Lens clinical Cox model',
    configuration: {
      horizon_months: 36,
      group_columns: ['ER', 'stage'],
      patient_id_column: 'patient_id',
      patient_rows: [{ patient_id: 'DO_NOT_RETAIN', age: 53 }],
      profile_inputs: { age: 53, T: 2 },
    },
  });
  assert.equal(manifest.schema, 'gdclens.run_manifest.v1');
  assert.equal(manifest.source.row_count, 300);
  assert.equal(manifest.source.sha256, inputHash);
  assert.equal(manifest.model.identifier, 'GDC-Lens clinical Cox model');
  assert.equal(manifest.configuration.horizon_months, 36);
  assert.deepEqual(manifest.configuration.group_columns, ['ER', 'stage']);
  assert.equal(manifest.configuration.patient_id_column, undefined);
  assert.equal(manifest.configuration.patient_rows, undefined);
  assert.equal(manifest.configuration.profile_inputs, undefined);
  assert.equal(manifest.privacy.patient_level_rows_exported, false);
  assert.equal(manifest.privacy.exact_predictor_profile_inputs_stored, false);
  assert.ok(!JSON.stringify(manifest).includes('DO_NOT_RETAIN'));
});

test('common manifest never claims an external artifact checksum that was not supplied', () => {
  const manifest = createRunManifest({
    route: 'fairness', modelIdentifier: 'operator-entered external model v1',
  });
  assert.equal(manifest.model.external_artifact_sha256, null);
  assert.equal(manifest.model.external_artifact_verified, false);
  assert.equal(manifest.source.sha256, null);
});
