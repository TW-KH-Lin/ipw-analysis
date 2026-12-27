import {render, inputValue} from "./plot-renderer.js?v=184.2";

let api;
const plots=new WeakMap();
const $=id=>document.getElementById(id);
const colors=["#195f98","#ce591e","#61b780","#8b52b0","#b68711","#118485"];
const roles=["Primary","Comparison 1","Comparison 2"];
const overlay="gaussian-overlay-chart";
const fmt=x=>Number.isFinite(x)?String(+x.toFixed(3)):"—";
const axis=(name,label,min,max)=>({name,label,min,max});
function extent(values,pad=.07) {
  let min=Infinity,max=-Infinity;
  for(const x of values) if(Number.isFinite(x)){min=Math.min(min,x);max=Math.max(max,x);}
  if(min>max)return [0,1];
  const d=(max-min)*pad || (min===max ? Math.abs(min)*.1||1 : 0);
  return [min-d,max+d];
}
function context(id){
  const s=api.state;
  let root=id.startsWith("gaussian-")?s.lastGaussian:id.startsWith("trend-")?s.lastTrend:
    id.startsWith("zone-profile-")?s.lastZoneProfile:id.startsWith("period-")?s.lastPeriod:
    id.startsWith("structured-")?s.lastStructuredCorrelation?.plot:id.startsWith("correlation-")?s.lastCorrelation:null;
  if(!root)return;
  if(!plots.has(root))plots.set(root,new Map());
  const map=plots.get(root);
  const key=id.startsWith("gaussian-zone-")?id+root.zoneDistributionTab+api.gaussianActiveZoneSelection(root).zoneNormalized:id;
  return {id,root,map,key,style:map.get(key)};
}

function gaussian({id,root}){
  const multi=id===overlay;
  const zone=Number(id.match(/zone-chart-(\d+)/)?.[1]);
  const all=[root,root.comparison,root.comparison2].filter(Boolean);
  const current=zone?api.gaussianActiveZoneSelection(root):id.includes("comparison2")?root.comparison2:id.includes("comparison")?root.comparison:root;
  const entries=multi?all:[current];
  const display=zone?api.gaussianZoneDisplayOptions(current):{};
  const axes={},groups=[],traces=[],fits=[];
  let peak=0;
  entries.forEach(s=>{
    const i=all.indexOf(s),group="g"+i;
    const selection=zone?s.zoneDistributions.find(d=>d.zone===zone):s;
    const fit=api.gaussianFitWithComponentSelection(selection);
    const view=zone?s.zoneViewRange:s.viewRange;
    const scale=multi?100/(fit.n*fit.binWidth):display.normalized?100/(fit.histogramN||fit.n):1;
    const side=multi&&i===1&&!root.sameParameter?"x2":"x";
    const components=fit.components||[];
    const span=components.length?components:[fit];
    let {start,end}=view||fit;
    if(multi&&fit.method!=="nacl-truncated"){
      start=Math.min(start,...span.map(c=>c.mean-4*c.sigma));
      end=Math.max(end,...span.map(c=>c.mean+4*c.sigma));
    }
    const a=axes[side];
    axes[side]=axis(side==="x2"?"Top X":"X",s.parameter,Math.min(start,a?.min??Infinity),Math.max(end,a?.max??-Infinity));
    const partial=components.length>fit.selectedComponentIndexes.length;
    const sum=partial?" ("+fit.selectedComponentIndexes.map(n=>"C"+(n+1)).join("+")+")":"";
    const name=multi?roles[i]:"";
    const notes=[(name?name+" · ":"")+api.gaussianSelectionLabel(s)+"   |   N "+fit.n.toLocaleString()+"   μ "+fmt(fit.mean)+"   σ "+fmt(fit.sigma)+"   Bin "+fmt(fit.binWidth)];
    if(!multi&&components.length) notes.push(components.map((c,j)=>"C"+(j+1)+"  "+(100*c.weight).toFixed(1)+"%  μ "+fmt(c.mean)+"  σ "+fmt(c.sigma)).join("     "));
    const scope=api.gaussianScopeLabel(s.scope,s.selectedLot);
    const sameScope=entries.filter(a=>api.gaussianScopeLabel(a.scope,a.selectedLot)===scope);
    let short=scope;
    if(sameScope.length>1){
      const distinctParameter=sameScope.filter(a=>a.parameter===s.parameter).length===1;
      const sourceLabel=a=>a.sourceLabel?.match(/ZM[ _-]?\d+/i)?.[0]||a.worksheet;
      const distinctSource=sameScope.filter(a=>sourceLabel(a)===sourceLabel(s)).length===1;
      const tag=distinctParameter?s.parameter:distinctSource?sourceLabel(s):name;
      short=scope==="All lots"?tag:tag+" · "+scope;
    }
    groups.push({id:group,name:name||s.parameter,notes,short});
    fits.push({fit,group,parameter:s.parameter,name});
    const add=(role,label,options)=>traces.push({id:group+role,role,group,axis:side,peaks:span,color:colors[i],label:(name?name+" · ":"")+label,...options});
    add("hist","Histogram",{kind:"bar",opacity:multi?.24:.42,data:fit.bins.map(b=>({lo:b.lower,hi:b.upper,y:multi&&b.upper>b.lower?100*b.observed/(fit.n*(b.upper-b.lower)):b.observed*scale}))});
    add("mean","Mean",{kind:"vertical",pattern:"dotted",width:1.6,data:[fit.mean],visible:multi});
    components.forEach((c,j)=>add("c"+j,"C"+(j+1),{color:multi?colors[i]:[colors[0],colors[1],colors[3]][j],
      pattern:["dashed","dotted","dash-dot"][j],width:1.9,visible:!multi,fn:x=>api.gaussianCurveExpected(fit,x,j)*scale}));
    if(!multi&&!components.length) [fit.low25,fit.low15,fit.high15,fit.high25].forEach((v,j)=>{
      if(Number.isFinite(v))add("p"+j,[2.5,15,85,97.5][j]+"% · "+fmt(v),{color:colors[j],kind:"vertical",pattern:"dashed",width:1.4,data:[v]});
    });
    add("fit","Fit"+sum,{width:3,color:multi?colors[i]:"#08765c",fn:x=>api.gaussianCurveExpected(fit,x)*scale});
    const bars=traces.find(t=>t.id===group+"hist").data;
    peak=Math.max(peak,api.gaussianFitPeak(fit)*scale,...bars.map(b=>b.y),...span.map(c=>api.gaussianCurveExpected(fit,c.mean)*scale));
    if(span.some(c=>c.sigma>0 && c.sigma<fit.binWidth/1000))
      notes.push("Very narrow peak. Check for repeated values or try fewer components.");
  });
  const shared=zone?display.yMax:!multi&&root.comparisonSharedY?Math.max(...all.map(s=>api.gaussianFitPeak(api.gaussianFitWithComponentSelection(s,s.viewRange)))):null;
  const ymax=multi?+(peak*1.12).toPrecision(3):api.integerChartAxis([0,shared||peak]).max;
  axes.y=axis("Y",multi?"Density (% / unit)":display.normalized?"Measurements (%)":"Count",0,ymax||1);
  const notes=[];
  if(multi)for(let i=0;i<fits.length;i++)for(let j=i+1;j<fits.length;j++){
    const a=fits[i],b=fits[j];
    if(a.parameter===b.parameter&&![a,b].some(s=>s.fit.method==="nacl-truncated")){
      notes.push({groups:[a.group,b.group],text:a.name+" / "+b.name+"  "+(100*api.gaussianModelOverlap(a.fit,b.fit)).toFixed(1)+"%"});
    }
  }
  const title=(multi?"Gaussian overlay":"Gaussian fit")+" · "+Object.values(axes).filter(a=>a.name!=="Y").map(a=>a.label).join(" vs ")+" · "+(zone?"Zone "+zone:"Zones "+root.zones.join(", "));
  return {title:multi?"":title,axes,groups,gaussian:true,overlay:multi,notesFor:shown=>{
    const metrics=notes.filter(n=>n.groups.every(g=>shown.some(t=>t.group===g&&t.role==="fit")));
    return metrics.length?["Fitted overlap    "+metrics.map(n=>n.text).join("    |    ")]:[];
  },traces:traces.sort((a,b)=>Number(b.kind==="bar")-Number(a.kind==="bar"))};
}

function categorical(title,label,cats,traces,notes=[]){
  const values=traces.flatMap(t=>t.data?.flatMap(p=>Number.isFinite(p.y)?[p.y-(p.sd||0),p.y+(p.sd||0),p.low,p.high]:[])||[]);
  const [lo,hi]=extent([0,...values],.1);
  const x={...axis("X","Zone",.5,cats.length+.5),cats};
  const y=axis("Y",label,values.some(v=>v<0)?lo:0,hi);
  return {title,axes:{x,y},notes,traces};
}
const zoneNames=Array.from({length:6},(_,i)=>"Z"+(i+1));
function profile({id,root}){
  const p=root.profiles[Number(id.split("-").pop())];
  const data=p.zones.map(z=>({x:z.zone,y:z.mean,low:z.mean-z.sigma,high:z.mean+z.sigma}));
  const model=categorical(p.parameter+" · Zone profile",p.parameter,zoneNames,[
    {id:"mean",label:"Mean",color:colors[0],kind:"bar",values:true,opacity:.8,data},
    {id:"sd",label:"±1 SD",color:"#192e42",kind:"error",data},
    {id:"median",label:"Median",color:colors[1],kind:"points",width:4,data:p.zones.map(z=>({x:z.zone,y:z.median}))},
    {id:"overall",label:"Overall mean",color:"#08765c",pattern:"dashed",straight:true,fn:()=>p.overall.mean}
  ],[root.sourceLabel+(root.lot?" · Lot "+root.lot:""),"Friedman p "+api.formatProbability(p.friedman.p)+" · Kendall’s W "+fmt(p.friedman.kendallW)+" · Paired MR N "+p.completeCases]);
  model.axes.y.integer=true;model.axes.y.min=Math.floor(model.axes.y.min);model.axes.y.max=Math.ceil(model.axes.y.max);
  return model;
}
function period({id,root}){
  const r=root.results[Number(id.split("-").pop())], norm=root.plot==="normalized";
  const indexes=r.regional?[0,1,2,3,4,5,6]:[6];
  const traces=r.datasets.map((s,i)=>({id:"s"+i,color:colors[i%colors.length],label:s.label,kind:norm?"line":"bar",markers:norm,grouped:!norm,
    data:indexes.map((idx,j)=>({x:j+1,y:norm?s.stats[idx].normalized:s.stats[idx].mean,sd:norm?null:s.stats[idx].sigma}))}));
  return categorical(r.parameter+" · Period comparison",norm?"Normalized mean":"Mean ± SD",indexes.map(i=>zoneNames[i]||"All"),traces);
}
function trend({id,root}){
  const t=root.result,key=id.split("-")[1],traces=[];
  if(key==="bias"){
    const data=t.zoneBias.map((s,i)=>({x:s.zone??i+1,y:s.meanBias,low:s.ciLow,high:s.ciHigh}));
    return categorical(t.parameter+" · Persistent zone bias","Mean bias",zoneNames,[
      {id:"bias",label:"Mean bias",color:colors[0],kind:"bar",data},
      {id:"ci",label:"95% CI",color:"#203342",kind:"error",data}
    ]);
  }
  const lot=key==="lot",rows=lot?t.lots:t.batches;
  const line=(id,label,color,fn,options={})=>traces.push({id,label,color,
    data:rows.map(r=>({x:r.date,y:fn(r),group:lot?null:api.trendGroup(r.lot)})),...options});
  const checked=k=>document.querySelector('[data-trend-series="'+k+'"]')?.checked!==false;
  if(key==="zone") colors.forEach((c,i)=>line("zone"+i,"Zone "+(i+1),c,r=>r.zones[i],{markers:true,visible:document.querySelector('[data-trend-zone="'+(i+1)+'"]')?.checked!==false}));
  else {
    const center=lot?t.lotCenter:t.batchCenter,sd=lot?t.lotSigma:t.batchSigma;
    line("avg",lot?"Lot mean":"MR mean",colors[0],r=>r.mean,{markers:true,visible:lot||checked("batch")});
    if(!lot)line("rolling","Rolling "+t.rollingWindow,colors[1],r=>r.rollingMean,{visible:checked("rolling")});
    line("center","Center","#08765c",()=>center,{visible:lot||checked("center")});
    for(const n of [-2,2])line("sd"+n,n+" SD","#b3473a",()=>center+n*sd,{pattern:"dashed",visible:lot||checked("limits")});
  }
  const range=root.viewRange||{};
  const [min,max]=extent(rows.map(r=>r.date),0);
  const x={...axis("X","Production date",range.min??min,range.max??max),date:true};
  if(x.max<=x.min)x.max=x.min+86400000;
  const y=axis("Y",t.parameter,...extent(traces.flatMap(t=>t.data.map(p=>p.y))));
  return {title:t.parameter+" · "+({lot:"Lot mean",batch:"MR mean & trend",zone:"Zone values"})[key],axes:{x,y},traces};
}
function scatter({id,root}){
  const structured=id.startsWith("structured"),multi=id.includes("overlay");
  const sets=multi?[root,root.comparison]:[id.includes("comparison")?root.comparison:root];
  const traces=[],notes=[];
  sets.forEach((s,i)=>{
    const data=structured?s:s.result;
    const name=multi?roles[i]+" · ":"";
    const band=s.analysisType==="value-band";
    if(band){
      notes.push(s.sourceLabel,data.methodLabel+" · "+data.groupAxis.toUpperCase()+" band width "+data.bandWidth,"Bands "+data.rawN+" · Pearson r "+fmt(data.r)+" · Slope "+fmt(data.slope)+" · Excluded "+data.excludedN);
      traces.push({id:"x-sd",label:"X ±1 SD",kind:"error",horizontal:true,color:"#be631e",width:1.6,data:data.included});
      traces.push({id:"y-sd",label:"Y ±1 SD",kind:"error",color:"#4179a6",width:1.6,data:data.included});
    }else notes.push(name+(structured?s.method+" · "+s.unit:(s.sourceLabel||"")+(s.selectedLot?" · Lot "+s.selectedLot:""))+"   r "+fmt(data.r));
    const points={id:"points"+i,label:name+"Points",color:band?"#075d59":colors[i],kind:"points",opacity:band?1:.6,data:structured?s.points:data.included};
    if(!band)traces.push(points);
    if(Number.isFinite(data.slope)&&Number.isFinite(data.intercept))traces.push({id:"fit"+i,label:name+"Regression",color:band?"#118477":multi?colors[i]:colors[1],straight:true,fn:x=>data.slope*x+data.intercept});
    if(band)traces.push(points);
  });
  const {extentX,extentY}=api.correlationSharedExtents(root);
  const points=traces.filter(t=>t.kind==="points").flatMap(t=>t.data);
  const suffix=structured&&root.unit?.includes("residual")?" (residual)":"";
  const x={...axis("X",root.xParameter+suffix,...extent(points.flatMap(p=>[p.x,p.xLow,p.xHigh]))),...extentX};
  const y={...axis("Y",root.yParameter+suffix,...extent(points.flatMap(p=>[p.y,p.low,p.high]))),...extentY};
  return {title:y.label+" vs "+x.label,axes:{x,y},traces,notes,compactLegend:root.analysisType==="value-band"};
}
function modelFor(ctx){
  const id=ctx.id;
  return (id.startsWith("gaussian")?gaussian:id.startsWith("zone-profile")?profile:id.startsWith("period")?period:id.startsWith("trend")?trend:scatter)(ctx);
}

function png(ctx,model,style){
  const out=document.createElement("canvas");
  render(out,model,style,{width:1320,height:840,ratio:2});
  const source=ctx.id.includes("comparison2")?ctx.root.comparison2:ctx.id.includes("comparison")?ctx.root.comparison:
    ctx.id.startsWith("gaussian-zone")?api.gaussianActiveZoneSelection(ctx.root):ctx.root;
  const lot=source?.selectedLot||source?.lot||"";
  const name=[api.baseFileName(),ctx.id,lot,style?.title||model.title||model.axes.x.label].filter(Boolean).map(api.safeFilePart).join("_").slice(0,200)+".png";
  out.toBlob(blob=>{
    if(blob?.size)api.downloadBlob(name,blob);
    else api.setStatus("PNG export failed. Try a smaller chart.",true);
  },"image/png");
}
function usePlotRenderer(ctx){
  return Boolean(ctx.style||ctx.id===overlay||ctx.root.analysisType==="value-band");
}
export function exportEdited(id){
  const ctx=context(id);
  if(!ctx||!usePlotRenderer(ctx))return false;
  png(ctx,modelFor(ctx),ctx.style);return true;
}
export function renderEdited(canvas,target=canvas,size){
  if(!canvas?.id)return false;
  const ctx=context(canvas.id);
  if(!ctx)return false;
  const enabled=usePlotRenderer(ctx);
  canvas.parentElement?.classList.toggle("plot-custom",enabled);
  if(!enabled)return false;
  const model=modelFor(ctx);
  if(canvas===target&&ctx.id===overlay)quickControls(canvas,ctx,model);
  render(target,model,ctx.style,size);
  return true;
}

function el(tag,css="",text=""){
  const node=document.createElement(tag);node.className=css;node.textContent=text;return node;
}
function button(label,action){
  const b=el("button","command",label);b.type="button";b.onclick=action;return b;
}
function field(name,type,value,onchange){
  const row=el("label","plot-field"),input=el("input");
  if(name)row.append(el("span","",name));
  input.type=type;
  if(type==="checkbox"){row.classList.add("plot-tick");input.checked=value;row.prepend(input);}
  else {input.value=value;if(type==="number")input.step="any";row.append(input);}
  input.oninput=()=>onchange(type==="checkbox"?input.checked:input.value);
  return row;
}
const isShown=(t,style)=> (style?.traces?.[t.id]?.visible??t.visible)!==false;
function setVisible(style,t,v){
  style.traces??={};
  (style.traces[t.id]??={}).visible=v;
}
function presets(model,style,update){
  const actions=el("div","trace-presets");
  const preset=(label,fn)=>actions.append(button(label,()=>{
    for(const t of model.traces)setVisible(style,t,fn(t));update();
  }));
  if(model.gaussian){
    preset("Fits only",t=>t.role==="fit");
    preset("Fits + bars",t=>["fit","hist"].includes(t.role));
    if(model.traces.some(t=>t.role.startsWith("c")))preset("Components",t=>t.role.startsWith("c"));
  }
  preset("Show all",()=>true);
  return actions;
}

function quickControls(canvas,ctx,model){
  let box=canvas.parentElement.querySelector(".trace-quick");
  const visible=model.traces.filter(t=>isShown(t,ctx.style));
  const stats=model.notesFor(visible);
  const token=JSON.stringify([ctx.style,model.traces.map(t=>t.label),model.groups,stats]);
  if(box?.dataset.token===token)return;
  if(!box){box=el("div","trace-quick");canvas.before(box);}
  box.dataset.token=token;
  let details=canvas.parentElement.querySelector(".overlay-details");
  if(!details){details=el("details","overlay-details");canvas.after(details);}
  details.replaceChildren(el("summary","","Details"));
  for(const g of model.groups){
    if(!visible.some(t=>t.group===g.id))continue;
    for(const note of g.notes)details.append(el("p","",note));
  }
  for(const metric of stats)details.append(el("p","overlap-metrics",metric));
  const style=structuredClone(ctx.style||{});
  function apply(){
    ctx.map.set(ctx.key,style);
    renderEdited(canvas);
  }
  const header=presets(model,style,apply);
  header.prepend(el("strong","","Visible traces"));
  box.replaceChildren(header);
  for(const g of model.groups){
    const row=el("div","trace-line");
    const traces=model.traces.filter(t=>t.group===g.id);
    row.append(el("strong","",g.name));row.title=g.notes[0];
    for(const t of traces){
      const label=style.traces?.[t.id]?.label??t.label;
      const tick=field(label.replace(g.name+" · ","")||t.role,"checkbox",isShown(t,style),v=>{
        if(!v&&model.traces.filter(a=>isShown(a,style)).length===1){
          tick.querySelector("input").checked=true;
          header.querySelector("strong").textContent="Keep one trace visible";return;
        }
        setVisible(style,t,v);apply();
      });
      tick.querySelector("input").style.accentColor=style.traces?.[t.id]?.color||t.color;
      row.append(tick);
    }
    box.append(row);
  }
}

function openEditor(canvas){
  const ctx=context(canvas.id);
  if(!ctx)return;
  const model=modelFor(ctx);
  const dialog=el("dialog");dialog.id="plot-editor";
  dialog.setAttribute("aria-label","Plot editor");
  const head=el("header","plot-head"),body=el("div","plot-body"),left=el("section","plot-preview"),preview=el("canvas");
  const settings=el("section","plot-tools"),error=el("div","plot-error");
  error.setAttribute("role","alert");
  const apply=button("Apply",()=>{
    if(!draw())return;
    ctx.map.set(ctx.key,draft);dialog.close();renderEdited(canvas);
  });
  const save=button("Export PNG",()=>{if(draw())png(ctx,model,draft);});
  const reset=button("Reset",()=>{
    draft={};build();draw();
  });
  apply.classList.add("plot-apply");
  head.append(el("h2","","Plot editor"),reset,save,button("Cancel",()=>dialog.close()),apply);
  left.append(preview,error,el("small","","Changes apply to this result only. Editing traces or axes does not refit the data."));
  body.append(left,settings);dialog.append(head,body);document.body.append(dialog);
  let draft=structuredClone(ctx.style||{}),frame;
  const draw=()=>{
    try{render(preview,model,draft);error.textContent="";}
    catch(e){error.textContent=e.message;}
    apply.disabled=save.disabled=Boolean(error.textContent);
    return !error.textContent;
  };
  function update(){cancelAnimationFrame(frame);frame=requestAnimationFrame(draw);}
  function build(){
    draft.axes??={};draft.traces??={};
    const axes=el("div","axis-panel"),traces=el("div","trace-panel");
    const tabs=el("div","plot-tabs");
    const switchTab=showAxes=>{
      axes.hidden=!showAxes;traces.hidden=showAxes;
      axesTab.setAttribute("aria-pressed",showAxes);traceTab.setAttribute("aria-pressed",!showAxes);
    };
    const axesTab=button("Axes & labels",()=>switchTab(true)),traceTab=button("Traces & colors",()=>switchTab(false));
    tabs.append(axesTab,traceTab);switchTab(true);
    axes.append(field("Plot title","text",draft.title??model.title,v=>{draft.title=v;update();}));
    for(const [key,a] of Object.entries(model.axes)){
      const style=draft.axes[key]??={};
      const block=el("div","axis-block");
      block.append(field(a.name+" label","text",style.label??a.label,v=>{style.label=v;update();}));
      for(const k of ["min","max"]){
        const row=field(a.name+" "+k,a.date?"date":"number",style[k]??"",v=>{style[k]=v;update();});
        const input=row.querySelector("input");
        input.placeholder=a.date?inputValue(a[k],a):String(+a[k].toPrecision(6));input.dataset.axis=key+"-"+k;
        if(a.date&&!style[k])input.value=input.placeholder;
        block.append(row);
      }
      if(!a.date&&!a.cats){
        block.classList.add("numeric-axis");
        const step=field(a.name+" interval","number",style.step??"",v=>{style.step=v;update();});
        const input=step.querySelector("input");
        input.placeholder="Auto";
        input.dataset.axis=key+"-step";
        input.inputMode="decimal";
        const integer=field("Integer ticks","checkbox",style.integer??a.integer??false,v=>{
          style.integer=v;input.step=v?"1":"any";update();
        });
        const toggle=integer.querySelector("input");
        toggle.dataset.axis=key+"-integer";
        toggle.setAttribute("aria-label",a.name+" integer ticks");
        input.step=toggle.checked?"1":"any";
        block.append(step,integer);
      }
      axes.append(block);
    }
    axes.append(el("small","","Leave limits or intervals blank for Auto."));
    for(const k of ["grid","legend"])axes.append(field("Show "+k,"checkbox",draft[k]!==false,v=>{draft[k]=v;update();}));
    if(model.overlay){
      draft.labels??={};
      const block=el("div","legend-options");
      block.append(field("Show individual trace labels","checkbox",Boolean(draft.fullLegend),v=>{draft.fullLegend=v;update();}),
        field("Include statistics in plot","checkbox",Boolean(draft.stats),v=>{draft.stats=v;update();}));
      for(const g of model.groups)block.append(field(g.name+" key","text",draft.labels[g.id]??g.short,v=>{draft.labels[g.id]=v;update();}));
      axes.append(block);
    }
    const ticks=new Map();
    traces.append(presets(model,draft,()=>{
      for(const [t,i] of ticks)i.checked=isShown(t,draft);
      update();
    }));
    for(const group of model.groups||[{name:"Traces"}]){
      traces.append(el("h3","",group.name));
      for(const t of model.traces.filter(t=>t.group===group.id)){
        const style=draft.traces[t.id]??={};
        const line=el("div","trace-edit");
        const tick=field("","checkbox",isShown(t,draft),v=>{style.visible=v;update();});
        ticks.set(t,tick.querySelector("input"));
        const color=field("","color",style.color??t.color,v=>{style.color=v;update();});
        const label=field("","text",style.label??t.label,v=>{
          style.label=v;
          if(model.overlay){draft.fullLegend=true;axes.querySelector(".legend-options input").checked=true;}
          update();
        });
        const accessible=(f,n)=>f.querySelector("input").setAttribute("aria-label",n+" "+t.label);
        accessible(tick,"Show");accessible(color,"Color");accessible(label,"Legend");
        line.append(tick,color,label);
        if(t.kind!=="bar"){
          const details=el("details"),more=el("div","trace-more");
          details.append(el("summary","","Style"),more);
          if(t.kind!=="points"){
            const select=el("select");select.setAttribute("aria-label","Line style "+t.label);
            for(const p of ["solid","dashed","dotted","dash-dot"])select.add(new Option(p,p));
            select.value=style.pattern??t.pattern??"solid";
            select.onchange=()=>{style.pattern=select.value;update();};
            more.append(select);
          }
          const weight=field(t.kind==="points"?"Size":"Width","number",style.width??t.width??2.3,v=>{
            style.width=Math.min(12,Math.max(.5,Number(v)||2.3));update();
          });
          Object.assign(weight.querySelector("input"),{min:".5",max:"12",step:".1"});
          more.append(weight);line.append(details);
        }
        traces.append(line);
      }
    }
    settings.replaceChildren(tabs,axes,traces);
  }
  build();dialog.showModal();
  const resize=new ResizeObserver(update);resize.observe(left);
  dialog.onclose=()=>{resize.disconnect();cancelAnimationFrame(frame);dialog.remove();};
  draw();
}

function mount(canvas){
  if(!canvas.id||canvas.dataset.plotReady||!context(canvas.id))return;
  canvas.dataset.plotReady="1";
  const card=canvas.parentElement;
  let bar=card.querySelector(":scope > .assessment-plot-toolbar");
  if(!bar){
    bar=el("div","plot-actions");canvas.before(bar);
  }
  const edit=button("Edit plot",()=>openEditor(canvas));
  edit.dataset.editPlot=canvas.id;
  const existing=bar.querySelector("button");
  if(existing)existing.before(edit);
  else {
    bar.append(edit,button("Export PNG",()=>{
      const ctx=context(canvas.id);
      png(ctx,modelFor(ctx),ctx.style);
    }));
  }
}
export function installPlots(bindings){
  api=bindings;
  const observer=new MutationObserver(records=>{
    for(const r of records)for(const e of r.addedNodes){
      if(e.nodeType!==1||!e.isConnected)continue;
      if(e.matches("canvas[id]"))mount(e);
      else if(!e.matches("tr,td,th,option,button,label,input,span"))e.querySelectorAll("canvas[id]").forEach(mount);
    }
  });
  observer.observe(document.body,{subtree:true,childList:true});
  document.querySelectorAll("canvas[id]").forEach(mount);
}
