/* The Interconnection Queue — page controller.
   Rendering + interaction only; queue math lives in queue-engine.js (which
   itself only orchestrates ../engine.js — the exact screen Headroom uses).
   Canvas conventions mirror ../app.js so the two pages read as one system. */
(function () {
  'use strict';
  var E = window.HeadroomEngine;
  var NET = window.HeadroomNetwork;
  var QS = window.QueueSeed;
  var QE = window.QueueEngine;

  var canvas = document.getElementById('gridCanvas');
  var ctx = canvas.getContext('2d');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion:reduce)').matches;
  var NOW = 2026.55;   // "today" on the queue's fractional-year timeline

  var state = { dcMW: 200, n1: true, mode: 'serial', placedBus: null };
  var derived = null;  // { base, full } — see recompute()

  var netBase = { name: NET.name, slack: NET.slack, lines: NET.lines, buses: NET.buses };

  function pendingEntry() {
    return state.placedBus ? { id: 'YOU', bus: state.placedBus, mw: state.dcMW, tech: 'load', entered: NOW } : null;
  }

  function recompute() {
    var opts = { n1: state.n1, mode: state.mode };
    var base = QE.evaluate(netBase, QS.entries, null, opts);
    var pending = pendingEntry();
    var full = pending ? QE.evaluate(netBase, QS.entries, pending, opts) : base;

    // headroom-after-the-existing-queue, per bus — computed once here (not
    // per animation frame) and read by draw(), same pattern as ../app.js.
    var busHeadroom = {};
    NET.buses.forEach(function (b) {
      if (b.id === NET.slack) return;
      busHeadroom[b.id] = E.headroom(base.cumulative, b.id, { n1: state.n1 });
    });

    derived = { base: base, full: full, busHeadroom: busHeadroom };
    updatePanel();
    updateStats();
    updateQueueList();
    draw();
  }

  /* ---------- css helpers ---------- */
  function cssVar(n, fb) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(n);
    return (v || fb).trim();
  }

  /* ---------- geometry (identical to ../app.js) ---------- */
  var view = { sx: 1, sy: 1, ox: 0, oy: 0 };
  function fitView(w, h) {
    var xs = NET.buses.map(function (b) { return b.x; });
    var ys = NET.buses.map(function (b) { return b.y; });
    var minX = Math.min.apply(null, xs) - 55, maxX = Math.max.apply(null, xs) + 55;
    var minY = Math.min.apply(null, ys) - 42, maxY = Math.max.apply(null, ys) + 58;
    var s = Math.min(w / (maxX - minX), h / (maxY - minY));
    view.sx = s; view.sy = s;
    view.ox = (w - (maxX - minX) * s) / 2 - minX * s;
    view.oy = (h - (maxY - minY) * s) / 2 - minY * s;
  }
  function px(b) { return { x: b.x * view.sx + view.ox, y: b.y * view.sy + view.oy }; }
  function busAt(mx, my) {
    for (var i = 0; i < NET.buses.length; i++) {
      var p = px(NET.buses[i]);
      if (Math.abs(mx - p.x) < 17 && Math.abs(my - p.y) < 17) return NET.buses[i];
    }
    return null;
  }
  var busById = {};
  NET.buses.forEach(function (b) { busById[b.id] = b; });

  function lineName(id) {
    var l = NET.lines.find(function (x) { return x.id === id; });
    if (!l) return id;
    return id + ' ' + busById[l.from].name + '–' + busById[l.to].name;
  }
  function queuedCountAt(busId) {
    return QS.entries.filter(function (e) { return e.bus === busId; }).length;
  }

  /* ---------- drawing ---------- */
  var clock = 0;
  function loadColor(loading) {
    if (loading > 0.98) return cssVar('--hot', '#b3402e');
    if (loading > 0.80) return cssVar('--warn', '#b07f2e');
    return cssVar('--color-accent', '#5980a6');
  }
  function draw() {
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h || !derived) return;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    fitView(w, h);

    var ink = cssVar('--color-text', '#1d1f20');
    var bg = cssVar('--color-bg', '#f2f2f3');
    var accent = cssVar('--color-accent', '#5980a6');
    var accent7 = cssVar('--color-accent-700', '#416180');
    var warn = cssVar('--warn', '#b07f2e');
    var hot = cssVar('--hot', '#b3402e');
    var small = Math.max(8.5, 10 * Math.min(1, w / 900));

    var pendingRow = derived.full.pending;
    var binding = pendingRow && !pendingRow.fits ? pendingRow.bindingLine : null;
    var cascadeLine = pendingRow && pendingRow.upgrade ? pendingRow.upgrade.line : null;

    // flows: the network AFTER the seeded queue resolves, plus the pending
    // request too if it actually fit (an infeasible pending never energizes).
    var flowNet = (pendingRow && pendingRow.fits) ? derived.full.cumulative : derived.base.cumulative;
    var flowRes = E.solve(flowNet, {});
    var flowById = {};
    if (flowRes.ok) flowRes.flows.forEach(function (f) { flowById[f.id] = f; });

    /* lines */
    NET.lines.forEach(function (l) {
      var f = flowById[l.id];
      var a = px(busById[l.from]), b = px(busById[l.to]);
      var loading = f ? f.loading : 0;
      var isBinding = l.id === binding;
      var isCascade = l.id === cascadeLine && !isBinding;
      var col = isBinding ? hot : (isCascade ? warn : loadColor(loading));
      ctx.strokeStyle = col;
      ctx.lineWidth = isBinding ? 3 : 1.25 + loading * 1.75;
      ctx.globalAlpha = 0.9;
      if (isBinding || isCascade) ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      if (!reduced && f && Math.abs(f.mw) > 1) {
        var dir = f.mw >= 0 ? 1 : -1;
        var dx = b.x - a.x, dy = b.y - a.y;
        var len = Math.hypot(dx, dy);
        var ux = dx / len, uy = dy / len;
        var speed = 0.2 + loading * 0.9;
        var spacing = 34;
        var off = ((clock * 28 * speed * dir) % spacing + spacing) % spacing;
        ctx.fillStyle = col;
        for (var d = off; d < len; d += spacing) {
          var cx2 = a.x + ux * d, cy2 = a.y + uy * d;
          ctx.globalAlpha = 0.75;
          ctx.beginPath();
          ctx.moveTo(cx2 + ux * 4 * dir, cy2 + uy * 4 * dir);
          ctx.lineTo(cx2 - ux * 3 * dir + uy * 3, cy2 - uy * 3 * dir - ux * 3);
          ctx.lineTo(cx2 - ux * 3 * dir - uy * 3, cy2 - uy * 3 * dir + ux * 3);
          ctx.closePath(); ctx.fill();
          ctx.globalAlpha = 1;
        }
      }

      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      ctx.fillStyle = ink; ctx.globalAlpha = loading > 0.8 ? 0.85 : 0.42;
      ctx.font = '600 ' + (small - 0.5) + 'px "Barlow Condensed", sans-serif';
      ctx.fillText(Math.round(loading * 100) + '%', mx + 5, my - 4);
      ctx.globalAlpha = 1;
    });

    /* buses */
    NET.buses.forEach(function (b) {
      var p = px(b);
      var isPlaced = state.placedBus === b.id;
      var sz = b.kind === 'slack' ? 13 : 11;
      var qCount = queuedCountAt(b.id);

      ctx.fillStyle = bg;
      ctx.fillRect(p.x - sz / 2 - 2, p.y - sz / 2 - 2, sz + 4, sz + 4);

      // queue-depth ring: a bus with waiting projects gets a dashed halo
      if (qCount > 0) {
        ctx.strokeStyle = accent7;
        ctx.globalAlpha = Math.min(0.85, 0.25 + qCount * 0.12);
        ctx.setLineDash([2, 3]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, sz / 2 + 8 + Math.min(qCount, 5) * 1.6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }

      if (b.kind === 'gen' || b.kind === 'slack') {
        ctx.fillStyle = accent;
        ctx.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
        ctx.strokeStyle = accent7; ctx.lineWidth = 1;
        ctx.strokeRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
        if (b.kind === 'slack') { ctx.strokeRect(p.x - sz / 2 - 3, p.y - sz / 2 - 3, sz + 6, sz + 6); }
      } else {
        ctx.strokeStyle = accent7; ctx.lineWidth = 1.5;
        ctx.strokeRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
      }

      ctx.fillStyle = ink; ctx.globalAlpha = 0.8;
      ctx.font = '600 ' + (small + 1) + 'px "Barlow Condensed", sans-serif';
      var label = b.name.toUpperCase() + (qCount ? '  ·' + qCount : '');
      var tw = ctx.measureText(label).width;
      ctx.fillText(label, p.x - tw / 2, p.y - sz / 2 - 6 - (qCount > 0 ? Math.min(qCount, 5) * 1.6 : 0));
      ctx.globalAlpha = 1;

      if (b.id !== NET.slack) {
        var h = derived.busHeadroom[b.id];
        var txt = Math.max(0, Math.floor(h.mw)) + ' MW';
        ctx.font = '600 ' + small + 'px "Barlow Condensed", sans-serif';
        var tw2 = ctx.measureText(txt).width;
        var pass = state.dcMW <= h.mw;
        ctx.fillStyle = pass ? accent7 : ink;
        ctx.globalAlpha = pass ? 0.95 : 0.38;
        ctx.fillText(txt, p.x - tw2 / 2, p.y + sz / 2 + 12);
        ctx.globalAlpha = 1;
      }

      if (isPlaced) {
        var ok = derived.full.pending && derived.full.pending.fits;
        var col = ok ? accent : hot;
        ctx.strokeStyle = col; ctx.lineWidth = 1.5;
        ctx.setLineDash(ok ? [] : [4, 3]);
        ctx.strokeRect(p.x - 15, p.y - sz / 2 - 34, 30, 20);
        ctx.setLineDash([]);
        ctx.fillStyle = col;
        ctx.font = '600 ' + (small + 0.5) + 'px "Barlow Condensed", sans-serif';
        var t = 'YOU';
        ctx.fillText(t, p.x - ctx.measureText(t).width / 2, p.y - sz / 2 - 20);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - sz / 2 - 13); ctx.lineTo(p.x, p.y - sz / 2 - 2);
        ctx.strokeStyle = col; ctx.stroke();
      }
    });
  }

  /* ---------- panel + stats + queue list ---------- */
  function updatePanel() {
    var elV = document.getElementById('verdict');
    var elD = document.getElementById('verdictDetail');
    var cBox = document.getElementById('cascadeBox');
    var pendingRow = derived.full.pending;

    if (!state.placedBus) {
      elV.textContent = 'No request placed';
      elV.setAttribute('data-v', '');
      elD.textContent = 'Click any substation to ask: could a ' + state.dcMW + ' MW datacenter connect there today, behind everyone already queued? The number under each bus is headroom AFTER the existing queue — not the raw grid.';
      cBox.style.display = 'none';
      return;
    }

    var b = busById[state.placedBus];
    if (pendingRow.fits) {
      elV.textContent = 'Energize — ' + state.dcMW + ' MW at ' + b.name;
      elV.setAttribute('data-v', 'ok');
      elD.textContent = b.name + ' still has ' + Math.floor(pendingRow.headroomBefore) + ' MW of headroom after the ' + queuedCountAt(b.id) + ' project(s) already queued there. You go to the back of the line at position ' + (derived.full.timeline.indexOf(pendingRow) + 1) + ' of ' + derived.full.timeline.length + ' — and you fit.';
      cBox.style.display = 'none';
    } else if (pendingRow.islanded) {
      elV.textContent = 'No path to the grid';
      elV.setAttribute('data-v', 'no');
      elD.textContent = 'Every route to ' + b.name + ' depends on a single line — its loss during the N-1 sweep leaves the bus with no connection at all, before your request is even considered.';
      cBox.style.display = 'none';
    } else {
      elV.textContent = 'Queued — needs a network upgrade';
      elV.setAttribute('data-v', 'no');
      var reason = pendingRow.bindingContingency
        ? 'binding constraint: ' + lineName(pendingRow.bindingLine) + ' under outage of ' + lineName(pendingRow.bindingContingency)
        : 'binding constraint: ' + lineName(pendingRow.bindingLine) + ' in the base case';
      elD.textContent = b.name + ' only has ' + Math.floor(pendingRow.headroomBefore) + ' MW left after ' + queuedCountAt(b.id) + ' earlier project(s) — a ' + state.dcMW + ' MW request needs an upgrade (' + reason + ').';

      if (pendingRow.upgrade) {
        var u = pendingRow.upgrade;
        var costTxt = '$' + (u.cost / 1e6).toFixed(1) + 'M';
        var yourTxt = '$' + (pendingRow.allocatedCost / 1e6).toFixed(1) + 'M';
        var others = pendingRow.othersBlockedHere;   // always populated, mode-independent
        var html = '<b>Upgrade:</b> +' + Math.ceil(u.deltaRatingMW) + ' MW of rating on ' + lineName(u.line) + ' — ' + costTxt + ' total, ' + pendingRow.studyYears + ' year study.';
        if (others.length === 0) {
          html += '<br>Nobody else is currently stuck on this exact line — cluster mode would not change your cost here.';
        } else if (state.mode === 'cluster') {
          html += '<br><b>Cluster mode:</b> ' + others.length + ' other project(s) already stuck on this exact line — ' +
            others.map(function (e) { return e.id + ' (' + e.mw + ' MW ' + QS.techLabel[e.tech] + ')'; }).join(', ') +
            ' — split it with you. Your share: <b>' + yourTxt + '</b>.';
        } else {
          html += '<br><b>Serial mode:</b> you trigger it, you pay all of it — the ' + others.length + ' other project(s) also blocked here (' +
            others.map(function (e) { return e.id; }).join(', ') +
            ') get the fix for free once it is built. Try Cluster.';
        }
        cBox.innerHTML = html;
        cBox.style.display = 'block';
      } else {
        cBox.style.display = 'none';
      }
    }
  }

  function updateStats() {
    var pendingRow = derived.full.pending;
    document.getElementById('stTotal').textContent = derived.base.stats.totalQueuedMW.toLocaleString() + ' MW';
    document.getElementById('stBlocked').textContent = derived.base.stats.infeasibleCount + ' of ' + QS.entries.length;
    document.getElementById('stUpgrades').textContent = derived.base.stats.upgradesTriggered;
    document.getElementById('stPos').textContent = pendingRow ? (derived.full.timeline.indexOf(pendingRow) + 1) + ' of ' + derived.full.timeline.length : '—';
    document.getElementById('stCost').textContent = pendingRow && pendingRow.upgrade ? '$' + (pendingRow.allocatedCost / 1e6).toFixed(1) + 'M' : (pendingRow ? '$0' : '—');
    document.getElementById('stWait').textContent = pendingRow && pendingRow.upgrade ? pendingRow.studyYears.toFixed(1) + ' yrs' : (pendingRow ? '0 (fits now)' : '—');
  }

  function updateQueueList() {
    var host = document.getElementById('qList');
    var timeline = derived.full.timeline;
    document.getElementById('qCount').textContent = timeline.length + ' entries';
    var pendingRow = derived.full.pending;
    var cascadeIds = pendingRow && pendingRow.othersBlockedHere ? pendingRow.othersBlockedHere.map(function (e) { return e.id; }) : [];

    host.innerHTML = '';
    timeline.forEach(function (row, i) {
      var isYou = row.entry.id === 'YOU';
      var isCascade = cascadeIds.indexOf(row.entry.id) >= 0;
      var div = document.createElement('div');
      div.className = 'qrow' + (isYou ? ' you' : '') + (isCascade ? ' cascade' : '');
      var techLabel = QS.techLabel[row.entry.tech] || row.entry.tech;
      div.innerHTML =
        '<span class="qn">' + (i + 1) + '</span>' +
        '<span class="qb"><span class="qbus">' + (isYou ? 'YOU' : busById[row.entry.bus].name) + '</span>' +
        '<span class="qmeta">' + row.entry.mw + ' MW · ' + techLabel + '</span></span>' +
        '<span class="qchip ' + (row.fits ? 'fit' : 'blk') + '">' + (row.fits ? 'fits' : 'blocked') + '</span>';
      host.appendChild(div);
    });
    if (pendingRow) {
      var el = host.children[timeline.indexOf(pendingRow)];
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    }
  }

  /* ---------- interaction ---------- */
  canvas.addEventListener('click', function (e) {
    var rect = canvas.getBoundingClientRect();
    var mx = e.clientX - rect.left, my = e.clientY - rect.top;
    var b = busAt(mx, my);
    if (!b || b.id === NET.slack) return;
    state.placedBus = state.placedBus === b.id ? null : b.id;
    recompute();
  });

  var mwSlider = document.getElementById('mwSlider'), mwVal = document.getElementById('mwVal');
  mwSlider.addEventListener('input', function () {
    state.dcMW = +mwSlider.value;
    mwVal.textContent = state.dcMW + ' MW';
    recompute();
  });

  var serialBtn = document.getElementById('serialToggle'), clusterBtn = document.getElementById('clusterToggle');
  function setMode(m) {
    state.mode = m;
    serialBtn.setAttribute('aria-pressed', String(m === 'serial'));
    clusterBtn.setAttribute('aria-pressed', String(m === 'cluster'));
    recompute();
  }
  serialBtn.addEventListener('click', function () { setMode('serial'); });
  clusterBtn.addEventListener('click', function () { setMode('cluster'); });

  var n1Btn = document.getElementById('n1Toggle');
  n1Btn.addEventListener('click', function () {
    state.n1 = !state.n1;
    n1Btn.setAttribute('aria-pressed', String(state.n1));
    n1Btn.textContent = 'N-1 security: ' + (state.n1 ? 'on' : 'off');
    recompute();
  });

  document.getElementById('resetBtn').addEventListener('click', function () {
    state.placedBus = null;
    mwSlider.value = 200; state.dcMW = 200; mwVal.textContent = '200 MW';
    recompute();
  });

  var STORY = {
    order: 'Headroom is not fixed — it is whatever is left after everyone ahead of you in line is treated as already connected. Ten of the twenty seeded projects on this page are already blocked, waiting on upgrades that have not been built yet, even though the raw grid could serve any one of them alone. The queue itself is the constraint, as much as any line rating.',
    ferc: 'For decades almost every US queue processed requests strictly in the order they arrived — serial studies. If your project happened to need the same substation upgrade as five others already waiting, you paid to trigger the study; they got the benefit for free once it was built. FERC Order 2023 (effective May 2024) replaced this with cluster studies: everyone hitting the same constraint gets studied together, once, with costs split across the group. It is real, it is recent, and — per LBNL’s own 2026 report — its actual effect on wait times is still too early to measure.',
    cost: 'Switch modes on a blocked request above and watch the allocated-cost stat change. Under Serial you owe the full upgrade. Under Cluster, every other project currently stuck on that exact line splits it with you — the same fix, the same grid, a fraction of the bill, because the group is now the unit of study instead of the individual request.',
    synthetic: 'The network is entirely synthetic — the same fourteen invented buses as the root Headroom sandbox, no real utility topology anywhere. What is real is the queue math’s calibration: total capacity in US interconnection queues, completion and withdrawal rates, time-in-queue trends, and network-upgrade costs are all cited to LBNL’s "Queued Up: 2026 Edition" (see data/queue_stats.json in the repo). Method and statistics real; grid invented.',
  };
  document.querySelectorAll('.story-chip').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.story-chip').forEach(function (b) { b.setAttribute('aria-pressed', String(b === btn)); });
      document.getElementById('storyText').innerHTML = STORY[btn.getAttribute('data-s')];
    });
  });

  /* ---------- animation loop (flow ticks only; skip if reduced motion) ---------- */
  function tick() {
    clock += 1 / 60;
    draw();
    if (!reduced) requestAnimationFrame(tick);
  }
  window.addEventListener('resize', function () { draw(); });

  recompute();
  if (!reduced) requestAnimationFrame(tick); else draw();
})();
