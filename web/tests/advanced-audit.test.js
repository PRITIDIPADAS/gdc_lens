import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, knownHorizonLabel, auditSurvivalSubgroups, calibrationBins, splitConformal, profileDensitySupport, compareFeatureDistributions } from '../src/lib/external-audit.js';

function rows(n=900, centres=10) {
  let seed=4;
  const rnd=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const pick=a=>a[Math.floor(rnd()*a.length)];
  return Array.from({length:n},(_,i)=>{
    const age=30+Math.floor(rnd()*55),stage=pick(['I','II','III']),ER=rnd()<.3?'neg':'pos';
    const risk=Math.max(.01,Math.min(.85,.05+.002*(age-40)+(stage==='III'?.16:stage==='II'?.07:0)+(ER==='neg'?.05:0)+(rnd()-.5)*.08));
    const eventTime=-36*Math.log(Math.max(.001,rnd()))/Math.max(.2,risk*2.2),censor=-70*Math.log(Math.max(.001,rnd()));
    const time=Math.min(eventTime,censor);
    return {site:'C'+(i%centres),age,age_band:age<50?'<50':age<65?'50-64':'65+',stage,ER,PR:ER,HER2:pick(['pos','neg','unk']),T:String(Math.floor(rnd()*3)+1),N:String(Math.floor(rnd()*3)),risk_36m:risk,time_months:time,event:eventTime<=censor?'1':'0',split:i%5===0?'calibration':'evaluation'};
  });
}

test('external audit CSV parser supports quoted commas and escaped quotes',()=>{
  assert.deepEqual(parseCsv('a,b\n"A, B","Say ""yes"""'),[{a:'A, B',b:'Say "yes"'}]);
});

test('horizon labeler excludes censoring before the outcome horizon',()=>{
  assert.equal(knownHorizonLabel({time_months:'10',event:'0'},'time_months','event',36),null);
  assert.equal(knownHorizonLabel({time_months:'40',event:'0'},'time_months','event',36),0);
  assert.equal(knownHorizonLabel({time_months:'20',event:'1'},'time_months','event',36),1);
});

test('IPCW subgroup audit reports time-dependent discrimination and calibration',()=>{
  const r=auditSurvivalSubgroups(rows(),{riskCol:'risk_36m',timeCol:'time_months',eventCol:'event',groupCol:'ER',clusterCol:'site',horizon:36,minN:30,minEvents:5,minNonevents:5,dcaThreshold:.1,bootstrapReplicates:100,minClusters:8});
  const supported=r.groups.filter(g=>g.status==='METRICS_AVAILABLE');
  assert.ok(supported.length>=2);
  assert.ok(Number.isFinite(supported[0].metrics.td_auc));
  assert.ok(Number.isFinite(supported[0].metrics.observed_expected_ratio));
  assert.ok(['COMPLETED','BOOTSTRAP_UNSTABLE'].includes(supported[0].cluster_bootstrap.status));
});

test('cluster intervals abstain with only six centres',()=>{
  const r=auditSurvivalSubgroups(rows(900,6),{riskCol:'risk_36m',timeCol:'time_months',eventCol:'event',groupCol:'ER',clusterCol:'site',horizon:36,minN:30,minEvents:5,minNonevents:5,dcaThreshold:.1,bootstrapReplicates:25,minClusters:8});
  const supported=r.groups.filter(g=>g.status==='METRICS_AVAILABLE');
  assert.ok(supported.length);
  assert.equal(supported[0].cluster_bootstrap.status,'TOO_FEW_CENTRES_FOR_INTERVAL');
  assert.deepEqual(supported[0].cluster_bootstrap.intervals_95,{});
});

test('split conformal fits only on calibration data and evaluates known horizon labels',()=>{
  const data=rows(1200,10);
  const c=splitConformal(data,{riskCol:'risk_36m',timeCol:'time_months',eventCol:'event',horizon:36});
  assert.equal(c.status,'FITTED');
  assert.ok(c.n_calibration>=50);
  assert.ok(c.empirical_coverage===null||c.empirical_coverage>=0);
  assert.ok(c.mean_prediction_set_size>=1);
});

test('mixed-kernel density estimator reports unseen categories',()=>{
  const reference=rows(120,10), result=profileDensitySupport(reference,reference.slice(0,3));
  assert.equal(result.length,3);
  assert.ok(['SUPPORTED_DENSITY','LOW_TRAINING_DENSITY'].includes(result[0].density_status));
  const query={...reference[0],ER:'category-not-in-reference'};
  assert.equal(profileDensitySupport(reference,[query])[0].density_status,'UNSEEN_CATEGORY');
});


test('intersectional subgroup audit includes single-variable and paired groups',()=>{
  const r=auditSurvivalSubgroups(rows(1800,10),{
    riskCol:'risk_36m',timeCol:'time_months',eventCol:'event',
    groupCol:'ER',group2Col:'age_band',clusterCol:'site',horizon:36,
    minN:15,minEvents:2,minNonevents:2,dcaThreshold:.1,bootstrapReplicates:50,minClusters:8,
  });
  assert.ok(r.group_columns.includes('ER'));
  assert.ok(r.group_columns.includes('age_band'));
  assert.ok(r.groups.some(g=>g.columns.length===2 && g.group.includes(' × ')));
  assert.ok(r.groups.some(g=>g.columns.length===1));
});

test('risk-bin calibration reports observed KM risk and retains every row',()=>{
  const data=rows(300,10);
  const bins=calibrationBins(data,{riskCol:'risk_36m',timeCol:'time_months',eventCol:'event',horizon:36},5);
  assert.equal(bins.length,5);
  assert.equal(bins.reduce((n,b)=>n+b.n,0),data.length);
  assert.ok(bins.every(b=>Number.isFinite(b.mean_predicted)&&Number.isFinite(b.observed_km)));
  assert.ok(bins.every(b=>Number.isFinite(b.observed_km_lo)&&Number.isFinite(b.observed_km_hi)));
  assert.ok(bins.every(b=>b.observed_km_lo<=b.observed_km&&b.observed_km<=b.observed_km_hi));
});

test('conformal export contains a traceable row-level prediction set per known-status evaluation record',()=>{
  const data=rows(1200,10);
  const c=splitConformal(data,{riskCol:'risk_36m',timeCol:'time_months',eventCol:'event',horizon:36});
  assert.equal(c.status,'FITTED');
  assert.ok(c.prediction_sets.length>0);
  assert.ok(c.prediction_sets.every(x=>x.source_row>=2 && ['both','event_by_horizon','event_free_through_horizon','empty'].includes(x.prediction_set)));
  assert.equal(c.prediction_sets.filter(x=>x.covered).length/c.prediction_sets.length,c.empirical_coverage);
});


test('feature-shift report calculates age SMD and categorical divergence', () => {
  const reference = rows(300, 10);
  const evaluation = rows(250, 10).map(x => ({ ...x, age: Number(x.age) + 8, ER: 'new-category' }));
  const result = compareFeatureDistributions(reference, evaluation);
  assert.equal(result.n_training, 300);
  assert.equal(result.n_evaluation, 250);
  const age = result.features.find(x => x.feature === 'age');
  assert.ok(Number.isFinite(age.standardized_mean_difference));
  const er = result.features.find(x => x.feature === 'ER');
  assert.ok(er.jensen_shannon_distance > 0);
  assert.ok(er.total_variation_distance > 0);
  assert.deepEqual(er.unseen_levels, ['new-category']);
  assert.ok(result.features.every(x => x.training_n === 300 && x.evaluation_n === 250));
});

test('feature-shift report validates required columns and handles a category with identical distributions', () => {
  const reference = rows(120, 10);
  const result = compareFeatureDistributions(reference, reference);
  const er = result.features.find(x => x.feature === 'ER');
  assert.equal(er.total_variation_distance, 0);
  assert.equal(er.jensen_shannon_distance, 0);
  assert.deepEqual(er.unseen_levels, []);
  assert.throws(() => compareFeatureDistributions(reference, [{ age: 50 }]), /feature column/);
});
