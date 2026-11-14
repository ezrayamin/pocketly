#!/usr/bin/env python3
"""BM-05 rendering confirmatory test: the power that sized it (docs/benchmarking.md §6, "BM-05
rendering confirmatory test"; ADR-0021).

    python3 benchmarks/scripts/bm05_power.py

For jsCore at replay-20, draws n iterations with replacement from a session's renderOpt=off
iterations and n from its renderOpt=on ones, and counts how often the confirmatory test passes
(on has fewer slow taps and Fisher's two-sided p < 0.05). Whole iterations are drawn, so each
iteration's 14 taps stay together: the clustering that Fisher's test itself ignores is in the
estimate. 4,000 draws per n, seed 1. About four minutes.
"""
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from bm05_slow_taps import SLOW_MS, fisher, taps  # noqa: E402

RESULTS = Path(__file__).parent.parent / 'results'
SESSIONS = {'session 1': ['2026-11-13_mid-02'], 'session 2': ['2026-11-14_mid-01'],
            'both': ['2026-11-13_mid-02', '2026-11-14_mid-01']}
NS = (10, 20, 30, 40)
DRAWS = 4000


def iterations(session: str, opt: str) -> list[tuple[int, int]]:
    """(slow taps, taps with an entry) per iteration."""
    out = []
    for f in sorted((RESULTS / session / 'bm-05-replay-20' / 'probe').glob(f'*-jsCore-{opt}/[0-9]*.txt')):
        delays = [float(t.split(':')[1]) for t in taps(f.read_text()) if t.split(':')[1] != '-']
        out.append((sum(d > SLOW_MS for d in delays), len(delays)))
    return out


def main() -> None:
    rng = random.Random(1)
    for name, sessions in SESSIONS.items():
        off = [i for s in sessions for i in iterations(s, 'off')]
        on = [i for s in sessions for i in iterations(s, 'on')]
        print(f"{name}: off {sum(a for a, _ in off)} of {sum(b for _, b in off)}, "
              f"on {sum(a for a, _ in on)} of {sum(b for _, b in on)} ({len(off)} / {len(on)} iterations)")
        for n in NS:
            passes = 0
            for _ in range(DRAWS):
                o, m = rng.choices(off, k=n), rng.choices(on, k=n)
                a, ta = sum(x for x, _ in o), sum(y for _, y in o)
                c, tc = sum(x for x, _ in m), sum(y for _, y in m)
                passes += c < a and fisher(c, tc - c, a, ta - a) < 0.05
            print(f'  n = {n} per condition ({14 * n} taps): passes {passes / DRAWS:.2f}', flush=True)


if __name__ == '__main__':
    main()
