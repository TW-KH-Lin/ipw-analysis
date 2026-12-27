import test from "node:test";
import assert from "node:assert/strict";
import {compare,tail,rankTests,posterior,monitor,selectRange} from "./lab-stats.js";
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-8,`${x} vs ${y}`);

test("Welch probability, difference CI, signed effect and missing groups",()=>{
  near(tail(2.22813885196,10),.05);
  const c=compare([1,2,3],[2,3,4]);
  near(c.p,.28786413472669);
  near(c.ci[0],-1.2669579355);
  near(c.d,1);
  assert.equal(compare([1],[2,3]).p,null);
  assert.equal(compare([1,1],[2,2]).p,null);
  assert.equal(compare([-1,1],[2,3]).percent,null);
  assert.equal(compare([],[]).delta,null);
});
test("BH uses only tested parameters and preserves absolute effect ranking",()=>{
  const results=rankTests([{p:.04,d:-3},{p:.01,d:1},{p:.03,d:2},{p:null,d:null}]);
  assert.deepEqual(results.map(r=>r.d),[-3,2,1,null]);
  near(results[0].q,.04);near(results[1].q,.04);near(results[2].q,.03);
});
test("Fixed mixture is stable in the tails and preserves the component priors",()=>{
  const c=[{mean:-1,sigma:1,weight:.25},{mean:1,sigma:1,weight:.75}];
  near(posterior(0,c)[1],.75);
  near(posterior(1000,c)[1],1);
});
test("Selection includes endpoints, keeps unmatched Lots, and counts all MRs",()=>{
  const rows=selectRange([1,2,3,4].map(value=>({lot:value===4?"B":"A",value})),1,2);
  assert.deepEqual(rows.map(g=>[g.lot,g.n,g.hits.length]),[["A",3,2],["B",1,0]]);
  assert.throws(()=>selectRange([],3,1));
});
test("Signals start after baseline and constant data does not trigger a shift",()=>{
  const result=monitor([1,2,3,1,2,3,12,12,12,12],6);
  assert.equal(result.split,6);
  assert.ok(result.points.slice(0,6).every(p=>!p.flag));
  assert.equal(result.points[6].flag,"EWMA + CUSUM");
  assert.equal(monitor(Array(10).fill(2),3).split,null);
  assert.throws(()=>monitor([1,2,3],3));
});
