import {buildCorrelation} from "../analysis.js?v=22";
import {moments} from "./lab-stats.js?v=184";

const methods={
  lot:{label:"Equal Lot Weight",unit:"Lot means"},
  raw:{label:"Raw Pooled Weight",unit:"MR × Zone pairs"},
  mr:{label:"Equal MR Weight",unit:"MR means (Lot + MR)"}
};

// Assign raw pairs to bands first. Average only the paired readings inside
// each band, so an MR may contribute to more than one band.
export function buildValueBandCorrelation(headers, rows, xParameter, yParameter, scope, groupAxis, bandWidth, minimumLots, method="lot") {
  if(!Object.hasOwn(methods,method))throw new Error("Choose an averaging method.");
  const width=Number(bandWidth), minLots=Number(minimumLots);
  if(!Number.isFinite(width)||width<=0)throw new Error("Band width must be greater than zero.");
  if(!Number.isInteger(minLots)||minLots<2)throw new Error("Minimum Lots per band must be a whole number of at least two.");
  if(groupAxis!=="x"&&groupAxis!=="y")throw new Error("Choose X or Y as the grouping axis.");
  const raw=buildCorrelation(headers,rows,xParameter,yParameter,scope,"keep",0);
  const bands=new Map();
  let skipped=0;
  for(const pair of raw.included){
    const lot=String(pair.lot??"").trim(),mr=String(pair.batch??"").trim();
    if(!lot||(method==="mr"&&!mr)){skipped++;continue;}
    const ratio=pair[groupAxis]/width;
    // Keep decimal boundaries such as 0.3 / 0.1 in the upper band.
    const nearest=Math.round(ratio);
    const index=Math.abs(ratio-nearest)<=Number.EPSILON*Math.abs(ratio)*2?nearest:Math.floor(ratio);
    if(!bands.has(index))bands.set(index,{index,lots:new Set(),mrs:new Set(),units:new Map(),n:0});
    const band=bands.get(index);
    band.lots.add(lot);
    const mrKey=mr?JSON.stringify([lot,mr]):null;
    if(mrKey)band.mrs.add(mrKey);
    const key=method==="raw"?band.n:method==="mr"?mrKey:lot;
    band.n++;
    if(!band.units.has(key))band.units.set(key,{x:0,y:0,n:0});
    const sums=band.units.get(key);
    sums.n++;
    sums.x+=pair.x;
    sums.y+=pair.y;
  }
  if(!bands.size&&skipped)throw new Error(method==="mr"?"Equal MR Weight requires Lot and MR N for each pair.":"No paired values with a Lot number.");
  const pairs=[...bands.values()].sort((a,b)=>a.index-b.index).map(({index,lots,mrs,units,n})=>{
    const lower=index*width,upper=(index+1)*width;
    const sums=[...units.values()];
    const {mean:x,sd:xSD}=moments(sums.map(s=>s.x/s.n));
    const {mean:y,sd}=moments(sums.map(s=>s.y/s.n));
    const included=lots.size>=minLots;
    return {
      lot:[...lots].join(", "),batch:n,zone:lower+"–"+upper,
      lotCount:lots.size,mrCount:mrs.size,measurementN:n,unitCount:units.size,bandLower:lower,bandUpper:upper,
      x,xSD,xLow:xSD===null?null:x-xSD,xHigh:xSD===null?null:x+xSD,
      y,sd,low:sd===null?null:y-sd,high:sd===null?null:y+sd,
      included,exclusionReason:included?"":"Fewer than "+minLots+" Lots"
    };
  });
  const included=pairs.filter(p=>p.included);
  if(included.length<3)throw new Error("Fewer than three value bands meet the minimum Lot requirement.");
  // Each eligible band remains one unweighted observation in the regression.
  const mx=moments(included.map(p=>p.x)).mean,my=moments(included.map(p=>p.y)).mean;
  let xx=0,yy=0,xy=0;
  for(const p of included){
    xx+=(p.x-mx)**2;
    yy+=(p.y-my)**2;
    xy+=(p.x-mx)*(p.y-my);
  }
  const slope=xx>0?xy/xx:null;
  return {pairs,included,totalN:pairs.length,excludedN:pairs.length-included.length,rawSourceN:raw.rawN,
    method,methodLabel:methods[method].label,unit:methods[method].unit,skipped,
    groupAxis,bandWidth:width,minimumLots:minLots,rawN:included.length,
    slope,intercept:slope===null?null:my-slope*mx,r:xx>0&&yy>0?xy/Math.sqrt(xx*yy):null};
}

export function bandTable(pairs){
  return [
    ["Band start","Band end","Lots N","Measurements N","Average X","Average Y","Y SD","Y − SD","Y + SD","X SD","X − SD","X + SD","MRs N","Units N","Status"],
    ...pairs.map(p=>[p.bandLower,p.bandUpper,p.lotCount,p.measurementN,p.x,p.y,p.sd,p.low,p.high,p.xSD,p.xLow,p.xHigh,p.mrCount,p.unitCount,
      p.included?"Included":"Excluded: "+p.exclusionReason])
  ];
}
