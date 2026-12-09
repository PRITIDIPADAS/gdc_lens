import { h, fmt, download } from '../lib/dom.js';
import { section, note, table } from '../lib/ui.js';
import { parseCsv, auditSurvivalSubgroups, splitConformal, profileDensitySupport } from '../lib/external-audit.js';

const esc = v => '"' + String(v ?? '').replaceAll('"','""') + '"';
const textField = (label,id,value) => h('label',{class:'field',for:id},h('span',{text:label}),h('input',{id,value,autocomplete:'off'}));
const makeDemo = () => {
  let s=20261209; const rnd=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};
  const pick=a=>a[Math.floor(rnd()*a.length)],out=['patient_id,site,age,age_band,stage,ER,PR,HER2,T,N,risk_36m,time_months,event,split'];
  for(let i=0;i<900;i++){const age=Math.round(30+rnd()*55),stage=pick(['I','II','III']),ER=pick(['pos','pos','pos','neg']),PR=pick(['pos','neg']),HER2=pick(['pos','neg','unk']);const risk=Math.max(.01,Math.min(.85,.06+.002*(age-40)+(stage==='III'?.2:stage==='II'?.09:0)+(ER==='neg'?.08:0)+(rnd()-.5)*.09));const eventTime=-36*Math.log(Math.max(.001,rnd()))/Math.max(.2,risk*2.2),censor=-70*Math.log(Math.max(.001,rnd())),time=Math.min(eventTime,censor),event=eventTime<=censor?1:0;out.push([i+1,'Centre '+(i%10+1),age,age<50?'<50':age<65?'50-64':'65+',stage,ER,PR,HER2,pick(['1','2','3']),pick(['0','1','2']),risk.toFixed(4),time.toFixed(2),event,i%5===0?'calibration':'evaluation'].join(','));}
  return out.join('\n');
};

function renderResults(host,report,conformal,density){
  host.replaceChildren();
  const supported=report.groups.filter(g=>g.status==='SUPPORTED_FOR_DESCRIPTIVE_AUDIT');
  host.append(section('fairness-results','Results','Metrics are evaluated within each supported subgroup. Differences are descriptive audit signals, not a fairness certificate.',
    note(report.cluster_held_out_warning||'Held-out-centre predictions declared by the operator. This declaration is not independently verified.',report.cluster_held_out_warning?'warn':'good'),
    h('div',{class:'metric-grid'},
      h('div',{class:'metric'},h('span',{text:'Rows'}),h('b',{text:fmt.int(report.n_rows)})),
      h('div',{class:'metric'},h('span',{text:'Subgroups'}),h('b',{text:fmt.int(report.groups.length)})),
      h('div',{class:'metric'},h('span',{text:'Supported'}),h('b',{text:fmt.int(supported.length)}))),
    table(['Subgroup','N','Known at H','Events','Centres','Uno C','AUC','Brier','O/E','Net benefit','Status'],
      report.groups.map(g=>[g.group,fmt.int(g.n),fmt.int(g.n_known_horizon),fmt.int(g.events),fmt.int(g.n_clusters),
        g.metrics?fmt.num(g.metrics.uno_c,3):'—',g.metrics?fmt.num(g.metrics.td_auc,3):'—',
        g.metrics?fmt.num(g.metrics.brier,3):'—',g.metrics?fmt.num(g.metrics.observed_expected_ratio,3):'—',
        g.metrics?fmt.num(g.metrics.net_benefit,3):'—',g.status.replaceAll('_',' ').toLowerCase()]),
      {caption:'IPCW subgroup audit',left:[0,10]}),
    h('div',{class:'panel stack'},h('h3',{text:'Uncertainty flags'}),
      ...report.groups.map(g=>h('p',{class:'small ink2',text:g.group+': '+(g.cluster_bootstrap?.status||'not run')+'; '+(g.cluster_bootstrap?.n_clusters??g.n_clusters)+' centres. '+(g.uncertainty_flags?.join(', ')||'No additional flags.')})),
      note('Cluster bootstrap resamples whole centres. The default minimum is eight independent centres. GDC Lens has six research cohorts, so those six alone cannot support this default cluster interval.','warn')),
    h('div',{class:'panel stack'},h('h3',{text:'Conformal prediction sets'}),
      conformal?.status==='FITTED'
        ? h('p',{text:'Nominal marginal coverage '+fmt.pct(conformal.nominal_marginal_coverage,0)+', calibration n='+fmt.int(conformal.n_calibration)+', evaluation n='+fmt.int(conformal.n_evaluation_with_known_status)+', observed coverage '+(conformal.empirical_coverage==null?'not estimable':fmt.pct(conformal.empirical_coverage,1))+', mean set size '+fmt.num(conformal.mean_prediction_set_size,2)+'.'})
        : note(conformal?('Conformal fit withheld: '+conformal.status+'.'):'Add a split column with calibration/evaluation values to calculate conformal sets.','warn'),
      note('Split conformal requires calibration/evaluation exchangeability and estimates marginal coverage only. Patients censored before the horizon are excluded; these sets are not time-to-event intervals.','warn')),
    h('div',{class:'panel stack'},h('h3',{text:'Training density'}),
      density? h('p',{text:fmt.int(density.low)+' below the leave-one-out 1st-percentile density cutoff; '+fmt.int(density.unseen)+' with unseen feature categories.'})
        :note('Optional: upload a separate training-reference CSV to assess density support.')),
    h('div',{class:'row wrap'},
      h('button',{class:'btn',type:'button',text:'Download JSON report',onclick:()=>download('gdc_lens_fairness_report.json',JSON.stringify({report,conformal,density},null,2),'application/json')}),
      h('button',{class:'btn quiet',type:'button',text:'Download subgroup CSV',onclick:()=>{const header=['group','n','known_horizon','events','nonevents','clusters','status','uno_c','td_auc','brier','oe','net_benefit','cluster_bootstrap'];const rows=report.groups.map(g=>[g.group,g.n,g.n_known_horizon,g.events,g.nonevents,g.n_clusters,g.status,g.metrics?.uno_c??'',g.metrics?.td_auc??'',g.metrics?.brier??'',g.metrics?.observed_expected_ratio??'',g.metrics?.net_benefit??'',g.cluster_bootstrap?.status??'']);download('gdc_lens_fairness_subgroups.csv',[header,...rows].map(r=>r.map(esc).join(',')).join('\n'),'text/csv;charset=utf-8');}}))));
}

export async function render(root){
  let rows=null,reference=null;
  const wrap=h('div',{class:'wrap'},
    h('div',{class:'page-head'},h('div',{class:'kicker',text:'Responsible AI / external model evaluation'}),h('h1',{text:'Bring your model. Test its transport.'}),
      h('p',{class:'lede',text:'Evaluate supplied survival-risk predictions by patient subgroup. Selected files are processed locally in this browser; GDC Lens does not retrain, certify or send patient data to a server.'})),
    note('Research use only. Upload de-identified files only. Do not use results to make decisions about individual patients.','warn'),
    section('fairness-input','1. Prediction file','CSV required: risk probability, follow-up time in months, event (1/0), subgroup and centre columns.',
      h('div',{class:'panel stack'},
        h('label',{class:'field'},h('span',{text:'Prediction CSV'}),h('input',{id:'fairness-file',type:'file',accept:'.csv,text/csv',onchange:async e=>{try{const f=e.target.files[0];if(f){rows=parseCsv(await f.text());load.textContent='Loaded '+fmt.int(rows.length)+' rows.';defaults();}}catch(err){rows=null;load.textContent=String(err.message||err);}}})),
        h('button',{class:'btn quiet',type:'button',text:'Load synthetic example',onclick:()=>{rows=parseCsv(makeDemo());load.textContent='Loaded '+fmt.int(rows.length)+' synthetic rows. Not clinical evidence.';defaults();}}),
        h('p',{id:'fairness-load',class:'small ink2',role:'status',text:'No file loaded.'}))),
    section('fairness-config','2. Audit configuration','Choose one subgroup variable at a time; run the audit again with another column for age bands, receptor status, stage or site.',
      h('div',{class:'panel grid2'},
        textField('Prediction risk column','f-risk','risk_36m'),textField('Follow-up time column','f-time','time_months'),
        textField('Event column','f-event','event'),textField('Subgroup column','f-group','ER'),
        textField('Centre / cluster column','f-cluster','site'),textField('Horizon (months)','f-horizon','36'),
        textField('Minimum subgroup N','f-min-n','30'),textField('Minimum events','f-min-e','10'),
        textField('Minimum non-events','f-min-c','10'),textField('Decision threshold','f-dca','.10')),
      h('label',{class:'check-row'},h('input',{id:'f-held',type:'checkbox'}),h('span',{text:'I confirm each centre was held out when its predictions were generated (not independently verified).'})),
      h('button',{class:'btn primary',type:'button',text:'Run subgroup fairness audit',onclick:()=>{
        try{if(!rows)throw new Error('Load a prediction CSV first.');const cfg={riskCol:document.getElementById('f-risk').value.trim(),timeCol:document.getElementById('f-time').value.trim(),eventCol:document.getElementById('f-event').value.trim(),groupCol:document.getElementById('f-group').value.trim(),clusterCol:document.getElementById('f-cluster').value.trim(),horizon:Number(document.getElementById('f-horizon').value),minN:Number(document.getElementById('f-min-n').value),minEvents:Number(document.getElementById('f-min-e').value),minNonevents:Number(document.getElementById('f-min-c').value),dcaThreshold:Number(document.getElementById('f-dca').value),heldOut:document.getElementById('f-held').checked,bootstrapReplicates:120,minClusters:8};if(!Number.isFinite(cfg.horizon)||cfg.horizon<=0)throw new Error('Horizon must be positive.');const report=auditSurvivalSubgroups(rows,cfg);let conformal=null;if(rows.some(r=>r.split))conformal=splitConformal(rows,cfg);let density=null;if(reference){try{const d=profileDensitySupport(reference,rows);density={low:d.filter(x=>x.status==='LOW_TRAINING_DENSITY').length,unseen:d.filter(x=>x.status==='UNSEEN_CATEGORY').length};}catch(e){density={error:String(e.message||e)};}}renderResults(results,report,conformal,density);status.textContent='Audit completed locally.';}catch(e){status.textContent=String(e.message||e);}}}),
      h('p',{id:'fairness-status',class:'small ink2',role:'status',text:'No audit run yet.'})),
    section('fairness-reference','3. Optional training reference','CSV columns: age, T, N, ER, PR, HER2. Only use actual model-training reference data.',
      h('div',{class:'panel stack'},
        h('label',{class:'field'},h('span',{text:'Training-reference CSV'}),h('input',{id:'f-reference',type:'file',accept:'.csv,text/csv',onchange:async e=>{try{const f=e.target.files[0];if(f){reference=parseCsv(await f.text());status.textContent='Loaded '+fmt.int(reference.length)+' reference profiles.';}}catch(err){reference=null;status.textContent=String(err.message||err);}}})),
        note('Mixed-kernel density is a low-support diagnostic calibrated on leave-one-out training scores, not proof of out-of-distribution safety.','warn'))),
    h('div',{id:'fairness-results'}),
    section('fairness-limits','Interpretation and limits','',
      h('ul',{},h('li',{text:'Censored before horizon is never treated as a non-event. IPCW requires independent censoring within subgroup.'}),
        h('li',{text:'Cluster bootstrap resamples entire centres. Fewer than eight independent centres results in abstention from confidence intervals.'}),
        h('li',{text:'A user declaration of held-out centres is not independently verified and is not itself LOCO validation.'}),
        h('li',{text:'Conformal prediction gives marginal horizon-level prediction-set coverage under exchangeability, not subgroup-conditional coverage.'}),
        h('li',{text:'Density flags are based on the supplied training reference and cannot establish clinical safety.'}))));
  const load=wrap.querySelector('#fairness-load'),status=wrap.querySelector('#fairness-status'),results=wrap.querySelector('#fairness-results');
  function defaults(){const keys=Object.keys(rows[0]||{}),choose=(a,d)=>a.find(x=>keys.includes(x))||d;wrap.querySelector('#f-risk').value=choose(['risk_36m','risk','predicted_risk'],'risk_36m');wrap.querySelector('#f-time').value=choose(['time_months','time'],'time_months');wrap.querySelector('#f-event').value=choose(['event','outcome'],'event');wrap.querySelector('#f-group').value=choose(['ER','age_band','stage','site'],'ER');wrap.querySelector('#f-cluster').value=choose(['site','centre','center','hospital'],'site');}
  root.append(wrap);
}
