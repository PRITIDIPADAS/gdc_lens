import { parseCsv } from './external-audit.js';

const TIME_ALIASES = ['time_months','os_months','followup_months','time_days','os_days','time_years','duration'];
const EVENT_ALIASES = ['event','event_observed','death','vital_status','status','outcome'];
const RISK_ALIASES = ['risk_36m','risk','predicted_risk','predicted_probability','probability'];

const token = value => String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
const findColumn = (headers, aliases) => {
  const matches = headers.filter(h => aliases.map(token).includes(token(h)));
  return matches.length === 1 ? matches[0] : null;
};
const finite = value => value !== '' && value != null && Number.isFinite(Number(value));
const parseEvent = value => {
  const v = String(value ?? '').trim().toLowerCase();
  if (['1','1.0','dead','death','died','event','yes','true'].includes(v)) return 1;
  if (['0','0.0','alive','censored','no','false'].includes(v)) return 0;
  return null;
};
const quantile = (values, p) => {
  const x = values.filter(Number.isFinite).slice().sort((a,b)=>a-b);
  if (!x.length) return null;
  const at = (x.length-1)*p, lo=Math.floor(at), hi=Math.ceil(at);
  return x[lo] + (x[hi]-x[lo])*(at-lo);
};
const mean = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
const csvCell = value => '"' + String(value ?? '').replaceAll('"','""') + '"';
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function preflightResearchRows(rows, options = {}) {
  const headers = Object.keys(rows[0] || {});
  const errors = [], warnings = [], ambiguous = {};
  const resolve = (name, explicit, aliases) => {
    if (explicit) return headers.includes(explicit) ? explicit : null;
    const matches=headers.filter(h=>aliases.map(token).includes(token(h)));
    if(matches.length>1) ambiguous[name]=matches;
    return matches.length===1?matches[0]:null;
  };
  const mapping = {
    time: resolve('time',options.timeCol,TIME_ALIASES),
    event: resolve('event',options.eventCol,EVENT_ALIASES),
    risk: resolve('risk',options.riskCol,RISK_ALIASES),
    site: resolve('site',options.siteCol,['site','centre','center','hospital','institution','cluster']),
    patient_id: resolve('patient_id',null,['patient_id','pid','submitter_id','case_id','record_id','id']),
    cause: resolve('cause',null,['cause','cause_of_death','event_cause','event_type','failure_type']),
    propensity: resolve('propensity',options.propensityCol,['p_event_observed','event_propensity','prob_event_observed','propensity_observed','event_observed_probability','observation_propensity']),
  };
  if (!rows.length) errors.push('The CSV has no data rows.');
  for(const [name,matches] of Object.entries(ambiguous)){
    const message='More than one possible '+name+' column was found: '+matches.join(', ')+'. Select the correct column explicitly.';
    if(['time','event'].includes(name))errors.push(message);else warnings.push(message);
  }
  for (const required of ['time','event']) if (!mapping[required]&&!ambiguous[required]) errors.push('Could not identify the ' + required + ' column. Select it explicitly.');
  for(const [name,explicit] of [['time',options.timeCol],['event',options.eventCol],['risk',options.riskCol],['site',options.siteCol],['propensity',options.propensityCol]]){
    if(explicit&&!headers.includes(explicit))errors.push('Mapped '+name+' column '+explicit+' was not found.');
  }
  if (mapping.risk && rows.some(r => r[mapping.risk] !== '' && !finite(r[mapping.risk]))) errors.push('Some prediction values are not numeric.');
  if (mapping.propensity && rows.some(r => r[mapping.propensity] !== '' && !finite(r[mapping.propensity]))) errors.push('Some event-observation propensities are not numeric.');
  if (errors.length) return {status:'BLOCKED',errors,warnings,mapping,summary:{rows:rows.length},data_dictionary:[]};

  const unit = options.timeUnit || (/_days?$|days$/i.test(mapping.time) ? 'days' : /_years?$|years$/i.test(mapping.time) ? 'years' : /_months?$|months$/i.test(mapping.time) ? 'months' : 'unknown');
  if (unit === 'unknown') errors.push('Follow-up unit is ambiguous. Choose months, days or years.');
  const horizon = Number(options.horizon ?? 36);
  if (!(horizon > 0 && Number.isFinite(horizon))) errors.push('Choose a positive follow-up horizon.');
  const records = [];
  let missingTime=0, invalidEvent=0, invalidRisk=0, outOfRangeRisk=0, invalidPropensity=0, outOfRangePropensity=0;
  const seen = new Set(); let duplicates=0;
  for (let i=0;i<rows.length;i++) {
    const row=rows[i], rawTime=Number(row[mapping.time]), event=parseEvent(row[mapping.event]);
    if (!finite(row[mapping.time])) missingTime++;
    if (event == null) invalidEvent++;
    let timeMonths = Number.isFinite(rawTime) ? rawTime : NaN;
    if (unit==='days') timeMonths /= 30.4375;
    if (unit==='years') timeMonths *= 12;
    if (Number.isFinite(timeMonths) && timeMonths < 0) errors.push('Follow-up cannot be negative (CSV row ' + (i+2) + ').');
    let risk = mapping.risk && finite(row[mapping.risk]) ? Number(row[mapping.risk]) : null;
    if (mapping.risk && risk == null) invalidRisk++;
    if (risk != null && (risk < 0 || risk > 1)) outOfRangeRisk++;
    const propensity = mapping.propensity && finite(row[mapping.propensity]) ? Number(row[mapping.propensity]) : null;
    if (mapping.propensity && propensity == null) invalidPropensity++;
    if (propensity != null && (propensity <= 0 || propensity > 1)) outOfRangePropensity++;
    const key=JSON.stringify(row);
    if (seen.has(key)) duplicates++;
    seen.add(key);
    records.push({...row,__time:timeMonths,__event:event,__risk:risk,__propensity:propensity,__source_row:i+2});
  }
  if (missingTime) errors.push(missingTime + ' rows have missing or nonnumeric follow-up.');
  if (invalidEvent) errors.push(invalidEvent + ' rows have unrecognized event status. Use 0/1 or Alive/Dead.');
  if (outOfRangeRisk) errors.push(outOfRangeRisk + ' predicted risks lie outside [0,1].');
  if (invalidPropensity) warnings.push(invalidPropensity + ' event-observation propensities are missing or nonnumeric.');
  if (outOfRangePropensity) errors.push(outOfRangePropensity + ' event-observation propensities lie outside (0,1].');
  if (invalidRisk) warnings.push(invalidRisk + ' predictions are missing or nonnumeric.');
  if (duplicates) warnings.push(duplicates + ' exact duplicate rows were detected.');
  const valid=records.filter(r=>Number.isFinite(r.__time)&&r.__event!=null);
  const known=valid.filter(r=>(r.__event===1&&r.__time<=horizon)||r.__time>horizon);
  const events=valid.filter(r=>r.__event===1&&r.__time<=horizon);
  const early=valid.filter(r=>r.__event===0&&r.__time<=horizon);
  const sites=mapping.site ? new Set(valid.map(r=>r[mapping.site]).filter(Boolean)).size : null;
  const dictionary=Object.entries(mapping).filter(([,col])=>col).map(([field,col])=>({
    field,column:col,missing:rows.filter(r=>r[col]==null||r[col]==='').length,
  }));
  return {
    status:errors.length?'BLOCKED':warnings.length?'REVIEW':'READY',
    errors,warnings,mapping,time_unit:unit,horizon_months:horizon,
    records, // caller-only working data; never place this member in exported reports
    data_dictionary:dictionary,
    summary:{
      rows:rows.length,usable_time_event_rows:valid.length,
      events_by_horizon:events.length,known_horizon_status:known.length,
      early_censored:early.length,known_horizon_fraction:valid.length?known.length/valid.length:null,
      median_followup_months:quantile(valid.map(r=>r.__time),.5),
      centres:sites,exact_duplicate_rows:duplicates,
    },
  };
}

function reverseKm(time,event) {
  // Sort once, then accumulate the reverse-KM censoring curve in O(n log n).
  // Binary-search queries avoid scanning every distinct time for every record.
  const order=Array.from({length:time.length},(_,i)=>i).sort((a,b)=>time[a]-time[b]);
  const curve=[];
  let atRisk=time.length,survival=1,index=0;
  while(index<order.length){
    const t=time[order[index]];
    let end=index,censored=0;
    while(end<order.length&&time[order[end]]===t){
      if(event[order[end]]===0)censored++;
      end++;
    }
    if(atRisk>0&&censored>0)survival*=1-censored/atRisk;
    curve.push({time:t,survival});
    atRisk-=end-index;
    index=end;
  }
  const lowerBound=t=>{
    let lo=0,hi=curve.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(curve[mid].time<t)lo=mid+1;else hi=mid;}
    return lo;
  };
  const upperBound=t=>{
    let lo=0,hi=curve.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(curve[mid].time<=t)lo=mid+1;else hi=mid;}
    return lo;
  };
  const before=i=>i>0?curve[i-1].survival:1;
  return {
    left(t){return before(lowerBound(t));},
    at(t){return before(upperBound(t));},
  };
}
function weightedCalibrationFit(risk,event,weights,time,horizon) {
  const indices=weights.map((w,i)=>w>0?i:-1).filter(i=>i>=0);
  if(indices.length<4)return {status:'NOT_ESTIMABLE_SUPPORT',intercept:null,slope:null};
  const y=indices.map(i=>event[i]===1&&time[i]<=horizon?1:0);
  if(new Set(y).size<2)return {status:'NOT_ESTIMABLE_ONE_OUTCOME_CLASS',intercept:null,slope:null};
  const z=indices.map(i=>Math.log(Math.max(1e-6,Math.min(1-1e-6,risk[i]))/(1-Math.max(1e-6,Math.min(1-1e-6,risk[i])))));
  if(Math.max(...z)-Math.min(...z)<1e-10)return {status:'NOT_ESTIMABLE_NO_RISK_VARIATION',intercept:null,slope:null};
  const w=indices.map(i=>weights[i]);
  let beta0=0,beta1=1;
  for(let iteration=1;iteration<=100;iteration++){
    let g0=0,g1=0,h00=0,h01=0,h11=0;
    for(let j=0;j<indices.length;j++){
      const eta=Math.max(-40,Math.min(40,beta0+beta1*z[j]));
      const mu=1/(1+Math.exp(-eta)),v=w[j]*mu*(1-mu),res=w[j]*(y[j]-mu);
      g0+=res;g1+=res*z[j];h00+=v;h01+=v*z[j];h11+=v*z[j]*z[j];
    }
    const det=h00*h11-h01*h01;
    if(!(det>1e-12))return {status:'NOT_ESTIMABLE_SINGULAR',intercept:null,slope:null};
    const d0=(g0*h11-g1*h01)/det,d1=(g1*h00-g0*h01)/det;
    beta0+=d0;beta1+=d1;
    if(!Number.isFinite(beta0)||!Number.isFinite(beta1)||Math.max(Math.abs(beta0),Math.abs(beta1))>50)return {status:'NOT_ESTIMABLE_UNSTABLE',intercept:null,slope:null};
    if(Math.max(Math.abs(d0),Math.abs(d1))<1e-7)return {status:'ESTIMATED',intercept:beta0,slope:beta1,iterations:iteration};
  }
  return {status:'NOT_ESTIMABLE_NO_CONVERGENCE',intercept:null,slope:null,iterations:100};
}

export function ipcwThresholdAudit(rows,{riskCol,timeCol,eventCol,groupCols=[],clusterCol=null,horizon=36,threshold=.1,bootstrapReplicates=100,seed=20261210}) {
  if(!rows.length) throw new Error('Load a non-empty CSV first.');
  if(!Number.isInteger(bootstrapReplicates)||bootstrapReplicates<0)throw new Error('Bootstrap replicates must be a non-negative whole number.');
  const required=[riskCol,timeCol,eventCol,...groupCols,...(clusterCol?[clusterCol]:[])].filter(Boolean);
  for(const c of required) if(!(c in rows[0])) throw new Error('Column not found: '+c);
  if(!(threshold>0&&threshold<1&&horizon>0)) throw new Error('Threshold must be between 0 and 1 and horizon positive.');
  const dimensions=groupCols.length?groupCols.map(c=>[c]):[];
  for(let i=0;i<groupCols.length;i++)for(let j=i+1;j<groupCols.length;j++)dimensions.push([groupCols[i],groupCols[j]]);
  if(groupCols.length>2) dimensions.push(groupCols.slice());
  if(!dimensions.length) dimensions.push([]);
  const seedRand=(()=>{let a=seed>>>0;return()=>{a=(a+0x6D2B79F5)|0;let t=Math.imul(a^(a>>>15),1|a);t^=t+Math.imul(t^(t>>>7),61|t);return((t^(t>>>14))>>>0)/4294967296;};})();
  const calculate = sample => {
    const time=sample.map(r=>Number(r[timeCol])),event=sample.map(r=>parseEvent(r[eventCol])),risk=sample.map(r=>Number(r[riskCol]));
    if(time.some(x=>!Number.isFinite(x)||x<0)||event.some(x=>x==null)||risk.some(x=>!Number.isFinite(x)||x<0||x>1)) throw new Error('Rows must have valid follow-up, binary event status and risk probabilities.');
    const G=reverseKm(time,event), weights=time.map((t,i)=>event[i]===1&&t<=horizon?1/Math.max(G.left(t),1e-8):t>horizon?1/Math.max(G.at(horizon),1e-8):0);
    const y=time.map((t,i)=>event[i]===1&&t<=horizon?1:0), pred=risk.map(x=>x>=threshold?1:0);
    let TP=0,FP=0,TN=0,FN=0;
    for(let i=0;i<sample.length;i++){TP+=weights[i]*Number(y[i]===1&&pred[i]===1);FP+=weights[i]*Number(y[i]===0&&pred[i]===1);TN+=weights[i]*Number(y[i]===0&&pred[i]===0);FN+=weights[i]*Number(y[i]===1&&pred[i]===0);}
    const div=(a,b)=>b>0?a/b:null, odds=threshold/(1-threshold);
    const total=sample.length, w2=weights.reduce((a,b)=>a+b*b,0), ws=weights.reduce((a,b)=>a+b,0);
    const calibration=weightedCalibrationFit(risk,event,weights,time,horizon);
    return {
      sensitivity:div(TP,TP+FN),specificity:div(TN,TN+FP),ppv:div(TP,TP+FP),npv:div(TN,TN+FN),
      net_benefit:(TP-FP*odds)/total,weighted_tp:TP,weighted_fp:FP,weighted_tn:TN,weighted_fn:FN,
      known_horizon:weights.filter(x=>x>0).length,early_censored:weights.filter(x=>x===0).length,
      events_by_horizon:y.reduce((a,b)=>a+b,0),nonevents_by_horizon:time.filter(t=>t>horizon).length,
      censoring_survival_at_horizon:G.at(horizon),weight_effective_sample_size:w2?ws*ws/w2:0,
      calibration,
    };
  };
  const result=[];
  for(const dims of dimensions) {
    const buckets=new Map();
    for(const row of rows){const key=dims.length?dims.map(d=>String(row[d]??'Missing')).join(' × '):'Overall';if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(row);}
    for(const [label,group] of buckets) {
      let point;try{point=calculate(group);}catch(err){result.push({group:label,status:'NOT_ESTIMABLE',reason:err.message});continue;}
      const uniqueClusters=clusterCol? [...new Set(group.map(r=>String(r[clusterCol]??'')))]:group.map((_,i)=>String(i));
      const byCluster=new Map(uniqueClusters.map(c=>[c,clusterCol?group.filter(r=>String(r[clusterCol]??'')===c):group.filter((_,i)=>String(i)===c)]));
      const sampled={sensitivity:[],specificity:[],ppv:[],npv:[],net_benefit:[],calibration_intercept:[],calibration_slope:[]};
      if(uniqueClusters.length>1) for(let b=0;b<bootstrapReplicates;b++) {
        const draw=[];for(let i=0;i<uniqueClusters.length;i++){const k=uniqueClusters[Math.floor(seedRand()*uniqueClusters.length)];draw.push(...byCluster.get(k));}
        try{const x=calculate(draw);for(const k of ['sensitivity','specificity','ppv','npv','net_benefit'])if(Number.isFinite(x[k]))sampled[k].push(x[k]);if(x.calibration.status==='ESTIMATED'){sampled.calibration_intercept.push(x.calibration.intercept);sampled.calibration_slope.push(x.calibration.slope);}}catch{}
      }
      const intervals={};
      for(const [key,values] of Object.entries(sampled))if(values.length>=Math.max(30,Math.floor(bootstrapReplicates*.7)))intervals[key]={lower:quantile(values,.025),upper:quantile(values,.975),valid_replicates:values.length};
      const warnings=[];
      if(point.early_censored)warnings.push('EARLY_CENSORING_IPCW');
      if(!clusterCol)warnings.push('NO_CENTRE_COLUMN_BOOTSTRAP_RESAMPLES_INDIVIDUALS');
      if(bootstrapReplicates===0)warnings.push('NO_BOOTSTRAP_INTERVALS_REQUESTED');
      else if(bootstrapReplicates<30)warnings.push('FEWER_THAN_THIRTY_BOOTSTRAP_REPLICATES_INTERVALS_NOT_REPORTED');
      if(point.calibration.status!=='ESTIMATED')warnings.push(point.calibration.status);
      if(group.length<30)warnings.push('SMALL_SUBGROUP_N_BELOW_30');
      if(point.events_by_horizon<10)warnings.push('FEWER_THAN_TEN_EVENTS');
      if(point.nonevents_by_horizon<10)warnings.push('FEWER_THAN_TEN_KNOWN_NONEVENTS');
      if(clusterCol&&uniqueClusters.length<8)warnings.push('FEWER_THAN_EIGHT_CLUSTERS_INTERVALS_EXPLORATORY');
      if(point.censoring_survival_at_horizon<.1)warnings.push('HEAVY_CENSORING_AT_HORIZON');
      result.push({group:label,n:group.length,clusters:clusterCol?uniqueClusters.length:null,resampling_unit:clusterCol?'whole centres':'individual rows',status:'ESTIMATED',metrics:{sensitivity:point.sensitivity,specificity:point.specificity,ppv:point.ppv,npv:point.npv,net_benefit:point.net_benefit},calibration:point.calibration,support:point,intervals_95:intervals,warnings});
    }
  }
  return {method:'IPCW subgroup threshold audit',horizon_months:horizon,threshold,group_columns:groupCols,groups:result,interpretation:['IPCW uses only observed event-before-horizon and known event-free beyond-horizon records.','Sensitivity, specificity, PPV, NPV and net benefit represent distinct trade-offs.','Cluster intervals are exploratory when fewer than eight clusters are available.','No single universal fairness score is produced.']};
}

export function aalenJohansenBrowser(rows,{timeCol,eventCol,causeCol,horizons=[12,36,60]}) {
  const time=rows.map(r=>Number(r[timeCol]));
  const raw=rows.map(r=>String(r[causeCol]??'').trim());
  if(time.some(x=>!Number.isFinite(x)||x<0)||raw.some(x=>!x))throw new Error('Competing-risk time and cause fields must be complete and valid.');
  const censor=raw.map(x=>['0','0.0','censored','alive','none'].includes(x.toLowerCase()));
  const causes=[...new Set(raw.filter((_,i)=>!censor[i]))].sort();
  if(!causes.length)throw new Error('No event causes were found.');
  let survival=1;const cif=Object.fromEntries(causes.map(c=>[c,0]));const timeline=[];
  for(const t of [...new Set(time.filter((_,i)=>!censor[i]))].sort((a,b)=>a-b)){
    const risk=time.filter(x=>x>=t).length,at=time.map((x,i)=>x===t?i:-1).filter(i=>i>=0);
    const d=Object.fromEntries(causes.map(c=>[c,at.filter(i=>raw[i]===c).length]));
    const total=Object.values(d).reduce((a,b)=>a+b,0),before=survival;
    for(const c of causes)cif[c]+=before*d[c]/risk;
    survival*=1-total/risk;
    timeline.push({time:t,at_risk:risk,events_by_cause:d,event_free_survival:survival,cumulative_incidence:{...cif}});
  }
  const at=h=>{let r={...Object.fromEntries(causes.map(c=>[c,0]))};for(const x of timeline){if(x.time>h)break;r={...x.cumulative_incidence};}return r;};
  return {method:'Aalen-Johansen cumulative incidence',n:rows.length,causes,censored:censor.filter(Boolean).length,events:censor.filter(x=>!x).length,timeline,cumulative_incidence_at_horizons:Object.fromEntries(horizons.map(h=>[String(Number(h)),at(h)])),assumptions:['Mutually exclusive first-event causes.','Independent right censoring for the target population.','Competing events remain events; they are not treated as non-informative censoring.']};
}

function solveCoxSystem(matrix, vector) {
  const n = vector.length;
  const augmented = matrix.map((row,i)=>[...row,vector[i]]);
  for(let col=0;col<n;col++){
    let pivot=col;
    for(let row=col+1;row<n;row++)if(Math.abs(augmented[row][col])>Math.abs(augmented[pivot][col]))pivot=row;
    if(Math.abs(augmented[pivot][col])<1e-12)return null;
    [augmented[col],augmented[pivot]]=[augmented[pivot],augmented[col]];
    const divisor=augmented[col][col];
    for(let j=col;j<=n;j++)augmented[col][j]/=divisor;
    for(let row=0;row<n;row++){
      if(row===col)continue;
      const factor=augmented[row][col];
      for(let j=col;j<=n;j++)augmented[row][j]-=factor*augmented[col][j];
    }
  }
  return augmented.map(row=>row[n]);
}

function coxScoreInformation(beta, x, time, event, l2=1e-8) {
  const n=x.length,p=beta.length;
  const eta=x.map(row=>row.reduce((sum,value,j)=>sum+value*beta[j],0));
  const shift=Math.max(...eta);
  const weights=eta.map(value=>Math.exp(value-shift));
  const order=Array.from({length:n},(_,i)=>i).sort((a,b)=>time[a]-time[b]||a-b);
  const sortedTime=order.map(i=>time[i]),sortedEvent=order.map(i=>event[i]);
  const sortedX=order.map(i=>x[i]),sortedEta=order.map(i=>eta[i]),sortedWeights=order.map(i=>weights[i]);
  const first=new Array(n);let firstIndex=0;
  for(let i=0;i<n;i++){if(i===0||sortedTime[i]!==sortedTime[i-1])firstIndex=i;first[i]=firstIndex;}
  const s0=new Array(n).fill(0);
  const s1=Array.from({length:n},()=>new Array(p).fill(0));
  const s2=Array.from({length:n},()=>Array.from({length:p},()=>new Array(p).fill(0)));
  let acc0=0,acc1=new Array(p).fill(0),acc2=Array.from({length:p},()=>new Array(p).fill(0));
  for(let i=n-1;i>=0;i--){
    acc0+=sortedWeights[i];
    for(let a=0;a<p;a++){
      acc1[a]+=sortedWeights[i]*sortedX[i][a];
      for(let b=0;b<p;b++)acc2[a][b]+=sortedWeights[i]*sortedX[i][a]*sortedX[i][b];
    }
    s0[i]=acc0;s1[i]=acc1.slice();s2[i]=acc2.map(row=>row.slice());
  }
  let logLikelihood=0;
  const gradient=new Array(p).fill(0);
  const information=Array.from({length:p},()=>new Array(p).fill(0));
  for(let i=0;i<n;i++){
    if(sortedEvent[i]!==1)continue;
    const at=first[i],denominator=s0[at];
    if(!(denominator>0))throw new Error('The cause-specific Cox risk set is empty at an event time.');
    const mean=s1[at].map(value=>value/denominator);
    logLikelihood+=sortedEta[i]-shift-Math.log(denominator);
    for(let a=0;a<p;a++){
      gradient[a]+=sortedX[i][a]-mean[a];
      for(let b=0;b<p;b++)information[a][b]+=s2[at][a][b]/denominator-mean[a]*mean[b];
    }
  }
  const penalisedLogLikelihood=logLikelihood-.5*l2*beta.reduce((sum,value)=>sum+value*value,0);
  return {logLikelihood,gradient,information,penalisedLogLikelihood};
}

function fitCauseSpecificCoxCore(x,time,event) {
  const n=x.length,p=x[0]?.length||0,l2=1e-8;
  let beta=new Array(p).fill(0);
  let current=coxScoreInformation(beta,x,time,event,l2);
  let iterations=0,converged=false;
  for(let iteration=0;iteration<60;iteration++){
    const gradient=current.gradient.map((value,j)=>value-l2*beta[j]);
    const hessian=current.information.map((row,i)=>row.map((value,j)=>value+(i===j?l2:0)));
    const step=solveCoxSystem(hessian,gradient);
    if(!step)throw new Error('Cause-specific Cox information matrix is singular. Remove redundant covariates or use fewer predictors.');
    let scale=1,nextBeta,nextState;
    while(true){
      nextBeta=beta.map((value,j)=>value+scale*step[j]);
      nextState=coxScoreInformation(nextBeta,x,time,event,l2);
      if(nextState.penalisedLogLikelihood>=current.penalisedLogLikelihood-1e-12||scale<1e-6)break;
      scale*=.5;
    }
    const done=Math.abs(nextState.penalisedLogLikelihood-current.penalisedLogLikelihood)<1e-9*(1+Math.abs(current.penalisedLogLikelihood));
    beta=nextBeta;current=nextState;iterations=iteration+1;
    if(done){converged=true;break;}
  }
  const hessian=current.information.map((row,i)=>row.map((value,j)=>value+(i===j?l2:0)));
  const inverseColumns=[];
  for(let column=0;column<p;column++){
    const unit=new Array(p).fill(0);unit[column]=1;
    inverseColumns.push(solveCoxSystem(hessian,unit));
  }
  const standardErrors=inverseColumns.every(Boolean)
    ? beta.map((_,j)=>Math.sqrt(Math.max(0,inverseColumns[j][j])))
    : new Array(p).fill(null);
  return {beta,standardErrors,logLikelihood:current.logLikelihood,iterations,converged};
}

export function causeSpecificCoxBrowser(rows,{timeCol,eventCol,causeCol,covariateCols}={}) {
  if(!Array.isArray(rows)||!rows.length)throw new Error('Load a non-empty patient-level CSV first.');
  const columns=[...new Set((covariateCols||[]).map(value=>String(value).trim()).filter(Boolean))];
  if(!columns.length)throw new Error('Choose at least one numeric or one-hot encoded covariate.');
  for(const column of [timeCol,eventCol,causeCol,...columns])if(!column||!(column in rows[0]))throw new Error('Required cause-specific Cox column not found: '+column);
  const time=rows.map(row=>Number(row[timeCol]));
  if(time.some(value=>!Number.isFinite(value)||value<0))throw new Error('Cause-specific Cox follow-up times must be finite, non-negative and in months.');
  const causes=[],status=[];
  for(const row of rows){
    const event=parseEvent(row[eventCol]);
    if(event==null)throw new Error('Event status must be coded 0/1 or an accepted Alive/Dead label.');
    if(event===0){status.push('0');continue;}
    const cause=String(row[causeCol]??'').trim();
    if(!cause||['0','0.0','alive','living','censored','none',''].includes(cause.toLowerCase()))throw new Error('Every event row must have a non-empty event-cause label; censoring tokens are not causes.');
    status.push(cause);if(!causes.includes(cause))causes.push(cause);
  }
  causes.sort((a,b)=>a.localeCompare(b));
  if(!causes.length)throw new Error('No event causes were available for cause-specific Cox fitting.');
  const rawX=rows.map((row,index)=>columns.map(column=>{
    const value=row[column];
    if(value==null||String(value).trim()===''||!Number.isFinite(Number(value)))throw new Error('Covariate '+column+' must be numeric and complete (row '+(index+2)+'). Use one-hot columns for categorical variables.');
    return Number(value);
  }));
  const means=columns.map((_,j)=>rawX.reduce((sum,row)=>sum+row[j],0)/rawX.length);
  const active=columns.map((_,j)=>j).filter(j=>{
    const variance=rawX.reduce((sum,row)=>sum+(row[j]-means[j])**2,0)/rawX.length;
    return variance>1e-12;
  });
  if(!active.length)throw new Error('The selected covariates have no variation.');
  const x=rawX.map(row=>active.map(j=>row[j]-means[j]));
  const results=causes.map(cause=>{
    const event=status.map(value=>value===cause?1:0);
    const causeEvents=event.reduce((sum,value)=>sum+value,0);
    const competing=status.filter(value=>value!=='0'&&value!==cause).length;
    if(causeEvents<2)return {cause,status:'NOT_ESTIMABLE_FEWER_THAN_TWO_CAUSE_EVENTS',n:rows.length,cause_events:causeEvents,competing_events_censored:competing,coefficients:[]};
    const fitted=fitCauseSpecificCoxCore(x,time,event);
    const coefficients=columns.map((feature,index)=>{
      const activeIndex=active.indexOf(index);
      if(activeIndex<0)return {feature,status:'NO_VARIATION',log_hazard_ratio:0,hazard_ratio:1,standard_error:null,hr_95_lower:null,hr_95_upper:null};
      const beta=fitted.beta[activeIndex],se=fitted.standardErrors[activeIndex];
      return {
        feature,status:'ESTIMATED',log_hazard_ratio:beta,hazard_ratio:Math.exp(beta),
        standard_error:Number.isFinite(se)?se:null,
        hr_95_lower:Number.isFinite(se)?Math.exp(beta-1.96*se):null,
        hr_95_upper:Number.isFinite(se)?Math.exp(beta+1.96*se):null,
      };
    });
    return {
      cause,status:fitted.converged?'FITTED':'FITTED_ITERATION_LIMIT',n:rows.length,
      cause_events:causeEvents,competing_events_censored:competing,coefficients,
      log_likelihood:fitted.logLikelihood,iterations:fitted.iterations,
    };
  });
  return {
    method:'Cause-specific Cox proportional hazards (Breslow ties)',
    time_unit:'months',covariate_columns:columns,reference_coding:'Covariates are centred at their cohort means; hazard ratios compare a one-unit increase in each supplied covariate.',
    results,
    interpretation:[
      'For each cause, events from other causes are censored at their event time. This estimates the cause-specific hazard among people still event-free.',
      'Cause-specific hazard ratios are not cumulative-incidence ratios and do not replace Aalen-Johansen cumulative incidence.',
      'This is not a Fine-Gray subdistribution-hazard model.',
      'Categorical variables must be encoded as numeric indicators before fitting. Missing covariates are not imputed.',
      'Interpretation assumes proportional hazards and conditionally independent censoring for the cause-specific model.',
    ],
  };
}

export function focusedConformalBrowser(rows,{timeCol,eventCol,propensityCol,candidateColumns,alpha=.1}) {
  const time=rows.map(r=>Number(r[timeCol])),event=rows.map(r=>parseEvent(r[eventCol])),p=rows.map(r=>Number(r[propensityCol]));
  if(time.some(x=>!Number.isFinite(x)||x<0)||event.some(x=>x==null))throw new Error('Conformal calibration requires valid observed time and censoring indicator.');
  if(p.some(x=>!Number.isFinite(x)||x<=0||x>1))throw new Error('Observation propensities must be in (0,1].');
  const ordered=candidateColumns.map(c=>({name:c,tau:Number(String(c).match(/(\d+(?:\.\d+)?)/)?.[1]??NaN),bound:rows.map(r=>Number(r[c]))})).sort((a,b)=>a.tau-b.tau);
  if(ordered.length===0||ordered.some(x=>!Number.isFinite(x.tau)||x.bound.some(v=>!Number.isFinite(v))))throw new Error('Provide candidate lower-bound columns named with an increasing tau value.');
  for(let j=1;j<ordered.length;j++)for(let i=0;i<rows.length;i++)if(ordered[j].bound[i]<ordered[j-1].bound[i])throw new Error('Candidate lower bounds must be non-decreasing across tau.');
  const observed=event.map((x,i)=>x===1?i:-1).filter(i=>i>=0);
  if(!observed.length)return {status:'NOT_ESTIMABLE_NO_OBSERVED_EVENTS',selected_tau:null,candidates:[]};
  const weights=observed.map(i=>1/p[i]),den=weights.reduce((a,b)=>a+b,0);
  const candidates=ordered.map(c=>{
    const miss=observed.reduce((s,i,j)=>s+weights[j]*Number(time[i]<c.bound[i]),0)/den;
    return {column:c.name,tau:c.tau,weighted_miscoverage:miss,weighted_coverage_estimate:1-miss,selected:false};
  });
  let max=0,selected=-1;
  for(let i=0;i<candidates.length;i++){max=Math.max(max,candidates[i].weighted_miscoverage);if(max<=alpha)selected=i;}
  if(selected>=0)candidates[selected].selected=true;
  const w2=weights.reduce((s,w)=>s+w*w,0);
  return {status:selected>=0?'CALIBRATED':'NO_CANDIDATE_MEETS_TARGET',method:'focused_calibration_general_right_censoring',alpha,nominal_marginal_coverage:1-alpha,selected_tau:selected>=0?candidates[selected].tau:null,selected_column:selected>=0?candidates[selected].column:null,candidates,n_calibration:rows.length,n_observed_events:observed.length,n_censored:rows.length-observed.length,weight_effective_sample_size:den*den/w2,max_inverse_weight:Math.max(...weights),validity_interpretation:"This implements the focused-calibration empirical selector from Davidov et al. The weighted empirical miscoverage is not itself an independently computed finite-sample confidence certificate. The paper\'s theoretical guarantee requires its full assumptions and procedure, including conditionally independent censoring, positivity and proper separation of model fitting and calibration. This is not subgroup-conditional coverage.",assumptions:['Observation propensities are estimated out-of-sample or by cross-fitting.','Candidate lower-bound functions were trained without calibration outcomes.','Censoring is conditionally independent of event time given covariates.','Positivity holds for every profile.']};
}

export function deterministicTransportStress({n=1000,replicates=50,horizon=36,seed=20261210}={}) {
  if(!Number.isInteger(n)||n<1||!Number.isInteger(replicates)||replicates<1||!Number.isInteger(seed)||seed<0||!Number.isFinite(horizon)||horizon<=0) {
    throw new Error('N and replicates must be positive integers, seed must be non-negative and horizon must be positive.');
  }
  const scenarios=[
    {name:'baseline',censorScale:85,baseShift:1,caseShift:0,centreSd:0,informative:false,missing:false},
    {name:'high censoring',censorScale:24,baseShift:1,caseShift:0,centreSd:0,informative:false,missing:false},
    {name:'very high censoring',censorScale:10,baseShift:1,caseShift:0,centreSd:0,informative:false,missing:false},
    {name:'baseline hazard shift',censorScale:85,baseShift:1.8,caseShift:0,centreSd:0,informative:false,missing:false},
    {name:'case mix shift',censorScale:85,baseShift:1,caseShift:.8,centreSd:0,informative:false,missing:false},
    {name:'centre heterogeneity',censorScale:85,baseShift:1,caseShift:0,centreSd:.25,informative:false,missing:false},
    {name:'informative censoring',censorScale:85,baseShift:1,caseShift:0,centreSd:0,informative:true,missing:false},
    {name:'missingness shift',censorScale:85,baseShift:1,caseShift:0,centreSd:0,informative:false,missing:true},
  ];
  let state=seed>>>0;
  const rnd=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return Math.max(1e-12,state/4294967296);};
  const exp=rate=>-Math.log(rnd())/rate;
  const normal=()=>Math.sqrt(-2*Math.log(rnd()))*Math.cos(2*Math.PI*rnd());
  const meanOf=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
  const quantile=(a,p)=>{const x=a.filter(Number.isFinite).slice().sort((u,v)=>u-v);if(!x.length)return null;const z=(x.length-1)*p,l=Math.floor(z),h=Math.ceil(z);return x[l]+(x[h]-x[l])*(z-l);};
  const summarize=metrics=>{
    const keys=Object.keys(metrics[0]||{});
    return Object.fromEntries(keys.map(k=>{
      const values=metrics.map(m=>m[k]).filter(Number.isFinite);
      return [k,{mean:meanOf(values),median:quantile(values,.5),p05:quantile(values,.05),p95:quantile(values,.95),valid_replicates:values.length}];
    }));
  };
  const results=scenarios.map(scenario=>{
    const perReplicate=[];
    for(let b=0;b<replicates;b++){
      const centreEffects=Array.from({length:12},()=>normal()*scenario.centreSd);
      const row=[];
      for(let i=0;i<n;i++){
        const x=normal()+scenario.caseShift,site=i%12;
        const trueHazard=.012*scenario.baseShift*Math.exp(.65*x+centreEffects[site]);
        const eventTime=exp(trueHazard);
        const censorRate=(1/scenario.censorScale)*(scenario.informative?Math.exp(.7*x):1);
        const censorTime=exp(censorRate);
        const time=Math.min(eventTime,censorTime),event=Number(eventTime<=censorTime);
        const missing=scenario.missing && rnd()<(.15+.45/(1+Math.exp(-x)));
        const modelX=missing?0:x;
        const predicted=1-Math.exp(-.012*Math.exp(.65*modelX)*horizon);
        row.push({time,event,predicted,trueRisk:1-Math.exp(-trueHazard*horizon),missing,site});
      }
      const time=row.map(x=>x.time),event=row.map(x=>x.event),risk=row.map(x=>x.predicted),G=reverseKm(time,event);
      const known= row.map(x=>(x.event===1&&x.time<=horizon)||x.time>horizon);
      const outcome=row.map(x=>x.event===1&&x.time<=horizon?1:0);
      const weights=row.map(x=>x.event===1&&x.time<=horizon?1/Math.max(G.left(x.time),1e-8):x.time>horizon?1/Math.max(G.at(horizon),1e-8):0);
      const brier=weights.reduce((sum,w,i)=>sum+w*Math.pow(outcome[i]-risk[i],2),0)/n;
      const cases=row.map((x,i)=>x.event===1&&x.time<=horizon?i:-1).filter(i=>i>=0);
      const controls=row.map((x,i)=>x.time>horizon?i:-1).filter(i=>i>=0);
      let auc=null,caseWeight=0,concordant=0;
      if(cases.length&&controls.length){
        for(const i of cases){
          const w=1/Math.max(G.left(time[i]),1e-8);
          caseWeight+=w;
          for(const j of controls)concordant+=w*(risk[i]>risk[j]?1:risk[i]===risk[j]?.5:0);
        }
        auc=caseWeight&&controls.length?concordant/(caseWeight*controls.length):null;
      }
      let kmRisk=0,survival=1;
      const eventTimes=[...new Set(cases.map(i=>time[i]))].sort((a,b)=>a-b);
      for(const t of eventTimes){
        const atRisk=time.filter(x=>x>=t).length,d=cases.filter(i=>time[i]===t).length;
        if(atRisk){kmRisk+=survival*d/atRisk;survival*=1-d/atRisk;}
      }
      const truth=meanOf(row.map(x=>x.trueRisk)),predicted=meanOf(risk);
      perReplicate.push({
        true_population_risk:truth,predicted_population_risk:predicted,km_observed_risk:kmRisk,
        absolute_km_bias:Math.abs(kmRisk-truth),absolute_calibration_gap:Math.abs(predicted-truth),
        ipcw_brier:brier,ipcw_td_auc:auc,censoring_fraction:meanOf(event.map(x=>1-x)),
        known_horizon_fraction:meanOf(known.map(x=>Number(x))),feature_missingness_fraction:meanOf(row.map(x=>Number(x.missing))),
      });
    }
    return {scenario:scenario.name,n,replicates,summary:summarize(perReplicate)};
  });
  return {
    method:'deterministic_synthetic_known_truth_transport_stress_test',
    seed,n,replicates,horizon_months:horizon,scenarios:results,
    warnings:[...(n<100?['N_BELOW_100_MONTE_CARLO_SUMMARIES_ARE_COARSE']:[]),...(replicates<50?['FEWER_THAN_50_REPLICATES_MONTE_CARLO_QUANTILES_ARE_COARSE']:[])],
    interpretation:[
      'All generated records are synthetic and are not clinical or prospective validation evidence.',
      'Monte Carlo quantiles describe simulation variability, not confidence intervals for a real hospital population.',
      'Informative censoring, case-mix shift, centre heterogeneity and missingness are deliberate assumption stressors.',
      'Discrimination and Brier summaries are estimated with horizon-appropriate IPCW weights when estimable.',
    ],
  };
}
export function buildResearchReport({preflight,provenance,competingRisks,causeSpecificCox,conformal,fairness,stress,configuration}) {
  return {
    schema:'gdclens.research_report.v3',
    generated_at:new Date().toISOString(),
    configuration:{...configuration},
    preflight:{status:preflight.status,errors:preflight.errors,warnings:preflight.warnings,mapping:preflight.mapping,time_unit:preflight.time_unit,summary:preflight.summary,data_dictionary:preflight.data_dictionary},
    provenance,
    metric_definitions:{
      competing_risks:'Aalen-Johansen cumulative incidence',
      cause_specific_cox:'Breslow-tie cause-specific Cox proportional hazards; competing events censored at occurrence',
      survival_conformal:'Focused general-right-censoring calibration of supplied lower bounds',
      subgroup_fairness:'IPCW fixed-horizon sensitivity, specificity, PPV, NPV and net benefit',
      transport_stress:'Deterministic synthetic known-truth Monte Carlo summaries',
    },
    competing_risks:competingRisks||null,
    cause_specific_cox:causeSpecificCox||null,
    censoring_aware_conformal:conformal||null,
    subgroup_fairness:fairness||null,
    transport_stress:stress||null,
    privacy:{patient_rows_exported:false,patient_identifiers_exported:false,input_sha256_is_not_anonymisation:true},
  };
}

export function reportHtml(report) {
  const rows=[['Preflight',report.preflight.status],['Rows',report.preflight.summary.rows],['Known horizon status',report.preflight.summary.known_horizon_status],['Early censored',report.preflight.summary.early_censored]];
  const htmlRows=rows.map(r=>'<tr><th>'+escapeHtml(r[0])+'</th><td>'+escapeHtml(r[1])+'</td></tr>').join('');
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GDC Lens Research Report</title><style>body{font:15px/1.55 system-ui;max-width:1000px;margin:40px auto;padding:0 24px;color:#202922}h1,h2{line-height:1.2}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:8px;border-bottom:1px solid #d7dcd2}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f1ea;padding:16px;border:1px solid #d7dcd2}.print{font:600 14px system-ui;padding:10px 14px;background:#496653;color:white;border:0;cursor:pointer}@media print{body{max-width:none;margin:0;padding:0;color:#111}.print{display:none}pre{white-space:pre-wrap;background:#fff;border:0;padding:0;overflow-wrap:anywhere}h1,h2{break-after:avoid}table,pre{break-inside:avoid}}@page{margin:16mm}</style><button class="print" onclick="window.print()">Print / save as PDF</button><h1>GDC Lens Research Report</h1><p>Generated '+escapeHtml(report.generated_at)+'</p><h2>Data preflight</h2><table>'+htmlRows+'</table><h2>Full reproducibility record</h2><pre>'+escapeHtml(JSON.stringify(report,null,2))+'</pre><p>Patient rows and direct identifiers are not included. Hashes do not anonymise the source file.</p></html>';
}
