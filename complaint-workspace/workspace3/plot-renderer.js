// Coordinates and styling live here so the editor, applied plot and PNG use the same scales.
const day = 86400000;
const date = value => new Date(value).toISOString().slice(0,10);
export const inputValue = (value, axis) => axis.date ? date(value) : String(+value.toPrecision(12));

export function bounds(axis, style={}) {
  const values = ["min","max"].map(key => {
    const raw = style[key];
    if (raw == null || raw === "") return axis[key];
    return axis.date ? Date.parse(raw)+(key==="max" ? day-1 : 0) : Number(raw);
  });
  const [min,max] = values;
  if (!values.every(Number.isFinite) || !(max>min) || !Number.isFinite(max-min))
    throw new Error("Enter a minimum below the maximum for "+axis.name+".");
  return {min,max};
}

// Use the same numeric grid in the editor, result and PNG, regardless of canvas size.
export function numericTicks(axis, target=6) {
  const {min,max,name,integer}=axis;
  const span=max-min;
  const manual=axis.step!=null && axis.step!=="";
  let step=Number(axis.step);
  if(manual){
    if(!Number.isFinite(step)||step<=0)throw new Error(name+" interval must be positive.");
    if(integer&&!Number.isInteger(step))throw new Error(name+" interval must be a whole number.");
  } else {
    const raw=span/target;
    const base=10**Math.floor(Math.log10(raw));
    const multiple=raw/base;
    step=(multiple<1.5?1:multiple<3.5?2:multiple<7.5?5:10)*base;
    if(integer)step=Math.max(1,step);
  }
  if(!(step>0)||min+step===min||span/step>200)
    throw new Error("Increase the "+name+" interval (maximum 200 divisions).");
  // Manual spacing starts at the lower bound. Integer ticks never round data or limits.
  const first=manual?(integer?Math.ceil(min):min):Math.ceil(min/step-1e-10)*step;
  if(first>max)throw new Error("No integer ticks in the "+name+" range. Widen it or turn off integer ticks.");
  const count=Math.floor((max-first)/step+1e-9);
  return Array.from({length:count+1},(_,i)=>{
    const value=first+i*step;
    const x=Math.abs(value)<step*1e-10?0:Number(value.toPrecision(14));
    return [x,String(x)];
  });
}

function ticks(axis,n) {
  const {min,max} = axis;
  if (axis.cats) return axis.cats.map((label,i)=>[i+1,label]).filter(([x])=>x>=min && x<=max);
  if (axis.date) {
    const days=Math.floor((max-min)/day);
    return Array.from({length:Math.min(n,days)+1},(_,i)=>{
      const x=min+Math.round(days*i/Math.max(1,Math.min(n,days)))*day;
      return [x,date(x)];
    });
  }
  return axis.numericGrid;
}
const dash = {solid:[],dashed:[8,5],dotted:[2,4],"dash-dot":[9,4,2,4]};
const ink="#152330";

export function render(canvas, model, style={}, size) {
  const width = size?.width || Math.max(270,Math.round(canvas.getBoundingClientRect().width));
  const height = size?.height || Math.max(300,Math.round(canvas.getBoundingClientRect().height));
  const ratio = size?.ratio ?? Math.max(1,Math.min(2,window.devicePixelRatio || 1));
  const axes = Object.fromEntries(Object.entries(model.axes).map(([k,a])=>{
    const edit = style.axes?.[k];
    const axis={...a,...bounds(a,edit),label:edit?.label??a.label,step:edit?.step,integer:edit?.integer??a.integer};
    if(!axis.cats&&!axis.date)axis.numericGrid=numericTicks(axis,k==="y"?5:6);
    return [k,axis];
  }));
  const shown = model.traces.map(t=>({...t,...style.traces?.[t.id]})).filter(t=>t.visible!==false);
  if(!shown.length) throw new Error("Select at least one trace.");
  canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
  const c=canvas.getContext("2d");
  c.scale(ratio,ratio);
  c.fillStyle="white";c.fillRect(0,0,width,height);
  const small=width<500, fs=small?11:width>900?15:13;
  const text=(s,x,y,align="left",font=fs,bold=false,max=width-16,color=ink)=>{
    c.font=(bold?"600 ":"")+font+"px Arial, sans-serif";c.textAlign=align;
    c.fillStyle=color;c.fillText(s,x,y,Math.max(1,max));
  };
  let top=6;
  if(style.title??model.title) {
    top+=fs+5;text(style.title??model.title,width/2,top,"center",fs+3,true);top+=5;
  }
  const visibleGroups=model.groups?.filter(g=>shown.some(t=>t.group===g.id))||[];
  const notes=model.overlay&&!style.stats?[]:[...(model.notesFor?.(shown)||model.notes||[]), ...visibleGroups.flatMap(g=>g.notes)];
  if(small) {
    for(let i=0;i<notes.length;i++)notes[i]=notes[i].replaceAll("Comparison ","B").replaceAll("Primary","A")
      .replace(/ · [^·]+\.xls[xmb]? · /i," · ").replaceAll("Fitted overlap","Overlap");
  }
  for(const note of notes) {
    top+=fs+4;text(note,width/2,top,"center",fs-1,false,width-14,"#37495d");
  }
  if(style.legend!==false && model.overlay && !style.fullLegend){
    // One key per visible dataset. The trace controls already identify the individual series.
    const count=visibleGroups.length;
    const slot=Math.min((width-8)/count,Math.max(164,width*.25));
    visibleGroups.forEach((g,i)=>{
      const items=shown.filter(t=>t.group===g.id);
      const label=style.labels?.[g.id]??g.short;
      const key=items.find(t=>t.role==="fit")||items[0];
      const x=(width-slot*count)/2+i*slot+3;
      const swatch=small?12:24;
      const palette=[...new Set([key.color,...items.map(t=>t.color)])];
      palette.forEach((color,j)=>line(x+j*swatch/palette.length,top+fs-4,x+(j+1)*swatch/palette.length,top+fs-4,color,4));
      text(label,x+swatch+6,top+fs,"left",fs,true,slot-swatch-12);
    });
    top+=fs+5;
  } else if(style.legend!==false) {
    const labels=shown.filter(t=>t.label);
    const cols=small&&model.compactLegend&&labels.length===4?2:Math.max(1,Math.min(labels.length,Math.floor((width-10)/(small?(model.compactLegend?90:122):158))));
    const rows=Math.ceil(labels.length/cols);
    const slot=(width-12)/cols;
    labels.forEach((t,i)=>{
      const x=8+(i%cols)*slot,y=top+fs+3+Math.floor(i/cols)*(fs+6);
      c.fillStyle=c.strokeStyle=t.color;c.lineWidth=t.width||2.5;
      if(t.kind==="bar") c.fillRect(x,y-9,15,9);
      else if(t.kind==="error"&&t.horizontal)horizontalErrorBar(c,x+1,x+15,y-4);
      else if(t.kind==="error")errorBar(c,x+8,y-10,y+2);
      else if(t.kind==="points"){c.beginPath();c.arc(x+8,y-4,3,0,Math.PI*2);c.fill();}
      else {c.setLineDash(dash[t.pattern]||[]);c.beginPath();c.moveTo(x,y-4);c.lineTo(x+17,y-4);c.stroke();c.setLineDash([]);}
      text(t.label,x+22,y,"left",fs-1,false,slot-28);
    });
    top+=rows*(fs+6)+4;
  }
  top+=axes.x2?2*fs+28:12;
  const left=small?54:78,right=width-(axes.x.date?42:small?20:34),bottom=height-(small?48:58);
  const w=right-left,h=bottom-top;
  if(h<120) return render(canvas,model,style,{width,height:height+140,ratio});
  canvas.plotBox={width,height,left,right,top,bottom,x:axes.x,x2:axes.x2};
  canvas.dispatchEvent(new Event('plot-redrawn'));
  const X=(x,a=axes.x)=>left+(x-a.min)/(a.max-a.min)*w;
  const Y=y=>bottom-(y-axes.y.min)/(axes.y.max-axes.y.min)*h;
  function line(x,y,u,v,color=ink,lw=1){
    c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.strokeStyle=color;c.lineWidth=lw;c.stroke();
  };
  // Keep the full set of ticks and grid lines even where labels must be thinned.
  const yTicks=ticks(axes.y,5);
  const yStride=Math.max(1,Math.ceil((yTicks.length-1)*(fs+3)/h));
  for (const [index,[value,label]] of yTicks.entries()) {
    const y=Y(value);
    if(style.grid!==false)line(left,y,right,y,"#dbe1e6");
    line(left-5,y,left,y);if(index%yStride===0)text(label,left-8,y+fs*.35,"right",fs,true,left-28);
  }
  for(const side of ["x","x2"]) {
    const a=axes[side];if(!a)continue;
    const second=side==="x2", y=second?top:bottom, dir=second?-1:1;
    const count=Math.max(1,Math.min(7,Math.floor(w/(a.date?108:small?52:78))));
    const xTicks=ticks(a,count);
    c.font="600 "+fs+"px Arial, sans-serif";
    const slot=Math.max(1,...xTicks.map(([,label])=>Math.min(c.measureText(label).width,small?38:64)+7));
    const stride=a.numericGrid?Math.max(1,Math.ceil((xTicks.length-1)*slot/w)):1;
    for(const [index,[value,label]] of xTicks.entries()){
      const x=X(value,a);
      if(!second && style.grid!==false && !a.cats)line(x,top,x,bottom,"#e8edf1");
      line(x,y,x,y+dir*5);if(index%stride===0)text(label,x,second?y-9:y+fs+8,"center",fs,true,a.date?86:small?38:64);
    }
    text(a.label,left+w/2,second?y-2*fs-5:height-9,"center",fs+2,true,w);
  }
  c.save();c.translate(fs+2,top+h/2);c.rotate(-Math.PI/2);
  text(axes.y.label,0,0,"center",fs+2,true,h);c.restore();
  c.save();c.beginPath();c.rect(left,top,w,h);c.clip();
  const bars=shown.filter(t=>t.grouped);
  for(const t of shown) {
    const a=axes[t.axis||"x"], x=v=>X(v,a);
    c.save();c.lineWidth=t.width||2.3;c.lineJoin=c.lineCap="round";
    c.strokeStyle=c.fillStyle=t.color;c.setLineDash(dash[t.pattern]||[]);
    c.globalAlpha=t.opacity??1;
    const dot=(px,py,r)=>{c.beginPath();c.arc(px,py,r,0,Math.PI*2);c.fill();};
    if(t.kind==="bar"){
      const span=.74/(t.grouped?bars.length:1);
      const shift=t.grouped?-.37+span*(.5+bars.indexOf(t)):0;
      for(const p of t.data){
        if(!Number.isFinite(p.y))continue;
        const x1=x(p.lo??(p.x+shift-span/2)),x2=x(p.hi??(p.x+shift+span/2));
        c.fillRect(x1+.35,Y(p.y),Math.max(.4,x2-x1-.7),Y(0)-Y(p.y));
        if(Number.isFinite(p.sd)) errorBar(c,x(p.x+shift),Y(p.y-p.sd),Y(p.y+p.sd));
        if(t.values)text(p.y.toFixed(2),x(p.x),Y(p.y)-5,"center",fs-1,true,Math.max(10,x2-x1),ink);
        c.fillStyle=t.color;
      }
    } else if(t.kind==="error"&&t.horizontal){
      for(const p of t.data) if(Number.isFinite(p.xLow)&&Number.isFinite(p.xHigh))horizontalErrorBar(c,x(p.xLow),x(p.xHigh),Y(p.y));
    } else if(t.kind==="error"){
      for(const p of t.data) if(Number.isFinite(p.low)&&Number.isFinite(p.high))errorBar(c,x(p.x),Y(p.low),Y(p.high));
    } else if(t.kind==="points"){
      for(const p of t.data)if(Number.isFinite(p.x)&&Number.isFinite(p.y))dot(x(p.x),Y(p.y),t.width||2.5);
    } else if(t.kind==="vertical"){
      for(const v of t.data)if(Number.isFinite(v)){c.beginPath();c.moveTo(x(v),top);c.lineTo(x(v),bottom);c.stroke();}
    } else {
      c.beginPath();let prev;
      function point(p) {
        if(!Number.isFinite(p.x)||!Number.isFinite(p.y)){prev=null;return;}
        if(!prev||prev.group!==p.group)c.moveTo(x(p.x),Y(p.y));else c.lineTo(x(p.x),Y(p.y));
        prev=p;
      }
      if(t.fn){
        const n=t.straight?1:Math.max(1400,Math.ceil(w*2));
        const xs=Array.from({length:n+1},(_,i)=>a.min+(a.max-a.min)*i/n);
        // Keep narrow fitted components visible even when sigma is below a screen pixel.
        for(const peak of t.peaks||[]){
          if(peak.sigma>0 && peak.sigma<12*(a.max-a.min)/n){
            for(let j=-80;j<=80;j++){
              const v=peak.mean+j*peak.sigma/16;
              if(v>a.min && v<a.max)xs.push(v);
            }
          }
        }
        if(xs.length>n+1)xs.sort((a,b)=>a-b);
        for(const v of xs)point({x:v,y:t.fn(v)});
      } else t.data.forEach(point);
      c.stroke();
      if(t.markers)for(const p of t.data) if(Number.isFinite(p.x)&&Number.isFinite(p.y))dot(x(p.x),Y(p.y),2.1);
    }
    c.restore();
  }
  c.restore();c.lineWidth=1.5;c.strokeStyle=ink;c.strokeRect(left,top,w,h);
}

function horizontalErrorBar(ctx,x1,x2,y){
  ctx.beginPath();ctx.moveTo(x1,y);ctx.lineTo(x2,y);
  for(const x of [x1,x2]){ctx.moveTo(x,y-4);ctx.lineTo(x,y+4);}
  ctx.stroke();
}

function errorBar(ctx,x,y1,y2){
  ctx.beginPath();ctx.moveTo(x,y1);ctx.lineTo(x,y2);
  for(const y of [y1,y2]){ctx.moveTo(x-4,y);ctx.lineTo(x+4,y);}
  ctx.stroke();
}
