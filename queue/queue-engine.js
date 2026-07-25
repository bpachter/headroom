/*
 * Queue orchestration — sits on top of ../engine.js (unchanged) and adds the
 * one thing a single screening pass doesn't have: order. A queue position
 * means "everyone who got here before you is treated as already connected."
 *
 * Pure math, no DOM. Same UMD pattern as engine.js so it loads identically
 * in the browser and under node (see test/queue.test.js).
 */
(function (root, factory) {
  // The require() branch only ever executes here, in the outer wrapper —
  // never inside the factory body, which runs identically in both
  // environments and must not reference Node globals at all.
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../engine.js'));
  else root.QueueEngine = factory(root.HeadroomEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  /* Upgrade-cost + wait calibration — cited to data/queue_stats.json
     (LBNL "Queued Up: 2026 Edition", emp.lbl.gov/queues, data through
     year-end 2025). See ../data/queue_stats.json for full figures. */
  var CALIB = {
    // $220/kW = $220,000/MW — completed non-ISO interconnection projects,
    // 2018-2024 vintage (LBNL Feb 2026 cost report). Real range runs
    // $90/kW (ISO, completed) to $670/kW (non-ISO, withdrawn) — this
    // model uses one flat figure for legibility; the range itself is
    // part of why real cost allocation fights are so bitter.
    upgradeCostPerMW: 220000,
    // Median time from interconnection request to commercial operation,
    // 2025 cohort: 61 months ≈ 5.1 years (up from 22 months in 2008).
    studyYearsSerial: 5.1,
    // FERC Order 2023's aim, modeled illustratively — LBNL's own 2026
    // report calls it "too early to measure" the reform's actual effect
    // on cycle time. This is what studying a cluster together, once,
    // SHOULD save versus one-at-a-time serial studies, not a verified
    // outcome.
    studyYearsCluster: 3.2,
  };

  /* Apply an entry's MW onto a working copy of the network's bus loads/gens.
     tech 'load' behaves like a load; everything else is treated as generation
     for the purposes of this screen (interconnecting supply also consumes
     headroom — it just pushes flow the other way). */
  function applyEntry(net, entry) {
    var buses = net.buses.map(function (b) {
      if (b.id !== entry.bus) return b;
      var copy = { id: b.id, name: b.name, kind: b.kind, gen: b.gen, load: b.load, x: b.x, y: b.y };
      if (entry.tech === 'load') copy.load += entry.mw; else copy.gen += entry.mw;
      return copy;
    });
    return { name: net.name, slack: net.slack, lines: net.lines, buses: buses };
  }

  function cloneNet(net) {
    return { name: net.name, slack: net.slack, lines: net.lines, buses: net.buses.map(function (b) {
      return { id: b.id, name: b.name, kind: b.kind, gen: b.gen, load: b.load, x: b.x, y: b.y };
    }) };
  }

  /* Given the binding line + contingency a request failed on, and the MW
     shortfall, size the rating increase that would clear it. headroomBound
     is linear in rating, so this is exact, not a search. */
  function sizeUpgrade(net, busId, shortfallMW, bindingLine, bindingContingency) {
    var s = E.ptdf(net, busId, bindingContingency || null);
    var sens = s[bindingLine];
    if (sens === undefined || Math.abs(sens) < 1e-7) return null;
    var deltaRating = shortfallMW / Math.abs(sens);
    return { line: bindingLine, contingency: bindingContingency, deltaRatingMW: deltaRating,
             cost: deltaRating * CALIB.upgradeCostPerMW };
  }

  /* Run the full seeded queue plus one pending (player) request in order.
     opts: { n1: bool, mode: 'serial'|'cluster' }
     Returns:
       timeline   — per-entry result, in queue order, INCLUDING pending at its slot
       pending    — convenience pointer to the pending entry's own result
       cumulative — final network state after every entry that fit
       stats      — { totalQueuedMW, fitMW, infeasibleCount, upgradesTriggered } */
  function evaluate(net0, seedEntries, pending, opts) {
    opts = opts || {};
    var n1 = opts.n1 !== false;
    var mode = opts.mode || 'serial';

    var all = seedEntries.slice();
    if (pending) all.push(pending);
    // stable order by entry date (pending's `entered` is set by the caller to "now")
    all.sort(function (a, b) { return a.entered - b.entered; });

    var net = cloneNet(net0);
    var timeline = [];
    var upgradesByLine = {};   // bindingLine -> [entry ids that needed it]

    all.forEach(function (entry) {
      var h = E.headroom(net, entry.bus, { n1: n1 });
      var fits = !h.islanded && entry.mw <= h.mw;
      var row = { entry: entry, headroomBefore: h.mw, fits: fits, islanded: !!h.islanded,
                  bindingLine: h.bindingLine, bindingContingency: h.bindingContingency, upgrade: null, cascade: [] };

      if (fits) {
        net = applyEntry(net, entry);
      } else if (!h.islanded) {
        var shortfall = entry.mw - Math.max(0, h.mw);
        row.upgrade = sizeUpgrade(net, entry.bus, shortfall, h.bindingLine, h.bindingContingency);
        if (row.upgrade) {
          var key = row.upgrade.line;
          upgradesByLine[key] = upgradesByLine[key] || [];
          // cascade: earlier entries in THIS timeline that also failed on the same line
          row.cascade = upgradesByLine[key].slice();
          upgradesByLine[key].push(entry.id);
        }
        // an infeasible entry still occupies a queue slot but doesn't consume headroom
        // (it's waiting on the upgrade, not built) — net is unchanged.
      }
      timeline.push(row);
    });

    var pendingRow = pending ? timeline.filter(function (r) { return r.entry.id === pending.id; })[0] : null;

    // Cost allocation for the pending row's upgrade, if any.
    // Serial: whoever's study completes first pays the full upgrade cost,
    // even though every other project stuck behind the same constraint
    // benefits from it for free once it's built — one of the specific
    // incentive problems FERC Order 2023 targeted.
    // Cluster: everyone CURRENTLY BLOCKED on the same line — regardless of
    // when they originally entered the queue — is studied together and
    // splits the one upgrade's cost. That's the actual reform: study
    // cohorts by shared constraint, not by arrival order.
    if (pendingRow && pendingRow.upgrade) {
      var stuckOnSameLine = timeline.filter(function (r) {
        return !r.fits && r.upgrade && r.upgrade.line === pendingRow.upgrade.line;
      });
      // othersBlockedHere: always populated, independent of mode — "how many
      // other projects are ALSO currently stuck on this exact constraint."
      // That fact is true regardless of how costs get allocated; it's what
      // makes the serial-mode "you pay alone, they benefit free" story true.
      pendingRow.othersBlockedHere = stuckOnSameLine.filter(function (r) { return r.entry.id !== pendingRow.entry.id; }).map(function (r) { return r.entry; });

      var shareCount = mode === 'cluster' ? Math.max(1, stuckOnSameLine.length) : 1;
      pendingRow.allocatedCost = pendingRow.upgrade.cost / shareCount;
      // costSharedWith: who the ALLOCATION is actually split with — only
      // meaningful (non-empty) in cluster mode, since serial pays 100% alone.
      pendingRow.costSharedWith = mode === 'cluster' ? pendingRow.othersBlockedHere : [];
      pendingRow.studyYears = mode === 'cluster' ? CALIB.studyYearsCluster : CALIB.studyYearsSerial;
    }

    var totalQueuedMW = all.reduce(function (s, e) { return s + e.mw; }, 0);
    var fitMW = timeline.filter(function (r) { return r.fits; }).reduce(function (s, r) { return s + r.entry.mw; }, 0);
    var infeasible = timeline.filter(function (r) { return !r.fits; });

    return {
      timeline: timeline,
      pending: pendingRow,
      cumulative: net,
      stats: {
        totalQueuedMW: totalQueuedMW, fitMW: fitMW,
        infeasibleCount: infeasible.length,
        upgradesTriggered: Object.keys(upgradesByLine).length,
      },
    };
  }

  return { evaluate: evaluate, applyEntry: applyEntry, cloneNet: cloneNet, sizeUpgrade: sizeUpgrade, CALIB: CALIB };
});
