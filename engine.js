/*
 * Headroom — DC power-flow screening engine.
 *
 * Pure math, no DOM. Loads in the browser (window.HeadroomEngine) and in
 * Node (module.exports) so the same code that drives the page is what the
 * unit tests exercise.
 *
 * Model: classic B-theta DC power flow on a 100 MVA base.
 *   - Line flow  f_ij = (theta_i - theta_j) / x_ij
 *   - Nodal balance  B' theta = P  with the slack bus row/column removed
 *   - PTDF_lk = d(flow_l) / d(injection_k), found by injecting 1 p.u. at k
 *   - Headroom at k = largest additional load at k that violates no line
 *     rating, in the base case and (optionally) under every N-1 outage.
 *
 * DC power flow is linear, so headroom has a closed form per constraint;
 * the tests cross-check it against brute-force bisection on the full solve.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HeadroomEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var BASE_MVA = 100;
  var EPS = 1e-9;

  /* Gaussian elimination with partial pivoting. A is n x n, b length n.
     Returns x or null if singular. Small systems only — that is the point. */
  function gauss(A, b) {
    var n = b.length;
    var M = A.map(function (row, i) { return row.concat([b[i]]); });
    for (var col = 0; col < n; col++) {
      var piv = col;
      for (var r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      if (Math.abs(M[piv][col]) < EPS) return null;
      if (piv !== col) { var tmp = M[piv]; M[piv] = M[col]; M[col] = tmp; }
      for (var r2 = col + 1; r2 < n; r2++) {
        var f = M[r2][col] / M[col][col];
        if (f === 0) continue;
        for (var c = col; c <= n; c++) M[r2][c] -= f * M[col][c];
      }
    }
    var x = new Array(n).fill(0);
    for (var i = n - 1; i >= 0; i--) {
      var s = M[i][n];
      for (var j = i + 1; j < n; j++) s -= M[i][j] * x[j];
      x[i] = s / M[i][i];
    }
    return x;
  }

  function activeLines(net, excludeId) {
    return net.lines.filter(function (l) { return !l.out && l.id !== excludeId; });
  }

  /* BFS connectivity from the slack bus over the given lines. */
  function connected(net, lines) {
    var adj = {};
    net.buses.forEach(function (b) { adj[b.id] = []; });
    lines.forEach(function (l) { adj[l.from].push(l.to); adj[l.to].push(l.from); });
    var seen = {}; seen[net.slack] = true;
    var q = [net.slack];
    while (q.length) {
      var u = q.pop();
      adj[u].forEach(function (v) { if (!seen[v]) { seen[v] = true; q.push(v); } });
    }
    return net.buses.every(function (b) { return seen[b.id]; });
  }

  /* Solve the DC power flow.
     opts.exclude   — line id to take out of service (contingency)
     opts.injections — map busId -> extra MW injection (loads are negative)
     Returns { ok, islanded, theta:{busId:rad}, flows:[{id,from,to,mw,rating,loading}] } */
  function solve(net, opts) {
    opts = opts || {};
    var lines = activeLines(net, opts.exclude);
    if (!connected(net, lines)) return { ok: false, islanded: true };

    var ids = net.buses.map(function (b) { return b.id; });
    var idx = {}; ids.forEach(function (id, i) { idx[id] = i; });
    var n = ids.length;
    var slackI = idx[net.slack];

    /* Reduced susceptance matrix and injection vector (slack removed). */
    var map = [];              // reduced index -> full index
    for (var i = 0; i < n; i++) if (i !== slackI) map.push(i);
    var m = map.length;
    var A = []; for (var r = 0; r < m; r++) A.push(new Array(m).fill(0));
    var P = new Array(m).fill(0);

    net.buses.forEach(function (b, i) {
      if (i === slackI) return;
      var extra = (opts.injections && opts.injections[b.id]) || 0;
      P[map.indexOf(i)] = ((b.gen || 0) - (b.load || 0) + extra) / BASE_MVA;
    });

    lines.forEach(function (l) {
      var bsus = 1 / l.x;
      var fi = idx[l.from], ti = idx[l.to];
      var fr = map.indexOf(fi), tr = map.indexOf(ti);
      if (fr >= 0) A[fr][fr] += bsus;
      if (tr >= 0) A[tr][tr] += bsus;
      if (fr >= 0 && tr >= 0) { A[fr][tr] -= bsus; A[tr][fr] -= bsus; }
    });

    var thRed = gauss(A, P);
    if (!thRed) return { ok: false, singular: true };

    var theta = {};
    ids.forEach(function (id, i) {
      theta[id] = i === slackI ? 0 : thRed[map.indexOf(i)];
    });

    var flows = lines.map(function (l) {
      var mw = (theta[l.from] - theta[l.to]) / l.x * BASE_MVA;
      return { id: l.id, from: l.from, to: l.to, mw: mw, rating: l.rating, loading: Math.abs(mw) / l.rating };
    });
    return { ok: true, theta: theta, flows: flows };
  }

  /* PTDF column for one bus: MW change on each line per MW injected at busId
     (withdrawn at the slack). Exploits linearity: solve a zero-injection
     network with +BASE_MVA at busId and read the flows. */
  function ptdf(net, busId, excludeId) {
    var zero = {
      buses: net.buses.map(function (b) { return { id: b.id, gen: 0, load: 0 }; }),
      lines: net.lines,
      slack: net.slack,
    };
    var inj = {}; inj[busId] = BASE_MVA;
    var res = solve(zero, { exclude: excludeId, injections: inj });
    if (!res.ok) return null;
    var out = {};
    res.flows.forEach(function (f) { out[f.id] = f.mw / BASE_MVA; });
    return out;
  }

  /* Largest additional load (MW, >= 0) at busId before some line rating is
     hit. Closed form per line: adding load L changes flow_l by -PTDF_l * L. */
  function headroomBound(flows, sens, ratings) {
    var best = { mw: Infinity, line: null };
    flows.forEach(function (f) {
      var s = sens[f.id];
      if (s === undefined || Math.abs(s) < 1e-7) return;
      var bound;
      if (s > 0) bound = (f.mw + f.rating) / s;        // flow driven toward -rating
      else bound = (f.rating - f.mw) / (-s);           // flow driven toward +rating
      if (bound < best.mw) { best.mw = bound; best.line = f.id; }
    });
    if (best.mw < 0) best.mw = 0;
    return best;
  }

  /* Screening answer for one bus.
     opts.n1 — also enforce every single-line outage.
     Returns { mw, bindingLine, bindingContingency } (contingency null = base case). */
  function headroom(net, busId, opts) {
    opts = opts || {};
    var base = solve(net, {});
    if (!base.ok) return { mw: 0, bindingLine: null, bindingContingency: null, islanded: true };
    var s0 = ptdf(net, busId, null);
    var b0 = headroomBound(base.flows, s0, null);
    var best = { mw: b0.mw, bindingLine: b0.line, bindingContingency: null };

    if (opts.n1) {
      for (var i = 0; i < net.lines.length; i++) {
        var c = net.lines[i];
        if (c.out) continue;
        var res = solve(net, { exclude: c.id });
        if (!res.ok) {                       // outage islands the system
          return { mw: 0, bindingLine: null, bindingContingency: c.id, islanded: true };
        }
        var s = ptdf(net, busId, c.id);
        var b = headroomBound(res.flows, s, null);
        if (b.mw < best.mw) best = { mw: b.mw, bindingLine: b.line, bindingContingency: c.id };
      }
    }
    return best;
  }

  return {
    BASE_MVA: BASE_MVA,
    gauss: gauss,
    connected: connected,
    solve: solve,
    ptdf: ptdf,
    headroom: headroom,
    headroomBound: headroomBound,
  };
});
