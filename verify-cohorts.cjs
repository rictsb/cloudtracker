/* Cohort run-off gate (spec §6k).
   1. The engine reproduces an outside model: FundaAI's nine-cohort CoreWeave note (2 Dec 2026) as replicated in the owner's
      workbook, six scenarios, on the workbook's own stub-plus-annual grid. The fixture below is a test input only — it is
      not the tracker's view of CoreWeave and none of it is read by the app.
   2. Every name with a page.cohorts block ties to its own research page: megawatts, the capex calendar, the opening balance
      sheet, revenue quarter by quarter to the page horizon, and the generated payload. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const base=__dirname;process.env.CT_ROOT=base;
const C=require(path.join(base,'cohort-core.js'));
const near=(a,b,tol,label)=>assert.ok(Math.abs(a-b)<=tol,`${label}: ${a} != ${b} (±${tol})`);
const sum=a=>a.reduce((x,y)=>x+y,0);
let checks=0;const eq=(a,b,label,tol=6e-4)=>{near(a,b,tol,label);checks++;};

/* ---------- 1. FundaAI fixture ---------- */
const GRID=[{s:2026.75,e:2027,label:'4Q26'},...Array.from({length:10},(_,i)=>({s:2027+i,e:2028+i,label:String(2027+i)}))];
const pad=a=>GRID.map((_,p)=>a[p]||0);
// price indices by bucket and period under price convergence (the workbook's forward-curve deck)
const NEW_LT={1:[1.2431,1.1351,.955,.8206,.7385,.6647,.5982,.5384,.4845,.4361,.3925],2:[2.3202,2.0974,1.7261,1.4614,1.3153,1.1838,1.0654,.9588,.863,.7767,.699],
  3:[1.4134,1.3492,1.2421,1.1275,1.0148,.9133,.822,.7398,.6658,.5992,.5393],4:[1,.9545,.8788,.7977,.718,.6462,.5815,.5234,.4711,.4239,.3816]};
const NEW_ST=[1,.9545,.8788,.7977,.718,.6462,.5815,.5234,.4711,.4239,.3816];
const RELEASE={1:[1.7827,1.6277,1.3695,1.1767,1.0591,.9532,.8578,.7721,.6948,.6254,.5628],2:[3.3273,3.0078,2.4753,2.0957,1.8862,1.6975,1.5278,1.375,1.2375,1.1138,1.0024],
  3:[2.0269,1.9347,1.7812,1.6169,1.4552,1.3097,1.1787,1.0609,.9548,.8593,.7734],4:[1.435,1.3697,1.261,1.1447,1.0302,.9272,.8345,.751,.6759,.6083,.5475]};
// id, MW, bucket, long-term $m per MW-yr, long-term share, sold share of it, billing start, contract end, rent start, signing period, original capex $m per MW
const FUNDA=[['C1',155,1,9.5545,1,1,2024,2028,2024,1,20],['C2',205,1,9.4407,1,1,2024,2029,2024,1,20],['C3',490,2,7.7088,1,1,2025.5,2030.5,2025.5,1,26.5],
  ['C4',650,3,15.9432,1,1,2026.25,2031.25,2026.25,1,40.04],['C5',200,3,15.9432,1,1,2026.862,2031.862,2026.5,1,40.04],['C6',150,4,22.5198,1,1,2027,2032,2026.75,2,40.04],
  ['C7',700,4,22.5198,1,1,2027.6,2032.6,2027.3,2,40.04],['C8',380,4,22.5198,1,1,2027.842,2032.842,2027.67,2,40.04],['C9',1670,4,22.5198,.7,.43,2028.5,2033.5,2028.25,3,40.04]];
const ST1=40.0174,ST2=28.0122;
// capex still to spend $bn, loan share, vendor share, prepayment share, then timing of capex, loan draws and prepayments across 4Q26 / 2027 / 2028
const BUILD={C7:[20.6286,.684,.045,.271,[.61,.39,0],[.61,.39,0],[.84,.16,0]],C8:[15.2152,.684,.045,.271,[0,1,0],[0,1,0],[0,1,0]],C9:[66.8668,.626,.045,.329,[0,1,0],[0,.92,.08],[0,1,0]]};
function fundaModel({convergence=false,flat=1,buildC9=false,relet=0,residual=.15}){
  const cohorts=FUNDA.map(([id,mw,bucket,rate,lt,sold,L,M,N,sign,cost])=>{
    const st=1-lt,end=M+relet,first=convergence?sold+(1-sold)*NEW_LT[bucket][sign-1]:flat;
    const strips=[{mw:mw*lt,rate,from:L,to:M,index:first},{mw:mw*lt,rate,from:M,to:end,index:convergence?RELEASE[bucket]:flat},
      {mw:mw*st,rate:ST1,from:L,to:L+1,index:convergence?NEW_ST:flat},
      convergence?{mw:mw*st,rate:ST1,baseRate:ST2,from:L+1,to:end,index:NEW_ST.map(v=>Math.min(.7,v))}:{mw:mw*st,rate:ST2,from:L+1,to:end,index:flat}];
    const b=BUILD[id],c={id,group:id,active:id!=='C9'||buildC9,strips,rent:[{mw,kwmo:239,from:N,to:end}],residual:{amount:mw*cost/1000*residual,at:end}};
    if(b){const [spend,loan,vendor,pre,tc,td,tp]=b;c.capex=pad(tc.map(x=>spend*x));c.prepay=[{received:pad(tp.map(x=>spend*pre*x*first)),from:L,to:M}];
      c.loan={draw:pad(td.map(x=>spend*(loan+vendor)*x)),facility:spend*(loan+vendor),rate:.085,start:L,tenor:5,balloon:.15};}
    return c;});
  return {grid:GRID,valuationDate:2026.75,W:.12,cohorts,opexShare:.11,receivables:{share:.274,opening:4.28},deferred:pad([.5,1.72,1.95,1.95,1.95,1.932]),scaleDeferred:true,jv:pad([.2,.8]),
    debt:[{id:'secured',rate:.085,opening:26.695,principal:pad([2.433,10.974,5.479,4.727,2.247,.835])},{id:'notes',rate:.0922,opening:10.022,principal:pad([0,0,0,0,2,4.5,3.522])},
      {id:'converts',rate:.0219,opening:10.788,principal:pad([0,0,0,0,0,2.588,4,4.2])}],
    corporate:{rate:.15},tax:{rate:.21,nol0:4.7,expensing:1},cash:{opening:6.466,min:4,guided:pad([0,5])},equity:{shares:610.13,convertRule:'debt',basis:'ev',floor:true}};
}
// workbook Summary tab: revenue 2027, EBITDA 2027/28/29, cash end-2027 with only the guided $5bn, further price cut to zero cash, new corporate money by end-2027,
// capex and project funding 4Q26-2027, DSCR 2027/28, total debt end-2027, enterprise value, equity value, value per share
const TARGETS={
  S1:[{},[31.7809,21.2142,33.839,32.7045,7.5694,.2174,1.4306,35.8438,35.8438,1.2861,2.3978,60.3382,68.5499,27.5109,45.0903]],
  S2:[{flat:.78},[24.7891,14.2224,23.507,22.7982,-.0907,-.0033,9.0907,35.8438,33.7068,.8622,1.5403,67.9983,42.6251,1.5861,2.5996]],
  S3:[{buildC9:true},[31.7809,21.2142,50.8834,66.5116,2.2256,.0392,6.7744,102.7106,99.1212,1.1625,2.2893,106.9602,105.8914,64.8524,106.2928]],
  S4:[{convergence:true,relet:2,residual:0},[31.7809,21.2142,35.2597,35.3163,7.5694,.2174,1.4306,35.8438,35.8438,1.2861,2.4984,60.3382,88.0845,47.0455,77.1074]],
  S5:[{convergence:true,buildC9:true,relet:2,residual:0},[31.7809,21.2142,50.1793,65.2767,.7055,.0128,8.2945,102.7106,97.6011,1.1625,2.2347,108.4803,124.4651,83.4261,136.735]],
  S6:[{buildC9:true,relet:2,residual:0},[31.7809,21.2142,51.7569,68.5196,2.2256,.0392,6.7744,102.7106,99.1212,1.1625,2.3286,106.9602,140.7913,99.7523,163.4936]]};
for(const [name,[dials,t]] of Object.entries(TARGETS)){
  const r=C.run(fundaModel(dials)),T=r.T,R=r.R,two=a=>a[0]+a[1];
  const moving=two(T.rev)+two(T.prepayIn)-two(T.credit)-two(R.deferred)-R.ar[1];
  const got=[T.rev[1],T.ebitda[1],T.ebitda[2],T.ebitda[3],R.noNew[1],R.noNew[1]/moving,R.corp[1],two(T.capex),two(T.draw)+two(T.prepayIn),
    T.ebitda[1]/R.service[1],T.ebitda[2]/R.service[2],R.debt[1],r.ev,r.equityEV,r.evPs];
  const labels=['revenue 2027','EBITDA 2027','EBITDA 2028','EBITDA 2029','cash end-2027, guided money only','further price cut to zero cash','new corporate money by end-2027','capex 4Q26-2027','project funding 4Q26-2027','DSCR 2027','DSCR 2028','total debt end-2027','enterprise value','equity value','value per share'];
  // the convergence indices above are typed to four decimals, so those scenarios tie a little less tightly
  const tol=dials.convergence?5e-3:6e-4;
  got.forEach((v,i)=>eq(v,t[i],'FundaAI '+name+' '+labels[i],labels[i]==='value per share'?tol*4:tol));
  assert.ok(r.cohorts.every(c=>c.debt.every(v=>v>-1e-9)),'FundaAI '+name+' a cohort loan balance goes negative');
  // every loan is repaid inside the grid, so the shareholder-cash basis leaves nothing owed at the end
  near(R.debt.at(-1),0,1e-9,'FundaAI '+name+' debt left at the end of the run-off');
}
// the two valuation bases agree when money costs the discount rate and nothing is taxed (interest then only moves value through time)
{
  const M=fundaModel({buildC9:true});M.tax.rate=0;M.debt.forEach(b=>{b.rate=M.W;});M.cohorts.forEach(c=>{if(c.loan)c.loan.rate=M.W;});M.corporate.rate=M.W;
  const r=C.run(M);near(r.equityCash/r.equityEV,1,.03,'shareholder-cash and enterprise bases diverge at a common cost of money');checks++;
}

/* ---------- 2. names with a cohort block ---------- */
const data=JSON.parse(fs.readFileSync(path.join(base,'data.json'),'utf8'));
const {assemble}=require(path.join(base,'onepager.js')),gen=require(path.join(base,'export-research.js')),RC=require(path.join(base,'ramp-core.js'));
const names=data.companies.filter(c=>c.page&&c.page.cohorts);
assert.ok(names.length>0,'no research page carries a cohort block');
for(const c of names){
  const tk=c.tk,K=c.page.cohorts,F=c.page.finance,a=assemble(c,data.researchPricing),M=C.fromTranches(c,data.researchPricing,{}),r=C.run(M),T0=RC.RAMP_QS(F.T0);
  // every tranche sits in exactly one group
  const ids=c.ramp.tranches.map(t=>t.id),grouped=K.groups.flatMap(g=>g.tranches);
  assert.deepStrictEqual([...grouped].sort(),[...ids].sort(),tk+' cohort groups do not cover the tranches exactly once');checks++;
  eq(sum(M.cohorts.map(x=>x.meta.itMW)),sum(c.ramp.tranches.map(t=>t.itMW)),tk+' IT MW',1e-9);
  // revenue equals the research page's quarterly ledger for every quarter the page models
  const byLabel=new Map(a.rawQuarters.map(q=>[q.lbl,q]));let tied=0;
  r.grid.forEach((g,p)=>{const q=byLabel.get(g.label);if(!q)return;near(r.T.rev[p]*1000,q.rev,1e-6*Math.max(1,q.rev),tk+' run-off revenue '+g.label+' differs from the page');near(r.T.mw[p],q.itMW,1e-6*Math.max(1,q.itMW),tk+' earning IT MW '+g.label);tied++;});
  assert.ok(tied>=16,tk+' revenue tie covers too few quarters');checks+=tied;
  // capex is the page's calendar, quarter by quarter, and nothing after it
  r.grid.forEach((g,p)=>near(r.T.capex[p]*1000,sum(a.CAPQ[g.label]||[0,0]),1e-6,tk+' capex '+g.label+' differs from the page calendar'));checks++;
  // opening balance sheet: principal as filed against the page's carrying value, cash and the prepayments already held
  const principal=sum(M.debt.map(b=>b.opening));
  eq(principal,K.debt.principalBn,tk+' debt blocks do not add to the filed principal',1e-3);
  assert.deepStrictEqual(K.groups.map(g=>g.stage).filter(s=>!K.stages.some(x=>x.id===s)),[],tk+' cohort group has an unknown stage');
  near(principal-K.debt.unamortisedBn,F.DEBT0,.011,tk+' filed principal less unamortised costs differs from the page debt');checks++;
  eq(sum(K.debt.converts.map(x=>x.amount)),F.CONV,tk+' convertible principal',1.5e-3);   // each series is carried to the nearest million
  assert.deepStrictEqual(K.debt.converts.map(x=>[x.amount,x.strike,x.cap]),F.SERIES,tk+' convert terms differ from the page');checks++;
  eq(M.cash.opening,F.CASH0+(F.CASH_R||0),tk+' opening cash',1e-12);
  eq(sum(M.deferred),sum((F.prepay.credits||[]).map(x=>x.amt)),tk+' opening prepayments earned back',1e-9);
  // funding never exceeds cost; every loan is repaid; the run-off ends with no debt
  for(const x of M.cohorts){const pre=sum(x.prepay.flatMap(p=>p.received)),loan=x.loan?sum(x.loan.draw):0;assert.ok(pre+loan+sum(x.equityIn)<=x.meta.capexBn+1e-9,tk+' '+x.id+' is funded beyond its cost');
    x.capex.forEach((v,p)=>assert.ok(x.funded[p]+x.dated[p]+(x.loan?x.loan.draw[p]:0)+x.equityIn[p]<=v+1e-9,tk+' '+x.id+' is funded beyond what is paid for it in a quarter'));}
  assert.ok(!(c.page.capexCash&&c.page.capexQ),tk+' carries both a dated calendar and a cash plan');
  assert.ok(a.W.scheduledOwed<=a.W.last.owed+1e-9,tk+' the report credits customers more after the horizon than they are owed');checks+=2;
  // new shares follow the page's own policy: the same share of capex, from the same year, at the same price
  // new shares: sold only to hold the cash floor (the run-off's rule), or on the funding section's fixed policy when a scenario asks for it
  const policy=sum(r.grid.map((g,p)=>+g.label.slice(0,4)>=(F.EQ_FROM||2027)?(F.EQ_SHARE||0)*r.T.capex[p]:0)),pol=C.run(C.fromTranches(c,data.researchPricing,{pagePolicy:true}));
  near(sum(pol.T.equityIn),policy,1e-9,tk+' policy scenario differs from the page policy');near(sum(pol.R.issue),0,1e-12,tk+' policy scenario also sells shares for a shortfall');
  if(K.finance.newShares==='shortfall'){near(sum(r.T.equityIn),0,1e-12,tk+' shares sold without a shortfall');near(sum(r.R.corpDraw),0,1e-12,tk+' shortfall borrowed as well as sold');
    assert.ok(r.R.cash.every(v=>v>=F.MINCASH-1e-9),tk+' cash falls below the floor');assert.ok(r.R.issue.every((v,p)=>v<1e-12||Math.abs(r.R.cash[p]-F.MINCASH)<1e-9),tk+' shares sold beyond the floor');}
  near(r.equityRaised,sum(r.T.equityIn)+sum(r.R.issue),1e-12,tk+' equity raised');checks+=3;
  // new shares are counted at the price they are sold at. Sold at the run-off's own value, each sale goes at that value carried forward at the
  // discount rate to its own date, so the shares sold are the money raised, discounted to today, ÷ the value, and the value is (shareholder cash −
  // discounted money) ÷ the shares before the sale. The funding section's price stays a named case, and its policy keeps that price.
  {const pg=C.run(C.fromTranches(c,data.researchPricing,{issueAt:'page'})),equity=M.equity.basis==='ev'?r.equityEV:r.equityCash;
   near(pg.newShares,pg.equityRaised*1000/F.EQ_PX,1e-6,tk+' new share count at the funding section’s price');near(pol.newShares,pol.equityRaised*1000/F.EQ_PX,1e-6,tk+' policy share count');checks+=2;
   if(K.finance.issueAt==='value'){
     assert.equal(M.equity.issueAt,'value',tk+' the run-off does not sell new shares at its own value');
     if(r.equityRaised>0){assert.ok(!r.unfunded&&r.issuePrice>0,tk+' no share price funds the base run-off');near(r.issuePrice,r.ps,1e-6,tk+' new shares are not sold at the run-off value');
       const sold=r.equitySold.map((x,p)=>x/(r.ps*Math.pow(1+M.W,r.mid[p]-M.valuationDate))*1000);   // each sale at the value carried to its own date
       near(r.equityRaisedPV,sum(r.equitySold.map((x,p)=>x*r.df[p])),1e-12,tk+' money raised, discounted to today');assert.ok(r.equityRaisedPV<=r.equityRaised+1e-12,tk+' money raised later is worth more than its face today');
       near(r.newShares,sum(sold),1e-6,tk+' new share count at the run-off value carried to each sale');near(r.newShares*r.issuePrice/1000,r.equityRaisedPV,1e-9,tk+' new share count against discounted money');
       near(r.ps*(r.shares-r.newShares)/1000,equity-r.equityRaisedPV,1e-6,tk+' a sale at the run-off value moved what existing holders keep');checks+=3;
       assert.equal(pg.ps<r.ps,F.EQ_PX<r.ps,tk+' selling below what a share is worth does not lower the value');}
     assert.equal(C.fromTranches(c,data.researchPricing,{pagePolicy:true}).equity.issueAt,'price',tk+' the policy scenario does not keep the funding section’s price');
     assert.equal(C.fromTranches(c,data.researchPricing,{equityPrice:30}).equity.issueAt,'price',tk+' a stated share price is overridden');
     const named=K.scenarios.find(s=>s.d.issueAt==='page');assert.ok(named&&named.name.includes('$'+F.EQ_PX.toFixed(2)),tk+' the issue-price scenario does not name the funding section’s price');
     // a case that needs more outside money than the business is worth has no share price: no new shares are counted and the money comes off the value
     const bad=C.run(C.fromTranches(c,data.researchPricing,{priceAll:.1}));
     assert.ok(bad.unfunded&&bad.newShares===0&&bad.issuePrice==null&&bad.ps<0,tk+' a plan worth less than the money it needs is not marked unfunded');
     near(bad.ps*bad.shares/1000,(M.equity.basis==='ev'?bad.equityEV:bad.equityCash)-bad.equityRaisedPV,1e-6,tk+' an unfunded case does not take the money off the value');checks+=10;
   }else{near(r.newShares,r.equityRaised*1000/F.EQ_PX,1e-6,tk+' new share count');checks++;}}
  // plan ladder: nested stages of the build, the signed book first and the whole plan last
  if(K.ladder){const LD=K.ladder,beyond=K.groups.filter(g=>g.stage==='pipeline').map(g=>g.id).sort();
    assert.deepStrictEqual([...LD[0].dropGroups].sort(),beyond,tk+' the first ladder stage is not the signed book');assert.equal(LD.at(-1).dropGroups.length,0,tk+' the last ladder stage is not the whole plan');
    assert.ok(LD.every((s,i)=>!i||(s.dropGroups.length<LD[i-1].dropGroups.length&&s.dropGroups.every(g=>LD[i-1].dropGroups.includes(g)))),tk+' ladder stages are not nested');
    assert.ok(LD.every(s=>s.dropGroups.every(g=>K.groups.some(x=>x.id===g))),tk+' a ladder stage names an unknown group');checks+=4;}
  assert.ok(r.cohorts.every(x=>x.debt.every(v=>v>-1e-9)),tk+' a cohort loan balance goes negative');
  near(r.R.debt.at(-1),0,1e-6,tk+' debt left at the end of the run-off');checks+=3;
  {const four=r.T.rev.map((_,p)=>sum(r.T.rev.slice(p,p+4))),peak=Math.max(...four);   // the last year earns less than half the peak year, on fewer megawatts than the peak
   assert.ok(r.T.rev.at(-1)>=0&&sum(r.T.rev.slice(-4))<peak/2&&r.T.mw.at(-1)<Math.max(...r.T.mw),tk+' the run-off does not run off');checks++;}
  // the engine's own identities
  near(r.equityEV,r.ev-r.debt0+r.cash0+r.other+sum(r.equitySold.map((x,p)=>x*r.df[p])),1e-9,tk+' enterprise bridge');
  near(r.ps*r.shares/1000,M.equity.basis==='ev'?r.equityEV:r.equityCash,1e-6,tk+' value per share × diluted shares');checks+=2;
  // dials move the value the way they say
  const ps=d=>C.run(C.fromTranches(c,data.researchPricing,d)).ps;
  assert.ok(ps({priceAll:.9})<r.ps&&ps({W:M.W+.02})<r.ps&&ps({rateAdd:.02})<r.ps&&ps({reletIndex:.75})<r.ps&&ps({lifeYears:K.lifeYears-2})<r.ps&&ps({prepayRatio:0})<r.ps&&ps({slipQtrs:2})<r.ps,tk+' a downside dial does not lower the value');
  assert.ok(ps({priceAll:1.1})>r.ps,tk+' higher prices do not raise the value');checks+=2;
  // one signed tranche's price restated by its id (rateById, $ per GPU-hour): that cohort alone earns at the new price, and overhead stays at the base price
  {const t=c.ramp.tranches.find(x=>x.signed>0&&x.rate>0&&x.gpus>0&&M.cohorts.some(k=>k.id===x.id&&k.active)),half=C.fromTranches(c,data.researchPricing,{rateById:{[t.id]:t.rate/2}}),h=C.run(half);
   const was=M.cohorts.find(k=>k.id===t.id),now=half.cohorts.find(k=>k.id===t.id);
   near(now.meta.r0,was.meta.r0/2,1e-9,tk+' a restated tranche price is not the price used');
   assert.ok(half.cohorts.every(k=>k.id===t.id||k.meta.r0===M.cohorts.find(x=>x.id===k.id).meta.r0),tk+' a restated tranche price moved another cohort');
   near(sum(h.T.opex),sum(r.T.opex),1e-9,tk+' overhead moved with a restated tranche price');assert.ok(h.ps<r.ps&&sum(h.T.rev)<sum(r.T.rev),tk+' a lower tranche price does not lower revenue and value');checks+=4;}
  // the share of a new cohort loan repaid at maturity may be dialled (loanBalloon): a group's own filed balloon keeps its terms, the same money is repaid, and repaying later costs more interest
  {const bal=K.finance.loanBalloon||0,alt=bal>=.5?0:1,m2=C.fromTranches(c,data.researchPricing,{loanBalloon:alt}),r2=C.run(m2),own=new Set(K.groups.filter(g=>g.loan&&g.loan.balloon!=null).map(g=>g.id));
   assert.ok(m2.cohorts.filter(x=>x.loan).every(x=>x.loan.balloon===(own.has(x.group)?M.cohorts.find(y=>y.id===x.id).loan.balloon:alt)),tk+' the loan balloon dial is not the balloon used');
   near(sum(r2.T.projPrin),sum(r.T.projPrin),1e-9,tk+' a different balloon repays a different amount');
   assert.equal(sum(r2.T.projInt)>sum(r.T.projInt),alt>bal,tk+' repaying a loan later does not cost more interest');checks+=3;}
  // rent dials: stepped rent at the booked rate with no rise is the flat base; a rise or rent past the chips only costs; the rise touches rent, never power
  const R0=K.costs.rentKWmo,power=K.costs.rentPowerKWmo-R0;
  near(ps({rentRunning:R0,rentNew:R0}),r.ps,1e-9,tk+' stepped rent at the booked rate does not reproduce the flat base');
  if(R0>0){
  assert.ok(ps({rentRise:.03,rentRiseFrom:'today'})<ps({rentRise:.03})&&ps({rentRise:.03})<r.ps,tk+' a rent rise does not lower the value');
  assert.ok(ps({rentRise:.03,rentRunning:R0-10,rentNew:R0-10})>ps({rentRise:.03}),tk+' a lower starting rent does not raise the value');
  assert.ok(ps({leaseTailYears:4})<r.ps&&ps({leaseTailYears:7})<ps({leaseTailYears:4}),tk+' rent past the chips does not lower the value');
  }else{
  // a name that owns its halls pays no rent: a rent rise and a lease tail change nothing, and its halls are capex in the calendar
  near(ps({rentRise:.03,rentRiseFrom:'today'}),r.ps,1e-9,tk+' pays no rent, yet a rent rise moved the value');near(ps({leaseTailYears:7}),ps({leaseTailYears:4}),1e-9,tk+' pays no rent, yet a longer lease tail moved the value');
  assert.ok(sum(M.cohorts.map(x=>x.meta.hallBn))>0,tk+' pays no rent and has no hall cost in its capex calendar');
  }
  // a lease length is the chip life plus the empty years left on it, at any chip life; a lease no longer than the chips leaves none
  near(ps({leaseYears:K.lifeYears+4}),ps({leaseTailYears:4}),1e-12,tk+' a lease four years longer than the chips is not four empty years');
  near(ps({lifeYears:K.lifeYears-2,leaseYears:K.lifeYears+4}),ps({lifeYears:K.lifeYears-2,leaseTailYears:6}),1e-12,tk+' a shorter chip life does not lengthen the empty years of a fixed lease');
  near(ps({leaseYears:K.lifeYears-1}),r.ps,1e-12,tk+' a lease shorter than the chips leaves empty years');checks+=3;
  if(R0>0){const stepped=C.fromTranches(c,data.researchPricing,{rentRise:.03}).cohorts.filter(k=>k.meta.rentKWmo>0).flatMap(k=>k.rent.slice(1).map((x,i)=>(x.kwmo-power)/(k.rent[i].kwmo-power)));
  assert.ok(stepped.length>0&&stepped.some(v=>Math.abs(v-1.03)<1e-9)&&stepped.every(v=>Math.abs(v-1)<1e-9||Math.abs(v-1.03)<1e-9),tk+' a rent step is not the stated yearly rise on the rent part alone');}
  near(ps({pageMargin:true,rentRise:.03}),ps({pageMargin:true}),1e-12,tk+' the flat-margin basis moved with a rent dial');checks+=6;
  // funding as the report funds it: the share count nets shares already paid for; prepayments follow the funding section's base and dated schedule
  {const PP=F.prepay||{},SP=PP.special||{},AL=PP.alreadyReceived||{},fin=K.finance,onGpu=fin.prepayOn==='gpu',TR=c.ramp.tranches;
   // a cash plan: every megawatt is paid for once and no later than it energises; a guided quarter pays the guide; reported quarters show the reported cash
   const plan=c.page.capexCash&&!c.page.capexQ?RC.rampCashCalendar(c.page.capexRules,TR,null,c.page.capexCash,T0):null;
   if(plan){const CC=c.page.capexCash,mwCal=RC.rampCapexCalendar(c.page.capexRules,TR),fwd=sum(Object.keys(mwCal).filter(q=>RC.RAMP_QS(q)>=T0).map(q=>sum(mwCal[q])));
     assert.ok(CC.paidAhead&&CC.paidAhead.bn>=0&&CC.paidAhead.basis&&CC.paidAhead.source?.length&&CC.basis&&CC.source?.length,tk+' cash plan carries no basis or source');
     near(plan.unused,0,1e-9,tk+' money paid ahead exceeds the megawatts still to energise');
     assert.deepStrictEqual(a.CAPQ,plan.calendar,tk+' the report’s calendar is not the cash plan');
     near(sum(Object.keys(plan.calendar).filter(q=>RC.RAMP_QS(q)>=T0).map(q=>sum(plan.calendar[q]))),fwd-CC.paidAhead.bn*1000,1e-6,tk+' forward cash is not the megawatts still to energise less the money paid ahead');
     TR.filter(t=>RC.RAMP_QS(t.energize)>=T0).forEach(t=>{const by=plan.byTranche[t.id]||{};
       near((plan.covered[t.id]||0)+sum(Object.values(by)),plan.charge[t.id],1e-6,tk+' '+t.id+' is not paid for exactly once');
       assert.ok(Object.keys(by).every(s=>+s<=RC.RAMP_QS(t.energize)),tk+' '+t.id+' is paid for after it energises');});
     let left=fwd-CC.paidAhead.bn*1000;
     Object.keys(CC.cash).sort((x,y)=>RC.RAMP_QS(x)-RC.RAMP_QS(y)).forEach(q=>{const got=sum(plan.calendar[q]||[0,0]);
       if(RC.RAMP_QS(q)<T0)near(got,CC.cash[q],1e-6,tk+' reported spending in '+q);
       else assert.ok(got>=Math.min(CC.cash[q],left)-1e-6,tk+' guided spending in '+q+' is not paid');});
     Object.keys(plan.calendar).filter(q=>RC.RAMP_QS(q)>=T0).sort((x,y)=>RC.RAMP_QS(x)-RC.RAMP_QS(y)).forEach(q=>{left-=sum(plan.calendar[q]);});
     near(left,0,1e-6,tk+' cash plan leaves megawatts unpaid');
     // each forward quarter recomputed on its own: a guided quarter pays the guide, or what falls due if that is more, and never more than is left; any other quarter pays exactly what falls due
     {const fw=TR.filter(t=>RC.RAMP_QS(t.energize)>=T0),paidTo={};fw.forEach(t=>{paidTo[t.id]=plan.covered[t.id]||0;});
      const last=Math.max(T0,...fw.map(t=>RC.RAMP_QS(t.energize)),...Object.keys(CC.cash).map(RC.RAMP_QS));
      for(let s=T0;s<=last;s++){const q=RC.RAMP_QL(s),due=sum(fw.filter(t=>RC.RAMP_QS(t.energize)<=s).map(t=>plan.charge[t.id]-paidTo[t.id])),open=sum(fw.map(t=>plan.charge[t.id]-paidTo[t.id]));
        near(sum(plan.calendar[q]||[0,0]),CC.cash[q]!=null?Math.min(Math.max(CC.cash[q],due),open):due,1e-6,tk+' cash paid in '+q+' is not the plan\u2019s rule');
        fw.forEach(t=>{paidTo[t.id]+=(plan.byTranche[t.id]||{})[s]||0;});}}
     // the money paid ahead is the stated cash paid on the build less the megawatt charge for megawatts energised before the model date
     assert.ok(CC.paidAhead.paid>0,tk+' cash plan does not state the cash paid on the build');
     near(CC.paidAhead.paid*1000-sum(Object.keys(mwCal).filter(q=>RC.RAMP_QS(q)<T0).map(q=>sum(mwCal[q]))),CC.paidAhead.bn*1000,0.05,tk+' money paid ahead is not the cash paid less the megawatts already charged');
     // tax relief follows the megawatts: the report depreciates each megawatt from the quarter it energises and the run-off's loss pool carries the money paid ahead
     assert.deepStrictEqual(a.F.depQ,Object.fromEntries(Object.keys(mwCal).filter(q=>RC.RAMP_QS(q)>=T0).map(q=>[q,mwCal[q]])),tk+' depreciation does not follow the megawatts');
     near(M.tax.nol0,K.tax.nol0+CC.paidAhead.bn,1e-12,tk+' the run-off\u2019s loss pool leaves out the money paid ahead');checks+=4;
     near(sum(M.cohorts.map(x=>sum(x.capex))),(fwd-CC.paidAhead.bn*1000)/1000,1e-9,tk+' run-off capex is not the cash plan');checks+=8;}
   else{assert.ok(a.F.depQ===undefined,tk+' depreciation calendar without a cash plan');near(M.tax.nol0,K.tax.nol0,1e-12,tk+' opening loss pool');checks++;}
   eq(M.equity.shares,F.SH0-(F.FWD||0),tk+' opening share count',1e-12);
   let credited=0,got=0;
   r.grid.forEach((g,p)=>{const q=a.CAPQ[g.label]||[0,0],base=(onGpu?q[0]:q[0]+q[1])/1000,fresh=SP[g.label]&&SP[g.label].replaceG&&base>0?Math.max(0,1-SP[g.label].replaceG/base):1;
     const members=TR.filter(t=>RC.RAMP_QS(t.energize)===T0+p),mw=sum(members.map(t=>t.itMW)),pooled=(K.capexPools||[]).some(x=>T0+p>=RC.RAMP_QS(x.from)&&T0+p<=RC.RAMP_QS(x.to));
     const cash=sum(M.cohorts.flatMap(x=>x.prepay.map(y=>y.received[p]||0)));got+=cash;
     if(!pooled){const formula=plan?sum(TR.map(t=>t.ctr*fin.prepayRatio*fresh*((plan.byTranche[t.id]||{})[T0+p]||0)/1000*(onGpu&&plan.chipShare[t.id]!=null?plan.chipShare[t.id]:1))):mw>0?sum(members.map(t=>t.ctr*fin.prepayRatio*base*fresh*t.itMW/mw)):0;near(cash,Math.max(0,formula-(AL[g.label]||0)),1e-9,tk+' prepayments received in '+g.label+' are not the funding section\u2019s schedule');}
     near(M.received[p],(SP[g.label]&&SP[g.label].upfront)||0,1e-12,tk+' dated customer receipt in '+g.label);
     // a dated receipt that prepays chips paid for in its quarter funds them: no more than the receipt, and no cohort borrows what it covers
     const funds=sum(M.cohorts.map(x=>x.dated[p])),sp=SP[g.label]||{};
     if(sp.upfront&&sp.replaceG){assert.ok(funds>0&&funds<=sp.upfront+1e-9,tk+' dated receipt in '+g.label+' does not fund the chips it prepays');
       M.cohorts.forEach(x=>{if(x.loan)assert.ok(x.loan.draw[p]<=x.capex[p]-x.dated[p]+1e-9,tk+' '+x.id+' borrows against chips a dated receipt has paid for in '+g.label);});
       // each cohort's share is the receipt split by contracted spend on the chips it replaces, never more than is paid for the cohort
       const wOf=x=>x.meta.ctr*(onGpu?x.capex[p]*(plan&&plan.chipShare[x.id]!=null?plan.chipShare[x.id]:q[1]>0?q[0]/(q[0]+q[1]):1):x.capex[p])*(1-fresh),W=sum(M.cohorts.map(wOf));
       M.cohorts.forEach(x=>near(x.dated[p],W>0?Math.min(x.capex[p],sp.upfront*wOf(x)/W):0,1e-9,tk+' '+x.id+' share of the dated receipt in '+g.label));}
     else near(funds,0,1e-12,tk+' a receipt funds chips in '+g.label+' with no dated receipt');
     // customer cash arrives once: what the cohorts receive on the formula plus the dated receipt, and nothing else
     near(r.T.prepayIn[p],cash+M.received[p],1e-9,tk+' customer cash in '+g.label+' is not the formula receipts plus the dated receipt');});
   M.cohorts.forEach(x=>x.prepay.forEach(y=>{credited+=y.credited!=null?y.credited:sum(y.received);}));
   near(credited,got+sum(Object.entries(AL).filter(([q])=>RC.RAMP_QS(q)>=T0).map(([,v])=>v)),1e-9,tk+' prepayments earned back are not what was received plus what was already held');
   // nothing is earned back that was never owed: the opening balance and every receipt cover the fixed schedule and the cohorts' credits
   assert.ok((F.prepay.openingOwed||0)+got+sum(M.received)-sum(M.deferred)-credited>=-1e-9,tk+' customers are credited more than they paid');checks+=5;
   // a group's own loan: its rate and tenor, and where it states a committed amount, that amount and no more
   for(const g of K.groups.filter(g=>g.loan)){const ms=M.cohorts.filter(x=>x.group===g.id&&x.loan);
     assert.ok(ms.length>0&&ms.every(x=>(g.loan.rate==null||Math.abs(x.loan.rate-g.loan.rate)<1e-12)&&(g.loan.tenor==null||x.loan.tenor===g.loan.tenor)),tk+' group '+g.id+' loans do not carry the group\u2019s terms');
     if(g.loan.drawBn!=null)near(sum(ms.map(x=>sum(x.loan.draw))),g.loan.drawBn,1e-9,tk+' group '+g.id+' does not draw its committed amount');checks++;}
   // rent on leased megawatts only: a tranche whose hall is in the capex calendar pays the power and site part and no rent, at any rent dial
   if(K.costs.rentOn==='leased'){const sitePart=K.costs.rentPowerKWmo-K.costs.rentKWmo,rise=C.fromTranches(c,data.researchPricing,{rentRise:.03,leaseTailYears:3});
     assert.ok(TR.every(t=>typeof t.shellPerMW==='number'),tk+' a tranche does not say whether its hall is owned');
     M.cohorts.forEach((x,i)=>{const ownedHall=TR[i].shellPerMW>0;
       assert.equal(x.meta.rentKWmo,ownedHall?0:K.costs.rentKWmo,tk+' '+x.id+' rent does not follow hall ownership');
       assert.ok(x.rent.every(y=>Math.abs(y.kwmo-(ownedHall?sitePart:K.costs.rentPowerKWmo))<1e-9),tk+' '+x.id+' running cost per kW');
       if(ownedHall){assert.ok(rise.cohorts[i].rent.every(y=>Math.abs(y.kwmo-sitePart)<1e-9),tk+' '+x.id+' owns its hall, yet a rent dial moved its cost');if(x.meta.capexBn>0)assert.ok(x.meta.hallBn>0,tk+' '+x.id+' owns its hall, yet none is in its capex');}
       else assert.ok(!(x.meta.hallBn>1e-12),tk+' '+x.id+' leases its hall, yet pays for one');});
     assert.ok(M.cohorts.some(x=>x.meta.rentKWmo>0)&&M.cohorts.some(x=>x.meta.rentKWmo===0),tk+' rent on leased megawatts only, yet the sites are not a mix');checks+=4;}
   else assert.ok(M.cohorts.every(x=>x.meta.rentKWmo===K.costs.rentKWmo),tk+' a cohort does not pay the stated rent');
   // a convertible series repaid at more than it raised: left as debt it repays the accreted amount, and it converts only above strike × redeem ÷ amount
   {const acc=K.debt.converts.map((x,i)=>({x,b:M.debt.find(b=>b.id==='convert-'+i)})).filter(o=>o.x.redeem!=null);
    acc.forEach(({x,b})=>{assert.ok(x.redeem>x.amount,tk+' '+x.n+' accretes to less than it raised');near(sum(b.premium),x.redeem-x.amount,1e-12,tk+' '+x.n+' premium');near(b.hurdle,x.strike*x.redeem/x.amount,1e-9,tk+' '+x.n+' conversion hurdle');});
    const none=C.simulate(M,new Set());near(sum(none.R.exPrin),sum(M.debt.map(b=>sum(b.principal)+(b.premium?sum(b.premium):0))),1e-9,tk+' debt left unconverted is not repaid in full, premium included');
    r.converted.forEach(id=>{const b=M.debt.find(y=>y.id===id);assert.ok(r.ps*Math.pow(1+M.W,Math.max(0,b.due-M.valuationDate))>(b.hurdle!=null?b.hurdle:b.strike),tk+' '+id+' converts below the price it must clear');});checks+=3;}
   // stakes in other businesses: the funding section's figure, described in the block, on both bases
   if(F.NONCORE){assert.ok(K.nonCore&&K.nonCore.name&&K.nonCore.basis&&K.nonCore.source?.length,tk+' stakes in other businesses carry no description or source');near(r.other,F.NONCORE,1e-12,tk+' stakes differ from the funding section');
     const none=C.run(C.fromTranches(c,data.researchPricing,{stakesMult:0}));assert.ok(none.other===0&&none.ps<r.ps,tk+' leaving the stakes out does not lower the value');checks+=3;}
   else assert.ok(!r.other&&!K.nonCore,tk+' counts stakes the funding section does not');
   // lenders never advance more than their stated share of chips and of halls
   M.cohorts.filter(x=>x.loan&&!(K.groups.find(g=>g.id===x.group).loan||{}).drawBn).forEach(x=>x.loan.draw.forEach((v,p)=>{const q=a.CAPQ[r.grid[p].label]||[0,0],cx=x.capex[p],gpu=plan&&plan.chipShare[x.id]!=null?cx*plan.chipShare[x.id]:q[1]>0?cx*q[0]/(q[0]+q[1]):cx,shell=fin.advanceShell!=null?fin.advanceShell:fin.advance;
     assert.ok(v<=(fin.advance*gpu+shell*(cx-gpu))*x.meta.ctr+fin.spotAdvance*cx*(1-x.meta.ctr)+1e-9,tk+' '+x.id+' borrows beyond the advance in '+r.grid[p].label);}));checks++;
   if(sum(M.cohorts.map(x=>x.meta.hallBn))>0){assert.ok(ps({hallValue:1})>r.ps,tk+' halls that keep their value do not raise the run-off');checks++;}
   // the grid reaches every maturity even when chips stop at the end of their first contract
   {const short=C.fromTranches(c,data.researchPricing,{termOnly:true}),due=Math.max(0,...K.debt.notes.concat(K.debt.converts).map(x=>RC.RAMP_QS(x.due)));assert.ok(T0+short.grid.length-1>=due,tk+' a maturity falls outside the first-contract-only grid');checks++;}
  }
  // generated payload is current and complete
  const P=JSON.parse(fs.readFileSync(path.join(base,tk.toLowerCase()+'-data.json'),'utf8'));
  assert.ok(P.cohorts,tk+' report payload has no cohort block — rerun export-research.js');
  near(P.cohorts.base.valuePerShare,r.ps,1e-9,tk+' payload base value is stale');near(P.cohorts.pageValuePerShare,a.W.ps,1e-9,tk+' payload page value is stale');
  assert.equal(P.cohorts.scenarios.length,K.scenarios.length,tk+' scenario count');
  for(const s of K.scenarios){const x=P.cohorts.scenarios.find(y=>y.id===s.id);assert.ok(x,tk+' missing scenario '+s.id);near(x.valuePerShare,ps(s.d),1e-9,tk+' scenario '+s.id+' is stale');}
  near(sum(P.cohorts.groups.map(g=>g.itMW)),sum(ids.map(id=>c.ramp.tranches.find(t=>t.id===id).itMW)),1e-9,tk+' payload cohort MW');
  {const B=P.cohorts.bridge,at=id=>B.findIndex(b=>b.id===id),part=(a,b)=>sum(B.slice(a,b).filter(x=>x.kind==='delta').map(x=>x.bn));
   near(part(0,at('ev')),r.ev,1e-6,tk+' cohort values, tax and working capital do not add to the value of the business');near(B[at('ev')].bn,r.ev,1e-9,tk+' bridge enterprise total');
   near(part(0,B.length),B.at(-1).bn,1e-6,tk+' bridge does not add to the equity it shows');near(B.at(-1).bn*1000/P.cohorts.base.sharesM,P.cohorts.base.valuePerShare,1e-6,tk+' bridge equity over shares is not the headline');
   assert.equal(at('stakes')>=0,!!F.NONCORE,tk+' the bridge and the funding section disagree on stakes in other businesses');if(F.NONCORE)near(B[at('stakes')].bn,F.NONCORE,1e-12,tk+' bridge stakes');}
  assert.ok(P.cohorts.tie.maxGap<1e-6,tk+' payload revenue tie');checks+=6+K.scenarios.length;
  // chip-life control: the payload carries one complete run-off per listed life, and each is the engine at that life
  if(K.lifeChoices){
    assert.ok(K.lifeChoices.includes(K.lifeYears)&&K.lifeChoices.every((n,i)=>Number.isInteger(n)&&(!i||n>K.lifeChoices[i-1])),tk+' chip-life choices must be rising whole years that include the base life');
    assert.deepStrictEqual(P.cohorts.lifeChoices,K.lifeChoices,tk+' payload chip-life choices are stale');
    assert.deepStrictEqual(Object.keys(P.cohorts.lives).map(Number),K.lifeChoices.filter(n=>n!==K.lifeYears),tk+' payload chip-life blocks do not match the choices');checks+=3;
    let before=-Infinity;
    for(const n of K.lifeChoices){
      const own=n===K.lifeYears,V=own?P.cohorts:P.cohorts.lives[n],L={lifeYears:n},x=C.run(C.fromTranches(c,data.researchPricing,L)),at=tk+' at a '+n+'-year chip life: ';
      assert.equal(V.lifeYears,n,at+'block carries the wrong life');near(V.base.valuePerShare,x.ps,1e-9,at+'payload value is stale');near(V.base.debtLeftBn,x.R.debt.at(-1),1e-9,at+'debt left at the end');
      assert.ok(V.base.valuePerShare>before,at+'a longer chip life does not raise the run-off');before=V.base.valuePerShare;
      const shown=K.scenarios.filter(s=>own||s.d.lifeYears==null);
      assert.deepStrictEqual(V.scenarios.map(s=>s.id),shown.map(s=>s.id),at+'scenario list');
      for(const s of shown)near(V.scenarios.find(y=>y.id===s.id).valuePerShare,ps(Object.assign({},L,s.d)),1e-9,at+'scenario '+s.id+' is stale');
      const B=V.bridge,ev=B.findIndex(b=>b.id==='ev'),part=(a,b)=>sum(B.slice(a,b).filter(y=>y.kind==='delta').map(y=>y.bn));
      near(part(0,ev),x.ev,1e-6,at+'bridge does not add to the value of the business');near(part(0,B.length),B.at(-1).bn,1e-6,at+'bridge does not add to the equity it shows');
      near(B.at(-1).bn*1000/V.base.sharesM,V.base.valuePerShare,1e-6,at+'bridge equity over shares is not the value');
      assert.equal(V.tie.firstGap==null,V.tie.maxGap<1e-6,at+'the revenue tie and its first gap disagree');
      assert.equal(V.years.at(-1).year,Math.floor(x.mid.at(-1)),at+'year table ends in the wrong year');checks+=9+shown.length;
      near(V.base.newSharesM,x.newShares,1e-6,at+'new share count is stale');assert.equal(V.base.unfunded,!!x.unfunded,at+'the unfunded mark is stale');assert.equal(V.base.issuePrice==null,x.issuePrice==null,at+'the issue price is stale');checks+=3;
      // the plan ladder at this life: each row is the engine stopped at that stage, at the run-off's own value and at the funding section's price
      if(K.ladder){assert.deepStrictEqual(V.ladder.map(s=>s.id),K.ladder.map(s=>s.id),at+'ladder stages');
        K.ladder.forEach((s,i)=>{const d=Object.assign({},L,s.dropGroups.length?{dropGroups:s.dropGroups}:{}),em=C.fromTranches(c,data.researchPricing,d),e=C.run(em),g=C.run(C.fromTranches(c,data.researchPricing,Object.assign({},d,{issueAt:'page'}))),row=V.ladder[i];
          near(row.valuePerShare,e.ps,1e-9,at+'ladder stage '+s.id+' is stale');near(row.atPagePrice.valuePerShare,g.ps,1e-9,at+'ladder stage '+s.id+' at the funding section’s price is stale');
          near(row.itMW,sum(em.cohorts.filter(k=>k.active).map(k=>k.meta.itMW)),1e-9,at+'ladder megawatts at stage '+s.id);assert.ok(!i||row.itMW>V.ladder[i-1].itMW,at+'ladder stage '+s.id+' adds no megawatts');});
        near(V.ladder.at(-1).valuePerShare,V.base.valuePerShare,1e-9,at+'the whole-plan stage is not the run-off');checks+=2+4*K.ladder.length;}
    }
  }
  for(const block of ['costs','finance','tax','receivables'])assert.ok(K[block].basis&&K[block].source?.length,tk+' cohort '+block+' inputs carry no basis or source');
  assert.ok(K.debt.basis&&K.debt.source?.length&&K.debt.secured.basis,tk+' cohort debt schedule carries no basis or source');checks+=2;
  console.log(`  ${tk}: run-off $${r.ps.toFixed(2)} a share (enterprise basis $${r.evPs.toFixed(2)}) beside the page's $${a.W.ps.toFixed(2)}; ${tied} quarters of revenue tied; ${K.scenarios.length} scenarios current`);
}
console.log(`PASS: cohort engine reproduces FundaAI's six scenarios (${Object.keys(TARGETS).length*15} figures) and ${names.length} cohort report${names.length===1?'':'s'} tie to their pages — ${checks} checks.`);
