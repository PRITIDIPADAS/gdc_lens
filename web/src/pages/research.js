import { h, fmt, download, clear, disposePage } from '../lib/dom.js';
import { section, note, table, preflightPanel } from '../lib/ui.js';
import {
  preflightResearchRows, ipcwThresholdAudit, aalenJohansenBrowser, causeSpecificCoxBrowser,
  focusedConformalBrowser, deterministicTransportStress,
  buildResearchReport, reportHtml,
} from '../lib/research.js';
import { parseCsv } from '../lib/external-audit.js';
import { getPortfolioResults, buildPortfolioReport, portfolioReportHtml, portfolioReportCsv, recordPortfolioResult, clearPortfolioResults, removePortfolioResult } from '../lib/portfolio.js';
import { sharedCsvPreflight, retainMissingSubgroups } from '../lib/intake.js';
import { createRunManifest, RUN_MANIFEST_BUILD } from '../lib/manifest.js';
import { starter, reveal } from '../lib/starter.js';
import { researchExample } from '../lib/examples.js';

const number = (id, fallback) => {
  const el=document.getElementById(id), value=Number(el?.value);
  return Number.isFinite(value)?value:fallback;
};
const selected = id => document.getElementById(id)?.value || '';
const field = (label,id,value,type='text') => h('label',{class:'field',for:id},
  h('span',{text:label}),h('input',{id,type,value,autocomplete:'off'}));
const selectField = (label,id,options,value) => h('label',{class:'field',for:id},
  h('span',{text:label}),h('select',{id,value},options.map(x=>h('option',{value:x,text:x||'Not selected'}))));
const metricRows = (result) => Object.entries(result||{}).map(([k,v])=>[k,typeof v==='number'?fmt.num(v,3):String(v)]);
const csv = rows => rows.map(r=>r.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\n');

export async function render(root, ctx) {
  let sourceRows=null, rawText='', inputBytes=null, fileName='', preflight=null, sharedPreflight=null, provenance=null;
  let competing=null, causeSpecific=null, conformal=null, fairness=null, stress=null, report=null;
  const output=h('div',{id:'research-output',class:'stack','aria-live':'polite'});
  const file=h('input',{id:'research-file',type:'file',accept:'.csv,text/csv'});
  const status=h('p',{id:'research-file-status',class:'small ink2',role:'status',text:'Choose a de-identified CSV. The file stays in this browser tab.'});
  const controls=h('div',{id:'research-intake',class:'panel stack'},
    h('h2',{text:'Load a research CSV'}),
    h('label',{class:'field'},h('span',{text:'De-identified patient-level CSV'}),file),
    status,
    h('div',{class:'grid2'},
      field('Follow-up column','r-time',''),
      field('Time unit (blank = infer from a suffixed column)','r-unit',''),
      field('Event/censoring column','r-event',''),
      field('Fixed horizon (months)','r-horizon','36','number'),
      field('Predicted risk column (optional until fairness analysis)','r-risk',''),
      field('Centre / site column (optional)','r-site',''),
      field('Competing-event cause column (required for CIF / Cox)','r-cause',''),
      field('Cause-specific Cox covariates (numeric / one-hot)','r-cause-covariates','age,T,N'),
      field('Out-of-sample observation propensity column','r-propensity',''),
      field('Externally trained lower-bound columns','r-lpb',''),
      field('Subgroup columns (comma separated)','r-groups',''),
      field('Decision threshold','r-threshold','0.10','number'),
      field('Fairness bootstrap replicates (0 = omit intervals)','r-fair-bootstrap','100','number'),
    ),
    h('div',{class:'row wrap'},
      h('button',{class:'btn primary',type:'button',text:'Run data preflight',onclick:()=>act(runPreflight)}),
      h('button',{class:'btn quiet',type:'button',text:'Download empty schema template',onclick:downloadTemplate})),
    h('p',{class:'small ink2',text:'Patient-level files are processed locally and are not uploaded. There is no application-defined file-size ceiling; available browser/device memory still applies. Use governed, de-identified data. Preflight blocks ambiguous required columns, time units and invalid event coding instead of silently guessing.'})
  );

  const runActions=h('div',{id:'research-analyses',class:'panel stack'},
    h('h2',{text:'Research analyses'}),
    h('div',{class:'action-grid'},
      h('div',{id:'research-action-competing',class:'research-action stack'},h('b',{text:'Competing risks'}),h('p',{class:'small ink2',text:'Aalen–Johansen cumulative incidence. Competing causes remain events, not censoring.'}),h('div',{class:'row'},h('button',{class:'btn primary',type:'button',text:'Calculate cumulative incidence',onclick:()=>act(runCompeting)}),h('button',{class:'btn quiet',type:'button',text:'Try with example data',onclick:()=>actExample(runCompeting)}))),
      h('div',{id:'research-action-cox',class:'research-action stack'},h('b',{text:'Cause-specific Cox models'}),h('p',{class:'small ink2',text:'Fit a separate cause-specific hazard model for each event cause. Competing causes are censored at their event time; categorical predictors must be one-hot encoded.'}),h('div',{class:'row'},h('button',{class:'btn primary',type:'button',text:'Fit cause-specific Cox models',onclick:()=>act(runCauseSpecific)}),h('button',{class:'btn quiet',type:'button',text:'Try with example data',onclick:()=>actExample(runCauseSpecific)}))),
      h('div',{id:'research-action-conformal',class:'research-action stack'},h('b',{text:'Censoring-aware conformal lower bounds'}),h('p',{class:'small ink2',text:'Focused general-right-censoring calibration. Requires out-of-sample observation propensities and candidate bounds from a separately trained survival model.'}),h('div',{class:'row'},h('button',{class:'btn primary',type:'button',text:'Calibrate survival lower bounds',onclick:()=>act(runConformal)}),h('button',{class:'btn quiet',type:'button',text:'Try with example data',onclick:()=>actExample(runConformal)}))),
      h('div',{id:'research-action-fairness',class:'research-action stack'},h('b',{text:'Subgroup threshold fairness'}),h('p',{class:'small ink2',text:'IPCW sensitivity, specificity, PPV, NPV, net benefit and cluster-resampled intervals.'}),h('div',{class:'row'},h('button',{class:'btn primary',type:'button',text:'Run subgroup fairness audit',onclick:()=>act(runFairness)}),h('button',{class:'btn quiet',type:'button',text:'Try with example data',onclick:()=>actExample(runFairness)}))),
      h('div',{id:'research-action-stress',class:'research-action stack'},h('b',{text:'Deterministic transport stress lab'}),h('p',{class:'small ink2',text:'Known-truth synthetic stress scenarios for censoring, case mix, baseline hazard, centre effects, informative censoring and missingness.'}),h('div',{class:'grid2'},field('Simulation N','r-stress-n','600','number'),field('Replicates','r-stress-reps','30','number'),field('Seed','r-stress-seed','20261210','number')),h('button',{class:'btn primary',type:'button',text:'Run deterministic stress test',onclick:()=>act(runStress)}))),
    note('Synthetic stress results are software and method checks. They are not patient evidence, external validation or a substitute for prospective study. Missing subgroup values are retained as a separate Missing / not reported category during threshold fairness analysis.')
  );

  const portfolioSummary=h('div',{id:'portfolio-summary',class:'stack'});
  function paintPortfolio(){
    const entries=getPortfolioResults();
    portfolioSummary.replaceChildren();
    const fill=['overview','evidence','labels'].some(route=>!entries.some(item=>item.route===route))
      ?h('div',{class:'row'},h('button',{class:'btn primary',type:'button',text:'Fill this report with the study results',onclick:fillPortfolio})):null;
    if(!entries.length){portfolioSummary.append(note('No aggregate results are saved in this tab yet. Tap the button below, or visit the Overview, Evidence, Hospital or Fairness pages and run their analyses.'),fill);return;}
    if(fill) portfolioSummary.append(fill);
    portfolioSummary.append(note(entries.length+' section(s) saved in this browser tab. Patient-level rows, profile inputs and direct-identifier values are excluded.'));
    portfolioSummary.append(table(['Section','Source page','Recorded'],entries.map(item=>[item.title,item.route,new Date(item.recorded_at).toLocaleString()]),{caption:'Saved cross-page report sections',left:[0]}));
    const evaluations=entries.filter(item=>item.evaluation_summary?.schema==='gdclens.evaluation_summary.v1');
    if(evaluations.length){
      portfolioSummary.append(h('h3',{text:'Source-separated evaluation atlas'}));
      portfolioSummary.append(note('Each row preserves its own model, population, endpoint, horizon and validation design. Estimates are not pooled across different datasets or estimands.'));
      portfolioSummary.append(h('div',{class:'atlas'},evaluations.map(item=>{
        const value=item.evaluation_summary;
        return h('div',{class:'atlas-card'},
          h('h4',{text:item.title}),
          h('dl',{class:'kv'},
            h('dt',{text:'Model'}),h('dd',{text:value.model_identifier}),
            h('dt',{text:'Population'}),h('dd',{text:value.population}),
            h('dt',{text:'Endpoint'}),h('dd',{text:value.endpoint+' · '+(value.horizon_months==null?'horizon not specified':value.horizon_months+' months')}),
            h('dt',{text:'Validation'}),h('dd',{text:value.validation_design})),
          h('div',{class:'estimates'},Object.entries(value.estimates||{}).map(([key,metric])=>h('span',{text:key.replaceAll('_',' ')+': '+(typeof metric==='number'&&!Number.isInteger(metric)?fmt.num(metric,3):String(metric))}))));
      })));
    }
  }
  async function fillPortfolio(){
    const quiet={params:new URLSearchParams(),setParams(){},onMounted(){}};
    for(const load of [()=>import('./overview.js'),()=>import('./evidence.js'),()=>import('./labels.js')]){
      const page=await load(),stage=document.createElement('div');
      await page.render(stage,quiet);
      disposePage(stage);
    }
    paintPortfolio();
  }
  function currentPortfolioReport(){return buildPortfolioReport({appVersion:RUN_MANIFEST_BUILD.appVersion,gitCommit:RUN_MANIFEST_BUILD.gitCommit});}
  const portfolioPanel=h('div',{id:'research-portfolio',class:'panel stack'},
    h('h2',{text:'Cross-page research report'}),
    h('p',{class:'small ink2',text:'Combine completed aggregate evidence from the Overview, Evidence, Hospital, Fairness and Research Lab pages. The report lives in this browser tab session; it does not retain uploaded source files or patient-level rows. Predictor profiles are intentionally not persisted.'}),
    portfolioSummary,
    h('div',{class:'row wrap'},
      h('button',{class:'btn quiet',type:'button',text:'Refresh report contents',onclick:paintPortfolio}),
      h('button',{class:'btn primary',type:'button',text:'Download portfolio JSON',onclick:()=>{const report=currentPortfolioReport();download('gdc_lens_portfolio_report.json',JSON.stringify(report,null,2),'application/json;charset=utf-8');}}),
      h('button',{class:'btn',type:'button',text:'Download portfolio HTML',onclick:()=>{const report=currentPortfolioReport();download('gdc_lens_portfolio_report.html',portfolioReportHtml(report),'text/html;charset=utf-8');}}),
      h('button',{class:'btn',type:'button',text:'Download portfolio CSV',onclick:()=>{const report=currentPortfolioReport();download('gdc_lens_portfolio_report.csv',portfolioReportCsv(report),'text/csv;charset=utf-8');}}),
      h('button',{class:'btn quiet',type:'button',text:'Clear tab report contents',onclick:()=>{clearPortfolioResults();paintPortfolio();}})),
    h('p',{class:'small muted',text:'The report also lists evidence gates that software cannot complete: temporal validation, prospective multi-centre validation and independent clinical/statistical review.'}));
  paintPortfolio();

  const reportPanel=h('div',{id:'research-report-studio',class:'panel stack'},
    h('h2',{text:'Reproducible report studio'}),
    h('p',{class:'small ink2',text:'Exports include the schema, dataset SHA-256, model identifier/checksum when provided, analysis settings, software information and result summaries. Raw rows and patient identifiers are never embedded.'}),
    field('Model identifier / version','r-model-id','GDC-Lens-research-model-v2'),
    h('div',{class:'row wrap'},
      h('button',{class:'btn primary',type:'button',text:'Build report manifest',onclick:()=>act(buildReport)}),
      h('button',{class:'btn',type:'button',text:'Download report JSON',onclick:downloadJson}),
      h('button',{class:'btn',type:'button',text:'Download report HTML',onclick:downloadHtml}),
      h('button',{class:'btn',type:'button',text:'Download metrics CSV',onclick:downloadMetrics}),
      h('button',{class:'btn quiet',type:'button',text:'Download data dictionary CSV',onclick:downloadDictionary})),
    h('p',{class:'small muted',text:'A file hash is a reproducibility fingerprint, not anonymisation or proof of source authenticity.'})
  );

  const jump=(label,id)=>h('button',{class:'research-jump-link',type:'button',text:label,onclick:()=>{
    const target=document.getElementById(id);
    if(target)target.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
  }});
  const quickAccess=h('div',{class:'research-quick-access'},
    h('span',{text:'Jump directly to'}),
    h('nav',{class:'research-jump','aria-label':'Research Lab quick access'},
      jump('Data preflight','research-intake'),
      jump('Competing risks','research-action-competing'),
      jump('Cause-specific Cox','research-action-cox'),
      jump('Survival bounds','research-action-conformal'),
      jump('Subgroup audit','research-action-fairness'),
      jump('Transport stress','research-action-stress'),
      jump('Report exports','research-report-studio'),
      jump('Cross-page report','research-portfolio')));
  const examples=starter({
    id:'research-starter',lede:'The example has every column the lab can use, so no button is left waiting for data.',
    options:[
      {icon:'flask',title:'Run everything',text:'Preflight, all five analyses and the report, in one tap.',go:'Tap to run all',onTap:()=>runEverything()},
      {icon:'chart',title:'Load the example only',text:'Fill in the columns, then choose analyses yourself.',go:'Tap to load',onTap:()=>{if(loadExample())reveal(controls);}},
    ],
    raw:async()=>researchExample(),rawName:'gdc_lens_example_research.csv',
    onPaste:text=>{if(loadText(text,'pasted rows'))act(runPreflight);},
  });
  const head=h('div',{class:'wrap'},
    h('div',{class:'page-head'},h('h1',{text:'Research and report studio'}),
      h('p',{class:'lede',text:'Guided data preflight, reproducible evidence, competing-risk analysis, censoring-aware survival uncertainty, subgroup fairness and deterministic transport stress testing.'})),
    h('div',{class:'stack'},quickAccess,examples,controls,runActions,output,reportPanel,portfolioPanel));
  root.append(head);
  if(ctx?.params.get('demo'))ctx.onMounted(runEverything);

  function loadText(text,name,bytes=null){
    try{
      rawText=text;
      inputBytes=bytes||new TextEncoder().encode(text).buffer;
      sourceRows=parseCsv(rawText);
      removePortfolioResult('research-lab');
      fileName=name;
      status.textContent=fileName+' · '+fmt.int(sourceRows.length)+' rows · '+fmt.int(inputBytes.byteLength)+' bytes · loaded locally.';
      // Fill obvious mappings without overwriting a user's manual choices after first load.
      const headers=Object.keys(sourceRows[0]||{});
      const first=(aliases)=>{const matches=headers.filter(h=>aliases.includes(h.toLowerCase()));return matches.length===1?matches[0]:'';};
      const setDefault=(id,value)=>{const el=document.getElementById(id);if(el&&!el.dataset.userEdited)el.value=value||'';};
      const timeHeader=first(['time_months','os_months','followup_months','time_days','os_days','time_years','followup_years']);
      setDefault('r-time',timeHeader);
      const inferredUnit=/_days?$|days$/i.test(timeHeader)?'days':/_years?$|years$/i.test(timeHeader)?'years':/_months?$|months$/i.test(timeHeader)?'months':'';
      setDefault('r-unit',inferredUnit);
      setDefault('r-event',first(['event','event_observed','vital_status','status']));
      setDefault('r-risk',first(['risk_36m','risk','predicted_risk']));
      setDefault('r-site',first(['site','centre','center','hospital']));
      setDefault('r-cause',first(['cause','cause_of_death','event_cause']));
      setDefault('r-cause-covariates',['age','T','N'].filter(x=>headers.includes(x)).join(','));
      setDefault('r-propensity',first(['p_event_observed','event_propensity','prob_event_observed']));
      setDefault('r-lpb',headers.filter(h=>/^lpb[_-]?\d/i.test(h)).join(','));
      setDefault('r-groups',['ER','stage'].filter(x=>headers.includes(x)).join(','));
      for(const id of ['r-time','r-unit','r-event','r-risk','r-site','r-cause','r-cause-covariates','r-propensity','r-lpb','r-groups']){
        const el=document.getElementById(id);el?.addEventListener('input',()=>{el.dataset.userEdited='true';},{once:true});
      }
      preflight=null;sharedPreflight=null;report=null;causeSpecific=null;output.replaceChildren();
      return true;
    }catch(err){sourceRows=null;rawText='';status.textContent='CSV could not be parsed: '+String(err.message||err);return false;}
  }
  file.addEventListener('change',async()=>{
    const selectedFile=file.files?.[0];
    if(!selectedFile)return;
    const bytes=await selectedFile.arrayBuffer();
    loadText(await selectedFile.text(),selectedFile.name,bytes);
  });

  const pause=()=>new Promise(resolve=>setTimeout(resolve,20));
  function loadExample(){
    for(const el of controls.querySelectorAll('input[data-user-edited]'))delete el.dataset.userEdited;
    return loadText(researchExample(),'example_research.csv (synthetic)');
  }
  function put(el){
    const old=el.id?output.querySelector('#'+el.id):null;
    if(old)old.replaceWith(el);else output.append(el);
  }
  async function act(fn){
    let added=null;
    const watch=new MutationObserver(records=>{for(const r of records)for(const n of r.addedNodes)if(n.nodeType===1)added=n;});
    watch.observe(output,{childList:true});
    await fn();
    await pause();
    watch.disconnect();
    if(added)reveal(added);
  }
  async function actExample(fn){if(loadExample())await act(fn);}
  async function runEverything(){
    if(!loadExample())return;
    for(const step of [runPreflight,runCompeting,runCauseSpecific,runConformal,runFairness,runStress,buildReport]){
      status.textContent='Running the example analyses…';
      await pause();
      await step();
    }
    status.textContent='All five analyses and the report manifest are ready for the synthetic example.';
    reveal(output);
  }

  function ensureData(){
    if(!sourceRows)throw new Error('Load a CSV first.');
    return sourceRows;
  }
  function options(){
    return {timeCol:selected('r-time'),eventCol:selected('r-event'),riskCol:selected('r-risk'),siteCol:selected('r-site'),propensityCol:selected('r-propensity'),timeUnit:selected('r-unit'),horizon:number('r-horizon',36)};
  }
  function updateReport(){
    report=buildResearchReport({
      preflight,provenance,competingRisks:competing,causeSpecificCox:causeSpecific,conformal,fairness,stress,
      configuration:{model_identifier:selected('r-model-id'),time_column:selected('r-time'),event_column:selected('r-event'),time_unit:selected('r-unit'),horizon_months:number('r-horizon',36),risk_column:selected('r-risk')||preflight?.mapping?.risk||null,site_column:selected('r-site')||preflight?.mapping?.site||null,cause_column:selected('r-cause')||preflight?.mapping?.cause||null,propensity_column:selected('r-propensity')||preflight?.mapping?.propensity||null,candidate_lower_bound_columns:selected('r-lpb').split(',').map(x=>x.trim()).filter(Boolean),subgroup_columns:selected('r-groups').split(',').map(x=>x.trim()).filter(Boolean),threshold:number('r-threshold',.1),fairness_bootstrap_replicates:number('r-fair-bootstrap',100),transport_n:number('r-stress-n',600),transport_replicates:number('r-stress-reps',30),seed:number('r-stress-seed',20261210)},
    });
  }
  async function digest(input){
    if(!globalThis.crypto?.subtle)return null;
    const bytes=typeof input==='string'?new TextEncoder().encode(input):input;
    const d=await globalThis.crypto.subtle.digest('SHA-256',bytes);
    return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,'0')).join('');
  }
  function renderPreflight(){
    output.replaceChildren();
    if(!preflight)return;
    if(sharedPreflight)output.append(preflightPanel(sharedPreflight,'research-shared-preflight'));
    const s=preflight.summary||{};
    put(section('research-preflight','Data preflight',preflight.status+' · time unit '+(preflight.time_unit||'unresolved')+'.',
      h('div',{class:'metric-grid'},
        tile('Rows',fmt.int(s.rows)),tile('Events by horizon',fmt.int(s.events_by_horizon)),tile('Known status',fmt.int(s.known_horizon_status)),
        tile('Early censored',fmt.int(s.early_censored)),tile('Centres',s.centres==null?'not mapped':fmt.int(s.centres)),tile('Median follow-up',s.median_followup_months==null?'n/a':fmt.num(s.median_followup_months,1)+' months')),
      preflight.errors?.length?note(preflight.errors.join(' '),'warn'):null,
      preflight.warnings?.length?note(preflight.warnings.join(' ')):null,
      table(['Field','Source column','Missing rows'],(preflight.data_dictionary||[]).map(x=>[x.field,x.column,fmt.int(x.missing)]),{caption:'CSV data dictionary',left:[0,1]}),
    ));
  }
  function tile(label,value){return h('div',{class:'metric'},h('span',{text:label}),h('b',{text:String(value)}));}
  async function buildProvenance(){
    const inputHash=inputBytes?await digest(inputBytes):null;
    let modelHash=null;
    try{
      const response=await fetch(new URL('./data/model.json',document.baseURI));
      if(response.ok)modelHash=await digest(await response.arrayBuffer());
    }catch{}
    const runManifest=createRunManifest({
      route:'research',engine:'browser-local Research Lab',
      sourceKind:'user-uploaded de-identified patient-level CSV',
      sourceBytes:inputBytes?.byteLength??null,sourceRows:preflight?.summary?.rows??null,sourceSha256:inputHash,
      modelIdentifier:selected('r-model-id'),bundledModelSha256:modelHash,
      configuration:{...options(),input_mapping:preflight?.mapping||null,shared_preflight_status:sharedPreflight?.status||null},
    });
    provenance={
      schema:'gdclens.provenance.v3',run_manifest:runManifest,generated_at:new Date().toISOString(),app_version:RUN_MANIFEST_BUILD.appVersion,
      git_commit:RUN_MANIFEST_BUILD.gitCommit,
      model:{
        audited_model_identifier:selected('r-model-id'),
        audited_model_artifact_sha256:null,
        audited_model_artifact_note:'The external model artifact was not supplied. Its identifier is operator-entered and is not independently verified.',
        bundled_reference:{artifact:'GDC Lens model.json',sha256:modelHash},
      },
      input:{byte_length:inputBytes?.byteLength??null,sha256:inputHash},
      configuration:{...options(),shared_preflight_schema:sharedPreflight?.schema||null,shared_preflight_status:sharedPreflight?.status||null,input_mapping:preflight?.mapping||null,cause_column:selected('r-cause')||preflight?.mapping?.cause||null,propensity_column:selected('r-propensity')||preflight?.mapping?.propensity||null,lower_bound_columns:selected('r-lpb').split(',').map(x=>x.trim()).filter(Boolean),subgroup_columns:selected('r-groups').split(',').map(x=>x.trim()).filter(Boolean),decision_threshold:number('r-threshold',.1),fairness_bootstrap_replicates:number('r-fair-bootstrap',100),transport_n:number('r-stress-n',600),transport_replicates:number('r-stress-reps',30)},
      metric_definitions:{competing_risks:'Aalen-Johansen cumulative incidence',cause_specific_cox:'Breslow-tie Cox proportional hazards per event cause; competing causes censored at occurrence',survival_conformal:'Focused empirical selector for supplied lower bounds under general right-censoring assumptions',fairness:'IPCW threshold performance and calibration diagnostics with centre- or row-resampling',stress:'Deterministic synthetic known-truth Monte Carlo; quantiles are not population confidence intervals'},
      random_seeds:{transport:number('r-stress-seed',20261210),fairness:number('r-stress-seed',20261210)},
      software:{engine:'GDC Lens browser Research Lab',version:RUN_MANIFEST_BUILD.appVersion,git_commit:RUN_MANIFEST_BUILD.gitCommit,dependency_versions:RUN_MANIFEST_BUILD.dependencyVersions,browser:navigator.userAgent,language:navigator.language||null,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||null,hash_algorithm:'SHA-256'},
      privacy:{raw_rows_included:false,direct_identifiers_included:false,hash_is_anonymisation:false},
    };
    return provenance;
  }
  function runPreflight(){
    try{
      ensureData();
      sharedPreflight=sharedCsvPreflight(sourceRows,{...options(),profile:'research'});
      preflight=preflightResearchRows(sourceRows,options());
      renderPreflight();
      status.textContent='Shared preflight '+sharedPreflight.status+'; Research preflight '+preflight.status+'. No patient rows were exported.';
      if(preflight.status!=='BLOCKED'&&sharedPreflight.status!=='BLOCKED') buildProvenance().then(()=>updateReport()).catch(err=>{status.textContent='Preflight is complete but provenance is unavailable: '+String(err.message||err);});
    }catch(err){output.replaceChildren(note(String(err.message||err),'warn'));}
  }
  function requireReady(){
    ensureData();
    if(!preflight||!sharedPreflight)runPreflight();
    if(!preflight||preflight.status==='BLOCKED'||!sharedPreflight||sharedPreflight.status==='BLOCKED')throw new Error('Resolve the blocked shared and research data preflight before analysis.');
    return preflight.records;
  }
  function renderAnalysis(title,description,rows){
    const block=section('research-'+title.toLowerCase().replace(/[^a-z0-9]+/g,'-'),title,description,table(rows.head,rows.rows,{caption:title,left:[0]}));
    output.append(block);
  }
  function runCompeting(){
    try{
      const records=requireReady(),causeCol=selected('r-cause')||preflight.mapping.cause;
      if(!causeCol)throw new Error('Map a cause-of-death / event-cause column first. Competing risks cannot be inferred from a binary event flag.');
      const eventCol=selected('r-event'),timeCol='__time';
      const prepared=records.map(r=>({...r,__cause_status:parseCauseStatus(r[eventCol],r[causeCol])}));
      competing=aalenJohansenBrowser(prepared,{timeCol,eventCol,causeCol:'__cause_status',horizons:[12,36,60]});
      updateReport();
      const causeRows=competing.causes.map(c=>[c,...[12,36,60].map(h=>fmt.pct(competing.cumulative_incidence_at_horizons[String(h)][c],1))]);
      put(section('research-competing-risks','Competing-risk cumulative incidence','Aalen–Johansen estimator; competing causes remain events.',
        h('div',{class:'metric-grid'},tile('Records',fmt.int(competing.n)),tile('Events',fmt.int(competing.events)),tile('Censored',fmt.int(competing.censored)),tile('Causes',fmt.int(competing.causes.length))),
        table(['Cause','12 months','36 months','60 months'],causeRows,{caption:'Cause-specific cumulative incidence',left:[0]}),
        note('This is descriptive cumulative incidence. It is not a Fine–Gray regression model and does not establish causal effects or cancer-specific mortality unless the cause coding supports that endpoint.')));
    }catch(err){output.append(note('Competing-risk analysis: '+String(err.message||err),'warn'));}
  }
  function runCauseSpecific(){
    try{
      const records=requireReady();
      const causeCol=selected('r-cause')||preflight.mapping.cause;
      if(!causeCol)throw new Error('Map a cause-of-death / event-cause column before cause-specific Cox fitting.');
      const covariateCols=selected('r-cause-covariates').split(',').map(value=>value.trim()).filter(Boolean);
      if(!covariateCols.length)throw new Error('Choose at least one numeric or one-hot encoded covariate.');
      causeSpecific=causeSpecificCoxBrowser(records,{timeCol:'__time',eventCol:selected('r-event'),causeCol,covariateCols});
      updateReport();
      const rows=causeSpecific.results.flatMap(result=>(result.coefficients||[]).map(coef=>[
        result.cause,result.status,fmt.int(result.n),fmt.int(result.cause_events),fmt.int(result.competing_events_censored),
        coef.feature,coef.status,fmt.num(coef.log_hazard_ratio,3),fmt.num(coef.hazard_ratio,3),
        coef.hr_95_lower==null?'not estimable':fmt.num(coef.hr_95_lower,3),coef.hr_95_upper==null?'not estimable':fmt.num(coef.hr_95_upper,3),
      ]));
      put(section('research-cause-specific-cox','Cause-specific Cox models',
        'One Cox proportional-hazards model per event cause. Competing causes are censored at their event time.',
        h('div',{class:'metric-grid'},tile('Records',fmt.int(records.length)),tile('Event causes',fmt.int(causeSpecific.results.length)),tile('Covariates',fmt.int(covariateCols.length)),tile('Time scale','Months')),
        table(['Cause','Fit status','N','Cause events','Competing events censored','Covariate','Coefficient status','Log-HR','Hazard ratio','95% lower','95% upper'],rows,{caption:'Cause-specific Cox hazard ratios',left:[0,5]}),
        ...causeSpecific.interpretation.map(message=>note(message))));
      status.textContent='Cause-specific Cox models fitted where event support allowed estimation.';
    }catch(err){output.append(note('Cause-specific Cox: '+String(err.message||err),'warn'));}
  }

  function parseCauseStatus(eventValue,causeValue){
    const e=String(eventValue??'').trim().toLowerCase();
    if(['0','0.0','alive','censored','no','false'].includes(e))return '0';
    const c=String(causeValue??'').trim();
    if(!c)throw new Error('An event row has no cause label. Resolve unclassified causes before cumulative-incidence analysis.');
    return c;
  }
  function runConformal(){
    try{
      const records=requireReady(),propensity=selected('r-propensity')||preflight.mapping.propensity,columns=selected('r-lpb').split(',').map(x=>x.trim()).filter(Boolean);
      if(!propensity)throw new Error('Select a propensity column from a separate training/validation model.');
      if(columns.length<1)throw new Error('Provide candidate lower-bound columns, e.g. lpb_10, lpb_20, lpb_30.');
      conformal=focusedConformalBrowser(records,{timeCol:'__time',eventCol:selected('r-event'),propensityCol:propensity,candidateColumns:columns,alpha:.1});
      updateReport();
      put(section('research-survival-conformal','Censoring-aware survival lower bounds','Focused calibration for general right-censored observations.',
        h('div',{class:'metric-grid'},tile('Status',conformal.status),tile('Selected tau',conformal.selected_tau??'none'),tile('Calibration rows',fmt.int(conformal.n_calibration)),tile('Observed events',fmt.int(conformal.n_observed_events)),tile('Weight ESS',fmt.num(conformal.weight_effective_sample_size,1))),
        table(['Candidate','Weighted miscoverage','Estimated marginal coverage','Selected'],conformal.candidates.map(x=>[x.column,fmt.pct(x.weighted_miscoverage,1),fmt.pct(x.weighted_coverage_estimate,1),x.selected?'Yes':'No']),{caption:'Focused conformal calibration',left:[0]}),
        note(conformal.validity_interpretation),
        note('This implements focused calibration over supplied candidate lower-bound columns. It does not train the survival model or the observation-propensity model. Both must be fit separately from the calibration outcomes.')));
    }catch(err){output.append(note('Censoring-aware conformal: '+String(err.message||err),'warn'));}
  }
  function runFairness(){
    try{
      const records=requireReady(),groups=selected('r-groups').split(',').map(x=>x.trim()).filter(Boolean);
      const riskColumn=selected('r-risk')||preflight.mapping.risk;
      if(!riskColumn)throw new Error('Select a predicted-risk column for threshold fairness.');
      const fairnessRecords=retainMissingSubgroups(records,groups);
      fairness=ipcwThresholdAudit(fairnessRecords,{riskCol:riskColumn,timeCol:'__time',eventCol:'__event',groupCols:groups,clusterCol:selected('r-site')||preflight.mapping.site||null,horizon:number('r-horizon',36),threshold:number('r-threshold',.1),bootstrapReplicates:number('r-fair-bootstrap',100),seed:number('r-stress-seed',20261210)});
      updateReport();
      put(section('research-fairness-thresholds','Expanded subgroup fairness','IPCW threshold metrics, with each trade-off shown separately.',
        table(['Subgroup','N','Events','Known non-events','Sensitivity','Sens. 95% CI','Specificity','Spec. 95% CI','PPV','PPV 95% CI','NPV','NPV 95% CI','Net benefit','Calibration slope','Slope 95% CI','Warning'],fairness.groups.map(g=>{
          const ci=k=>g.intervals_95?.[k]?fmt.num(g.intervals_95[k].lower,3)+' to '+fmt.num(g.intervals_95[k].upper,3):'not estimated';
          return [g.group,fmt.int(g.n),fmt.int(g.support?.events_by_horizon),fmt.int(g.support?.nonevents_by_horizon),fmt.pct(g.metrics?.sensitivity,1),ci('sensitivity'),fmt.pct(g.metrics?.specificity,1),ci('specificity'),fmt.pct(g.metrics?.ppv,1),ci('ppv'),fmt.pct(g.metrics?.npv,1),ci('npv'),fmt.num(g.metrics?.net_benefit,4),g.calibration?.status==='ESTIMATED'?fmt.num(g.calibration.slope,3):g.calibration?.status||'not estimated',ci('calibration_slope'),(g.warnings||[]).join('; ')];
        }),{caption:'Subgroup threshold fairness metrics and uncertainty',left:[0]}),
        note('Metrics are not collapsed into one score. Their interpretation depends on known-horizon status and IPCW censoring assumptions. Small-cluster intervals are exploratory. Resampling unit: '+fairness.groups.find(g=>g.resampling_unit)?.resampling_unit+'.')));
    }catch(err){output.append(note('Subgroup fairness: '+String(err.message||err),'warn'));}
  }
  function runStress(){
    try{
      stress=deterministicTransportStress({n:number('r-stress-n',600),replicates:number('r-stress-reps',30),horizon:number('r-horizon',36),seed:number('r-stress-seed',20261210)});
      updateReport();
      put(section('research-transport-stress','Deterministic transport stress testing','Synthetic known-truth scenarios; not real-world validation.',
        table(['Scenario','True risk','Predicted risk','KM risk','KM absolute bias','IPCW Brier','IPCW AUC','Censoring','Missingness'],stress.scenarios.map(x=>[x.scenario,fmt.pct(x.summary.true_population_risk.mean,1),fmt.pct(x.summary.predicted_population_risk.mean,1),fmt.pct(x.summary.km_observed_risk.mean,1),fmt.pts(x.summary.absolute_km_bias.mean,1),fmt.num(x.summary.ipcw_brier.mean,4),fmt.num(x.summary.ipcw_td_auc.mean,3),fmt.pct(x.summary.censoring_fraction.mean,1),fmt.pct(x.summary.feature_missingness_fraction.mean,1)]),{caption:'Monte Carlo stress summaries',left:[0]}),
        note('Every scenario is generated from a known synthetic event/censoring process. Quantiles are Monte Carlo variability summaries, not clinical confidence intervals.')));
    }catch(err){output.append(note('Transport stress test: '+String(err.message||err),'warn'));}
  }
  async function buildReport(){
    try{
      requireReady();
      if(!provenance)await buildProvenance();
      updateReport();
      recordPortfolioResult({
        id:'research-lab',route:'research',title:'Research Lab analysis',
        summary:{rows_read:preflight.summary.rows,usable_time_event_rows:preflight.summary.usable_time_event_rows,known_horizon_status:preflight.summary.known_horizon_status,early_censored:preflight.summary.early_censored,centres:preflight.summary.centres},
        metrics:{competing_risk_causes:competing?.causes?.length ?? null,cause_specific_cox_causes:causeSpecific?.results?.length ?? null,cause_specific_cox_fitted:causeSpecific?.results?.filter(result=>result.status==='FITTED').length ?? null,survival_lower_bound_status:conformal?.status ?? 'not run',selected_lower_bound_tau:conformal?.selected_tau ?? null,subgroup_groups:fairness?.groups?.length ?? null,transport_stress_scenarios:stress?.scenarios?.length ?? null},
        evidence_type:'browser-local research lab; aggregate run summary only',
        run_manifest:provenance?.run_manifest,
        notes:['Synthetic stress scenarios are method checks, not external validation evidence.','The focused survival lower-bound selector is not a universal finite-sample coverage certificate.'],
      });
      paintPortfolio();
      put(section('research-provenance','Run provenance','Versioned fingerprint and the exact analysis configuration used for this report.',
        table(['Field','Recorded value'],[
          ['Manifest schema',provenance.schema],['App version',provenance.app_version],['Git commit',provenance.git_commit||'Unavailable in this build'],
          ['Generated (UTC)',provenance.generated_at],['Input bytes',fmt.int(provenance.input.byte_length)],['Input SHA-256',provenance.input.sha256||'Unavailable in this browser'],
          ['Audited model identifier',provenance.model.audited_model_identifier],['External model artifact hash',provenance.model.audited_model_artifact_sha256||'Not supplied'],
          ['Bundled GDC Lens reference hash',provenance.model.bundled_reference.sha256||'Unavailable in this browser'],['Hash algorithm',provenance.software.hash_algorithm],
          ['Browser runtime',provenance.software.browser],['Time zone',provenance.software.timezone||'Unavailable'],
        ],{caption:'Versioned Research Lab provenance',left:[0]}),
        h('details',{class:'adv'},h('summary',{text:'Full run configuration and source mapping'}),h('div',{},h('pre',{},h('code',{text:JSON.stringify(provenance.configuration,null,2)}))))));
      output.append(note('Report manifest built. JSON, print-ready HTML, CSV and data dictionary exports are ready.'));
    }catch(err){output.append(note('Report manifest: '+String(err.message||err),'warn'));}
  }
  async function downloadJson(){if(!report)await buildReport();if(report)download('gdc_lens_research_report.json',JSON.stringify(report,null,2),'application/json;charset=utf-8');}
  async function downloadHtml(){if(!report)await buildReport();if(report)download('gdc_lens_research_report.html',reportHtml(report),'text/html;charset=utf-8');}
  async function downloadMetrics(){
    if(!report)await buildReport();if(!report)return;
    const rows=[['analysis','group','metric','value']];
    (report.subgroup_fairness?.groups||[]).forEach(g=>{
      Object.entries(g.metrics||{}).forEach(([k,v])=>rows.push(['subgroup fairness',g.group,k,v]));
      Object.entries(g.calibration||{}).forEach(([k,v])=>rows.push(['subgroup fairness',g.group,'calibration_'+k,v]));
      Object.entries(g.intervals_95||{}).forEach(([k,v])=>rows.push(['subgroup fairness',g.group,k+'_lower_95',v.lower],['subgroup fairness',g.group,k+'_upper_95',v.upper]));
    });
    (report.competing_risks?.causes||[]).forEach(c=>Object.entries(report.competing_risks.cumulative_incidence_at_horizons||{}).forEach(([horizon,values])=>rows.push(['competing risks',c,'cumulative_incidence_'+horizon,values[c]])));
    (report.transport_stress?.scenarios||[]).forEach(s=>Object.entries(s.summary||{}).forEach(([k,v])=>rows.push(['transport stress',s.scenario,k,v.mean])));
    (report.censoring_aware_conformal?.candidates||[]).forEach(c=>rows.push(['survival conformal',c.column,'weighted_miscoverage',c.weighted_miscoverage]));
    (report.cause_specific_cox?.results||[]).forEach(result=>(result.coefficients||[]).forEach(coef=>{
      rows.push(['cause-specific Cox',result.cause,'log_hazard_ratio_'+coef.feature,coef.log_hazard_ratio]);
      rows.push(['cause-specific Cox',result.cause,'hazard_ratio_'+coef.feature,coef.hazard_ratio]);
      rows.push(['cause-specific Cox',result.cause,'hr_95_lower_'+coef.feature,coef.hr_95_lower]);
      rows.push(['cause-specific Cox',result.cause,'hr_95_upper_'+coef.feature,coef.hr_95_upper]);
    }));
    download('gdc_lens_research_metrics.csv',csv(rows),'text/csv;charset=utf-8');
  }
  function downloadDictionary(){
    if(!preflight)runPreflight();if(!preflight)return;
    const rows=[['field','source_column','missing_rows'],...(preflight.data_dictionary||[]).map(x=>[x.field,x.column,x.missing])];
    download('gdc_lens_data_dictionary.csv',csv(rows),'text/csv;charset=utf-8');
  }
  function downloadTemplate(){
    const text='patient_id,site,age,stage,ER,risk_36m,time_months,event,cause,p_event_observed,lpb_10,lpb_20,lpb_30\nExample-1,Site-A,58,II,pos,0.14,34.2,1,breast_cancer,0.72,12,18,24\nExample-2,Site-B,62,III,neg,0.32,50.0,0,,0.81,16,22,28\n';
    download('gdc_lens_research_template.csv',text,'text/csv;charset=utf-8');
  }
}
