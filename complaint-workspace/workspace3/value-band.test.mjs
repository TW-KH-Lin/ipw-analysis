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
