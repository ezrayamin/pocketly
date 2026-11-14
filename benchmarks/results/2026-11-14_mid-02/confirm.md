## 2026-11-14_mid-02

| build | run | slow taps off / on (of all) | Fisher p | Back p90 off / on | off − on [95%] | row p90 off / on | gap p95 off / on | lag p95 off / on | lag max off / on | JS CPU off / on |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| jsCore | replay-20 | 45 / 14 (420 / 420) | 3.55e-05 | 42.7 / 25.7 | +17.0 [+10.9, +23.2] | 25.7 / 23.4 | 301.2 / 283.7 | 37.3 / 24.7 | 100.6 / 61.9 | 25.7 / 20.0% |

## Confirmatory test (jsCore, replay-20, slow taps)

- slow taps off / on: 45 of 420 / 14 of 420, Fisher p = 3.55e-05
- **pass**: the gate is met
- robustness (not the rule): slow taps per iteration, off vs on, median 1 vs 0 (mean 1.50 vs 0.47); Mann-Whitney U = 681.5, z = 3.63, two-sided p = 0.00029
