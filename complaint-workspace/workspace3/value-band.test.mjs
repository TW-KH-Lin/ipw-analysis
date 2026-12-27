import test from "node:test";
import assert from "node:assert/strict";
import {buildValueBandCorrelation as original} from "../analysis.js?v=22";
import {buildValueBandCorrelation,bandTable} from "./value-band.js";
const headers=["Lot","N","X_1","Y_1"];
const rows=[["A",1,1,1],["A",2,1,3],["B",1,1,6],["A",3,2,4],["B",2,2,4],
  ["A",4,3,7],["B",3,3,10],["C",1,3,13],["C",2,4,0]];
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-10);
test("Each Lot has equal weight despite different numbers of readings",()=>{
  const args=[headers,rows,"X","Y","all","x",1,2];
  const result=buildValueBandCorrelation(...args),previous=original(...args);
  const [a,b,c,one]=result.pairs;
  assert.equal(a.y,4);
  near(a.sd,Math.sqrt(8));near(a.low,4-Math.sqrt(8));near(a.high,4+Math.sqrt(8));
  assert.equal(b.sd,0);assert.equal(c.sd,3);
  assert.equal(one.sd,null);assert.equal(one.low,null);assert.equal(one.high,null);
  assert.equal(result.included.length,3);
  for(const key of ["slope","intercept","r"])near(result[key],previous[key]);
  assert.deepEqual(bandTable(result.pairs)[1].slice(5,9),[4,a.sd,a.low,a.high]);
});
test("Grouping on Y still computes vertical SD, including negative values",()=>{
  const input=[-4,0,4].flatMap(y=>[["A",1,10,y],["B",1,12,y+1]]);
  const result=buildValueBandCorrelation(headers,input,"X","Y","all","y",2,2);
  assert.equal(result.included[0].y,-3.5);
  for(const p of result.included)near(p.sd,Math.SQRT1_2);
  assert.equal(result.slope,null);
});

const zoned=["Lot","N","X_1","Y_1","X_2","Y_2"];
// Same MR number in two Lots. A1 supplies two Zones, A2 and B1 only one.
const unequal=[0,10,20].flatMap(k=>[
  ["A",1,k+1,2,k+3,6],["A",2,k+5,10,null,null],["B",1,k+9,18,null,null]
]);
for(const [method,unitCount,x,variance] of [
  ["lot",2,6,18],          // Lot means 3, 9
  ["mr",3,16/3,37/3],     // MR means 2, 5, 9
  ["raw",4,4.5,35/3]      // Individual observations 1, 3, 5, 9
]){
  test(method+" weighting uses the same units for both means and both SDs",()=>{
    const r=buildValueBandCorrelation(zoned,unequal,"X","Y","all","x",10,2,method);
    const p=r.included[0];
    assert.deepEqual([p.lotCount,p.mrCount,p.measurementN,p.unitCount],[2,3,4,unitCount]);
    near(p.x,x);near(p.y,2*x);near(p.xSD,Math.sqrt(variance));near(p.sd,2*Math.sqrt(variance));
    near(p.xLow,x-p.xSD);near(p.xHigh,x+p.xSD);
    const [names,data]=bandTable(r.included);
    near(data[names.indexOf("X SD")],p.xSD);near(data[names.indexOf("Y SD")],p.sd);
    const reversed=buildValueBandCorrelation(zoned,unequal,"Y","X","all","y",10,2,method);
    near(reversed.included[0].sd,p.xSD);near(reversed.included[0].xSD,p.sd);
    assert.throws(()=>buildValueBandCorrelation(zoned,unequal,"X","Y","all","x",10,3,method),/minimum Lot/);
  });
}
test("Each MR contributes only its matched Zones inside each band",()=>{
  const input=[["A",1,1,1,11,101],["B",1,3,3,13,103],["A",2,21,2,100,null],["B",2,22,6,null,1]];
  const r=buildValueBandCorrelation(zoned,input,"X","Y","all","x",10,2,"mr");
  assert.deepEqual(r.included.map(p=>p.y),[2,102,4]);
  assert.equal(r.rawSourceN,6);
});
test("Missing MR IDs are skipped only for MR weighting and minimum Lots is enforced",()=>{
  const input=[...rows,["D","",1,8]];
  const run=method=>buildValueBandCorrelation(headers,input,"X","Y","all","x",1,2,method);
  assert.equal(run("mr").skipped,1);assert.equal(run("raw").skipped,0);
  assert.equal(run("mr").included[0].lotCount,2);assert.equal(run("lot").included[0].lotCount,3);
  assert.throws(()=>run("unknown"),/averaging method/);
});
test("Decimal bands include values on their lower edge",()=>{
  const input=[-.3,0,.3].flatMap(x=>[["A",1,x,1],["B",1,x+.01,2]]);
  const r=buildValueBandCorrelation(headers,input,"X","Y","all","x",.1,2,"raw");
  assert.equal(r.included.length,3);near(r.included[2].bandLower,.3);
});
