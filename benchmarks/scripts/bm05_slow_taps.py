#!/usr/bin/env python3
"""BM-05 slow taps: input delay over two frames (33.4 ms), per run and build, from the probes.

    python3 benchmarks/scripts/bm05_slow_taps.py <results-dir> [--rule]

Reads <results-dir>/bm-05-<run>/probe/<block>-<build>/<n>.txt (bm-05-stream.sh verify) and prints
a markdown table: slow taps of all taps (iterations with any slow tap, of all iterations), and taps
with no Event Timing entry. --rule adds the jittered-tap check's rule (docs/benchmarking.md §6,
"BM-05 jittered-tap check"): per replay-20 and replay-100, Fisher's exact test (two-sided) on
kmpCore vs jsCore, and the verdict.
"""
import math
import re
import sys
from pathlib import Path

SLOW_MS = 33.4
BUILDS = ('jsCore', 'kmpCore')
ORDER = ['idle'] + [f'{f}-{r}' for f in ('replay', 'staged') for r in (20, 100, 400)] + ['idle-end']


def taps(probe: str) -> list[str]:
    m = re.search(r'(?:^|;)taps=([^;]*)', probe)
    return m[1].split(',') if m and m[1] else []


def count(results: Path) -> dict:
    out = {}
    for run_dir in sorted(results.glob('bm-05-*')):
        run = run_dir.name[len('bm-05-'):]
        for build in BUILDS:
            slow = total = missing = iters = iters_slow = 0
            for f in sorted(run_dir.glob(f'probe/*-{build}/[0-9]*.txt')):
                iters += 1
                s = 0
                for t in taps(f.read_text()):
                    _, delay, _ = t.split(':')
                    if delay == '-':
                        missing += 1
                        continue
                    total += 1
                    s += float(delay) > SLOW_MS
                slow += s
                iters_slow += s > 0
            if iters:
                out[(run, build)] = dict(slow=slow, total=total, missing=missing, iters=iters, iters_slow=iters_slow)
    return out


def fisher(a: int, b: int, c: int, d: int) -> float:
    """Two-sided Fisher's exact test on [[a, b], [c, d]]: the sum of tables no likelier than this one."""
    row1, col1, n = a + b, a + c, a + b + c + d
    def p(x: int) -> float:
        return math.comb(col1, x) * math.comb(n - col1, row1 - x) / math.comb(n, row1)
    observed = p(a)
    lo, hi = max(0, row1 - (n - col1)), min(row1, col1)
    return min(1.0, sum(p(x) for x in range(lo, hi + 1) if p(x) <= observed * (1 + 1e-9)))


def main() -> None:
    results = Path(sys.argv[1])
    counts = count(results)
    runs = sorted({r for r, _ in counts}, key=lambda r: ORDER.index(r) if r in ORDER else 99)
    print('| run | jsCore slow (iterations) | kmpCore slow (iterations) | no entry js / kmp |')
    print('|---|---:|---:|---:|')
    for run in runs:
        cells = []
        for b in BUILDS:
            c = counts.get((run, b))
            cells.append(f"{c['slow']} of {c['total']} ({c['iters_slow']} of {c['iters']})" if c else '–')
        miss = ' / '.join(str(counts[(run, b)]['missing']) if (run, b) in counts else '–' for b in BUILDS)
        print(f'| {run} | {cells[0]} | {cells[1]} | {miss} |')
    if '--rule' not in sys.argv:
        return
    print()
    levels = []
    for run in ('replay-20', 'replay-100'):
        js, kmp = counts.get((run, 'jsCore')), counts.get((run, 'kmpCore'))
        if not js or not kmp:
            print(f'{run}: missing a build, no rule')
            return
        p = fisher(kmp['slow'], kmp['total'] - kmp['slow'], js['slow'], js['total'] - js['slow'])
        ratio = kmp['slow'] / js['slow'] if js['slow'] else math.inf
        same = p >= 0.05 and kmp['slow'] <= 1.5 * js['slow']
        own = kmp['slow'] > js['slow'] and p < 0.05
        levels.append((same, own))
        print(f"{run}: kmpCore {kmp['slow']} vs jsCore {js['slow']}, ratio {ratio:.2f}, Fisher p = {p:.3g}"
              f" → {'same' if same else 'kmpCore more' if own else 'neither'}")
    if all(s for s, _ in levels):
        verdict = 'timing explains the tail'
    elif all(o for _, o in levels):
        verdict = "the tail is kmpCore's own"
    else:
        verdict = 'mixed: no verdict'
    print(f'verdict: {verdict}')


if __name__ == '__main__':
    main()
