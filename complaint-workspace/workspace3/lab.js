import {zoneColumns,headerIndex,text,trendDateForRow} from "../analysis.js?v=22";
import {readPreference,writePreference,datasetPreferenceKey} from "../local-preferences.js?v=1";
import {moments,compare,rankTests,monitor} from "./lab-stats.js?v=184";
import {attachSelection} from "./lab-selection.js?v=184.4";

const $=id=>document.getElementById(id);
const fmt=x=>Number.isFinite(x)?Number(x.toPrecision(4)).toString():"—";
const prob=x=>x!==null&&x<.0001?"<0.0001":fmt(x);
const esc=s=>String(s??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const button=(id,label,primary=false)=>`<button type="button" class="command ${primary?"primary":""}" id="${id}">${label}</button>`;
const field=(id,label)=>`<label>${label}<select id="${id}"></select></label>`;
const table=(heads,rows)=>`<div class="lab-scroll"><table><thead><tr>${heads.map(h=>`<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
const cells=values=>values.map(v=>`<td>${esc(v)}</td>`).join("");
const fill=(id,options,value)=>{
  $(id).replaceChildren(...options.map(([key,label])=>new Option(label,key)));
  if(options.some(([k])=>k===value))$(id).value=value;
};

export function installLab(api) {
  const {state,analysisRows,filteredRows,openPanel,runAction,formatTrendDate}=api;
  const on=(id,fn)=>$(id).onclick=()=>runAction(fn);
  const csv=(file,rows)=>{
    const quote=value=>{
      const s=String(value??"");
      return '"'+(typeof value==="string"&&/^\s*[=+@-]/.test(s)?"'":"")+s.replaceAll('"','""')+'"';
    };
    api.downloadBlob(file+".csv",new Blob(["\ufeff"+rows.map(r=>r.map(quote).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));
  };
  const sets=new Map();
  function store(sheet=state.source){
    const key=datasetPreferenceKey(state.workbookName,sheet,[])+":selection-groups";
    if(!sets.has(key)){
      const saved=readPreference(key,[]);
      sets.set(key,{key,groups:new Map(saved.map(g=>[g.id,{...g,lots:new Set(g.lots)}]))});
    }
    return sets.get(key);
  }
  function persist(sheet){
    const {key,groups}=store(sheet);
    const data=[...groups.values()].filter(g=>!g.temporary).map(g=>({...g,lots:[...g.lots]}));
    writePreference(key,data);
    return JSON.stringify(readPreference(key))===JSON.stringify(data);
  }
  function addOptions(select,sheet,includeMeans=false){
    const previous=select.value;
    select.querySelectorAll("[data-picked]").forEach(o=>o.remove());
    if(includeMeans)for(const g of state.summaryMeanGroups){
      if(!g.members.size)continue;
      const option=new Option("Mean group · "+g.label,"mean-group:"+g.index);
      option.dataset.picked="true";
      select.add(option);
    }
    for(const g of store(sheet).groups.values()){
      const option=new Option((g.temporary?"Session · ":"Group · ")+g.name,g.id);
      option.dataset.picked="true";
      select.add(option);
    }
    if([...select.options].some(o=>o.value===previous))select.value=previous;
  }
  function groupRows(id,sheet,headers,rows,unwrap=r=>r){
    const g=id.startsWith("mean-group:")?state.summaryMeanGroups.find(g=>id==="mean-group:"+g.index):store(sheet).groups.get(id);
    const column=headerIndex(headers,"Lot");
    if(!g)throw Error("Choose a group saved for this worksheet.");
    const lots=g.members||g.lots;
    return rows.filter(r=>lots.has(text(unwrap(r)[column])));
  }
  function name(id){
    if(id.startsWith("mean-group:"))return state.summaryMeanGroups.find(g=>id==="mean-group:"+g.index)?.label||"Mean group";
    for(const {groups} of sets.values())if(groups.has(id))return groups.get(id).name;
    return "Lot group";
  }
  function group(label,lots,sheet=state.source,temporary=true){
    if(!label.trim()||!lots.length)throw Error("Enter a group name and select at least one Lot.");
    const {groups}=store(sheet);
    if(!temporary&&[...groups.values()].some(g=>g.name===label.trim()))throw Error("Use a different group name.");
    if(temporary){
      const existing=[...groups.values()].find(g=>g.name===label&&g.lots.size===lots.length&&lots.every(l=>g.lots.has(l)));
      if(existing)return existing.id;
      const base=label;
      for(let i=2;[...groups.values()].some(g=>g.name===label);i++)label=base+" ("+i+")";
    }
    const id="picked:"+crypto.randomUUID();
    groups.set(id,{id,name:label.trim(),lots:new Set(lots),temporary});
    return id;
  }
  function save(label,lots,sheet){
    const id=group(label,lots,sheet,false);
    const stored=persist(sheet);
    options();
    if(sheet===state.source){
      $("lab-manage").value=id;
      groupStatus();
    }
    return stored?"Saved locally":"Available for this session";
  }
  function options(){
    api.syncGaussianLotChoices();
    addOptions($("correlation-data-scope"),state.source,true);
    addOptions($("lab-corr-group"),state.source,true);
    api.syncCorrelationComparisonControls();
    const entries=[["filtered","Filtered lots"],["labelled","Labelled lots"],["complaints","Complaint lots"],
      ...state.summaryMeanGroups.filter(g=>g.members.size).map(g=>["mean:"+g.index,g.label]),
      ...api.savedLotRanges().map(r=>["range:"+r.id,r.name]),
      ...[...store().groups.values()].map(g=>[g.id,g.name])];
    fill("lab-target",[...entries,["manual","Enter Lot numbers"]],$("lab-target").value);
    fill("lab-ref",[["rest","Remaining lots"],...entries,["manual","Enter Lot numbers"]],$("lab-ref").value);
    fill("lab-scope",[["all","All lots"],...entries],$("lab-scope").value);
    fill("lab-manage",[...store().groups.values()].map(g=>[g.id,(g.temporary?"Session · ":"")+g.name]),$("lab-manage").value);
    groupStatus();
    $("lab-groups").hidden=!store().groups.size;
    for(const k of ["target","ref"])$("lab-"+k+"-list").hidden=$("lab-"+k).value!=="manual";
  }
  function refresh(){
    options();
    const params=parameters();
    fill("lab-param",params.map(p=>[p,p]),$("lab-param").value);
    $("screen-output").replaceChildren();
    $("change-output").replaceChildren();
    $("lab-baseline").value=Math.min(10,Math.max(2,Math.floor(api.eligibleLots().length/3)));
  }
  function parameters(){
    return [...new Set([...state.parameters,...state.structuredParameters])].filter(p=>
      !/^(date|datum|probenzeit|production date)$/i.test(p)&&(zoneColumns(state.headers,p)||headerIndex(state.headers,p)>=0));
  }
  const lotOf=row=>text(row[headerIndex(state.headers,"Lot")]);
  function members(id,all,kind){
    if(id==="all")return all;
    if(id==="filtered")return new Set(filteredRows().map(lotOf));
    let lots;
    if(id==="manual")lots=new Set($("lab-"+kind+"-list").value.trim().split(/[\s,;]+/).filter(Boolean));
    if(id==="labelled"||id==="complaints"){
      const labels=api.combinedContext.active?api.combinedContext.selectedIds.flatMap(key=>
        api.workbookLibrary.get(key).saved?.state.dataLabels||[]):state.dataLabels;
      lots=new Set(labels.filter(item=>id==="labelled"||/complaint/i.test(item.label)).map(item=>text(item.lot)));
    }
    if(id.startsWith("picked:"))lots=store().groups.get(id)?.lots;
    if(id.startsWith("mean:"))lots=state.summaryMeanGroups.find(g=>id==="mean:"+g.index)?.members;
    if(id.startsWith("range:")){
      const r=api.savedLotRanges().find(r=>id==="range:"+r.id);
      if(r)lots=new Set([...all].filter(l=>api.lotInRange(l,r)));
    }
    if(!lots)throw Error("Select an available Lot group.");
    if(id==="manual"&&[...lots].some(l=>!all.has(l)))throw Error("Unknown or out-of-period Lot in the list.");
    return new Set([...all].filter(l=>lots.has(l)));
  }
  function aggregate(rows,param){
    const cols=(zoneColumns(state.headers,param)||[headerIndex(state.headers,param)]).filter(i=>i>=0);
    const lotColumn=headerIndex(state.headers,"Lot"),map=new Map();
    for(const row of rows){
      const lot=text(row[lotColumn]);
      if(!lot)continue;
      for(const col of cols){
        const x=row[col];
        if(!["number","string"].includes(typeof x)||!text(x)||!Number.isFinite(+x))continue;
        if(!map.has(lot))map.set(lot,[]);
        map.get(lot).push(+x);
      }
    }
    return [...map].map(([lot,values])=>({lot,...moments(values)}));
  }
  async function gaussian(parameter,a,b,labels=["Reference","Target"],current={}){
    const sheet=current.worksheet||state.source;
    const ids=[group(labels[0],a,sheet),group(labels[1],b,sheet)];
    $("gaussian-worksheet").value=sheet;
    $("gaussian-source").value=current.sourceId||"all";
    for(const k of ["compare-source","compare2-source","compare-worksheet","compare-parameter","bin-width","start","end"])$("gaussian-"+k).value="";
    api.syncGaussianSourceChoices();
    $("gaussian-parameter").value=parameter;
    if(!$("gaussian-parameter").value)throw Error("This parameter has no Zone columns.");
    api.syncGaussianComparisonParameter();
    options();
    $("gaussian-data-scope").value=ids[0];
    $("gaussian-compare-data-scope").value=ids[1];
    $("gaussian-compare2-data-scope").value="none";
    $("gaussian-visible-rows").checked=$("gaussian-zone-distributions").checked=false;
    $("gaussian-method").value="standard";
    api.syncGaussianLotChoices();
    api.syncGaussianMethod();
    api.syncGaussianZoneChoices();
    $("gaussian-zones").querySelectorAll("input").forEach(i=>i.checked=!i.disabled&&(!current.zones||current.zones.includes(+i.value)));
    openPanel("gaussian-panel");
    await api.createGaussian();
  }
  async function useSheet(current){
    if(current.worksheet&&state.source!==current.worksheet){
      api.refreshSourceSelect(current.worksheet);
      await api.selectSource(current.worksheet);
    }
  }
  async function assessment(lot,current){
    await useSheet(current);
    openPanel("lot-panel");
    $("assessment-lot").value=lot;
    $("assessment-lot").dispatchEvent(new Event("change"));
    $("assessment-compare-lot").value="";
    $("assessment-reference").value="history";
    $("assessment-reference").dispatchEvent(new Event("change"));
    if(!state.v90Parameters.includes(current.parameter))throw Error("Choose an available assessment parameter for this Lot.");
    $("assessment-parameter").value=current.parameter;
    api.createAssessment();
  }
  async function correlation(lots,label,current,other){
    await useSheet(current);
    const params=state.parameters;
    if(params.length<2)throw Error("Correlation needs two Zone parameters.");
    const scope=group(label,lots);
    const second=other?group(other.label,other.lots):"";
    options();
    $("correlation-analysis").value="legacy";
    $("correlation-data-scope").value=scope;
    $("correlation-source").value=current.sourceId||"all";
    $("correlation-compare-source").value="";
    $("correlation-scope").value="all";
    $("correlation-outliers").value="keep";
    api.syncStructuredCorrelationControls();
    const x=params.includes(current.parameter)?current.parameter:params[0];
    $("correlation-x").value=x;
    if(!$("correlation-y").value||$("correlation-y").value===x)$("correlation-y").value=params.find(p=>p!==x);
    api.syncStructuredCorrelationControls(false);
    api.syncCorrelationSourceChoices();
    api.syncCorrelationComparisonControls();
    openPanel("correlation-panel");
    $("lab-corr-group").value=second;
    await api.createCorrelation();
  }

  $("screen-panel").innerHTML=`<div class="lab-card">
    <div class="lab-row">${field("lab-ref","Reference")}${field("lab-target","Target")}${button("run-screen","Screen parameters",true)}</div>
    <div class="lab-row"><input id="lab-ref-list" aria-label="Reference Lots" placeholder="Reference Lot numbers" hidden>
    <input id="lab-target-list" aria-label="Target Lots" placeholder="Target Lot numbers" hidden></div>
    <p>One mean per Lot · Select target Lots in Dataset & filters or enter Lot numbers.</p>
    </div><div class="lab-card" id="screen-output"></div>`;
  $("change-panel").innerHTML=`<div class="lab-card"><div class="lab-row">
    ${field("lab-param","Parameter")}${field("lab-scope","Data scope")}
    <label>Track<select id="lab-metric"><option value="mean">Lot mean</option><option value="sd">Within-Lot σ</option></select></label>
    <label>Baseline Lots<input id="lab-baseline" type="number" step="1" min="2" value="10"></label>
    ${button("run-change","Detect change",true)}</div></div><div class="lab-card" id="change-output"></div>`;
  function groupStatus(){
    const group=store().groups.get($("lab-manage").value);
    const n=group?api.eligibleLots().filter(l=>group.lots.has(l)).length:0;
    $("lab-group-status").textContent=group?n+" of "+group.lots.size+" Lots in the selected period.":"";
    return n;
  }
  $("lab-manage").onchange=groupStatus;
  on("lab-use",()=>{
    if(!groupStatus())throw Error("No Lots in this group match the selected period.");
    const group=store().groups.get($("lab-manage").value);
    api.applySavedLotGroup(group);
  });
  on("lab-delete",()=>{
    if(!confirm("Delete this Lot group?"))return;
    store().groups.delete($("lab-manage").value);
    persist(state.source);
    api.invalidateGaussian();api.invalidateCorrelation();
    refresh();
  });
  for(const k of ["ref","target"]){
    $("lab-"+k).onchange=()=>{
      $("lab-"+k+"-list").hidden=$("lab-"+k).value!=="manual";
      $("screen-output").replaceChildren();
    };
    $("lab-"+k+"-list").oninput=()=>$("screen-output").replaceChildren();
  }
  for(const k of ["param","scope","metric","baseline"])$("lab-"+k).oninput=()=>$("change-output").replaceChildren();
  on("run-screen",screen);
  on("run-change",change);

  function screen(){
    const out=$("screen-output");
    out.replaceChildren();
    const rows=analysisRows(),all=new Set(rows.map(lotOf));
    const b=members($("lab-target").value,all,"target");
    const a=$("lab-ref").value==="rest"?new Set([...all].filter(l=>!b.has(l))):members($("lab-ref").value,all,"ref");
    if([...a].some(l=>b.has(l)))throw Error("Reference and target must not share Lots.");
    if(!a.size||!b.size)throw Error("Select a subset of Lots for Target. Both groups need at least one Lot.");
    const useRefFilter=$("lab-ref").value==="filtered",useTargetFilter=$("lab-target").value==="filtered";
    const filtered=useRefFilter||useTargetFilter?new Set(filteredRows()):null;
    const inputs=filtered?rows.filter(row=>filtered.has(row)||!(useRefFilter?a:b).has(lotOf(row))):rows;
    const results=rankTests(parameters().map(parameter=>{
      const stats=aggregate(inputs,parameter);
      const values=set=>stats.filter(g=>set.has(g.lot)).map(g=>g.mean);
      const x=values(a),y=values(b);
      return {parameter,x,y,...compare(x,y)};
    }));
    if(!results.length)throw Error("No numeric parameters.");
    api.setStatus("Screened "+results.length+" parameters.",false,true);
    const heads=["Parameter","Ref N","Target N","Ref μ","Target μ","Δ","Δ %","Cohen’s d","95% CI for Δ","p","BH q"];
    const row=r=>[r.parameter,r.a.n,r.b.n,r.a.mean,r.b.mean,r.delta,r.percent,r.d,r.ci?.join(" to "),r.p,r.q];
    out.innerHTML=`<div class="lab-row"><strong>${a.size} reference · ${b.size} target Lots</strong>${button("screen-csv","Export CSV")}</div>
    <div id="lab-preview" class="plots-only"></div>
    <div class="tables-only">
    ${table(heads,results.map((r,i)=>`<tr class="${r.q!==null&&r.q<.05?"lab-hit":""}"><td><button class="lab-link" data-preview="${i}">${esc(r.parameter)}</button></td>${cells([...row(r).slice(1,8).map(fmt),r.ci?.map(fmt).join(" to ")||"—",prob(r.p),prob(r.q)])}</tr>`))}
    <p>Ranked by |d| · Target − reference · Welch two-sided test · Green rows have Benjamini–Hochberg q &lt; 0.05. Missing values excluded. Tests require ≥2 Lots per group and nonzero standard error. Exploratory if groups were defined by the same data.</p></div>`;
    on("screen-csv",()=>csv("parameter-screening",[heads,...results.map(row)]));
    function preview(i){
      const r=results[i],p=r.parameter;
      $("lab-preview").innerHTML=`<div class="lab-row"><h3>${esc(p)}</h3>${state.parameters.includes(p)&&r.x.length&&r.y.length?button("screen-fit","Gaussian · all readings"):""}</div>${boxes(r)}`;
      if($("screen-fit"))on("screen-fit",()=>gaussian(p,[...a],[...b]));
    }
    out.querySelectorAll("[data-preview]").forEach(b=>b.onclick=()=>{
      preview(+b.dataset.preview);
      out.dispatchEvent(new CustomEvent("result-view",{bubbles:true,detail:"plots"}));
    });
    preview(0);
  }

  async function change(){
    const out=$("change-output");
    out.replaceChildren();
    const sheet=state.source,book=state.workbook;
    let lookup;
    try{lookup=await api.loadTrendDateLookup();}catch{lookup=new Map();}
    if(sheet!==state.source||book!==state.workbook)return;
    const param=$("lab-param").value,metric=$("lab-metric").value;
    const rows=analysisRows(),scope=members($("lab-scope").value,new Set(rows.map(lotOf)));
    const data=($("lab-scope").value==="filtered"?filteredRows():rows).filter(row=>scope.has(lotOf(row))),dates=new Map();
    for(const row of data){
      const lot=lotOf(row),d=trendDateForRow(state.headers,row,lookup),prev=dates.get(lot);
      if(d.date!==null&&(!prev||(+d.fallback<+prev.fallback)||(d.fallback===prev.fallback&&d.date<prev.date)))dates.set(lot,d);
    }
    const series=aggregate(data,param).filter(g=>Number.isFinite(g[metric])&&dates.has(g.lot))
      .map(g=>({...g,...dates.get(g.lot)})).sort((a,b)=>a.date-b.date||a.lot.localeCompare(b.lot,undefined,{numeric:true}));
    const k=+$("lab-baseline").value;
    const {base,points,split}=monitor(series.map(g=>g[metric]),k);
    const date=i=>formatTrendDate(series[i].date);
    const flags=points.filter(p=>p.flag).length;
    api.setStatus("Process change · "+param+" · "+series.length+" Lots",false,true);
    out.innerHTML=`<div class="lab-row"><strong>${series.length} Lots · ${flags} flagged</strong>${button("change-csv","Export CSV")}</div>
    <p>${scope.size-series.length} excluded · ${series.filter(g=>g.fallback).length} dates inferred from Lot numbers · Earliest production date per Lot.</p>
    <div class="plots-only" id="lab-change-plot"></div>
    <p>${split===null?"No shift found.":`Candidate split at Lot ${esc(series[split].lot)} · ${date(split)}`} · Exploratory, not proof of a change.</p>
    <div class="lab-row">${field("lab-split","First Lot after split")}${button("change-reset","Reset split")}</div>
    <div id="lab-segments"></div>
    <details><summary>Monitoring settings</summary><p>Best two-segment mean fit, ≥3 Lots on each side. First ${k} Lots set the baseline (μ ${fmt(base.mean)}, σ ${fmt(base.sd)}). ${base.sd?"EWMA λ = 0.2 with time-dependent 3σ limits. Two-sided standardized CUSUM k = 0.5, h = 5, no reset.":"Zero baseline spread. Monitoring signals unavailable."} Tied dates ordered by Lot.</p></details>
    <div class="tables-only" id="lab-signal-list"></div>`;
    fill("lab-split",series.slice(2,-1).map((g,j)=>[String(j+2),date(j+2)+" · "+g.lot]),String(split??Math.floor(series.length/2)));
    const heads=["Date","Lot","N","Mean","σ","EWMA","CUSUM +","CUSUM −","Signal","Period","Inferred date"];
    function draw(){
      const i=+$("lab-split").value;
      const before=series.slice(0,i),after=series.slice(i);
      const a=before.map(g=>g.lot),b=after.map(g=>g.lot);
      const stats=compare(before.map(g=>g[metric]),after.map(g=>g[metric]));
      $("lab-change-plot").innerHTML=processPlot(points,i,base,date,metric);
      $("lab-segments").innerHTML=`<p>Before (${a.length}) <b>${fmt(stats.a.mean)}</b> → After (${b.length}) <b>${fmt(stats.b.mean)}</b> · Δ ${fmt(stats.delta)}${stats.percent!==null?" ("+fmt(stats.percent)+"%)":""}</p>
        <div class="lab-row">${state.parameters.includes(param)?button("change-fit","Gaussian comparison"):""}${state.parameters.length>=2?button("change-corr","Correlation comparison"):""}${button("change-screen","Screen all parameters")}</div>`;
      const labels=["Before "+b[0],"From "+b[0]];
      if($("change-fit"))on("change-fit",()=>gaussian(param,a,b,labels));
      if($("change-corr"))on("change-corr",()=>correlation(a,labels[0],{parameter:param},{label:labels[1],lots:b}));
      on("change-screen",()=>screenGroups(a,b,labels));
      const values=series.map((g,j)=>{
        const p=points[j];
        return [date(j),g.lot,g.n,g.mean,g.sd,p.ewma,p.plus,p.minus,j<k?"Baseline":p.flag,j<i?"Before":"After",g.fallback?"Yes":"No"];
      });
      $("lab-signal-list").innerHTML=table(heads,values.map((row,j)=>`<tr class="${points[j].flag?"lab-flag":""}">${cells(row.map(v=>typeof v==="number"?fmt(v):v))}</tr>`));
      on("change-csv",()=>csv(param+"-process",[heads,...values]));
    }
    $("lab-split").onchange=draw;
    $("change-reset").onclick=()=>{$("lab-split").value=String(split??Math.floor(series.length/2));draw();};
    draw();
  }
  function screenGroups(a,b,labels){
    const ref=group(labels[0],a),target=group(labels[1],b);
    options();
    $("lab-ref").value=ref;$("lab-target").value=target;
    options();openPanel("screen-panel");screen();
  }
  const lock=new Map();
  function bindGaussian(result){
    attachSelection(result,{api,lock,useSheet,screenGroups,$,on,fmt,esc,button,field,table,cells,fill,save,csv,gaussian,assessment,correlation});
  }
  return {refresh,options,bindGaussian,groupRows,addOptions,name,save};
}

function boxes(r){
  const values=r.x.concat(r.y).sort((a,b)=>a-b);
  if(!values.length)return "";
  const lo=values[0],hi=values.at(-1),x=v=>120+(hi===lo ? .5 : (v-lo)/(hi-lo))*555;
  const plots=[r.x,r.y].map((arr,i)=>{
    const y=25+38*i,c=i?"#c55d23":"#1669a4",a=arr.slice().sort((a,b)=>a-b);
    if(!a.length)return "";
    const q=p=>{
      const n=(a.length-1)*p,j=Math.floor(n);
      return x(a[j]+(n-j)*((a[j+1]??a[j])-a[j]));
    };
    return `<text x="5" y="${y+4}">${i?"Target":"Reference"}</text><g stroke="${c}" stroke-width="2">
      <path d="M${q(0)} ${y}H${q(1)} M${q(0)} ${y-6}v12 M${q(1)} ${y-6}v12"/>
      <rect x="${q(.25)}" y="${y-10}" width="${Math.max(1,q(.75)-q(.25))}" height="20" fill="${c}" fill-opacity=".26"/>
      <path d="M${q(.5)} ${y-11}v22" stroke-width="4"/></g>`;
  }).join("");
  return `<div class="lab-svg"><svg viewBox="0 0 720 102" role="img" aria-label="Lot mean box plots with minimum and maximum whiskers">${plots}
    <text x="120" y="96">${fmt(lo)}</text><text class="lab-caption" x="397" text-anchor="middle" y="96">Lot means · min / Q1 / median / Q3 / max</text><text x="675" text-anchor="end" y="96">${fmt(hi)}</text></svg></div>`;
}
function processPlot(points,i,base,date,metric){
  let lo=base.mean-3*base.sd,hi=base.mean+3*base.sd;
  for(const p of points){lo=Math.min(lo,p.v);hi=Math.max(hi,p.v);}
  const x=j=>72+690*j/(points.length-1),y=v=>hi===lo?115:205-176*(v-lo)/(hi-lo);
  const line=(key,c)=>`<polyline fill="none" stroke="${c}" stroke-width="2.3" points="${points.map((p,j)=>p[key]==null?"":x(j)+","+y(p[key])).join(" ")}"/>`;
  return `<div class="lab-svg"><svg viewBox="0 0 800 246" role="img" aria-label="Chronological Lot trend with selected split">
  <text x="72" y="17" style="fill:#2175b6">${metric==="mean"?"Lot mean":"Within-Lot σ"}</text><text x="263" y="17" style="fill:#129575">EWMA</text><text x="414" y="17" style="fill:#cd5a25">Flagged Lot</text>
  <rect x="${x(i-.5)}" width="${762-x(i-.5)}" y="26" height="184" fill="#15957e" opacity=".09"/>
  ${[...new Set([lo,base.mean,hi])].map(v=>`<path stroke="currentColor" opacity=".28" stroke-dasharray="4 3" d="M72 ${y(v)}H762"/><text class="${v===base.mean?"lab-center":""}" x="64" text-anchor="end" textLength="55" lengthAdjust="spacingAndGlyphs" y="${y(v)+4}">${fmt(v)}</text>`).join("")}
  ${line("v","#2175b6")}${line("ewma","#129575")}
  <path stroke="currentColor" d="M${x(i-.5)} 26V210" stroke-dasharray="5 3"/>
  ${points.map((p,j)=>`<circle cx="${x(j)}" cy="${y(p.v)}" r="${p.flag?4:2}" fill="${p.flag?"#cd5a25":"#2175b6"}"><title>${date(j)} · ${fmt(p.v)} ${p.flag}</title></circle>`).join("")}
  <text x="72" y="232">${date(0)}</text><text x="762" text-anchor="end" y="232">${date(points.length-1)}</text></svg></div>`;
}
