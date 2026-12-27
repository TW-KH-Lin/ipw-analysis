// Statistics use one observation per Lot unless explicitly passed individual readings.
export function moments(values) {
  let n=0, mean=0, ss=0;
  for(const x of values) {
    const delta=x-mean;
    mean+=delta/++n;
    ss+=delta*(x-mean);
  }
  return {n,mean:n?mean:null,sd:n>1?Math.sqrt(Math.max(0,ss)/(n-1)):null};
}

// Student's two-sided tail via the regularized incomplete beta function.
function logGamma(x) {
  const c=[676.5203681218851,-1259.1392167224028,771.3234287776531,-176.6150291621406,
    12.507343278686905,-0.13857109526572012,9.984369578019572e-6,1.5056327351493116e-7];
  const sum=c.reduce((s,v,i)=>s+v/(x+i),0.9999999999998099);
  return 0.9189385332046727+(x-.5)*Math.log(x+6.5)-(x+6.5)+Math.log(sum);
}
function fraction(a,b,x) {
  const safe=x=>Math.abs(x)<1e-300?1e-300:x;
  let c=1,d=1/safe(1-(a+b)*x/(a+1)),result=d;
  for(let m=1;m<=400;m++) {
    const k=a+2*m;
    let ratio;
    for(const coefficient of [m*(b-m)*x/((k-1)*k),-(a+m)*(a+b+m)*x/(k*(k+1))]) {
      d=1/safe(1+coefficient*d);
      c=safe(1+coefficient/c);
      ratio=c*d;
      result*=ratio;
    }
    if(Math.abs(ratio-1)<1e-13)return result;
  }
  throw Error("Student probability did not converge.");
}
export function tail(t,df) {
  const a=df/2,b=.5,x=df/(df+t*t);
  if(x===0||x===1)return x;
  const scale=Math.exp(logGamma(a+b)-logGamma(a)-logGamma(b)+a*Math.log(x)+b*Math.log1p(-x));
  return Math.max(0,Math.min(1,x<(a+1)/(a+b+2)?scale*fraction(a,b,x)/a:1-scale*fraction(b,a,1-x)/b));
}
export function compare(reference,target) {
  const a=moments(reference),b=moments(target);
  const delta=a.n&&b.n?b.mean-a.mean:null;
  const out={a,b,delta,percent:delta!==null&&a.mean?100*delta/a.mean:null,p:null,q:null,d:null,ci:null};
  if(a.n<2||b.n<2)return out;
  const u=a.sd**2/a.n,v=b.sd**2/b.n,se=Math.sqrt(u+v);
  if(!se)return out;
  const df=(u+v)**2/(u*u/(a.n-1)+v*v/(b.n-1));
  let lo=0,hi=13; // df >= 1
  for(let i=0;i<42;i++){
    const mid=(lo+hi)/2;
    if(tail(mid,df)>.05)lo=mid;else hi=mid;
  }
  out.p=tail(delta/se,df);
  out.d=delta/Math.sqrt(((a.n-1)*a.sd**2+(b.n-1)*b.sd**2)/(a.n+b.n-2));
  out.ci=[delta-hi*se,delta+hi*se];
  return out;
}
export function rankTests(rows) {
  const valid=rows.filter(r=>Number.isFinite(r.p)).sort((a,b)=>a.p-b.p);
  let min=1;
  for(let i=valid.length-1;i>=0;i--) {
    min=Math.min(min,valid[i].p*valid.length/(i+1));
    valid[i].q=min;
  }
  const score=r=>r.d===null?-1:Math.abs(r.d);
  return rows.sort((a,b)=>score(b)-score(a));
}

export function posterior(value,components) {
  const scores=components.map(c=>Math.log(c.weight)-Math.log(c.sigma)-.5*((value-c.mean)/c.sigma)**2);
  const peak=Math.max(...scores);
  const weights=scores.map(s=>Math.exp(s-peak)),sum=weights.reduce((a,b)=>a+b,0);
  if(!(sum>0))throw Error("Invalid component weights or spread.");
  return weights.map(w=>w/sum);
}
export function selectRange(records,lo,hi) {
  if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo>hi)throw Error("Check the lower and upper limits.");
  const groups=new Map();
  for(const r of records){
    if(!r.lot||!Number.isFinite(r.value))continue;
    if(!groups.has(r.lot))groups.set(r.lot,{lot:r.lot,n:0,hits:[]});
    const g=groups.get(r.lot);
    g.n++;
    if(r.value>=lo&&r.value<=hi)g.hits.push(r);
  }
  return [...groups.values()].map(g=>({...g,pct:100*g.hits.length/g.n})).sort((a,b)=>b.pct-a.pct);
}

// One exploratory split maximizing the between-segment sum of squares.
export function monitor(values,k,min=3) {
  if(!Number.isInteger(k)||k<2||k>=values.length||values.length<2*min)
    throw Error("Use at least six dated Lots and a baseline of 2 to N − 1 Lots.");
  const base=moments(values.slice(0,k)),center=moments(values).mean;
  let best=0,split=null,sum=0,ewma=base.mean,plus=0,minus=0;
  const points=values.map((v,i)=>{
    const n=i+1;
    sum+=v-center;
    if(n>=min&&values.length-n>=min){
      const gain=sum*sum*values.length/(n*(values.length-n));
      if(gain>best){best=gain;split=n;}
    }
    if(i<k||!base.sd)return {v,flag:""};
    const z=(v-base.mean)/base.sd;
    plus=Math.max(0,plus+z-.5);
    minus=Math.min(0,minus+z+.5);
    ewma=.2*v+.8*ewma;
    const limit=3*base.sd*Math.sqrt(.2/1.8*(1-.8**(2*(n-k))));
    const flag=[Math.abs(ewma-base.mean)>limit?"EWMA":"",plus>=5||minus<=-5?"CUSUM":""].filter(Boolean).join(" + ");
    return {v,ewma,plus,minus,limit,flag};
  });
  return {base,points,split};
}
