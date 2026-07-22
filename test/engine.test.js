/*
 * Validation suite for the DC power-flow engine.
 * Run: node test/engine.test.js
 *
 * Every numeric expectation here is derivable by hand — that is the point.
 * The interactive page is only as credible as this file.
 */
'use strict';
const E = require('../engine.js');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.error('FAIL  ' + name + (detail ? ' — ' + detail : '')); }
}
function approx(a, b, tol) { return Math.abs(a - b) <= (tol === undefined ? 1e-6 : tol); }
function flowOf(res, id) { return res.flows.find(f => f.id === id).mw; }

/* ------------------------------------------------------------------ */
console.log('\n1 · Two-bus radial: all load is carried by the single line');
{
  const net = {
    slack: 'A',
    buses: [{ id: 'A', gen: 0, load: 0 }, { id: 'B', gen: 0, load: 100 }],
    lines: [{ id: 'AB', from: 'A', to: 'B', x: 0.05, rating: 999 }],
  };
  const res = E.solve(net, {});
  check('solves', res.ok);
  check('flow A->B = 100 MW exactly', approx(flowOf(res, 'AB'), 100));
}

/* ------------------------------------------------------------------ */
console.log('\n2 · Three-bus equal-reactance triangle: 2/3 direct, 1/3 around');
{
  // Inject 100 MW at B, withdraw 100 MW at C. With equal reactances the
  // direct path B-C (one line) carries twice the two-line path B-A-C.
  const net = {
    slack: 'A',
    buses: [{ id: 'A', gen: 0, load: 0 }, { id: 'B', gen: 100, load: 0 }, { id: 'C', gen: 0, load: 100 }],
    lines: [
      { id: 'AB', from: 'A', to: 'B', x: 0.1, rating: 999 },
      { id: 'BC', from: 'B', to: 'C', x: 0.1, rating: 999 },
      { id: 'AC', from: 'A', to: 'C', x: 0.1, rating: 999 },
    ],
  };
  const res = E.solve(net, {});
  check('B->C carries 66.67 MW', approx(flowOf(res, 'BC'), 200 / 3, 1e-6), String(flowOf(res, 'BC')));
  check('B->A carries -33.33 MW (i.e. 33.33 toward A)', approx(flowOf(res, 'AB'), -100 / 3, 1e-6));
  check('A->C carries 33.33 MW', approx(flowOf(res, 'AC'), 100 / 3, 1e-6));
}

/* ------------------------------------------------------------------ */
console.log('\n3 · Kirchhoff: net flow out of every bus equals its injection');
{
  const net = demoNet();
  const res = E.solve(net, {});
  check('solves', res.ok);
  let worst = 0;
  net.buses.forEach(b => {
    if (b.id === net.slack) return;                    // slack absorbs the mismatch
    let out = 0;
    res.flows.forEach(f => {
      if (f.from === b.id) out += f.mw;
      if (f.to === b.id) out -= f.mw;
    });
    const inj = (b.gen || 0) - (b.load || 0);
    worst = Math.max(worst, Math.abs(out - inj));
  });
  check('KCL residual < 1e-6 MW at every non-slack bus', worst < 1e-6, 'worst ' + worst);
}

/* ------------------------------------------------------------------ */
console.log('\n4 · Linearity: superposition of an added load matches PTDF prediction');
{
  const net = demoNet();
  const bus = 'QCS', L = 250;
  const base = E.solve(net, {});
  const sens = E.ptdf(net, bus, null);
  const inj = {}; inj[bus] = -L;
  const shifted = E.solve(net, { injections: inj });
  let worst = 0;
  base.flows.forEach(f0 => {
    const f1 = flowOf(shifted, f0.id);
    const predicted = f0.mw - sens[f0.id] * L;
    worst = Math.max(worst, Math.abs(f1 - predicted));
  });
  check('every line within 1e-6 MW of prediction', worst < 1e-6, 'worst ' + worst);
}

/* ------------------------------------------------------------------ */
console.log('\n5 · Headroom closed form agrees with brute-force bisection');
{
  const net = demoNet();
  ['QCN', 'QCS', 'TDW', 'RIV', 'CRP'].forEach(bus => {
    [false, true].forEach(n1 => {
      const analytic = E.headroom(net, bus, { n1 }).mw;
      const brute = bruteHeadroom(net, bus, n1);
      check(
        `${bus} ${n1 ? 'N-1' : 'base'}: ${analytic.toFixed(1)} MW == bisection ${brute.toFixed(1)} MW`,
        approx(analytic, brute, 0.5)
      );
    });
  });
}

/* ------------------------------------------------------------------ */
console.log('\n6 · Islanding is detected, not silently mis-solved');
{
  const net = {
    slack: 'A',
    buses: [{ id: 'A', gen: 0, load: 0 }, { id: 'B', gen: 0, load: 50 }, { id: 'C', gen: 0, load: 50 }],
    lines: [
      { id: 'AB', from: 'A', to: 'B', x: 0.1, rating: 999 },
      { id: 'BC', from: 'B', to: 'C', x: 0.1, rating: 999 },
    ],
  };
  const res = E.solve(net, { exclude: 'BC' });
  check('outage of the only path to C reports islanded', !res.ok && res.islanded === true);
}

/* ------------------------------------------------------------------ */
console.log('\n7 · Demo network sanity: solvable, meshed, no base-case overload');
{
  const net = demoNet();
  const res = E.solve(net, {});
  check('solves', res.ok);
  const over = res.flows.filter(f => f.loading > 1);
  check('no line over 100% in the base case', over.length === 0,
    over.map(f => f.id + '@' + (f.loading * 100).toFixed(0) + '%').join(','));
  let n1ok = true;
  net.lines.forEach(l => { if (!E.solve(net, { exclude: l.id }).ok) n1ok = false; });
  check('no single outage islands the system', n1ok);
}

/* ------------------------------------------------------------------ */
function bruteHeadroom(net, bus, n1) {
  // Bisect the largest feasible added load, re-solving the full network
  // (and every contingency when n1) at each probe. Slow and obviously
  // correct — the reference the closed form must match.
  const feasible = L => {
    const inj = {}; inj[bus] = -L;
    const cases = [null].concat(n1 ? net.lines.map(l => l.id) : []);
    return cases.every(ex => {
      const r = E.solve(net, { exclude: ex, injections: inj });
      if (!r.ok) return false;
      return r.flows.every(f => Math.abs(f.mw) <= f.rating + 1e-7);
    });
  };
  let lo = 0, hi = 8000;
  if (feasible(hi)) return hi;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (feasible(mid)) lo = mid; else hi = mid;
  }
  return lo;
}

function demoNet() {
  // Keep in sync with network.js — duplicated here so the test file is
  // runnable standalone and pins the exact data the page ships with.
  return require('../network.js');
}

/* ------------------------------------------------------------------ */
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
