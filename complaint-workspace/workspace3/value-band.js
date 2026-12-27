import {buildCorrelation} from "../analysis.js?v=22";
import {moments} from "./lab-stats.js?v=184";

// The frozen v182 analysis module returns only band means. Retain the
// per-Lot means here long enough to calculate between-Lot sample SD.
export function buildValueBandCorrelation(headers, rows, xParameter, yParameter, scope, groupAxis, bandWidth, minimumLots) {
  const width=Number(bandWidth), minLots=Number(minimumLots);
  if(!Number.isFinite(width)||width<=0)throw new Error("Band width must be greater than zero.");
  if(!Number.isInteger(minLots)||minLots<2)throw new Error("Minimum Lots per band must be a whole number of at least two.");
  if(groupAxis!=="x"&&groupAxis!=="y")throw new Error("Choose X or Y as the grouping axis.");
  const raw=buildCorrelation(headers,rows,xParameter,yParameter,scope,"keep",0);
  const bands=new Map();
  for(const pair of raw.included){
    const lower=Math.floor(pair[groupAxis]/width)*width;
    const key=Number(lower.toPrecision(12));
    if(!bands.has(key))bands.set(key,{lower,lots:new Map(),n:0});
    const band=bands.get(key),lot=String(pair.lot).trim();
    band.n++;
    if(!lot)continue;
    if(!band.lots.has(lot))band.lots.set(lot,{x:0,y:0,n:0});
    const sums=band.lots.get(lot);
    sums.n++;
    sums.x+=pair.x;
    sums.y+=pair.y;
  }
  const pairs=[...bands.values()].sort((a,b)=>a.lower-b.lower).map(({lower,lots,n})=>{
    const sums=[...lots.values()];
    const x=moments(sums.map(s=>s.x/s.n)).mean;
    const {mean:y,sd}=moments(sums.map(s=>s.y/s.n));
    const included=lots.size>=minLots;
    return {
      lot:[...lots.keys()].join(", "),batch:n,zone:lower+"–"+(lower+width),
      lotCount:lots.size,measurementN:n,bandLower:lower,bandUpper:lower+width,
      x,y,sd,low:sd===null?null:y-sd,high:sd===null?null:y+sd,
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
    groupAxis,bandWidth:width,minimumLots:minLots,rawN:included.length,
    slope,intercept:slope===null?null:my-slope*mx,r:xx>0&&yy>0?xy/Math.sqrt(xx*yy):null};
}

export function bandTable(pairs){
  return [
    ["Band start","Band end","Lots N","Measurements N","Average X","Average Y","Y SD","Y − SD","Y + SD","Status"],
    ...pairs.map(p=>[p.bandLower,p.bandUpper,p.lotCount,p.measurementN,p.x,p.y,p.sd,p.low,p.high,
      p.included?"Included":"Excluded: "+p.exclusionReason])
  ];
}
