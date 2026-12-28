import {posterior,selectRange} from "./lab-stats.js?v=184";

export function attachSelection(root,ui){
  const {api,lock,$,on,fmt,esc,button,field,table,cells,fill,save,csv,gaussian,assessment,correlation}=ui;
  const sets=[root,root.comparison,root.comparison2].filter(Boolean);
  const charts=["gaussian-chart","gaussian-comparison-chart","gaussian-comparison2-chart"].map($).filter(Boolean);
  const overlay=$("gaussian-overlay-chart");
  const roles=["Primary","Comparison 1","Comparison 2"];
  const host=$("gaussian-lab");
  host.innerHTML=`<div class="lab-row">${field("lab-side","Distribution")}
    ${button("lab-drag","Select range")}${button("lab-track","Component tracking")}</div>
    <div id="lab-picker" hidden><div class="lab-row">
    <label>From<input type="number" step="any" id="lab-low"></label><label>To<input type="number" step="any" id="lab-high"></label>
    ${button("lab-apply","Apply range",true)}</div><p>Drag across the selected plot or overlay, or enter inclusive limits.</p></div>`;
  fill("lab-side",sets.map((c,i)=>[String(i),roles[i]+" · "+c.parameter]));
  const panel=$("lab-output");
  const showTable=()=>panel.dispatchEvent(new CustomEvent("result-view",{bubbles:true,detail:"tables"}));
  const side=()=>+$("lab-side").value;
  const current=()=>sets[side()];
  const records=c=>c.activeRecords.filter(r=>r.lot&&api.inFit(r,c.fit));
  let mode="",band=null;
  function clearBand(){band?.remove();band=null;}
  function switchMode(next){
    clearBand();
    panel.replaceChildren();
    mode=next;
    const drag=mode==="range";
    $("lab-picker").hidden=!drag;
    $("lab-track").hidden=!current().fit.components?.length&&!lock.has(current().parameter);
    $("lab-drag").setAttribute("aria-pressed",String(drag));
    $("lab-track").setAttribute("aria-pressed",String(mode==="track"));
    for(const canvas of [...charts,overlay].filter(Boolean)){
      canvas.classList.toggle("lab-brush",drag&&(canvas===overlay||canvas===charts[side()]));
    }
    $("lab-low").value=current().fit.start;
    $("lab-high").value=current().fit.end;
    if(mode==="track"){tracking();showTable();}
  }
  $("lab-side").onchange=()=>switchMode(mode==="track"&&!current().fit.components?.length&&!lock.has(current().parameter)?"":mode);
  $("lab-drag").onclick=()=>switchMode(mode==="range"?"":"range");
  $("lab-track").onclick=()=>switchMode(mode==="track"?"":"track");
  switchMode("");
  function geometry(canvas){
    const box=canvas.plotBox;
    if(!box)return;
    const axis=canvas===overlay&&side()===1&&box.x2?box.x2:box.x;
    const rect=canvas.getBoundingClientRect(),sx=rect.width/box.width,sy=rect.height/box.height;
    const w=sx*(box.right-box.left),left=sx*box.left;
    return {axis,left,w,top:sy*box.top,h:sy*(box.bottom-box.top),
      value:e=>axis.min+Math.max(0,Math.min(1,(e.clientX-rect.left-left)/w))*(axis.max-axis.min)};
  }
  function mark(canvas){
    clearBand();
    const g=geometry(canvas);
    if(!g||!g.w)return;
    const pos=x=>Math.min(g.w,Math.max(0,(x-g.axis.min)/(g.axis.max-g.axis.min)*g.w));
    const a=pos($("lab-low").valueAsNumber),b=pos($("lab-high").valueAsNumber);
    if(!(a<=b))return;
    const parent=canvas.parentElement;
    parent.style.position="relative";
    band=document.createElement("span");
    band.className="lab-band";
    Object.assign(band.style,{left:canvas.offsetLeft+g.left+a+"px",width:Math.max(1,b-a)+"px",
      top:canvas.offsetTop+g.top+"px",height:g.h+"px"});
    parent.append(band);
  }
  for(const canvas of [...charts,overlay].filter(Boolean)){
    let start=null;
    canvas.onpointerdown=e=>{
      if(!canvas.classList.contains("lab-brush")||!e.isPrimary||e.button!==0)return;
      const g=geometry(canvas);
      if(!g)return;
      start=g.value(e);
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove=e=>{
      if(start===null||!e.isPrimary)return;
      const end=geometry(canvas).value(e);
      $("lab-low").value=Number(Math.min(start,end).toPrecision(8));
      $("lab-high").value=Number(Math.max(start,end).toPrecision(8));
      mark(canvas);
    };
    canvas.onpointerup=e=>{
      if(start===null||!e.isPrimary)return;
      canvas.onpointermove(e);
      start=null;
      api.runAction(selection);
    };
    canvas.onpointercancel=()=>{start=null;clearBand();};
    canvas.addEventListener("plot-redrawn",()=>{if(band?.parentElement===canvas.parentElement)mark(canvas);});
  }
  on("lab-apply",()=>{mark(charts[side()]);selection();});
  for(const id of ["lab-low","lab-high"])$(id).oninput=()=>{clearBand();panel.replaceChildren();};
  function selection(){
    panel.replaceChildren();
    const c=current(),lo=$("lab-low").valueAsNumber,hi=$("lab-high").valueAsNumber;
    const rows=selectRange(records(c),lo,hi),matches=rows.filter(g=>g.hits.length);
    const label=`${c.parameter} ${lo}–${hi}`;
    panel.innerHTML=`<div class="lab-row"><strong>${esc(label)} · ${matches.length} / ${rows.length} Lots</strong>${button("lab-csv","Export CSV")}</div>
    ${matches.length?`<div class="lab-row"><label>Group name<input id="lab-name" maxlength="100" value="${esc(label)}"></label>${button("lab-save","Save group",true)}${button("lab-compare","Compare with remaining")}${!api.combinedContext.active?button("lab-screen","Screen parameters"):""}${button("lab-corr","Correlation")}</div>
    <p id="lab-saved" role="status"></p><p>Checked Lots use all eligible readings in follow-up analyses. Click a Lot for assessment.</p>`:""}
    ${table(["Use","Lot","Total N","Selected N","%","MR / Zone"],rows.map((g,i)=>`<tr>
      <td>${g.hits.length?`<input type="checkbox" aria-label="Use Lot ${esc(g.lot)}" data-use="${i}" checked>`:""}</td>
      <td><button class="lab-link" data-lot="${i}">${esc(g.lot)}</button></td>
      ${cells([g.n,g.hits.length,fmt(g.pct)])}<td>${g.hits.length?`<button class="lab-link" data-hits="${i}">Show readings</button>`:"—"}</td></tr>`))}
    <div id="lab-hits"></div>`;
    on("lab-csv",()=>csv("range-by-lot",[["Parameter","From","To","Lot","Total N","Selected N","Percent"],...rows.map(g=>[c.parameter,lo,hi,g.lot,g.n,g.hits.length,g.pct])]));
    panel.querySelectorAll("[data-lot]").forEach(b=>b.onclick=()=>api.runAction(()=>assessment(rows[+b.dataset.lot].lot,c)));
    panel.querySelectorAll("[data-hits]").forEach(b=>b.onclick=()=>{
      const g=rows[+b.dataset.hits],heads=["Lot","MR","Zone","Value","Date","Cell","Sheet"];
      const values=g.hits.map(r=>[g.lot,r.batch,r.zone,r.value,r.date===null?"":api.formatTrendDate(r.date),r.sourceCell,r.source]);
      $("lab-hits").innerHTML=`<div class="lab-row"><strong>Lot ${esc(g.lot)}</strong>${button("lab-hits-csv","Export readings")}</div>${table(heads,values.map(v=>"<tr>"+cells(v)+"</tr>"))}`;
      on("lab-hits-csv",()=>csv("selected-readings",[heads,...values]));
      $("lab-hits").scrollIntoView({block:"nearest"});
    });
    showTable();
    if(!matches.length)return;
    const checked=()=>[...panel.querySelectorAll("[data-use]:checked")].map(b=>rows[+b.dataset.use].lot);
    function update(){
      const n=checked().length;
      $("lab-compare").disabled=!n||n===rows.length;
      if($("lab-screen"))$("lab-screen").disabled=$("lab-compare").disabled;
      $("lab-save").disabled=$("lab-corr").disabled=!n;
      $("lab-saved").textContent=`${n} selected · ${rows.length-n} remaining${n===rows.length?" · Uncheck Lots to compare.":""}`;
    }
    panel.querySelectorAll("[data-use]").forEach(b=>b.onchange=update);
    update();
    on("lab-save",()=>{$("lab-saved").textContent=save($("lab-name").value,checked(),c.worksheet);});
    if($("lab-screen"))on("lab-screen",async()=>{
      const selected=new Set(checked());
      await ui.useSheet(c);
      ui.screenGroups(rows.map(r=>r.lot).filter(l=>!selected.has(l)),[...selected],["Remaining",label]);
    });
    on("lab-compare",()=>{
      const selected=new Set(checked());
      return gaussian(c.parameter,[...selected],rows.map(r=>r.lot).filter(l=>!selected.has(l)),[label,"Remaining"],c);
    });
    on("lab-corr",()=>correlation(checked(),label,c));
  }
  function tracking(){
    const c=current(),key=c.parameter,frozen=lock.get(key),components=frozen?.components||c.fit.components;
    if(!components?.length){switchMode("");return;}
    const names=components.map((_,i)=>"C"+(i+1)),colors=["#2167a2","#cf631c","#49ab88"];
    const labels=new Map();
    function indexLabels(source,items){
      for(const l of items){
        const id=JSON.stringify([source,String(l.lot)]);
        if(!labels.has(id))labels.set(id,new Set());
        labels.get(id).add(l.label||"Labelled");
      }
    }
    if(api.combinedContext.active){
      for(const id of api.combinedContext.selectedIds){
        const book=api.workbookLibrary.get(id);
        indexLabels(book.file.name,book.saved?.state.dataLabels||[]);
      }
    }else indexLabels(api.state.workbookName,api.state.dataLabels);
    const groups=new Map();
    for(const r of records(c)){
      const source=api.combinedContext.active?r.source.slice(0,r.source.lastIndexOf(" · ")):api.state.workbookName;
      const id=JSON.stringify([source,r.lot]);
      if(!groups.has(id))groups.set(id,{lot:r.lot,label:[...(labels.get(id)||[])].join(" · "),source,machine:source.match(/ZM\s*\d+/i)?.[0]||source,n:0,weights:components.map(()=>0),date:null});
      const g=groups.get(id);
      const scores=posterior(r.value,components);
      scores.forEach((v,i)=>g.weights[i]+=v);
      g.n++;
      if(Number.isFinite(r.date)&&(g.date===null||r.date<g.date)){g.date=r.date;g.inferred=r.dateFallback;}
    }
    const rows=[...groups.values()].sort((a,b)=>(a.date??Infinity)-(b.date??Infinity)||a.lot.localeCompare(b.lot,undefined,{numeric:true}));
    for(const g of rows)g.pct=g.weights.map(w=>100*w/g.n);
    panel.innerHTML=`<div class="lab-row"><strong>${esc(key)} · Component share by Lot</strong>
    ${button("lab-lock",frozen?"Unlock reference":"Lock reference distribution",!!frozen)}
    ${button("lab-track-csv","Export CSV")}</div>
    <p>${frozen?"Locked · "+esc(frozen.name):"Current fit"} · Posterior shares · * inferred date</p>
    <div class="lab-legend">${components.map((v,i)=>`<span style="border-color:${colors[i]}">${names[i]} · μ ${fmt(v.mean)} · σ ${fmt(v.sigma)} · ${fmt(100*v.weight)}%</span>`).join("")}</div>
    <div class="lab-row">${field("lab-machine","Machine")}${field("lab-labels","Lot labels")}</div><div id="lab-bars"></div>`;
    $("lab-lock").onclick=()=>{
      if(frozen)lock.delete(key);
      else lock.set(key,{name:api.gaussianSelectionLabel(c),components:components.map(v=>({...v}))});
      tracking();
    };
    fill("lab-machine",[["","All machines"],...[...new Set(rows.map(g=>g.machine))].map(m=>[m,m])]);
    fill("lab-labels",[["","All lots"],["complaint","Complaint lots"],["yes","Labelled only"],["no","Unlabelled only"]]);
    function draw(){
      const m=$("lab-machine").value,l=$("lab-labels").value;
      const visible=rows.filter(g=>(!m||m===g.machine)&&(!l||(l==="complaint"?/complaint/i.test(g.label):Boolean(g.label)===(l==="yes"))));
      const heads=["Production date","Lot","Machine","Label","N"];
      const row=g=>[g.date===null?"—":api.formatTrendDate(g.date)+(g.inferred?"*":""),g.lot,g.machine,g.label,g.n];
      $("lab-bars").innerHTML=table([...heads,"Share · 100%",...names],visible.map(g=>`<tr>${cells(row(g))}
        <td><div class="lab-stack">${g.pct.map((v,i)=>`<span title="${names[i]} ${fmt(v)}%" style="width:${v}%;background:${colors[i]}"></span>`).join("")}</div></td>
        ${cells(g.pct.map(v=>v.toFixed(1)+"%"))}</tr>`));
      on("lab-track-csv",()=>csv("component-tracking",[[...heads,...names.map(v=>v+" %"),"Parameter","Source","Reference"],...visible.map(g=>[...row(g),...g.pct,key,g.source,frozen?.name||api.gaussianSelectionLabel(c)])]));
    }
    $("lab-machine").onchange=$("lab-labels").onchange=draw;
    draw();
  }
}
