/* Headroom — page controller. Rendering + interaction only; all math lives
   in engine.js (the same file the unit tests exercise). */
(function () {
  'use strict';
  var E = window.HeadroomEngine;
  var NET = window.HeadroomNetwork;

  var canvas = document.getElementById('gridCanvas');
  var ctx = canvas.getContext('2d');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion:reduce)').matches;

  /* ---------- state ---------- */
  var state = {
    dcMW: 300,          // requested datacenter size
    n1: true,           // enforce N-1 in the screen
    placedBus: null,    // bus id the request is sitting at (null = none)
    energizedMW: 0,     // load actually added (only when the request fits)
  };
  var derived = null;   // {flows, headrooms, verdict, binding} — rebuilt on change

  /* ---------- model ---------- */
  function currentNet() {
    var net = { name: NET.name, slack: NET.slack, lines: NET.lines, buses: NET.buses.map(function (b) {
      var copy = { id: b.id, name: b.name, kind: b.kind, gen: b.gen, load: b.load, x: b.x, y: b.y };
      if (state.placedBus === b.id && state.energizedMW > 0) copy.load += state.energizedMW;
      return copy;
    }) };
    return net;
  }

  function recompute() {
    // Headroom is always evaluated on the network WITHOUT the pending request,
    // then the request is admitted only if it fits — mirroring how a screen
    // answers "could you host X MW?" before anything is built.
    var screenNet = { name: NET.name, slack: NET.slack, lines: NET.lines, buses: NET.buses };
    var headrooms = {};
    NET.buses.forEach(function (b) {
      if (b.id === NET.slack) return;
      headrooms[b.id] = E.headroom(screenNet, b.id, { n1: state.n1 });
    });

    var verdict = null;
    if (state.placedBus) {
      var h = headrooms[state.placedBus];
      var fits = state.dcMW <= h.mw;
      state.energizedMW = fits ? state.dcMW : 0;
      verdict = { bus: state.placedBus, fits: fits, headroom: h };
    } else {
      state.energizedMW = 0;
    }

    var flows = E.solve(currentNet(), {});
    derived = { flows: flows.ok ? flows.flows : [], headrooms: headrooms, verdict: verdict };
    updatePanel();
    updateStats();
  }

  /* ---------- css helpers ---------- */
  function cssVar(n, fb) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(n);
    return (v || fb).trim();
  }

  /* ---------- geometry ---------- */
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
    var small = Math.max(8.5, 10 * Math.min(1, w / 900));
    var binding = derived.verdict && !derived.verdict.fits ? derived.verdict.headroom.bindingLine : null;
    var flowById = {};
    derived.flows.forEach(function (f) { flowById[f.id] = f; });

    /* lines */
    NET.lines.forEach(function (l) {
      var f = flowById[l.id];
      var a = px(busById[l.from]), b = px(busById[l.to]);
      var loading = f ? f.loading : 0;
      var col = loadColor(loading);
      ctx.strokeStyle = col;
      ctx.lineWidth = l.id === binding ? 3 : 1.25 + loading * 1.75;
      ctx.globalAlpha = 0.9;
      if (l.id === binding) ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      /* animated flow ticks along the direction of flow */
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

      /* loading label at midpoint */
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
      ctx.fillStyle = bg;
      ctx.fillRect(p.x - sz / 2 - 2, p.y - sz / 2 - 2, sz + 4, sz + 4);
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

      /* name */
      ctx.fillStyle = ink; ctx.globalAlpha = 0.8;
      ctx.font = '600 ' + (small + 1) + 'px "Barlow Condensed", sans-serif';
      var label = b.name.toUpperCase();
      var tw = ctx.measureText(label).width;
      ctx.fillText(label, p.x - tw / 2, p.y - sz / 2 - 6);
      ctx.globalAlpha = 1;

      /* headroom tag for load-capable buses */
      if (b.id !== NET.slack) {
        var hr = derived.headrooms[b.id];
        if (hr) {
          var txt = Math.max(0, Math.floor(hr.mw)) + ' MW';
          ctx.font = '600 ' + small + 'px "Barlow Condensed", sans-serif';
          var tw2 = ctx.measureText(txt).width;
          var pass = state.dcMW <= hr.mw;
          ctx.fillStyle = pass ? accent7 : ink;
          ctx.globalAlpha = pass ? 0.95 : 0.38;
          ctx.fillText(txt, p.x - tw2 / 2, p.y + sz / 2 + 12);
          ctx.globalAlpha = 1;
        }
      }

      /* the datacenter chip */
      if (isPlaced) {
        var ok = derived.verdict && derived.verdict.fits;
        var col = ok ? accent : cssVar('--hot', '#b3402e');
        ctx.strokeStyle = col; ctx.lineWidth = 1.5;
        ctx.setLineDash(ok ? [] : [4, 3]);
        ctx.strokeRect(p.x - 15, p.y - sz / 2 - 34, 30, 20);
        ctx.setLineDash([]);
        ctx.fillStyle = col;
        ctx.font = '600 ' + (small + 0.5) + 'px "Barlow Condensed", sans-serif';
        var t = 'DC';
        ctx.fillText(t, p.x - ctx.measureText(t).width / 2, p.y - sz / 2 - 20);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - sz / 2 - 13); ctx.lineTo(p.x, p.y - sz / 2 - 2);
        ctx.strokeStyle = col; ctx.stroke();
      }
    });
  }

  /* ---------- panel + stats ---------- */
  function lineName(id) {
    var l = NET.lines.find(function (x) { return x.id === id; });
    if (!l) return id;
    return id + ' ' + busById[l.from].name + '–' + busById[l.to].name;
  }
  function updatePanel() {
    var elV = document.getElementById('verdict');
    var elD = document.getElementById('verdictDetail');
    if (!state.placedBus) {
      elV.textContent = 'No request placed';
      elV.setAttribute('data-v', '');
      elD.textContent = 'Click any substation to ask: could this bus host a ' + state.dcMW + ' MW datacenter today? The number under each bus is its screened headroom under the current rules.';
      return;
    }
    var v = derived.verdict, b = busById[v.bus];
    if (v.fits) {
      elV.textContent = 'Energize — ' + state.dcMW + ' MW at ' + b.name;
      elV.setAttribute('data-v', 'ok');
      elD.textContent = b.name + ' screens at ' + Math.floor(v.headroom.mw) + ' MW of ' + (state.n1 ? 'N-1 secure' : 'base-case') + ' headroom. The request fits — the load is now flowing on the diagram, and every other bus’s headroom just changed with it.';
    } else {
      elV.textContent = 'Queued — needs network upgrades';
      elV.setAttribute('data-v', 'no');
      var h = v.headroom;
      var reason = h.bindingContingency
        ? 'binding constraint: ' + lineName(h.bindingLine) + ' under outage of ' + lineName(h.bindingContingency)
        : 'binding constraint: ' + lineName(h.bindingLine) + ' in the base case';
      elD.textContent = b.name + ' screens at only ' + Math.floor(h.mw) + ' MW — a ' + state.dcMW + ' MW request cannot be served without upgrades (' + reason + '). In the real queue this is where years of studies and cost allocation begin.';
    }
  }
  function updateStats() {
    var load = 0, gen = 0;
    NET.buses.forEach(function (b) { load += b.load; gen += b.gen; });
    load += state.energizedMW;
    var peak = 0, peakId = '';
    derived.flows.forEach(function (f) { if (f.loading > peak) { peak = f.loading; peakId = f.id; } });
    var hosts = 0, total = 0;
    Object.keys(derived.headrooms).forEach(function (id) {
      total++;
      if (derived.headrooms[id].mw >= state.dcMW) hosts++;
    });
    document.getElementById('stLoad').textContent = load.toLocaleString() + ' MW';
    document.getElementById('stGen').textContent = gen.toLocaleString() + ' MW';
    document.getElementById('stSlack').textContent = Math.round(load - gen).toLocaleString() + ' MW';
    document.getElementById('stPeak').textContent = Math.round(peak * 100) + '% · ' + peakId;
    document.getElementById('stHosts').textContent = hosts + ' / ' + total + ' buses';
    document.getElementById('stMode').textContent = state.n1 ? 'N-1 secure' : 'Base case';
  }

  /* ---------- interaction ---------- */
  canvas.addEventListener('click', function (ev) {
    var r = canvas.getBoundingClientRect();
    var b = busAt(ev.clientX - r.left, ev.clientY - r.top);
    if (!b || b.id === NET.slack) return;
    state.placedBus = state.placedBus === b.id ? null : b.id;
    recompute(); draw();
  });
  canvas.addEventListener('mousemove', function (ev) {
    var r = canvas.getBoundingClientRect();
    var b = busAt(ev.clientX - r.left, ev.clientY - r.top);
    canvas.style.cursor = b && b.id !== NET.slack ? 'pointer' : 'default';
  });

  var slider = document.getElementById('mwSlider');
  slider.addEventListener('input', function () {
    state.dcMW = +slider.value;
    document.getElementById('mwVal').textContent = state.dcMW + ' MW';
    recompute(); draw();
  });

  var n1btn = document.getElementById('n1Toggle');
  n1btn.addEventListener('click', function () {
    state.n1 = !state.n1;
    n1btn.setAttribute('aria-pressed', String(state.n1));
    n1btn.textContent = state.n1 ? 'N-1 security: on' : 'N-1 security: off';
    recompute(); draw();
  });

  document.getElementById('resetBtn').addEventListener('click', function () {
    state.placedBus = null; state.energizedMW = 0;
    recompute(); draw();
  });

  /* story chips */
  var STORY = {
    headroom: 'Headroom is the largest new load a bus can take before some line somewhere exceeds its rating. It is not a property of the bus alone — it depends on every generator, every line, and everyone else’s load. Watch the numbers under every bus change when you energize a datacenter at just one of them.',
    n1: 'Utilities plan for the grid to survive the loss of any single element — the N-1 criterion. A line you never see fail still constrains you, because the system must be safe the day it does. Toggle N-1 off and watch headroom balloon: that optimism is exactly what the real grid is not allowed to assume.',
    queue: 'When a request exceeds screened headroom, it does not get a no — it gets a queue position and an upgrade study: which lines must be rebuilt, who pays, in what order ahead of everyone else asking. That process, multiplied by thousands of requests, is why interconnection takes years. Fast screening cannot remove the queue, but it can stop infeasible requests from ever entering it. <a href="queue/">See what the queue itself does →</a>',
    synthetic: 'Everything here is synthetic — fourteen invented buses, invented impedances, invented ratings, shaped only to make the physics legible. The method is the real part: B-θ DC power flow, PTDF sensitivities, and an N-1 contingency sweep, the same screening math used in practice, validated against hand-solved cases in this repo’s test suite.',
  };
  document.querySelectorAll('.story-chip').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.story-chip').forEach(function (b) { b.setAttribute('aria-pressed', String(b === btn)); });
      document.getElementById('storyText').innerHTML = STORY[btn.getAttribute('data-s')];
    });
  });

  /* ---------- boot ---------- */
  document.getElementById('mwVal').textContent = state.dcMW + ' MW';
  recompute();
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);
  new MutationObserver(function () { draw(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  if ('ResizeObserver' in window) new ResizeObserver(function () { draw(); }).observe(canvas);
  if (!reduced) (function tick() { clock += 1 / 60; draw(); requestAnimationFrame(tick); })();
})();
