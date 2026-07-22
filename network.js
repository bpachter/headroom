/*
 * The "Piedmont & Coastal" synthetic study system.
 *
 * Entirely fictional 14-bus network — invented names, invented impedances,
 * invented ratings. It is shaped to feel like a southeastern U.S. utility
 * footprint (big baseload west, wind north, gas east, a load-heavy metro in
 * the middle, a weakly-meshed coast) because that is the shape that makes
 * interconnection screening interesting. No real utility data anywhere.
 *
 * Coordinates are canvas-space hints for the renderer, nothing electrical.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HeadroomNetwork = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  return {
    name: 'Piedmont & Coastal — synthetic study system',
    slack: 'OAK',
    buses: [
      { id: 'OAK', name: 'Oakhaven',     kind: 'slack', gen: 0,   load: 0,   x: 110, y: 165 },
      { id: 'MIL', name: 'Millbrook',    kind: 'gen',   gen: 600, load: 0,   x: 130, y: 330 },
      { id: 'WIN', name: 'Windcrest',    kind: 'gen',   gen: 300, load: 0,   x: 235, y: 70  },
      { id: 'CRP', name: 'Cross Plains', kind: 'load',  gen: 0,   load: 150, x: 360, y: 130 },
      { id: 'PJT', name: 'Piedmont Jct', kind: 'hub',   gen: 0,   load: 0,   x: 300, y: 245 },
      { id: 'QCN', name: 'Queen City N', kind: 'load',  gen: 0,   load: 400, x: 440, y: 225 },
      { id: 'QCS', name: 'Queen City S', kind: 'load',  gen: 0,   load: 350, x: 420, y: 340 },
      { id: 'FAL', name: 'Fall Line',    kind: 'load',  gen: 0,   load: 180, x: 565, y: 140 },
      { id: 'EAS', name: 'Eastport',     kind: 'gen',   gen: 500, load: 0,   x: 720, y: 105 },
      { id: 'RIV', name: 'Riverton',     kind: 'load',  gen: 0,   load: 200, x: 655, y: 250 },
      { id: 'HRK', name: 'High Rock',    kind: 'gen',   gen: 200, load: 0,   x: 520, y: 430 },
      { id: 'SGT', name: 'Southgate',    kind: 'load',  gen: 0,   load: 220, x: 645, y: 400 },
      { id: 'SMH', name: 'Salt Marsh',   kind: 'load',  gen: 0,   load: 120, x: 810, y: 205 },
      { id: 'TDW', name: 'Tidewater',    kind: 'load',  gen: 0,   load: 160, x: 800, y: 345 },
    ],
    lines: [
      { id: 'L01', from: 'OAK', to: 'MIL', x: 0.040, rating: 550 },
      { id: 'L02', from: 'OAK', to: 'WIN', x: 0.050, rating: 420 },
      { id: 'L03', from: 'OAK', to: 'PJT', x: 0.030, rating: 600 },
      { id: 'L04', from: 'MIL', to: 'PJT', x: 0.035, rating: 550 },
      { id: 'L05', from: 'MIL', to: 'QCS', x: 0.060, rating: 450 },
      { id: 'L06', from: 'WIN', to: 'CRP', x: 0.050, rating: 420 },
      { id: 'L07', from: 'CRP', to: 'PJT', x: 0.045, rating: 350 },
      { id: 'L08', from: 'CRP', to: 'QCN', x: 0.050, rating: 350 },
      { id: 'L09', from: 'PJT', to: 'QCN', x: 0.025, rating: 500 },
      { id: 'L10', from: 'PJT', to: 'QCS', x: 0.030, rating: 450 },
      { id: 'L11', from: 'QCN', to: 'QCS', x: 0.020, rating: 400 },
      { id: 'L12', from: 'QCN', to: 'FAL', x: 0.040, rating: 400 },
      { id: 'L13', from: 'FAL', to: 'EAS', x: 0.045, rating: 500 },
      { id: 'L14', from: 'EAS', to: 'RIV', x: 0.030, rating: 500 },
      { id: 'L15', from: 'FAL', to: 'RIV', x: 0.050, rating: 300 },
      { id: 'L16', from: 'QCS', to: 'HRK', x: 0.045, rating: 350 },
      { id: 'L17', from: 'HRK', to: 'SGT', x: 0.040, rating: 380 },
      { id: 'L18', from: 'RIV', to: 'SGT', x: 0.055, rating: 300 },
      { id: 'L19', from: 'RIV', to: 'SMH', x: 0.060, rating: 300 },
      { id: 'L20', from: 'SMH', to: 'TDW', x: 0.050, rating: 260 },
      { id: 'L21', from: 'SGT', to: 'TDW', x: 0.060, rating: 300 },
      { id: 'L22', from: 'QCS', to: 'SGT', x: 0.050, rating: 300 },
    ],
  };
});
