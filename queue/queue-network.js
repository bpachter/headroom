/*
 * The interconnection queue seeded onto the "Piedmont & Coastal" system.
 *
 * Same invented network as the root Headroom sandbox (network.js) — no new
 * electrical data. What's added here is a QUEUE: a chronologically ordered
 * list of interconnection requests already waiting at various buses before
 * you arrive, each with a technology, a size, and an entry date.
 *
 * The queue composition (tech mix, typical sizes, how many pile up per bus)
 * is shaped to resemble real US interconnection queues — heavy solar+storage,
 * a long tail of small requests behind a few huge ones, projects clustered
 * at the load-heavy buses exactly the way real queues cluster near demand
 * and near weak points on the system. See ../data/queue_stats.json for the
 * real published statistics this is calibrated against (LBNL "Queued Up").
 *
 * No real project appears here. Names, dates, and exact sizes are invented.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QueueSeed = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // entered: fractional year, earliest first — this IS the queue order
  // (serial / first-come-first-served, the pre-2023 default everywhere).
  var ENTRIES = [
    { id: 'Q01', bus: 'QCN', mw: 180, tech: 'solar',    entered: 2021.2 },
    { id: 'Q02', bus: 'MIL', mw: 90,  tech: 'wind',     entered: 2021.6 },
    { id: 'Q03', bus: 'QCS', mw: 220, tech: 'storage',  entered: 2022.1 },
    { id: 'Q04', bus: 'CRP', mw: 60,  tech: 'solar',    entered: 2022.3 },
    { id: 'Q05', bus: 'FAL', mw: 140, tech: 'solar',    entered: 2022.5 },
    { id: 'Q06', bus: 'QCN', mw: 95,  tech: 'storage',  entered: 2022.8 },
    { id: 'Q07', bus: 'RIV', mw: 310, tech: 'gas',      entered: 2023.0 },
    { id: 'Q08', bus: 'SGT', mw: 75,  tech: 'solar',    entered: 2023.2 },
    { id: 'Q09', bus: 'QCS', mw: 130, tech: 'solar',    entered: 2023.4 },
    { id: 'Q10', bus: 'PJT', mw: 55,  tech: 'storage',  entered: 2023.5 },
    { id: 'Q11', bus: 'TDW', mw: 40,  tech: 'wind',     entered: 2023.7 },
    { id: 'Q12', bus: 'QCN', mw: 260, tech: 'load',     entered: 2023.9 },  // an earlier large-load request, same shape as yours
    { id: 'Q13', bus: 'FAL', mw: 85,  tech: 'storage',  entered: 2024.1 },
    { id: 'Q14', bus: 'CRP', mw: 200, tech: 'solar',    entered: 2024.3 },
    { id: 'Q15', bus: 'SMH', mw: 65,  tech: 'wind',     entered: 2024.5 },
    { id: 'Q16', bus: 'QCS', mw: 45,  tech: 'storage',  entered: 2024.7 },
    { id: 'Q17', bus: 'RIV', mw: 150, tech: 'solar',    entered: 2024.9 },
    { id: 'Q18', bus: 'SGT', mw: 90,  tech: 'storage',  entered: 2025.1 },
    { id: 'Q19', bus: 'QCN', mw: 70,  tech: 'solar',    entered: 2025.3 },
    { id: 'Q20', bus: 'HRK', mw: 110, tech: 'gas',      entered: 2025.5 },
  ];

  var TECH_LABEL = {
    solar: 'Solar', wind: 'Wind', storage: 'Storage', gas: 'Gas', load: 'Large load',
  };

  return { entries: ENTRIES, techLabel: TECH_LABEL };
});
