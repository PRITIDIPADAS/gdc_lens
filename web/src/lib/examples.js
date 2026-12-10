// Deterministic synthetic tables, so every feature can be tried with no file. No row describes a real person.
const stream = seed => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

export function researchExample(n = 900) {
  const rnd = stream(20261210);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const out = ['patient_id,site,age,T,N,ER,stage,risk_36m,time_months,event,cause,p_event_observed,lpb_10,lpb_20,lpb_30'];
  for (let i = 0; i < n; i++) {
    const age = 30 + Math.floor(rnd() * 55), er = pick(['pos', 'pos', 'pos', 'neg']), stage = pick(['I', 'II', 'III']);
    const risk = Math.min(0.9, Math.max(0.02, 0.08 + 0.002 * (age - 40) + (stage === 'III' ? 0.18 : stage === 'II' ? 0.07 : 0) + (er === 'neg' ? 0.05 : 0)));
    const eventTime = -40 * Math.log(Math.max(0.001, rnd())) / Math.max(0.2, risk * 2);
    const censor = -75 * Math.log(Math.max(0.001, rnd()));
    const event = eventTime <= censor ? 1 : 0;
    const cause = event ? pick(['breast_cancer', 'breast_cancer', 'other_cause']) : '';
    const keep = 1 - risk;
    out.push([`SYN-${i + 1}`, `Centre-${i % 10 + 1}`, age, 1 + Math.floor(rnd() * 3), Math.floor(rnd() * 4), er, stage, risk.toFixed(4),
      Math.min(eventTime, censor).toFixed(3), event, cause, (0.62 + 0.3 * rnd()).toFixed(4), (6 * keep).toFixed(2), (12 * keep).toFixed(2), (20 * keep).toFixed(2)].join(','));
  }
  return out.join('\n');
}

// Stands in for the training data of the audited model, so the distribution comparison can be seen.
export function referenceExample(n = 300) {
  const rnd = stream(46);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const out = ['age,T,N,ER,PR,HER2'];
  for (let i = 0; i < n; i++) out.push([32 + Math.floor(rnd() * 50), pick(['1', '1', '2', '2', '3']), pick(['0', '0', '1', '2']), pick(['pos', 'pos', 'neg']), pick(['pos', 'neg']), pick(['pos', 'neg', 'neg', 'unk'])].join(','));
  return out.join('\n');
}

// Variants of the built-in hospital file that show how the page reacts to common problems.
export function hospitalVariant(csv, kind) {
  const [head, ...rows] = csv.trim().split(/\r?\n/);
  const cols = head.split(',');
  const t = cols.indexOf('time_months'), e = cols.indexOf('event');
  if (kind === 'small') return [head, ...rows.slice(0, 220)].join('\n');
  if (kind === 'short') return [head, ...rows.map(line => {
    const v = line.split(',');
    if (Number(v[t]) > 30) { v[t] = '30'; v[e] = '0'; }
    return v.join(',');
  })].join('\n');
  if (kind === 'broken') return [head, ...rows.slice(0, 60)].map(line => line.split(',').filter((_, i) => i !== e).join(',')).join('\n');
  return csv;
}
