import test from 'node:test';
import assert from 'node:assert/strict';
import { auditSurvivalSubgroups, approximateSubgroupPrecisionPlan } from '../src/lib/external-audit.js';

function synthetic(n=1200,centres=10,seed=921){
  let state=seed>>>0;
  const random=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
  const pick=values=>values[Math.floor(random()*values.length)];
  return Array.from({length:n},(_,i)=>{
    const x=-1+2*random();
    const ER=pick(['pos','pos','pos','neg']);
    const stage=pick(['I','II','III']);
    const linear=.35*(ER==='neg'?1:0)+.25*(stage==='III'?1:0)+.01*x*10;
    const risk=Math.max(.02,Math.min(.9,1/(1+Math.exp(-(-2.4+linear)))));
    const h1=.012*Math.exp(linear),h2=.006*Math.exp(-.15*x);
    const event1=-Math.log(Math.max(.001,random()))/h1;
    const event2=-Math.log(Math.max(.001,random()))/h2;
    const censor=-Math.log(Math.max(.001,random()))/0.014;
    const time=Math.min(event1,event2,censor);
    const event=event1<=event2&&event1<=censor?1:event2<event1&&event2<=censor?1:0;
    return {
      site:'Centre-'+(i%centres), ER, stage, risk_36m:risk,
      time_months:time,event,
    };
  });
}

test('subgroup audit returns a six-point KM decision curve for every estimable group',()=>{
  const report=auditSurvivalSubgroups(synthetic(),{
    riskCol:'risk_36m',timeCol:'time_months',eventCol:'event',
    groupCols:['ER','stage'],clusterCol:'site',horizon:36,
    minN:30,minEvents:10,minNonevents:10,dcaThreshold:.15,
    heldOut:true,bootstrapReplicates:60,minClusters:8,calibrationBins:5,seed:17,
  });
  const available=report.groups.filter(group=>group.status==='METRICS_AVAILABLE');
  assert.ok(available.length>=4);
  assert.ok(available.every(group=>group.decision_curve.length===6));
  assert.equal(available[0].decision_curve[0].threshold,.05);
  assert.equal(available[0].decision_curve.at(-1).threshold,.30);
  assert.ok(available.every(group=>group.decision_curve.every(point=>Number.isFinite(point.net_benefit_model))));
  assert.ok(report.decision_curve_method.includes('Kaplan-Meier'));
});

test('within-variable contrasts use largest-category references and Holm-adjusted bootstrap p-values',()=>{
  const report=auditSurvivalSubgroups(synthetic(),{
    riskCol:'risk_36m',timeCol:'time_months',eventCol:'event',
    groupCols:['ER','stage'],clusterCol:'site',horizon:36,
    minN:30,minEvents:10,minNonevents:10,dcaThreshold:.15,
    heldOut:true,bootstrapReplicates:60,minClusters:8,calibrationBins:5,seed:19,
  });
  assert.ok(report.within_attribute_contrasts.length>=2);
  for(const contrast of report.within_attribute_contrasts){
    assert.equal(contrast.reference_rule,'largest observed category within this variable');
    assert.ok(Number.isFinite(contrast.differences.brier));
    assert.ok(contrast.inference.status==='COMPLETED'||contrast.inference.status==='BOOTSTRAP_UNSTABLE');
    assert.ok(Object.hasOwn(contrast.holm_adjusted_p_values,'brier'));
    const adjusted=contrast.holm_adjusted_p_values.brier;
    if(Number.isFinite(adjusted))assert.ok(adjusted>=0&&adjusted<=1);
  }
});

test('subgroup precision planner applies worst-case binomial margins and cluster design effect',()=>{
  const report=auditSurvivalSubgroups(synthetic(),{
    riskCol:'risk_36m',timeCol:'time_months',eventCol:'event',
    groupCols:['ER'],clusterCol:'site',horizon:36,
    minN:30,minEvents:10,minNonevents:10,dcaThreshold:.15,
    heldOut:true,bootstrapReplicates:60,minClusters:8,calibrationBins:5,seed:21,
  });
  const plan=approximateSubgroupPrecisionPlan(report,{
    targetHalfWidth:.05,intraclusterCorrelation:.01,meanClusterSize:50,
  });
  assert.equal(plan.simple_random_per_class,385);
  assert.equal(plan.design_effect,1.49);
  assert.equal(plan.required_events,Math.ceil(385*1.49));
  assert.equal(plan.required_nonevents,Math.ceil(385*1.49));
  assert.ok(plan.groups.length>=2);
  assert.ok(plan.groups.every(group=>group.additional_patients===null||group.additional_patients>=0));
  assert.equal(plan.minimum_independent_centres,8);
  assert.ok(plan.groups.every(group=>group.projected_centres===null||group.projected_centres>=8));
  assert.ok(plan.interpretation.some(message=>message.includes('not a power calculation')));
});

test('subgroup precision planner validates design assumptions',()=>{
  const report={groups:[]};
  assert.throws(()=>approximateSubgroupPrecisionPlan(report,{targetHalfWidth:0}),/half-width/);
  assert.throws(()=>approximateSubgroupPrecisionPlan(report,{intraclusterCorrelation:1}),/Intracluster correlation/);
  assert.throws(()=>approximateSubgroupPrecisionPlan(report,{meanClusterSize:0}),/cluster size/);
  assert.throws(()=>approximateSubgroupPrecisionPlan(report,{minimumCentres:1}),/independent centres/);
});
