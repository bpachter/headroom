/*
 * Validation suite for the queue-orchestration layer (queue/queue-engine.js).
 * Run: node test/queue.test.js
 *
 * engine.js is validated on its own (test/engine.test.js) — this file only
 * checks the logic layered on top: queue ordering, upgrade sizing, and
 * serial-vs-cluster cost allocation. Small hand-built networks throughout,
 * same discipline as the engine suite.
 */
'use strict';
const QE = require('../queue/queue-engine.js');
const E = require('../engine.js');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.error('FAIL  ' + name + (detail ? ' — ' + detail : '')); }
}
function approx(a, b, tol) { return Math.abs(a - b) <= (tol === undefined ? 1e-6 : tol); }

/* ------------------------------------------------------------------ */
console.log('\n1 · Order determines outcome: same two requests, opposite arrival order');
{
  // Two-bus radial, 100 MW line rating. Whichever 70 MW-or-50 MW request
  // has the EARLIER `entered` date goes first and always fits (each alone
  // is under the 100 MW rating); the later one is always blocked (30 MW
  // short in one ordering, 20 MW short in the other). Same two projects,
  // same network — only the timestamps swap, and it flips WHICH ONE gets
  // the grid and which one is stuck waiting on an upgrade. That flip is
  // the entire premise of a queue.
  const net = {
    slack: 'A',
    buses: [{ id: 'A', gen: 0, load: 0 }, { id: 'B', gen: 0, load: 0 }],
    lines: [{ id: 'AB', from: 'A', to: 'B', x: 0.05, rating: 100 }],
  };
  const seventy = { id: 'S70', bus: 'B', mw: 70, tech: 'load', entered: 2020 };
  const fifty = { id: 'S50', bus: 'B', mw: 50, tech: 'load', entered: 2021 };

  const r1 = QE.evaluate(net, [seventy, fifty], null, { n1: false, mode: 'serial' });
  check('70-first: the 70 (earlier date) fits', r1.timeline[0].entry.id === 'S70' && r1.timeline[0].fits);
  check('70-first: the 50 (later date) is blocked, 30 MW of headroom left',
    !r1.timeline[1].fits && approx(r1.timeline[1].headroomBefore, 30));

  // Same two entries, dates swapped — pure re-labeling of which is "earlier".
  const seventyLate = { id: 'S70b', bus: 'B', mw: 70, tech: 'load', entered: 2021 };
  const fiftyEarly = { id: 'S50b', bus: 'B', mw: 50, tech: 'load', entered: 2020 };
  const r2 = QE.evaluate(net, [seventyLate, fiftyEarly], null, { n1: false, mode: 'serial' });
  check('50-first: the 50 (earlier date) fits', r2.timeline[0].entry.id === 'S50b' && r2.timeline[0].fits);
  check('50-first: the 70 (later date) is blocked, 50 MW of headroom left',
    !r2.timeline[1].fits && approx(r2.timeline[1].headroomBefore, 50));
}

/* ------------------------------------------------------------------ */
console.log('\n2 · Upgrade sizing is exact, not searched');
{
  // Same two-bus radial. A 120 MW request against a 100 MW line is short
  // by exactly 20 MW. Sensitivity of the only line to injections at B is
  // exactly 1 (all flow must cross the one line), so the rating needs to
  // grow by exactly 20 MW to clear it — hand-derivable, not approximate.
  const net = {
    slack: 'A',
    buses: [{ id: 'A', gen: 0, load: 0 }, { id: 'B', gen: 0, load: 0 }],
    lines: [{ id: 'AB', from: 'A', to: 'B', x: 0.05, rating: 100 }],
  };
  const req = { id: 'R', bus: 'B', mw: 120, tech: 'load', entered: 2026 };
  const r = QE.evaluate(net, [], req, { n1: false, mode: 'serial' });
  check('request is blocked', !r.pending.fits);
  check('binding line is the only line', r.pending.bindingLine === 'AB');
  check('upgrade needs exactly +20 MW of rating', approx(r.pending.upgrade.deltaRatingMW, 20, 1e-6),
    'got ' + r.pending.upgrade.deltaRatingMW);
  check('upgrade cost = deltaRating × $/MW', approx(r.pending.upgrade.cost, 20 * QE.CALIB.upgradeCostPerMW, 1e-3));
}

/* ------------------------------------------------------------------ */
console.log('\n3 · Cluster mode splits cost across everyone stuck on the same constraint');
{
  // Star network: A is slack, three spokes B/C/D each behind their own
  // 100 MW line. Two earlier requests at B and C each ask for 120 MW —
  // both are short by 20 MW on their OWN spoke lines (independent
  // constraints, so they do NOT share a cascade). A third request at B
  // arrives later, also short on the SAME line as the first B request —
  // that's the shared constraint cluster mode should find.
  const net = {
    slack: 'A',
    buses: [{ id: 'A', gen: 0, load: 0 }, { id: 'B', gen: 0, load: 0 }, { id: 'C', gen: 0, load: 0 }, { id: 'D', gen: 0, load: 0 }],
    lines: [
      { id: 'AB', from: 'A', to: 'B', x: 0.05, rating: 100 },
      { id: 'AC', from: 'A', to: 'C', x: 0.05, rating: 100 },
      { id: 'AD', from: 'A', to: 'D', x: 0.05, rating: 100 },
    ],
  };
  const seed = [
    { id: 'S1', bus: 'B', mw: 90, tech: 'load', entered: 2022 },   // fits, leaves 10 MW on AB
    { id: 'S2', bus: 'C', mw: 90, tech: 'load', entered: 2023 },   // fits, leaves 10 MW on AC — different line
  ];
  const pending = { id: 'YOU', bus: 'B', mw: 30, tech: 'load', entered: 2026 };  // needs 30, only 10 left on AB

  const serial = QE.evaluate(net, seed, pending, { n1: false, mode: 'serial' });
  check('serial: pending is blocked on AB', !serial.pending.fits && serial.pending.bindingLine === 'AB');
  check('serial: pending pays the full upgrade alone', approx(serial.pending.allocatedCost, serial.pending.upgrade.cost));
  check('serial: nobody shares the COST', serial.pending.costSharedWith.length === 0);
  check('serial: but othersBlockedHere still reports who is ALSO stuck (no one here — different line for S2)',
    serial.pending.othersBlockedHere.length === 0);

  const cluster = QE.evaluate(net, seed, pending, { n1: false, mode: 'cluster' });
  check('cluster: same binding line', cluster.pending.bindingLine === 'AB');
  check('cluster: AC-blocked project is NOT pulled in (different line)',
    !cluster.pending.costSharedWith.some(function (e) { return e.id === 'S2'; }));
  check('cluster: allocated cost is less than or equal to serial (no one else currently stuck on AB here)',
    cluster.pending.allocatedCost <= serial.pending.allocatedCost + 1e-6);
  check('othersBlockedHere is mode-independent: serial and cluster report the same "who else is stuck" set',
    serial.pending.othersBlockedHere.length === cluster.pending.othersBlockedHere.length);

  // A second scenario where someone genuinely IS stuck on the same line as
  // pending — this is the case the original bug report caught: serial mode
  // must still say "N other projects also blocked here", not zero, even
  // though costSharedWith (the allocation split) is empty in serial mode.
  const seed2 = seed.concat([{ id: 'S3', bus: 'B', mw: 85, tech: 'load', entered: 2024 }]); // also short on AB
  const serial2 = QE.evaluate(net, seed2, pending, { n1: false, mode: 'serial' });
  check('serial2: S3 (also stuck on AB) shows up in othersBlockedHere even though costSharedWith is empty',
    serial2.pending.othersBlockedHere.some(function (e) { return e.id === 'S3'; }) && serial2.pending.costSharedWith.length === 0);
}

/* ------------------------------------------------------------------ */
console.log('\n4 · The shipped seed queue: internally consistent totals');
{
  const NET = require('../network.js');
  const QS = require('../queue/queue-network.js');
  const net = { name: NET.name, slack: NET.slack, lines: NET.lines, buses: NET.buses };
  const r = QE.evaluate(net, QS.entries, null, { n1: true, mode: 'serial' });

  const sumMW = QS.entries.reduce(function (s, e) { return s + e.mw; }, 0);
  check('totalQueuedMW matches the sum of every seeded entry', approx(r.stats.totalQueuedMW, sumMW));
  check('fitMW is the sum of exactly the entries marked fits',
    approx(r.stats.fitMW, r.timeline.filter(function (row) { return row.fits; }).reduce(function (s, row) { return s + row.entry.mw; }, 0)));
  check('every non-fit row with a resolvable bound carries a sized upgrade',
    r.timeline.every(function (row) { return row.fits || row.islanded || row.upgrade !== null; }));
  check('queue is not trivially empty or trivially full (a real backlog)',
    r.stats.infeasibleCount > 0 && r.stats.infeasibleCount < QS.entries.length);
}

/* ------------------------------------------------------------------ */
console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) process.exit(1);
