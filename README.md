# Headroom

**Where can the grid say yes?** — a playable transmission-interconnection screen.

**Live: [bpachter.github.io/headroom](https://bpachter.github.io/headroom/)**

Drop a datacenter on a synthetic 14-bus grid and watch DC power flow decide whether it
connects or joins the queue. Zero dependencies, no build step, no backend — one HTML file,
two script files, and a test suite.

## Why this exists

My day job is the real version of this question. At Duke Energy I built the screening
platform that answers hyperscaler interconnection requests — 100+ GW screened, 150+
datacenter site analyses — by turning a 2–4 week engineering study loop into a same-day
screen. The core insight was not a better study; it was realizing **most requests die on
constraints you can compute in milliseconds**, so the expensive high-fidelity study should
only ever see survivors.

That platform is proprietary. This repo is the public, synthetic cousin: the same *shape*
of screening math, on an invented network, with every number checkable by hand.

## What it demonstrates

- **B-θ DC power flow** — solve `B'θ = P` (slack removed), flows `f = Δθ/x`
- **PTDF sensitivities** — each line's flow response to one more MW at a bus, which turns
  headroom into a closed-form minimum over line constraints instead of a search
- **N-1 contingency screening** — the screen repeated with each line out of service,
  because the grid must survive the loss of any single element
- **Islanding detection** — a contingency that disconnects part of the system is reported,
  never silently mis-solved
- **Why interconnection queues exist** — when a request exceeds headroom, the sandbox
  shows you the exact binding constraint (line + contingency) that a real study would
  spend months pricing out

## The engineering decision

The honest version of the tradeoff this repo (and the real platform) sits on:

| | Full AC power flow | DC screening (this) |
|---|---|---|
| Models | P, Q, voltage magnitude, losses | Real power only |
| Solves | Newton–Raphson, can fail to converge | One linear solve, always converges |
| Accuracy | Reference | Typically within a few % on flows for transmission screening |
| Speed | Seconds+, per case | Microseconds; linearity means sensitivities are free |
| Right job | Confirming a survivor | Killing the 90% that can't work |

Screening does not replace the AC study — it protects it. A DC screen is slightly wrong
about flows and completely right about *which requests are hopeless*, and the second thing
is what unblocks a queue. The same logic drove the production platform: conservative
screening up front, PSS/E fidelity only for sites that earn it.

## Validation

The engine is only as credible as its tests (`node test/engine.test.js` — no packages,
no framework):

| Case | Expectation | Why it matters |
|---|---|---|
| Two-bus radial | Line carries exactly the load | Degenerate case, exact |
| Equal-reactance triangle | 2/3 direct path, 1/3 around | Hand-solvable superposition |
| Kirchhoff at every bus | Net flow = injection, < 1e-6 MW | The solver conserves power |
| PTDF linearity | Predicted flows match re-solve, < 1e-6 MW | Sensitivities are exact, not approximate |
| Headroom closed form | Matches brute-force bisection at 5 buses × {base, N-1} | The screening answer itself is verified |
| Islanding | Outage of the only path is flagged | Failure detected, not mis-solved |
| Shipped network | N-1 secure at base load, fully meshed | The demo starts from a defensible state |

22 assertions, all passing. If you change `network.js`, the suite re-derives every
expectation except the two hand-solved cases — those pin the math itself.

## Part two: the queue

**Live: [bpachter.github.io/headroom/queue](https://bpachter.github.io/headroom/queue/)**

Headroom answers one screening question in isolation. It doesn't answer the question that
actually eats years in a real interconnection process: what happens to the twenty projects
already waiting when you show up? [`queue/`](queue/) adds that — the same synthetic network,
the same `engine.js` screen, called once per project in arrival order instead of once in
isolation. Order alone can flip which of two identical requests gets the grid.

It also models the one real, current policy lever in US interconnection reform: **serial vs.
cluster study**. Serial (the historical default) studies requests strictly in order — whoever
triggers a shared network upgrade pays for it alone, even though everyone else stuck behind
the same constraint benefits for free once it's built. Cluster studies — the core of **FERC
Order 2023** — study everyone currently blocked on the same constraint together and split the
cost. Flip the toggle on a blocked request and watch the allocated cost and modeled wait both
drop.

Queue composition (which buses have how many waiting projects, what they ask for) is
invented, same as the rest of the network. What's real is the calibration: total capacity in
US interconnection queues, completion/withdrawal rates, time-in-queue trends, and network
upgrade costs are all cited to [LBNL's "Queued Up: 2026 Edition"](https://emp.lbl.gov/queues)
— see [`data/queue_stats.json`](data/queue_stats.json) for the full figures and sources.
Two of the headline numbers: only **13%** of capacity that has requested interconnection
since 2000 has ever reached commercial operation (75% withdrew), and the median project now
waits **5.1 years** from request to operation, up from 22 months in 2008.

Validated the same way as the root engine (`node test/queue.test.js`) — hand-solvable
networks proving that queue order can flip a pass/fail verdict, that upgrade sizing is exact
rather than searched, and that serial vs. cluster cost-allocation arithmetic is correct.

## Architecture

```
index.html       page shell + styles (Industry design language, dark/light)
network.js       the synthetic 14-bus system — the only "data" in the repo
engine.js        pure math: solve / ptdf / headroom / connectivity  (UMD, no DOM)
app.js           canvas renderer + interaction; consumes engine output
test/engine.test.js   validation suite (node, zero deps)

queue/                the interconnection queue (part two — see above)
  index.html           page shell, reuses ../network.js + ../engine.js
  queue-network.js      the seeded 20-project queue (arrival order, invented)
  queue-engine.js        orchestration: order, upgrade sizing, serial/cluster cost split
  queue-app.js            canvas renderer + interaction, mirrors ../app.js conventions
data/queue_stats.json  real LBNL "Queued Up" figures the queue is calibrated against
test/queue.test.js    validation suite for the queue-orchestration layer
```

`engine.js` is deliberately DOM-free and identical in the browser and under node — the
code the page runs is the code the tests exercise, not a copy of it.

## Limitations (known, accepted)

- **No reactive power or voltage** — DC power flow ignores Q and |V|; real screens add
  voltage/stability checks before anyone signs anything
- **Static thermal ratings** — real lines have seasonal and ambient-adjusted ratings
- **Single-snapshot load** — no 8760-hour profiles, no coincidence factors
- **Slack absorbs all imbalance** — fine for screening, wrong for dispatch studies
- **N-1 only** — no N-1-1, no generator contingencies

Every one of these is the *right* corner to cut for a screen, and exactly what the
downstream engineering study exists to restore.

## What I'd do differently

LODF-based contingency screening (line outage distribution factors) would replace the
per-contingency re-solve — O(1) per outage instead of a fresh factorization. At 14 buses
the re-solve is microseconds and the simpler code wins; at 10,000 buses it wouldn't, and
the production system that inspired this made the opposite call for exactly that reason.

## Run it

```bash
# any static server
python -m http.server 8000
# tests
node test/engine.test.js
```

All network data is synthetic and invented. No utility data of any kind appears in this
repository. MIT licensed.
