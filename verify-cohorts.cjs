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
  eq(sum(K.debt.converts.map(x=>x.amount)),F.CONV,tk+' convertible principal',1e-3);
  assert.deepStrictEqual(K.debt.converts.map(x=>[x.amount,x.strike,x.cap]),F.SERIES,tk+' convert terms differ from the page');checks++;
  eq(M.cash.opening,F.CASH0+(F.CASH_R||0),tk+' opening cash',1e-12);
  eq(sum(M.deferred),sum((F.prepay.credits||[]).map(x=>x.amt)),tk+' opening prepayments earned back',1e-9);
  // funding never exceeds cost; every loan is repaid; the run-off ends with no debt
  for(const x of M.cohorts){const pre=sum(x.prepay.flatMap(p=>p.received)),loan=x.loan?sum(x.loan.draw):0;assert.ok(pre+loan+sum(x.equityIn)<=x.meta.capexBn+1e-9,tk+' '+x.id+' is funded beyond its cost');}
  // new shares follow the page's own policy: the same share of capex, from the same year, at the same price
  // new shares: sold only to hold the cash floor (the run-off's rule), or on the funding section's fixed policy when a scenario asks for it
  const policy=sum(r.grid.map((g,p)=>+g.label.slice(0,4)>=(F.EQ_FROM||2027)?(F.EQ_SHARE||0)*r.T.capex[p]:0)),pol=C.run(C.fromTranches(c,data.researchPricing,{pagePolicy:true}));
  near(sum(pol.T.equityIn),policy,1e-9,tk+' policy scenario differs from the page policy');near(sum(pol.R.issue),0,1e-12,tk+' policy scenario also sells shares for a shortfall');
  if(K.finance.newShares==='shortfall'){near(sum(r.T.equityIn),0,1e-12,tk+' shares sold without a shortfall');near(sum(r.R.corpDraw),0,1e-12,tk+' shortfall borrowed as well as sold');
    assert.ok(r.R.cash.every(v=>v>=F.MINCASH-1e-9),tk+' cash falls below the floor');assert.ok(r.R.issue.every((v,p)=>v<1e-12||Math.abs(r.R.cash[p]-F.MINCASH)<1e-9),tk+' shares sold beyond the floor');}
  near(r.equityRaised,sum(r.T.equityIn)+sum(r.R.issue),1e-12,tk+' equity raised');near(r.newShares,r.equityRaised*1000/F.EQ_PX,1e-6,tk+' new share count');checks+=4;
  assert.ok(r.cohorts.every(x=>x.debt.every(v=>v>-1e-9)),tk+' a cohort loan balance goes negative');
  near(r.R.debt.at(-1),0,1e-6,tk+' debt left at the end of the run-off');checks+=3;
  assert.ok(r.T.rev.at(-1)>=0&&sum(r.T.rev.slice(-4))<sum(r.T.rev.slice(0,4)),tk+' the run-off does not run off');checks++;
  // the engine's own identities
  near(r.equityEV,r.ev-r.debt0+r.cash0+sum(r.equitySold.map((x,p)=>x*r.df[p])),1e-9,tk+' enterprise bridge');
  near(r.ps*r.shares/1000,M.equity.basis==='ev'?r.equityEV:r.equityCash,1e-6,tk+' value per share × diluted shares');checks+=2;
  // dials move the value the way they say
  const ps=d=>C.run(C.fromTranches(c,data.researchPricing,d)).ps;
  assert.ok(ps({priceAll:.9})<r.ps&&ps({W:M.W+.02})<r.ps&&ps({rateAdd:.02})<r.ps&&ps({reletIndex:.75})<r.ps&&ps({lifeYears:K.lifeYears-2})<r.ps&&ps({prepayRatio:0})<r.ps&&ps({slipQtrs:2})<r.ps,tk+' a downside dial does not lower the value');
  assert.ok(ps({priceAll:1.1})>r.ps,tk+' higher prices do not raise the value');checks+=2;
  // rent dials: stepped rent at the booked rate with no rise is the flat base; a rise or rent past the chips only costs; the rise touches rent, never power
  const R0=K.costs.rentKWmo,power=K.costs.rentPowerKWmo-R0;
  near(ps({rentRunning:R0,rentNew:R0}),r.ps,1e-9,tk+' stepped rent at the booked rate does not reproduce the flat base');
  assert.ok(ps({rentRise:.03,rentRiseFrom:'today'})<ps({rentRise:.03})&&ps({rentRise:.03})<r.ps,tk+' a rent rise does not lower the value');
  assert.ok(ps({rentRise:.03,rentRunning:R0-10,rentNew:R0-10})>ps({rentRise:.03}),tk+' a lower starting rent does not raise the value');
  assert.ok(ps({leaseTailYears:4})<r.ps&&ps({leaseTailYears:7})<ps({leaseTailYears:4}),tk+' rent past the chips does not lower the value');
  // a lease length is the chip life plus the empty years left on it, at any chip life; a lease no longer than the chips leaves none
  near(ps({leaseYears:K.lifeYears+4}),ps({leaseTailYears:4}),1e-12,tk+' a lease four years longer than the chips is not four empty years');
  near(ps({lifeYears:K.lifeYears-2,leaseYears:K.lifeYears+4}),ps({lifeYears:K.lifeYears-2,leaseTailYears:6}),1e-12,tk+' a shorter chip life does not lengthen the empty years of a fixed lease');
  near(ps({leaseYears:K.lifeYears-1}),r.ps,1e-12,tk+' a lease shorter than the chips leaves empty years');checks+=3;
  const stepped=C.fromTranches(c,data.researchPricing,{rentRise:.03}).cohorts.flatMap(k=>k.rent.slice(1).map((x,i)=>(x.kwmo-power)/(k.rent[i].kwmo-power)));
  assert.ok(stepped.length>0&&stepped.some(v=>Math.abs(v-1.03)<1e-9)&&stepped.every(v=>Math.abs(v-1)<1e-9||Math.abs(v-1.03)<1e-9),tk+' a rent step is not the stated yearly rise on the rent part alone');
  near(ps({pageMargin:true,rentRise:.03}),ps({pageMargin:true}),1e-12,tk+' the flat-margin basis moved with a rent dial');checks+=6;
  // generated payload is current and complete
  const P=JSON.parse(fs.readFileSync(path.join(base,tk.toLowerCase()+'-data.json'),'utf8'));
  assert.ok(P.cohorts,tk+' report payload has no cohort block — rerun export-research.js');
  near(P.cohorts.base.valuePerShare,r.ps,1e-9,tk+' payload base value is stale');near(P.cohorts.pageValuePerShare,a.W.ps,1e-9,tk+' payload page value is stale');
  assert.equal(P.cohorts.scenarios.length,K.scenarios.length,tk+' scenario count');
  for(const s of K.scenarios){const x=P.cohorts.scenarios.find(y=>y.id===s.id);assert.ok(x,tk+' missing scenario '+s.id);near(x.valuePerShare,ps(s.d),1e-9,tk+' scenario '+s.id+' is stale');}
  near(sum(P.cohorts.groups.map(g=>g.itMW)),sum(ids.map(id=>c.ramp.tranches.find(t=>t.id===id).itMW)),1e-9,tk+' payload cohort MW');
  {const B=P.cohorts.bridge,at=id=>B.findIndex(b=>b.id===id),part=(a,b)=>sum(B.slice(a,b).filter(x=>x.kind==='delta').map(x=>x.bn));
   near(part(0,at('ev')),r.ev,1e-6,tk+' cohort values, tax and working capital do not add to the value of the business');near(B[at('ev')].bn,r.ev,1e-9,tk+' bridge enterprise total');
   near(part(0,B.length),B.at(-1).bn,1e-6,tk+' bridge does not add to the equity it shows');near(B.at(-1).bn*1000/P.cohorts.base.sharesM,P.cohorts.base.valuePerShare,1e-6,tk+' bridge equity over shares is not the headline');}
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
    }
  }
  for(const block of ['costs','finance','tax','receivables'])assert.ok(K[block].basis&&K[block].source?.length,tk+' cohort '+block+' inputs carry no basis or source');
  assert.ok(K.debt.basis&&K.debt.source?.length&&K.debt.secured.basis,tk+' cohort debt schedule carries no basis or source');checks+=2;
  console.log(`  ${tk}: run-off $${r.ps.toFixed(2)} a share (enterprise basis $${r.evPs.toFixed(2)}) beside the page's $${a.W.ps.toFixed(2)}; ${tied} quarters of revenue tied; ${K.scenarios.length} scenarios current`);
}
console.log(`PASS: cohort engine reproduces FundaAI's six scenarios (${Object.keys(TARGETS).length*15} figures) and ${names.length} cohort report${names.length===1?'':'s'} tie to their pages — ${checks} checks.`);
