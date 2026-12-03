// The deployed Cox model, evaluated in the browser from its coefficients (mirrors gdclens/models.py).
import { stepLookup } from './stats.js';

export const AGE_MIN = 20, AGE_MAX = 95;
export const LEVEL = { pos: 0, neg: 1, unk: 2 };
const FEATURES = {
  'T>=2': p => +(p.T >= 2), 'T>=3': p => +(p.T >= 3),
  'N>=1': p => +(p.N >= 1), 'N>=2': p => +(p.N >= 2), 'N>=3': p => +(p.N >= 3),
  ER_neg: p => +(p.ER === 'neg'), ER_unk: p => +(p.ER === 'unk'),
  PR_neg: p => +(p.PR === 'neg'), PR_unk: p => +(p.PR === 'unk'),
  HER2_pos: p => +(p.HER2 === 'pos'), HER2_unk: p => +(p.HER2 === 'unk'),
};

export const rint = x => { const r = Math.round(x); return (Math.abs(x % 1) === 0.5 && r % 2 !== 0) ? r - 1 : r; };
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export class Model {
  constructor(json) {
    Object.assign(this, json);
    this.feat = this.terms.map((name, j) => ({ name, j })).filter(o => o.name in FEATURES);
  }
  ageEffect(age) {
    const a = clamp(age, AGE_MIN, AGE_MAX), i = Math.min(Math.floor(a - AGE_MIN), this.age_table.length - 2);
    return this.age_table[i] + (a - AGE_MIN - i) * (this.age_table[i + 1] - this.age_table[i]);
  }
  lp(p) {
    let s = this.ageEffect(p.age) - this.age_mean;
    for (const { name, j } of this.feat) s += (FEATURES[name](p) - this.mean[j]) * this.beta[j];
    return s;
  }
  H0(t) { return stepLookup(this.base_t, this.base_H, t); }
  risk(p, h, kappa = 1) { return 1 - Math.exp(-kappa * this.H0(h) * Math.exp(this.lp(p))); }
  curve(p, kappa = 1, tmax = 120) {
    const e = Math.exp(this.lp(p));
    return Array.from({ length: tmax + 1 }, (_, t) => ({ t, risk: 1 - Math.exp(-kappa * this.H0(t) * e) }));
  }
}

export const gridIndex = p => {
  const a = clamp(rint(p.age), AGE_MIN, AGE_MAX) - AGE_MIN;
  return ((((a * 3 + (p.T - 1)) * 4 + p.N) * 3 + LEVEL[p.ER]) * 3 + LEVEL[p.PR]) * 3 + LEVEL[p.HER2];
};
export const GRID_SIZE = (AGE_MAX - AGE_MIN + 1) * 3 * 4 * 27;

export function* gridProfiles() {
  const lv = ['pos', 'neg', 'unk'];
  for (let age = AGE_MIN; age <= AGE_MAX; age++) for (let T = 1; T <= 3; T++) for (let N = 0; N <= 3; N++)
    for (const ER of lv) for (const PR of lv) for (const HER2 of lv) yield { age, T, N, ER, PR, HER2 };
}


// Exact additive decomposition of the fitted Cox linear predictor against its reference profile.
// These are model contributions on the log-hazard scale, not causal effects.
export function profileContributions(model, profile) {
  const reference = model.reference;
  const baseline = model.lp(reference);
  const inputs = [
    ['Age', 'age'],
    ['Tumour size (pT)', 'T'],
    ['Lymph nodes (pN)', 'N'],
    ['Oestrogen receptor', 'ER'],
    ['Progesterone receptor', 'PR'],
    ['HER2', 'HER2'],
  ];
  const parts = inputs.map(([label, key]) => {
    const changed = { ...reference, [key]: profile[key] };
    const logHazard = model.lp(changed) - baseline;
    return {
      label,
      feature: key,
      logHazard,
      relativeHazard: Math.exp(logHazard),
      direction: logHazard > 1e-9 ? 'increases' : logHazard < -1e-9 ? 'decreases' : 'matches',
    };
  }).sort((a, b) => Math.abs(b.logHazard) - Math.abs(a.logHazard));
  return {
    parts,
    combinedRelativeHazard: Math.exp(model.lp(profile) - baseline),
    sumLogHazard: parts.reduce((sum, part) => sum + part.logHazard, 0),
    maxAbs: Math.max(.001, ...parts.map(part => Math.abs(part.logHazard))),
    reference: { ...reference },
  };
}


export function oneVariableComparisons(model, profile, horizon = 36, kappa = 1) {
  if (!Number.isFinite(horizon) || horizon <= 0) throw new Error('horizon must be positive.');
  if (!Number.isFinite(kappa) || kappa <= 0) throw new Error('kappa must be positive.');
  const baseRisk = model.risk(profile, horizon, kappa);
  const ageDelta = profile.age + 10 <= AGE_MAX ? 10 : -10;
  const nextT = profile.T >= 3 ? 2 : profile.T + 1;
  const nextN = profile.N >= 3 ? 2 : profile.N + 1;
  const switchReceptor = value => value === 'neg' ? 'pos' : 'neg';
  const choices = [
    { feature: 'Age', key: 'age', value: profile.age + ageDelta,
      current: profile.age + ' years', alternative: (profile.age + ageDelta) + ' years',
      label: Math.abs(ageDelta) + ' years ' + (ageDelta > 0 ? 'older' : 'younger') },
    { feature: 'Tumour size (pT)', key: 'T', value: nextT,
      current: 'pT' + profile.T, alternative: nextT === 3 ? 'pT3 / pT4' : 'pT' + nextT,
      label: 'One category ' + (nextT > profile.T ? 'higher' : 'lower') },
    { feature: 'Lymph nodes (pN)', key: 'N', value: nextN,
      current: 'pN' + profile.N, alternative: 'pN' + nextN,
      label: 'One category ' + (nextN > profile.N ? 'higher' : 'lower') },
    ...['ER','PR','HER2'].map(key => {
      const value = switchReceptor(profile[key]);
      const receptorName = key === 'ER' ? 'Oestrogen receptor' : key === 'PR' ? 'Progesterone receptor' : 'HER2';
      const title = value === 'pos' ? 'Positive' : 'Negative';
      const oldTitle = profile[key] === 'pos' ? 'Positive' : profile[key] === 'neg' ? 'Negative' : 'Unknown';
      return { feature: receptorName, key, value, current: oldTitle, alternative: title,
        label: 'Change to ' + title.toLowerCase() };
    }),
  ];
  return choices.map(choice => {
    const candidate = { ...profile, [choice.key]: choice.value };
    const risk = model.risk(candidate, horizon, kappa);
    const changedKeys = Object.keys(profile).filter(key => candidate[key] !== profile[key]);
    if (changedKeys.length !== 1 || changedKeys[0] !== choice.key) {
      throw new Error('A scenario must change exactly one model input.');
    }
    return {
      ...choice, profile: candidate, horizon_months: horizon,
      baseline_risk: baseRisk, risk, difference: risk - baseRisk,
      difference_percentage_points: (risk - baseRisk) * 100,
    };
  });
}
