import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Model, profileContributions, oneVariableComparisons } from '../src/lib/model.js';

const close = (a, b, tolerance = 1e-10) => assert.ok(Math.abs(a - b) <= tolerance, `Expected ${a} to equal ${b}`);

test('feature contributions exactly reconstruct the model linear predictor', () => {
  const reference = { age: 60, T: 1, N: 0, ER: 'pos', PR: 'pos', HER2: 'neg' };
  const model = new Model({
    reference,
    age_table: Array.from({ length: 76 }, (_, i) => i * .007),
    age_mean: 0,
    terms: ['T>=2', 'T>=3', 'N>=1', 'N>=2', 'N>=3', 'ER_neg', 'ER_unk', 'PR_neg', 'PR_unk', 'HER2_pos', 'HER2_unk'],
    beta: [.19, .13, .28, .17, .21, .24, .12, .11, .09, .31, .14],
    mean: Array(11).fill(0),
    base_t: [0, 36, 60, 120],
    base_H: [0, .05, .11, .3],
  });
  const profile = { age: 72, T: 3, N: 2, ER: 'neg', PR: 'unk', HER2: 'pos' };
  const result = profileContributions(model, profile);
  const expected = model.lp(profile) - model.lp(reference);
  close(result.sumLogHazard, expected);
  close(Math.log(result.combinedRelativeHazard), expected);
  assert.equal(result.parts.length, 6);
  assert.ok(result.parts.every(x => Number.isFinite(x.relativeHazard) && x.relativeHazard > 0));
});

test('reference profile has neutral contributions and a combined relative hazard of one', () => {
  const reference = { age: 60, T: 1, N: 0, ER: 'pos', PR: 'pos', HER2: 'neg' };
  const model = new Model({
    reference,
    age_table: Array.from({ length: 76 }, (_, i) => i * .01),
    age_mean: 0,
    terms: ['T>=2', 'T>=3', 'N>=1', 'N>=2', 'N>=3', 'ER_neg', 'ER_unk', 'PR_neg', 'PR_unk', 'HER2_pos', 'HER2_unk'],
    beta: Array(11).fill(.2),
    mean: Array(11).fill(0),
    base_t: [0, 36], base_H: [0, .1],
  });
  const result = profileContributions(model, reference);
  close(result.combinedRelativeHazard, 1);
  close(result.sumLogHazard, 0);
  assert.ok(result.parts.every(x => Math.abs(x.logHazard) < 1e-12));
});


test('shipped model feature contributions reconstruct the deployed Cox linear predictor', () => {
  const json = JSON.parse(fs.readFileSync(new URL('../public/data/model.json', import.meta.url), 'utf8'));
  const model = new Model(json);
  const profile = { ...model.reference, age: 76, T: 3, N: 2, ER: 'neg', PR: 'unk', HER2: 'pos' };
  const explanation = profileContributions(model, profile);
  const expected = model.lp(profile) - model.lp(model.reference);
  close(explanation.sumLogHazard, expected);
  close(Math.log(explanation.combinedRelativeHazard), expected);
  assert.equal(explanation.parts.length, 6);
  assert.equal(new Set(explanation.parts.map(x => x.feature)).size, 6);
});


test('one-variable scenario comparisons cover six inputs and preserve all other values', () => {
  const reference = { age: 58, T: 2, N: 1, ER: 'pos', PR: 'neg', HER2: 'unk' };
  const model = new Model({
    reference,
    age_table: Array.from({ length: 76 }, (_, i) => i * .01),
    age_mean: 0,
    terms: ['T>=2', 'T>=3', 'N>=1', 'N>=2', 'N>=3', 'ER_neg', 'ER_unk', 'PR_neg', 'PR_unk', 'HER2_pos', 'HER2_unk'],
    beta: [.19, .13, .28, .17, .21, .24, .12, .11, .09, .31, .14],
    mean: Array(11).fill(0),
    base_t: [0, 36, 60, 120],
    base_H: [0, .05, .11, .3],
  });
  const rows = oneVariableComparisons(model, reference, 36, 1);
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.map(x => x.key).sort(), ['ER', 'HER2', 'N', 'PR', 'T', 'age'].sort());
  for (const row of rows) {
    const changed = Object.keys(reference).filter(key => reference[key] !== row.profile[key]);
    assert.deepEqual(changed, [row.key]);
    close(row.risk, model.risk(row.profile, 36, 1));
    close(row.difference, row.risk - row.baseline_risk);
    close(row.difference_percentage_points, row.difference * 100);
  }
});

test('age scenario remains within the declared model range', () => {
  const reference = { age: 95, T: 3, N: 3, ER: 'neg', PR: 'neg', HER2: 'pos' };
  const model = new Model({
    reference,
    age_table: Array.from({ length: 76 }, (_, i) => i * .01),
    age_mean: 0,
    terms: ['T>=2', 'T>=3', 'N>=1', 'N>=2', 'N>=3', 'ER_neg', 'ER_unk', 'PR_neg', 'PR_unk', 'HER2_pos', 'HER2_unk'],
    beta: Array(11).fill(.1),
    mean: Array(11).fill(0),
    base_t: [0, 36],
    base_H: [0, .1],
  });
  const age = oneVariableComparisons(model, reference).find(x => x.key === 'age');
  assert.equal(age.value, 85);
});
