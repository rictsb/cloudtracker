/* Cohort run-off math — ONE source of truth for the cohort view of a research report (spec §6k), shared by node
   (export-research.js, verify-cohorts.cjs) and the browser. Never fork it.

   A cohort is one delivery of chips together with the contracts sold on it, the data-hall cost under it and the
   loan drawn against it. run(model) carries every cohort to the end of its life and values the cash it leaves:
   there is no horizon year and no multiple.

   run(model)                       the engine. Works on any period grid (quarters, years, a stub), $bn and decimal years.
   fromTranches(company, market, d) builds a model from a name's ramp tranches and its page.cohorts block; d = scenario dials.
   report(company, market, page)    the base case and the named scenarios, shaped for the report payload.

   model = {
     grid: [{s, e, label}], valuationDate, W,
     cohorts: [{ id, group, active,
       strips:  [{kind, mw, rate, baseRate, from, to, index}]   revenue: mw × rate ($m per MW-yr) × years inside [from,to) × index
       rent:    [{mw, kwmo, from, to}]                           fixed cost: $ per kW-month on mw
       capex:   [$bn per period],
       prepay:  [{received: [$bn per period], from, to, credited}]   customer money in, then earned back evenly over [from,to);
                                                                 credited = the amount earned back where some of it arrived before the grid
       loan:    {draw: [$bn per period], facility, rate, start, tenor, balloon}
       residual:{amount, at} }],
     opexShare,                      operating cost as a share of revenue at base prices (held in dollars when prices move)
     receivables: {share, opening},  receivables as a share of annualised revenue
     deferred: [$bn per period], scaleDeferred,   opening customer prepayments earned back
     received: [$bn per period],     dated customer money still to arrive that the opening schedule earns back
     jv: [$bn per period],
     debt: [{id, rate, opening, principal: [$bn per period], strike, cap, due, premium, hurdle}],   existing debt; a strike marks a convertible, due its maturity;
                                     premium = cash owed on top of principal where a series is repaid at more than it raised, hurdle = the price it must clear to convert
     other: {amount, name},          assets outside the cohorts (stakes in other businesses), counted at their stated value today
     corporate: {rate},              new corporate money that holds the cash floor
     tax: {rate, nol0, expensing},
     cash: {opening, min, guided: [$bn per period]},
     equity: {shares (m), issuePrice, issueAt: 'price' | 'value', shortfall: 'borrow' | 'shares', convertRule: 'debt' | 'model', basis: 'cash' | 'ev', floor}
     shortfall says what holds the cash floor: new corporate borrowing, or new shares sold at issuePrice
     issueAt 'value' sells new shares at the value per share the run itself arrives at, carried forward to the date of each sale, in place of issuePrice
     a cohort may carry equityIn: [$bn of new shares sold per period]; they are sold at equity.issuePrice
   } */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const m = factory(node ? require('./ramp-core.js') : root);
  if (node) module.exports = m; else root.CohortCore = m;
})(typeof self !== 'undefined' ? self : this, function (RC) {
  const overlap = (s, e, a, b) => Math.max(0, Math.min(e, b) - Math.max(s, a));
  const at = (v, p) => v == null ? 1 : Array.isArray(v) ? (v[p] != null ? v[p] : v[v.length - 1]) : v;
  const sum = a => a.reduce((x, y) => x + y, 0);

  /* one pass of the cash engine; conv = ids of convertible series treated as shares (no principal repaid in cash) */
  function simulate(M, conv) {
    const G = M.grid, N = G.length, Z = () => new Array(N).fill(0), len = G.map(g => g.e - g.s), mid = G.map(g => (g.s + g.e) / 2);
    const W = M.W, df = mid.map(t => Math.pow(1 + W, -(t - M.valuationDate)));
    const T = { rev: Z(), revBase: Z(), rent: Z(), opex: Z(), ebitda: Z(), residual: Z(), capex: Z(), prepayIn: Z(), credit: Z(),
      draw: Z(), projPrin: Z(), projInt: Z(), projDebt: Z(), mw: Z(), equityIn: Z() };
    const cohorts = [];
    for (const c of M.cohorts) {
      if (c.active === false) continue;
      const o = { id: c.id, group: c.group, rev: Z(), revBase: Z(), rent: Z(), ebitda: Z(), capex: Z(), prepayIn: Z(), credit: Z(),
        draw: Z(), prin: Z(), int: Z(), debt: Z(), residual: Z(), mw: Z() };
      for (let p = 0; p < N; p++) {
        const { s, e } = G[p];
        for (const x of c.strips || []) {
          const y = overlap(s, e, x.from, x.to); if (!y) continue;
          o.rev[p] += x.mw * x.rate / 1000 * y * at(x.index, p);
          o.revBase[p] += x.mw * (x.baseRate != null ? x.baseRate : x.rate) / 1000 * y;
          o.mw[p] += x.mw * y / len[p];
        }
        for (const r of c.rent || []) o.rent[p] += r.mw * r.kwmo * 12 / 1e6 * overlap(s, e, r.from, r.to);
        o.capex[p] = (c.capex && c.capex[p]) || 0; T.equityIn[p] += (c.equityIn && c.equityIn[p]) || 0;
        if (c.residual && c.residual.at >= s && c.residual.at < e) o.residual[p] = c.residual.amount;
        o.ebitda[p] = o.rev[p] - o.rent[p] - (M.opexShare || 0) * o.revBase[p];
      }
      for (const pp of c.prepay || []) {
        const tot = pp.credited != null ? pp.credited : sum(pp.received), span = pp.to - pp.from;
        for (let p = 0; p < N; p++) { o.prepayIn[p] += pp.received[p] || 0; if (span > 0) o.credit[p] += tot * overlap(G[p].s, G[p].e, pp.from, pp.to) / span; }
      }
      const L = c.loan;
      if (L) {
        const fac = L.facility != null ? L.facility : sum(L.draw), end = L.start + L.tenor, b = L.balloon || 0; let bal = 0;
        for (let p = 0; p < N; p++) {
          const { s, e } = G[p], d = L.draw[p] || 0, am = fac * (1 - b) * overlap(s, e, L.start, end) / L.tenor, bl = (s < end && end <= e) ? fac * b : 0, close = bal + d - am - bl;
          o.draw[p] = d; o.prin[p] = am + bl; o.int[p] = L.rate * (bal + close) / 2 * len[p]; o.debt[p] = close; bal = close;
        }
      }
      for (let p = 0; p < N; p++) {
        T.rev[p] += o.rev[p]; T.revBase[p] += o.revBase[p]; T.rent[p] += o.rent[p]; T.ebitda[p] += o.ebitda[p]; T.residual[p] += o.residual[p];
        T.capex[p] += o.capex[p]; T.prepayIn[p] += o.prepayIn[p]; T.credit[p] += o.credit[p]; T.draw[p] += o.draw[p];
        T.projPrin[p] += o.prin[p]; T.projInt[p] += o.int[p]; T.projDebt[p] += o.debt[p]; T.mw[p] += o.mw[p];
      }
      cohorts.push(o);
    }
    for (let p = 0; p < N; p++) { T.opex[p] = (M.opexShare || 0) * T.revBase[p]; T.prepayIn[p] += (M.received && M.received[p]) || 0; }
    /* existing debt: scheduled principal and interest on the average balance; a converted series pays its coupon to maturity and no principal */
    const blocks = (M.debt || []).map(b => {
      const bal = Z(), int = Z(), prin = Z(), isConv = conv.has(b.id); let open = b.opening;
      for (let p = 0; p < N; p++) { const pay = (b.principal && b.principal[p]) || 0, close = open - pay; bal[p] = close; int[p] = b.rate * (open + close) / 2 * len[p]; prin[p] = isConv ? 0 : pay + ((b.premium && b.premium[p]) || 0); open = close; }
      return { id: b.id, bal, int, prin, opening: b.opening, converted: isConv };
    });
    const R = { deferred: Z(), ar: Z(), dAR: Z(), exInt: Z(), exPrin: Z(), corpInt: Z(), corpDraw: Z(), corpRepay: Z(), corp: Z(), issue: Z(), tax: Z(), nol: Z(), ocf: Z(),
      net: Z(), cash: Z(), noNew: Z(), fcf: Z(), service: Z(), debt: Z(), interest: Z() };
    const guided = (M.cash && M.cash.guided) || [], jv = M.jv || [], tx = M.tax || { rate: 0, nol0: 0, expensing: 1 }, ar = M.receivables || { share: 0, opening: 0 };
    const sellShares = !!M.equity && M.equity.shortfall === 'shares';
    let cashOpen = M.cash.opening, corpOpen = 0, nolOpen = tx.nol0 || 0, noNew = M.cash.opening, arOpen = ar.opening || 0;
    for (let p = 0; p < N; p++) {
      const blend = T.revBase[p] > 0 ? T.rev[p] / T.revBase[p] : 1;
      R.deferred[p] = ((M.deferred && M.deferred[p]) || 0) * (M.scaleDeferred ? Math.min(1, blend) : 1);
      R.ar[p] = ar.share * T.rev[p] / len[p]; R.dAR[p] = R.ar[p] - arOpen; arOpen = R.ar[p];
      R.exInt[p] = sum(blocks.map(b => b.int[p])); R.exPrin[p] = sum(blocks.map(b => b.prin[p]));
      R.corpInt[p] = M.corporate.rate * corpOpen * len[p];
      R.interest[p] = R.exInt[p] + T.projInt[p] + R.corpInt[p];
      const taxable = T.ebitda[p] + T.residual[p] - R.interest[p] - (tx.expensing != null ? tx.expensing : 1) * T.capex[p];
      R.tax[p] = tx.rate * Math.max(0, taxable - nolOpen); nolOpen = Math.max(0, nolOpen - taxable); R.nol[p] = nolOpen;
      R.ocf[p] = T.ebitda[p] - T.credit[p] - R.deferred[p] - R.dAR[p];
      R.fcf[p] = R.ocf[p] + T.prepayIn[p] - T.capex[p] - (jv[p] || 0) + T.residual[p] - R.tax[p];
      R.net[p] = R.fcf[p] + T.draw[p] + T.equityIn[p] - R.exInt[p] - R.exPrin[p] - T.projPrin[p] - T.projInt[p];
      const before = cashOpen + R.net[p] - R.corpInt[p];
      const short = Math.max(0, M.cash.min - before);   // a shortfall against the cash floor is met by new shares or by new corporate borrowing, never both
      R.issue[p] = sellShares ? short : 0; R.corpDraw[p] = sellShares ? 0 : short; R.corpRepay[p] = Math.min(corpOpen, Math.max(0, before - M.cash.min));
      R.cash[p] = before + R.issue[p] + R.corpDraw[p] - R.corpRepay[p]; R.corp[p] = corpOpen + R.corpDraw[p] - R.corpRepay[p];
      noNew += R.net[p] + (guided[p] || 0); R.noNew[p] = noNew;
      R.service[p] = R.interest[p] + R.exPrin[p] + T.projPrin[p];
      R.debt[p] = sum(blocks.map(b => b.converted ? 0 : b.bal[p])) + T.projDebt[p] + R.corp[p];
      cashOpen = R.cash[p]; corpOpen = R.corp[p];
    }
    /* two bases. Enterprise: cash flow to all capital, discounted, less debt at face value plus cash.
       Shareholder cash: what the cash balance gains after every lender is paid as scheduled, discounted; anything still owed at the end comes off.
       Money from new shares counts on both, and the new shares join the count the value is divided by. */
    const ev = sum(R.fcf.map((x, p) => x * df[p]));
    const debt0 = sum(blocks.map(b => b.converted ? 0 : b.opening)), cash0 = M.cash.opening, other = (M.other && M.other.amount) || 0;
    const equitySold = T.equityIn.map((x, p) => x + R.issue[p]), equityRaised = sum(equitySold), equityEV = ev - debt0 + cash0 + other + sum(equitySold.map((x, p) => x * df[p]));
    let equityCash = cash0 + other;
    for (let p = 0; p < N; p++) equityCash += (R.cash[p] - (p ? R.cash[p - 1] : cash0)) * df[p];
    equityCash -= R.debt[N - 1] * df[N - 1];
    return { grid: G, len, mid, df, T, R, cohorts, blocks, ev, debt0, cash0, other, equityEV, equityCash, equitySold, equityRaised, equityRaisedPV: sum(equitySold.map((x, p) => x * df[p])), newShares: equityRaised > 0 ? equityRaised * 1000 / M.equity.issuePrice : 0 };
  }

  /* shares a convertible series adds at price S: principal ÷ strike, with a capped call handing back the shares between strike and cap.
     S is the price on the series' maturity date: today's value carried forward at the discount rate, as the report's horizon price is. */
  const convShares = (b, S) => b.opening / b.strike * 1000 * (b.cap ? 1 - Math.max(0, Math.min(b.cap, S) - b.strike) / S : 1);

  const forward = (M, b) => b.due != null ? Math.pow(1 + M.W, Math.max(0, b.due - M.valuationDate)) : 1;
  /* settle(model, sim, conv): the value per share. New shares are counted at the price they are sold at: equity.issuePrice, or, where
     equity.issueAt is 'value', the value per share the run itself arrives at, carried forward at the discount rate to the date of each sale (the
     way a convertible's maturity price is). A dollar raised on a later date buys 1 ÷ (p × the carry to that date) shares, so the shares sold are
     the money raised, discounted to today, ÷ p, and p solves p = equity ÷ (shares + discounted money ÷ p): (equity − money raised, discounted
     to today) ÷ the shares before the sale. Buyers pay what a share is worth on the day they buy it and existing holders give nothing away,
     whenever the sale falls. Where no positive price solves it the plan needs more outside money than the business is worth:
     no new shares are counted, and the figure is what today's holders are left with after putting the money up themselves (unfunded). */
  function settle(M, sim, conv) {
    const E = M.equity, series = (M.debt || []).filter(b => conv.has(b.id)), at = (b, S) => Math.max(S, 1e-9) * forward(M, b);
    const price = (eq, base) => { let S = eq * 1000 / base; for (let i = 0; i < 60; i++) S = eq * 1000 / (base + sum(series.map(b => convShares(b, at(b, S))))); return S; };
    const atValue = E.issueAt === 'value' && sim.equityRaised > 0, raised = atValue ? sim.equityRaisedPV : sim.equityRaised, fl = v => E.floor ? Math.max(0, v) : v;
    const own = atValue ? price((E.basis === 'ev' ? sim.equityEV : sim.equityCash) - raised, E.shares) : null, unfunded = atValue && !(own > 0);
    const newShares = atValue ? (unfunded ? 0 : raised * 1000 / own) : sim.newShares, base = E.shares + newShares, less = unfunded ? raised : 0;
    const cashPs = price(sim.equityCash - less, base), evPs = price(sim.equityEV - less, base);
    const head = E.basis === 'ev' ? evPs : cashPs;
    return { cashPs: fl(cashPs), evPs: fl(evPs), head, convSh: sum(series.map(b => convShares(b, at(b, head)))), newShares, unfunded,
      issuePrice: sim.equityRaised > 0 ? (atValue ? (unfunded ? null : own) : E.issuePrice) : null };
  }

  /* run(model): the engine plus the convert decision. A series converts only when the model's own price, carried to its maturity, clears its strike;
     a series sitting on its strike is carried the way that gives the lower price (the §6e rule). Where a series is repaid at more than it raised,
     the price to clear is the one at which its shares are worth that repayment (hurdle). */
  function run(M) {
    const E = M.equity || {}, convertible = (M.debt || []).filter(b => b.strike);
    let conv = new Set(), sim = simulate(M, conv), px = settle(M, sim, conv);
    if (E.convertRule === 'model' && convertible.length) {
      const seen = [];
      for (let i = 0; i < 12; i++) {
        seen.push({ key: [...conv].sort().join('|'), conv, sim, px });
        const next = new Set(convertible.filter(b => px.head * forward(M, b) > (b.hurdle != null ? b.hurdle : b.strike)).map(b => b.id)), key = [...next].sort().join('|');
        if (key === seen[seen.length - 1].key) break;
        const again = seen.findIndex(x => x.key === key);
        if (again >= 0) { const best = seen.slice(again).reduce((a, b) => b.px.head < a.px.head ? b : a); conv = best.conv; sim = best.sim; px = best.px; break; }
        conv = next; sim = simulate(M, conv); px = settle(M, sim, conv);
      }
    }
    return Object.assign(sim, { ps: px.head, cashPs: px.cashPs, evPs: px.evPs, convSh: px.convSh, newShares: px.newShares, issuePrice: px.issuePrice, unfunded: px.unfunded, shares: E.shares + px.newShares + px.convSh, converted: [...conv] });
  }

  /* calendar-year roll-up of a run (a period belongs to the year its mid-point falls in) */
  function years(r) {
    const out = new Map();
    r.grid.forEach((g, p) => {
      const y = Math.floor(r.mid[p]), o = out.get(y) || out.set(y, { year: y, revenue: 0, ebitda: 0, capex: 0, prepayIn: 0, credit: 0, interest: 0, principal: 0, tax: 0, draw: 0, cash: 0, corporate: 0, debt: 0, mw: 0, noNew: 0 }).get(y);
      o.revenue += r.T.rev[p]; o.ebitda += r.T.ebitda[p]; o.capex += r.T.capex[p]; o.prepayIn += r.T.prepayIn[p]; o.credit += r.T.credit[p] + r.R.deferred[p];
      o.interest += r.R.interest[p]; o.principal += r.R.exPrin[p] + r.T.projPrin[p]; o.tax += r.R.tax[p]; o.draw += r.T.draw[p];
      o.cash = r.R.cash[p]; o.corporate = r.R.corp[p]; o.debt = r.R.debt[p]; o.mw = r.T.mw[p]; o.noNew = r.R.noNew[p];
    });
    return [...out.values()].map(o => Object.assign(o, { dscr: o.interest + o.principal > 0 ? o.ebitda / (o.interest + o.principal) : null }));
  }

  /* ---------- builder: a name's ramp tranches + page.cohorts → model ---------- */
  const QY = s => 2026 + (s - 1) / 4;                       // start of quarter serial s as a decimal year (serial 1 = 2026Q1)
  const yearOf = s => 2026 + Math.floor((s - 1) / 4);
  const decimalDate = iso => { const d = new Date(iso + 'T00:00:00Z'), y = d.getUTCFullYear(), a = Date.UTC(y, 0, 1), b = Date.UTC(y + 1, 0, 1); return y + (d - a) / (b - a); };

  /* the page's own capex calendar, never a second forecast: its dated calendar (page.capexQ) or, where it has none, the calendar its
     capex rules give, built by the same function the report uses */
  /* a record with a cash plan (page.capexCash) pays for megawatts in delivery order from the money already paid ahead and the guided
     spending — the report's own function, so the calendar and each tranche's share of it are the report's */
  const cashPlan = c => c.page.capexCash && !c.page.capexQ ? RC.rampCashCalendar(c.page.capexRules, c.ramp.tranches, null, c.page.capexCash, RC.RAMP_QS(c.page.finance.T0)) : null;
  const calendar = c => { const plan = cashPlan(c); return plan ? plan.calendar : c.page.capexQ || (c.page.capexRules ? RC.rampCapexCalendar(c.page.capexRules, c.ramp.tranches) : {}); };
  /* cash capex by tranche. A quarter's capex belongs to the tranches energising that quarter; inside a stated pool the total is shared
     by IT MW and paid in delivery order. */
  function capexByTranche(c, T0, last) {
    const QS = RC.RAMP_QS, CAPQ = calendar(c), K = c.page.cohorts, TR = c.ramp.tranches, out = {}, plan = cashPlan(c);
    TR.forEach(t => { out[t.id] = {}; });
    if (plan) { TR.forEach(t => Object.entries(plan.byTranche[t.id] || {}).forEach(([s, v]) => { if (+s >= T0 && +s <= last) out[t.id][s] = v / 1000; })); return out; }
    const pooled = new Set();
    for (const pool of K.capexPools || []) {
      const a = Math.max(T0, QS(pool.from)), b = QS(pool.to), members = TR.filter(t => QS(t.energize) >= a && QS(t.energize) <= b).sort((x, y) => QS(x.energize) - QS(y.energize));
      const mw = sum(members.map(t => t.itMW)); let total = 0;
      for (let s = a; s <= b; s++) { pooled.add(s); total += sum(CAPQ[RC.RAMP_QL(s)] || [0, 0]); }
      if (!members.length) { if (total) throw Error(c.tk + ': capex pool ' + pool.from + '–' + pool.to + ' has no tranche'); continue; }
      const left = members.map(t => total * t.itMW / mw); let i = 0;
      for (let s = a; s <= b; s++) {
        let q = sum(CAPQ[RC.RAMP_QL(s)] || [0, 0]);
        while (q > 1e-9 && i < members.length) { const take = Math.min(q, left[i]); out[members[i].id][s] = (out[members[i].id][s] || 0) + take / 1000; left[i] -= take; q -= take; if (left[i] <= 1e-9) i++; }
      }
    }
    for (let s = T0; s <= last; s++) {
      if (pooled.has(s)) continue;
      const q = sum(CAPQ[RC.RAMP_QL(s)] || [0, 0]); if (!q) continue;
      const members = TR.filter(t => QS(t.energize) === s), mw = sum(members.map(t => t.itMW));
      if (!members.length) throw Error(c.tk + ': capex in ' + RC.RAMP_QL(s) + ' has no tranche energising that quarter — add a capex pool');
      members.forEach(t => { out[t.id][s] = q * t.itMW / mw / 1000; });
    }
    return out;
  }

  function fromTranches(c, market, d) {
    d = d || {};
    const QS = RC.RAMP_QS, pg = c.page, R = c.ramp, F = pg.finance, K = pg.cohorts;
    if (!K) throw Error(c.tk + ': no page.cohorts block');
    if (!market || !market.spot || market.spot.basis !== 'per-gpu-hour') throw Error(c.tk + ': the cohort run-off needs the shared per-GPU-hour spot curve');
    const cfg = R.pricing || {}, T0 = QS(F.T0), effective = QS(cfg.effectiveQ || market.effectiveQ || '2026Q3');
    const premium = cfg.softwarePremium != null ? cfg.softwarePremium : (market.softwarePremium || 0), cal = (R.calibration && R.calibration.rampMult) || 1;
    const life = d.lifeYears != null ? d.lifeYears : K.lifeYears, relet = d.reletIndex != null ? d.reletIndex : (K.reletIndex != null ? K.reletIndex : 1);
    const keep = d.retention != null ? d.retention : (market.renewal && market.renewal.retention != null ? market.renewal.retention : 1);
    /* rent past the chips: leaseYears is a lease length, so the empty years are what is left of it once the chips retire; leaseTailYears states them outright */
    const tail = d.leaseYears != null ? Math.max(0, d.leaseYears - life) : (d.leaseTailYears || 0), pAll = d.priceAll != null ? d.priceAll : 1, pOpen = pAll * (d.priceUnsigned != null ? d.priceUnsigned : 1);
    const fin = K.finance, costs = K.costs;
    const rateAdd = d.rateAdd || 0, loanRate = (d.loanRate != null ? d.loanRate : fin.loanRate) + rateAdd, loanTenor = d.loanTenor != null ? d.loanTenor : fin.loanTenor;
    const advance = d.advance != null ? d.advance : fin.advance, spotAdvance = fin.spotAdvance;
    const prepayRatio = d.prepayRatio != null ? d.prepayRatio : fin.prepayRatio, drop = new Set(d.dropGroups || []);
    /* new shares follow the page's own policy: a stated share of each year's capex from a stated year, at the page's issue price */
    const onNeed = fin.newShares === 'shortfall' && !d.pagePolicy;   // the run-off's own rule; pagePolicy restores the funding section's fixed share of capex
    const eqShare = d.equityShare != null ? d.equityShare : onNeed ? 0 : (F.EQ_SHARE || 0), eqFrom = F.EQ_FROM || 2027, eqPx = d.equityPrice != null ? d.equityPrice : F.EQ_PX;
    /* the run-off's own share sales go at the value it arrives at, carried to the date of each sale, where the record says so (finance.issueAt 'value'). A stated price, the funding
       section's price (the issueAt 'page' dial) and the funding section's fixed policy all keep a fixed price */
    const issueAt = onNeed && fin.issueAt === 'value' && d.equityPrice == null && d.issueAt !== 'page' ? 'value' : 'price';
    const pageCosts = !!d.pageMargin;   // costs as the page carries them: one flat share of revenue, no fixed rent
    /* rent dials: rentRise = yearly rise on the rent part; rentRunning / rentNew = cash rent per kW-month today on running megawatts and at
       energisation on megawatts still to come (default: the booked rent); rentRiseFrom 'today' dates every cohort's rise from the valuation date */
    const rentRise = d.rentRise || 0, stepRent = !pageCosts && (rentRise > 0 || d.rentRunning != null || d.rentNew != null), V0 = decimalDate(pg.asOf);
    const groupOf = id => K.groups.find(g => g.tranches.includes(id));
    const spotGPU = (s, gen) => { const rates = market.spot.rates, ys = Object.keys(rates).map(Number).sort((a, b) => a - b), y = ys.filter(v => v <= yearOf(s)).at(-1) != null ? ys.filter(v => v <= yearOf(s)).at(-1) : ys[0], cell = rates[y];
      return (typeof cell === 'number' ? cell : cell.rate) * ((market.spot.generationMultipliers && market.spot.generationMultipliers[gen]) != null ? market.spot.generationMultipliers[gen] : 1); };
    /* timing first: the grid must reach the last retirement */
    const rows = R.tranches.map(t => {
      const g = groupOf(t.id); if (!g) throw Error(c.tk + ': tranche ' + t.id + ' is in no cohort group');
      const slip = d.slipQtrs && QS(t.energize) >= (d.from != null ? d.from : -99) ? d.slipQtrs : 0, rs = QS(t.rev) + slip, en = QS(t.energize) + slip, ct = t.contract || {};
      const ss = ct.signedShare != null ? ct.signedShare : (t.signed || 0), ctr = (d.ctrUnsigned != null && !(ss > 0)) ? d.ctrUnsigned : t.ctr, ns = Math.max(0, ctr - ss);
      const term = ct.termYears != null ? ct.termYears : (cfg.defaultTermYears || 5), newTerm = d.newTermYears != null ? d.newTermYears : ((t.newBusiness && t.newBusiness.termYears) != null ? t.newBusiness.termYears : (cfg.defaultTermYears || 5));
      const end = ct.endQ ? QS(ct.endQ) + (ct.expiryBasis === 'disclosed' ? 0 : slip) : rs + term * 4, newStart = Math.max(rs, effective), newEnd = newStart + newTerm * 4;
      const firstEnd = Math.max(ss > 0 ? end : 0, ns > 0 ? newEnd : 0, ss > 0 || ns > 0 ? 0 : rs + term * 4);
      const retire = d.termOnly ? firstEnd : rs + Math.round(life * 4);
      return { t, g, slip, rs, en, ss, ctr, ns, term, newTerm, end, newStart, newEnd, retire, dropped: drop.has(g.id) || !!(d.dropUnsigned && !(ss > 0)) };
    });
    /* the grid also reaches the last note or convertible maturity, so every bullet falls inside it however early the chips retire */
    const lastDue = Math.max(0, ...K.debt.notes.concat(K.debt.converts).map(x => QS(x.due) + 1));
    const last = Math.max(...rows.map(r => r.retire + Math.round(tail * 4)), T0 + 4, lastDue) - 1;
    const grid = []; for (let s = T0; s <= last; s++) grid.push({ s: QY(s), e: QY(s + 1), label: RC.RAMP_QL(s) });
    const N = grid.length, Z = () => new Array(N).fill(0), P = s => s - T0;
    const capex = capexByTranche(c, T0, last);
    /* how each cohort is paid for. The calendar keeps chips and halls apart ([chips, halls] by quarter) and a cohort takes its quarter's
       split. Where the record says so, customers prepay against chip cost only (finance.prepayOn 'gpu') and lenders advance less on halls
       (finance.advanceShell). The funding section's dated schedule (page.finance.prepay) is honoured as it stands: chip spend it marks as
       prepaid already draws no formula prepayment (special.replaceG); money it marks as received before the model date funds its quarter's
       cohorts and is earned back, but is not new cash (alreadyReceived); a dated receipt the opening schedule earns back arrives when
       stated (special.upfront). */
    const PP = F.prepay || {}, special = PP.special || {}, already = PP.alreadyReceived || {}, CAPQ = calendar(c), onGpu = fin.prepayOn === 'gpu', plan = cashPlan(c);
    const paid = rows.map(r => {
      const cx = Z(); Object.entries(capex[r.t.id] || {}).forEach(([s, v]) => { cx[P(+s)] = v; });
      /* under a cash plan a quarter's money pays for tranches of different kinds, so each keeps its own split of chips and hall */
      const own = plan && plan.chipShare[r.t.id] != null ? plan.chipShare[r.t.id] : null;
      const gpu = cx.map((v, p) => { if (own != null) return v * own; const q = CAPQ[grid[p].label] || [0, 0]; return q[1] > 0 ? v * q[0] / (q[0] + q[1]) : v; });
      const fresh = cx.map((v, p) => { const q = CAPQ[grid[p].label] || [0, 0], sp = special[grid[p].label] || {}, base = (onGpu ? q[0] : q[0] + q[1]) / 1000; return sp.replaceG && base > 0 ? Math.max(0, 1 - sp.replaceG / base) : 1; });
      return { cx, gpu, fresh, on: cx.map((v, p) => (onGpu ? gpu[p] : v) * fresh[p]) };
    });
    const weight = Z(), groupCapex = {};
    rows.forEach((r, i) => { paid[i].on.forEach((v, p) => { weight[p] += r.ctr * v; }); groupCapex[r.g.id] = (groupCapex[r.g.id] || 0) + sum(paid[i].cx); });
    /* a dated receipt that is the prepayment on chips paid for in its quarter (special.upfront beside replaceG) funds those chips: it is
       shared by contracted spend on them and the loan fills only what it leaves. The cash itself arrives once, with the dated receipts. */
    const replaced = rows.map((r, i) => paid[i].cx.map((v, p) => (onGpu ? paid[i].gpu[p] : v) * (1 - paid[i].fresh[p]))), datedWeight = Z();
    rows.forEach((r, i) => replaced[i].forEach((v, p) => { datedWeight[p] += r.ctr * v; }));
    const credit =F.prepay && F.prepay.creditTiming || { mode: 'final-quarters', quarters: 4 };
    const window = (start, end) => { const first = credit.mode === 'final-quarters' ? Math.max(start, end - credit.quarters) : credit.mode === 'after-quarters' ? Math.min(end - 1, start + credit.quarters) : start;
      return [first, credit.mode === 'first-quarters' ? Math.min(end, first + credit.quarters) : end]; };
    const cohorts = rows.map((r, i) => {
      const t = r.t, toMW = v => t.gpus > 0 ? v * t.gpus * 8760 / t.itMW / 1e6 : 0, n = Math.max(1, Math.ceil(t.rampQtrs)), nS = Math.max(1, Math.ceil(t.rampQtrs * cal));
      /* a scenario may restate one signed tranche's price (rateById, $ per GPU-hour, the ramp's own dial); overhead stays fixed at the base price */
      const rBase = toMW(t.rate), r0 = d.rateById && d.rateById[t.id] != null ? toMW(d.rateById[t.id]) : rBase, market0 = RC.rampMarketPrice(market, yearOf(r.newStart), r.newTerm, t.gen).rate * (1 + premium);
      const rNew = d.newRatePerMW != null ? d.newRatePerMW : market0 * (d.newRateMult != null ? d.newRateMult : 1);
      const strips = [], add = (kind, mw, rate, baseRate, a, b, index) => { if (mw > 0 && b > a) strips.push({ kind, mw, rate, baseRate, from: QY(a), to: QY(b), index }); };
      /* spot capacity reprices each year on the shared curve; consecutive quarters at one rate collapse into one strip */
      const spot = (kind, mw, a, b) => { if (d.spotAtContract != null) { add(kind, mw, market0 * d.spotAtContract, market0, a, b, pOpen); return; } let s0 = a; while (s0 < b) { const g = spotGPU(s0, t.gen); let s1 = s0 + 1; while (s1 < b && spotGPU(s1, t.gen) === g) s1++; add(kind, mw, toMW(g) * (d.spotMult != null ? d.spotMult : 1), toMW(g), s0, s1, pOpen); s0 = s1; } };
      for (let k = 0; k < n; k++) {           // contracted megawatts come on in n equal steps from first revenue
        const a = r.rs + k;
        add('existing', t.itMW * r.ss / n, r0, rBase, a, Math.min(r.end, r.retire), pAll);
        add('relet', t.itMW * r.ss * keep / n, r0 * relet, rBase, Math.max(a, r.end), r.retire, pOpen);
        spot('released', t.itMW * r.ss * (1 - keep) / n, Math.max(a, r.end), r.retire);
        add('new', t.itMW * r.ns / n, rNew, market0, a, Math.min(r.newEnd, r.retire), pOpen);
        add('relet', t.itMW * r.ns * keep / n, rNew * relet, market0, Math.max(a, r.newEnd), r.retire, pOpen);
        spot('released', t.itMW * r.ns * (1 - keep) / n, Math.max(a, r.newEnd), r.retire);
      }
      for (let k = 0; k < nS; k++) spot('spot', t.itMW * (1 - r.ctr) / nS, r.rs + k, r.retire);
      /* where the record says rent is paid on leased megawatts only (costs.rentOn 'leased'), a tranche whose hall is in the capex calendar is owned:
         it pays the power and site part of the cost and no rent, and no rent dial touches it */
      const pays = costs.rentOn !== 'leased' || !(t.shellPerMW > 0), rentK = pays ? costs.rentKWmo : 0;
      const stated = d.rentPowerKWmo != null ? d.rentPowerKWmo : costs.rentPowerKWmo, allIn = pays ? stated : stated - costs.rentKWmo;
      let rent;
      if (stepRent) {
        /* rent as yearly steps: the rent part starts at a stated cash rate and rises each year; power does not. A running cohort
           steps on each anniversary of the valuation date. One still to come steps on each anniversary of its own energisation,
           or of the valuation date when the rise is dated from today (its first rent has then already risen) */
        const on = QY(r.en), running = on <= V0, a = running || d.rentRiseFrom === 'today' ? V0 : on;
        const start = !pays ? 0 : running ? (d.rentRunning != null ? d.rentRunning : rentK) : (d.rentNew != null ? d.rentNew : rentK);
        const steps = (from, to, power) => { const out = []; if (from < a) out.push({ mw: t.itMW, kwmo: power + rentK, from, to: Math.min(to, a) });
          for (let y = 0; a + y < to; y++) { const s = Math.max(from, a + y), e = Math.min(to, a + y + 1); if (e > s) out.push({ mw: t.itMW, kwmo: power + start * Math.pow(1 + rentRise, y), from: s, to: e }); }
          return out; };
        rent = steps(on, QY(r.retire), allIn - rentK).concat(tail && pays ? steps(QY(r.retire), QY(r.retire) + tail, 0) : []);
      } else {
        rent = [{ mw: t.itMW, kwmo: pageCosts ? 0 : allIn, from: QY(r.en), to: QY(r.retire) }];
        if (tail && pays) rent.push({ mw: t.itMW, kwmo: rentK, from: QY(r.retire), to: QY(r.retire) + tail });
      }
      const { cx, gpu, fresh, on } = paid[i];
      const total = sum(cx), value = (r.ss * r0 * (Math.min(r.end, r.retire) - r.rs) / 4 + r.ns * rNew * (Math.min(r.newEnd, r.retire) - r.rs) / 4) * t.itMW / 1000;   // first-term contract value, $bn
      const pre = cx.map((v, p) => total > 0 ? (d.prepayTCV != null ? d.prepayTCV * value * v / total * fresh[p] : r.ctr * prepayRatio * on[p]) : 0).map((v, p) => Math.min(v, cx[p]));
      /* money already held for a quarter's prepayments is shared by contracted spend: it funds the cohort and is earned back, and only the rest is new cash */
      const held = cx.map((v, p) => { const a = already[grid[p].label]; return a && weight[p] > 0 ? a * r.ctr * on[p] / weight[p] : 0; }), heldBn = sum(held);
      const got = heldBn > 0 ? pre.map((v, p) => Math.max(0, v - held[p])) : pre, funded = heldBn > 0 ? pre.map((v, p) => Math.max(v, held[p])) : pre;
      const w = r.ss + r.ns, prepay = [];
      if (total > 0 && w > 0) {
        const owe = heldBn > 0 ? sum(got) + heldBn : null;
        if (r.ss > 0) { const [a, b] = window(r.rs, r.end); prepay.push(Object.assign({ received: got.map(v => v * r.ss / w), from: QY(a), to: QY(b) }, owe != null ? { credited: owe * r.ss / w } : {})); }
        if (r.ns > 0) { const [a, b] = window(r.newStart, r.newEnd); prepay.push(Object.assign({ received: got.map(v => v * r.ns / w), from: QY(a), to: QY(b) }, owe != null ? { credited: owe * r.ns / w } : {})); }
      }
      const equityIn = cx.map((v, p) => yearOf(T0 + p) >= eqFrom ? eqShare * v : 0);
      const dated = cx.map((v, p) => { const sp = special[grid[p].label] || {}; return sp.upfront && sp.replaceG && datedWeight[p] > 0 ? Math.min(v, sp.upfront * r.ctr * replaced[i][p] / datedWeight[p]) : 0; });
      /* the loan fills what prepayments leave, up to the lenders' advance; a group may carry its own terms (group.loan), and where it states
         a committed amount still to draw (drawBn) that amount is drawn with the group's spend in place of the advance */
      const gl = r.g.loan || {}, lend = (v, p) => fin.advanceShell != null ? (advance * gpu[p] + fin.advanceShell * (v - gpu[p])) * r.ctr + spotAdvance * v * (1 - r.ctr) : advance * v * r.ctr + spotAdvance * v * (1 - r.ctr);
      const draw = cx.map((v, p) => Math.max(0, Math.min(gl.drawBn != null ? (groupCapex[r.g.id] > 0 ? gl.drawBn * v / groupCapex[r.g.id] : 0) : lend(v, p), v - funded[p] - dated[p] - equityIn[p])));
      const loan = total > 0 ? { draw, rate: gl.rate != null ? gl.rate + rateAdd : loanRate, start: QY(r.rs), tenor: gl.tenor != null ? gl.tenor : loanTenor, balloon: gl.balloon != null ? gl.balloon : d.loanBalloon != null ? d.loanBalloon : (fin.loanBalloon || 0) } : null;
      const resid = d.residualPct != null ? d.residualPct : (K.residualPct || 0), chipLeft = resid > 0 ? resid * t.itMW * (K.costPerMW[t.gen] != null ? K.costPerMW[t.gen] : K.costPerMW.default) / 1000 : 0;
      /* halls outlast chips: hallValue is the share of a hall's remaining straight-line value, on the funding section's shell life, recovered when its chips retire */
      const hallKeep = d.hallValue != null ? d.hallValue : (K.hallValue || 0), hallLeft = hallKeep > 0 ? hallKeep * (total - sum(gpu)) * Math.max(0, 1 - (r.retire - r.en) / 4 / (F.SHELL_LIFE || 25)) : 0;
      return { id: t.id, group: r.g.id, name: t.n, active: !r.dropped, strips, rent, capex: cx, prepay, funded, dated, loan, equityIn,
        residual: chipLeft + hallLeft > 0 ? { amount: chipLeft + hallLeft, at: QY(r.retire) } : null,
        meta: { itMW: t.itMW, gen: t.gen, rentKWmo: rentK, rs: r.rs, en: r.en, end: r.end, newEnd: r.newEnd, retire: r.retire, ss: r.ss, ns: r.ns, ctr: r.ctr, r0, rNew, market0, capexBn: total, hallBn: total - sum(gpu), prepayBn: sum(funded), loanBn: sum(draw), equityBn: sum(equityIn) } };
    });
    /* opening customer prepayments, earned back on the page's fixed schedule */
    const deferred = Z();
    ((F.prepay && F.prepay.credits) || []).forEach(x => { for (let k = 0; k < x.n; k++) { const p = P(QS(x.from) + k); if (p >= 0 && p < N) deferred[p] += x.amt / x.n; } });
    const received = Z(); Object.entries(special).forEach(([q, sp]) => { const p = P(QS(q)); if (sp.upfront && p >= 0 && p < N) received[p] += sp.upfront; });
    /* existing debt as filed: the secured schedule by calendar year spread over that year's quarters, notes and converts at maturity */
    const perQuarter = map => { const out = Z(); Object.entries(map).forEach(([y, v]) => { const ps = grid.map((g, p) => p).filter(p => yearOf(T0 + p) === +y); ps.forEach(p => { out[p] = v / ps.length; }); }); return out; };
    const bullet = (q, v) => { const out = Z(), p = P(QS(q)); if (p < 0 || p >= N) throw Error(c.tk + ': maturity ' + q + ' is outside the run-off grid'); out[p] = v; return out; };
    const debt = [{ id: 'secured', rate: K.debt.secured.rate + rateAdd, opening: sum(Object.values(K.debt.secured.principal)), principal: perQuarter(K.debt.secured.principal) }]
      .concat(K.debt.notes.map((x, i) => ({ id: 'note-' + i, rate: x.rate, opening: x.amount, principal: bullet(x.due, x.amount) })))
      .concat(K.debt.converts.map((x, i) => Object.assign({ id: 'convert-' + i, rate: x.rate, opening: x.amount, principal: bullet(x.due, x.amount), strike: x.strike, cap: x.cap, due: QY(QS(x.due)) },
        /* a series whose principal accretes is repaid at redeem, not at the amount raised; its shares are fixed by the amount raised, so it converts only above strike × redeem ÷ amount */
        x.redeem != null ? { premium: bullet(x.due, x.redeem - x.amount), hurdle: x.strike * x.redeem / x.amount } : {})));
    /* stakes in other businesses: the funding section's own figure (page.finance.NONCORE), counted at that value today; the record must say what they are */
    const stakes = (F.NONCORE || 0) * (d.stakesMult != null ? d.stakesMult : 1);
    if (F.NONCORE && !K.nonCore) throw Error(c.tk + ': the page counts stakes in other businesses (finance.NONCORE) that page.cohorts.nonCore does not describe');
    return { grid, valuationDate: decimalDate(pg.asOf), W: d.W != null ? d.W : F.W, cohorts,
      opexShare: pageCosts ? 1 - F.M : d.opexShare != null ? d.opexShare : costs.opexShare, receivables: { share: K.receivables.share, opening: K.receivables.opening },
      deferred, received, scaleDeferred: false, jv: [], debt, other: F.NONCORE ? { amount: stakes, name: K.nonCore.name } : null, corporate: { rate: d.corporateRate != null ? d.corporateRate : fin.corporateRate },
      /* money paid ahead of the model date for megawatts still to energise has not been deducted yet: it joins the opening loss pool */
      tax: { rate: F.TAX, nol0: K.tax.nol0 + (plan && pg.capexCash.paidAhead ? pg.capexCash.paidAhead.bn || 0 : 0), expensing: K.tax.expensing != null ? K.tax.expensing : 1 },
      cash: { opening: F.CASH0 + (F.CASH_R || 0), min: F.MINCASH, guided: [] },
      /* shares already paid for under prepaid forwards come back and leave the count, as on the page */
      equity: { shares: F.SH0 - (F.FWD || 0), issuePrice: eqPx, issueAt, shortfall: d.shortfall || (onNeed ? 'shares' : 'borrow'), convertRule: 'model', basis: K.basis === 'ev' ? 'ev' : 'cash', floor: false }, T0 };
  }

  /* ---------- report payload: base, cohort groups, calendar years, scenarios ---------- */
  const peak = (arr, labels) => { let i = 0; arr.forEach((v, k) => { if (v > arr[i]) i = k; }); return { bn: arr[i], period: labels[i] }; };
  const trough = (arr, labels) => { let i = 0; arr.forEach((v, k) => { if (v < arr[i]) i = k; }); return { bn: arr[i], period: labels[i] }; };
  function headline(c, r) {
    const K = c.page.cohorts, ys = years(r), win = ys.filter(y => y.year >= K.dscrWindow[0] && y.year <= K.dscrWindow[1] && y.dscr != null), labels = r.grid.map(g => g.label);
    const tight = win.reduce((a, b) => b.dscr < a.dscr ? b : a, win[0]);
    return { valuePerShare: r.ps, cashPerShare: r.cashPs, evPerShare: r.evPs, evBn: r.ev, equityCashBn: r.equityCash, equityEvBn: r.equityEV, debtBn: r.debt0, cashBn: r.cash0, otherBn: r.other,
      sharesM: r.shares, convertSharesM: r.convSh, newSharesM: r.newShares, equityRaisedBn: r.equityRaised, issuePrice: r.issuePrice, unfunded: !!r.unfunded, peakCorporate: peak(r.R.corp, labels), cashLow: trough(r.R.noNew, labels), dscrMin: tight ? { x: tight.dscr, year: tight.year } : null,
      debtLeftBn: r.R.debt[r.R.debt.length - 1] };
  }
  /* the uniform fall in every price, signed contracts included, at which cash reaches zero at its low point with no new corporate borrowing */
  function breakEven(c, market, d) {
    const test = m => Math.min(...run(fromTranches(c, market, Object.assign({}, d, { priceAll: (d.priceAll != null ? d.priceAll : 1) * m }))).R.noNew);
    if (test(1) < 0) return 0; if (test(0.2) >= 0) return 0.8;
    let lo = 0.2, hi = 1; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (test(m) >= 0) hi = m; else lo = m; }
    return 1 - hi;
  }
  function report(c, market, page) {
    const K = c.page.cohorts, QL = RC.RAMP_QL, pageRev = new Map((page.rawQuarters || []).map(q => [q.lbl, q.rev / 1000]));
    if (K.lifeChoices && !K.lifeChoices.includes(K.lifeYears)) throw Error(c.tk + ': the chip-life choices must include the run-off\u2019s own life');
    /* one complete run-off at a chip life; null is the block's own life. A scenario keeps its own dials on top of the chosen life,
       and one that sets the chip life itself is shown at the block's own life only */
    const at = life => {
      const L = life == null ? {} : { lifeYears: life }, M = fromTranches(c, market, L), r = run(M), head = headline(c, r), pv = a => sum(a.map((x, p) => x * r.df[p]));
      const groups = K.groups.map(g => {
        const members = M.cohorts.filter(x => x.group === g.id), sims = r.cohorts.filter(x => x.group === g.id), mw = sum(members.map(x => x.meta.itMW));
        const wavg = f => mw > 0 ? sum(members.map(x => f(x.meta) * x.meta.itMW)) / mw : null, agg = k => sum(sims.map(x => pv(x[k])));
        const rateOf = m => m.ss + m.ns > 0 ? (m.ss * m.r0 + m.ns * m.rNew) / (m.ss + m.ns) : null, contracted = sum(members.map(x => (x.meta.ss + x.meta.ns) * x.meta.itMW));
        const ebitda = agg('ebitda'), capexPV = agg('capex'), resid = agg('residual');
        const capexBn = sum(members.map(x => x.meta.capexBn));
        return { id: g.id, name: g.name, note: g.note || null, stage: g.stage, reference: g.reference || null, itMW: mw,
          firstRevenue: QL(Math.min(...members.map(x => x.meta.rs))), lastRevenue: QL(Math.max(...members.map(x => x.meta.rs))),
          termEnds: QL(Math.max(...members.map(x => Math.max(x.meta.ss > 0 ? x.meta.end : 0, x.meta.ns > 0 ? x.meta.newEnd : 0)))), retires: QL(Math.max(...members.map(x => x.meta.retire))),
          signedShare: wavg(m => m.ss), contractShare: wavg(m => m.ctr), ratePerMW: contracted > 0 ? sum(members.map(x => (rateOf(x.meta) || 0) * (x.meta.ss + x.meta.ns) * x.meta.itMW)) / contracted : null,
          capexBn, prepayBn: sum(members.map(x => x.meta.prepayBn)), loanBn: sum(members.map(x => x.meta.loanBn)), equityBn: sum(members.map(x => x.meta.equityBn)),
          pvEbitdaBn: ebitda, pvCapexBn: capexPV, pvNetBn: ebitda - capexPV + resid };
      });
      const stage = s => sum(groups.filter(g => g.stage === s).map(g => g.pvNetBn));
      const pvTax = pv(r.R.tax), pvAR = pv(r.R.dAR), pvPrepay = pv(r.T.prepayIn.map((x, p) => x - r.T.credit[p] - r.R.deferred[p]));
      /* the bridge from cohorts to the headline: every row is a present value at the discount rate, and the rows add to the totals they sit above */
      const onCash = M.equity.basis !== 'ev', pvNew = pv(r.equitySold), equity = onCash ? r.equityCash : r.equityEV, row = (id, label, bn, kind) => ({ id, label, bn, kind: kind || 'delta' });
      const bridge = K.stages.map(s => row(s.id, s.name, stage(s.id))).concat([row('tax', 'Tax', -pvTax), row('receivables', 'Customers paying in arrears', -pvAR),
        row('prepayments', 'Customer prepayments, net of what is earned back', pvPrepay), row('ev', 'Value of the business', r.ev, 'total'),
        row('debt', 'Debt today', -r.debt0), row('cash', 'Cash today', r.cash0)], M.other ? [row('stakes', M.other.name, r.other)] : [], pvNew ? [row('newshares', 'Money from new shares', pvNew)] : [],
        onCash ? [row('financing', 'Loan costs against the discount rate', r.equityCash - r.equityEV)] : [],
        /* where no share price raises the money, today's holders are taken to put it up themselves: it comes off what is left for them */
        r.unfunded ? [row('unfunded', 'Less that money, which no share price raises', -pvNew)] : [], [row('equity', 'Left for shareholders', equity - (r.unfunded ? pvNew : 0), 'total')]);
      const ys = years(r);
      const tie = r.grid.map((g, p) => pageRev.has(g.label) ? { quarter: g.label, pageBn: pageRev.get(g.label), runoffBn: r.T.rev[p] } : null).filter(Boolean);
      const apart = tie.filter(x => Math.abs(x.runoffBn / x.pageBn - 1) > 1e-6);
      const scenarios = (K.scenarios || []).filter(s => life == null || s.d.lifeYears == null).map(s => { const d = Object.assign({}, L, s.d), m = fromTranches(c, market, d), x = run(m), h = headline(c, x);
        return { id: s.id, theme: s.theme || null, label: s.name, note: s.note, valuePerShare: x.ps, evPerShare: x.evPs, equityRaisedBn: x.equityRaised, newSharesM: x.newShares, issuePrice: x.issuePrice, unfunded: !!x.unfunded, shortfall: m.equity.shortfall, peakCorporateBn: h.peakCorporate.bn, peakCorporatePeriod: h.peakCorporate.period,
          dscrMin: h.dscrMin ? h.dscrMin.x : null, dscrYear: h.dscrMin ? h.dscrMin.year : null, priceFallAbsorbed: breakEven(c, market, d) }; });
      /* the plan ladder: the build stopped at each stage and run off, with new shares sold at the run-off's own value and, beside it, at the funding section's price */
      const ladder = (K.ladder || []).map(s => {
        const d = Object.assign({}, L, (s.dropGroups || []).length ? { dropGroups: s.dropGroups } : {}), m = fromTranches(c, market, d), x = run(m), y = run(fromTranches(c, market, Object.assign({}, d, { issueAt: 'page' })));
        return { id: s.id, label: s.name, itMW: sum(m.cohorts.filter(k => k.active).map(k => k.meta.itMW)), outsideBn: x.equityRaised, valuePerShare: x.ps, newSharesM: x.newShares, issuePrice: x.issuePrice, unfunded: !!x.unfunded,
          atPagePrice: { price: c.page.finance.EQ_PX, valuePerShare: y.ps, newSharesM: y.newShares, outsideBn: y.equityRaised } }; });
      return { M, view: { lifeYears: life == null ? K.lifeYears : life, base: Object.assign(head, { priceFallAbsorbed: breakEven(c, market, L), converted: r.converted.length }),
        bridge, groups, ladder, years: ys.map(y => ({ year: y.year, revenueBn: y.revenue, ebitdaBn: y.ebitda, capexBn: y.capex, prepayInBn: y.prepayIn, creditBn: y.credit, interestBn: y.interest, principalBn: y.principal,
          taxBn: y.tax, loansDrawnBn: y.draw, cashBn: y.cash, corporateBn: y.corporate, debtBn: y.debt, earningITMW: y.mw, dscr: y.dscr })),
        scenarios, tie: { quarters: tie.length, pageBn: sum(tie.map(x => x.pageBn)), runoffBn: sum(tie.map(x => x.runoffBn)), maxGap: Math.max(0, ...tie.map(x => Math.abs(x.runoffBn / x.pageBn - 1))),
          firstGap: apart.length ? apart[0].quarter : null } } };
    };
    /* the block's own life first; then, where the record lists chip-life choices, the same complete run-off at each other life (the page's chip-life control) */
    const own = at(null), M = own.M, V = own.view, lives = {};
    (K.lifeChoices || []).filter(n => n !== K.lifeYears).forEach(n => { lives[n] = at(n).view; });
    return Object.assign({ asOf: c.page.asOf, valuationDate: M.valuationDate, discountRate: M.W, lifeYears: K.lifeYears, pageValuePerShare: page.W.ps, pageYear: page.year,
      base: V.base, bridge: V.bridge, groups: V.groups, ladder: V.ladder, years: V.years, scenarios: V.scenarios, tie: V.tie,
      inputs: { costs: K.costs, finance: K.finance, tax: Object.assign({ rate: M.tax.rate }, K.tax), receivables: K.receivables, debt: K.debt, dscrWindow: K.dscrWindow, basisNote: K.basisNote, nonCore: K.nonCore || null,
        newShares: { rule: M.equity.shortfall === 'shares' ? 'shortfall' : 'policy', share: c.page.finance.EQ_SHARE || 0, from: c.page.finance.EQ_FROM || 2027, price: M.equity.issuePrice, at: M.equity.issueAt }, cashFloorBn: M.cash.min, basis: M.equity.basis, sources: K.sources || [] } },
      K.lifeChoices ? { lifeChoices: K.lifeChoices, lives } : {});
  }

  return { run, simulate, years, fromTranches, report, capexByTranche, convShares };
});
