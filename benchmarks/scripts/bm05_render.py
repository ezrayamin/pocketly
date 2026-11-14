#!/usr/bin/env python3
"""BM-05 rendering before/after: renderOpt=off vs on, per session (docs/benchmarking.md §6, "BM-05
rendering before/after").

    python3 benchmarks/scripts/bm05_render.py <session-dir> [<session-dir>]
    python3 benchmarks/scripts/bm05_render.py --confirm <session-dir>

Reads <session-dir>/bm-05-<run>/probe/<block>-<build>-<off|on>/<n>.txt (bm-05-stream.sh verify) and
the Flashlight files <block>-<build>-<off|on>.json. Per session, build and run, prints:
- the pre-registered metrics: slow taps (input delay over 33.4 ms) of all taps, compared with
  Fisher's exact test (two-sided); Back taps' input-delay p90, off − on, with a 95% bootstrap
  interval that resamples iterations (10,000 draws, seed 1);
- the guards and descriptive numbers (no rule): row taps' p90, batch cadence (gap p95), JS-thread
  lag p95 and max (per-iteration medians), JS-thread CPU (Flashlight, per-iteration mean);
- with two sessions, each build's verdict by the rule.

--confirm applies the confirmatory test instead (docs/benchmarking.md §6, "BM-05 rendering
confirmatory test"; ADR-0021): jsCore, replay-20 only, CONFIRM_N iterations per condition. It
passes if renderOpt=on has fewer slow taps than off and Fisher's two-sided p < 0.05. A session
with any other iteration count isn't a test: it prints "not a test" and no outcome.
"""
import json
import math
import random
import re
import statistics as st
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from bm05_slow_taps import SLOW_MS, fisher, taps  # noqa: E402

FRAME_MS = 16.7
BUILDS = ('jsCore', 'kmpCore')
RUNS = ('idle', 'replay-20', 'replay-100')
LEVELS = ('replay-20', 'replay-100')  # the rule's levels: 200 and 1,000 messages/s
DRAWS = 10_000
CONFIRM_N = 30  # iterations per condition, fixed in the pre-registration


def p90(values: list[float]) -> float:
    """Nearest-rank p90, as the probe's percentiles."""
    s = sorted(values)
    return s[max(0, math.ceil(0.9 * len(s)) - 1)]


def field(probe: str, key: str) -> str:
    m = re.search(rf'(?:^|;){key}=([^;]*)', probe)
    return m[1] if m else ''


def load(session: Path, run: str, build: str, opt: str) -> dict | None:
    files = sorted(session.glob(f'bm-05-{run}/probe/*-{build}-{opt}/[0-9]*.txt'))
    if not files:
        return None
    iters = []
    for f in files:
        probe = f.read_text().strip()
        assert field(probe, 'renderOpt') == opt, f'{f}: probe says renderOpt={field(probe, "renderOpt")}'
        kinds = {'open': [], 'back': []}
        for t in taps(probe):
            kind, delay, _ = t.split(':')
            if delay != '-':
                kinds[kind].append(float(delay))
        iters.append(dict(open=kinds['open'], back=kinds['back'], gapP95=float(field(probe, 'gapP95')),
                          lagP95=float(field(probe, 'lagP95')), lagMax=float(field(probe, 'lagMax'))))
    cpu = []
    for f in sorted(session.glob(f'bm-05-{run}/[0-9]*-{build}-{opt}.json')):
        for it in json.loads(f.read_text())['iterations']:
            if it['status'] == 'SUCCESS' and it['measures']:
                cpu.append(st.mean(m['cpu']['perName'].get('mqt_v_js', 0) for m in it['measures']))
    all_taps = [d for i in iters for d in i['open'] + i['back']]
    return dict(iters=iters, n=len(iters), taps=len(all_taps), slow=sum(d > SLOW_MS for d in all_taps), cpu=cpu)


def back_p90_interval(off: dict, on: dict) -> tuple[float, float, float]:
    """off − on of the Back taps' p90, and its 95% bootstrap interval over iterations."""
    rng = random.Random(1)
    diff = p90([d for i in off['iters'] for d in i['back']]) - p90([d for i in on['iters'] for d in i['back']])
    draws = []
    for _ in range(DRAWS):
        a = [d for i in rng.choices(off['iters'], k=len(off['iters'])) for d in i['back']]
        b = [d for i in rng.choices(on['iters'], k=len(on['iters'])) for d in i['back']]
        draws.append(p90(a) - p90(b))
    draws.sort()
    return diff, draws[int(0.025 * DRAWS)], draws[int(0.975 * DRAWS) - 1]


def session_results(session: Path) -> dict:
    """{(build, run): {metric: 'better' | 'worse' | None}} for the rule, printing the session's table."""
    out = {}
    print(f'## {session.name}\n')
    print('| build | run | slow taps off / on (of all) | Fisher p | Back p90 off / on | off − on [95%] | '
          'row p90 off / on | gap p95 off / on | lag p95 off / on | lag max off / on | JS CPU off / on |')
    print('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
    for build in BUILDS:
        for run in RUNS:
            off, on = load(session, run, build, 'off'), load(session, run, build, 'on')
            if not off or not on:
                continue
            p = fisher(on['slow'], on['taps'] - on['slow'], off['slow'], off['taps'] - off['slow'])
            diff, lo, hi = back_p90_interval(off, on)
            med = lambda c, k: st.median(i[k] for i in c['iters'])
            rows = lambda c: p90([d for i in c['iters'] for d in i['open']])
            backs = lambda c: p90([d for i in c['iters'] for d in i['back']])
            cpu = lambda c: f"{st.median(c['cpu']):.1f}" if c['cpu'] else '–'
            print(f"| {build} | {run} | {off['slow']} / {on['slow']} ({off['taps']} / {on['taps']}) | {p:.3g} | "
                  f"{backs(off):.1f} / {backs(on):.1f} | {diff:+.1f} [{lo:+.1f}, {hi:+.1f}] | "
                  f"{rows(off):.1f} / {rows(on):.1f} | {med(off, 'gapP95'):.1f} / {med(on, 'gapP95'):.1f} | "
                  f"{med(off, 'lagP95'):.1f} / {med(on, 'lagP95'):.1f} | {med(off, 'lagMax'):.1f} / {med(on, 'lagMax'):.1f} | "
                  f"{cpu(off)} / {cpu(on)}% |")
            slow = 'better' if on['slow'] < off['slow'] and p < 0.05 else 'worse' if on['slow'] > off['slow'] and p < 0.05 else None
            back = 'better' if diff >= FRAME_MS and lo > 0 else 'worse' if diff <= -FRAME_MS and hi < 0 else None
            out[(build, run)] = dict(slow=slow, back=back,
                                     gap=med(on, 'gapP95') - med(off, 'gapP95'))
    print()
    return out


def verdict(results: list[dict]) -> None:
    print('## Verdict by the rule (both sessions)\n')
    for build in BUILDS:
        findings = []
        for run in LEVELS:
            for metric in ('slow', 'back'):
                seen = {r.get((build, run), {}).get(metric) for r in results}
                findings.append(seen.pop() if len(seen) == 1 else None)  # the same in both sessions, or none
        better, worse = findings.count('better'), findings.count('worse')
        if worse and better:
            v = 'trade-off'
        elif worse:
            v = 'worse'
        elif better == len(findings):
            v = 'renderOpt helps'
        elif better:
            v = 'helps partly'
        else:
            v = 'no effect'
        detail = ', '.join(f'{run} {m}: {f or "–"}' for (run, m), f in zip([(r, m) for r in LEVELS for m in ('slow', 'back')], findings))
        print(f'- **{build}: {v}** ({detail})')
        for r, results_ in enumerate(results, 1):
            idle = results_.get((build, 'idle'))
            if idle and (idle['slow'] or idle['back']):
                print(f'  - ⚠ session {r}, idle differs (slow {idle["slow"]}, back {idle["back"]}): a confound, reported')
            for run in LEVELS:
                g = results_.get((build, run), {}).get('gap')
                if g is not None and g >= FRAME_MS:
                    print(f'  - ⚠ session {r}, {run}: batch cadence p95 {g:+.1f} ms with renderOpt=on (a cost, reported)')


def confirm(session: Path) -> str:
    """The confirmatory test's outcome: 'pass', 'fail' or 'not a test'."""
    session_results(session)
    off, on = load(session, 'replay-20', 'jsCore', 'off'), load(session, 'replay-20', 'jsCore', 'on')
    print('## Confirmatory test (jsCore, replay-20, slow taps)\n')
    if not off or not on or off['n'] != CONFIRM_N or on['n'] != CONFIRM_N:
        got = f"{off['n'] if off else 0} / {on['n'] if on else 0}"
        print(f'- **not a test:** {got} iterations off / on, the pre-registration fixes {CONFIRM_N} each')
        return 'not a test'
    p = fisher(on['slow'], on['taps'] - on['slow'], off['slow'], off['taps'] - off['slow'])
    outcome = 'pass' if on['slow'] < off['slow'] and p < 0.05 else 'fail'
    print(f"- slow taps off / on: {off['slow']} of {off['taps']} / {on['slow']} of {on['taps']}, "
          f"Fisher p = {p:.3g}")
    print(f'- **{outcome}**' + (': the gate is met' if outcome == 'pass' else ': the gate stays unmet'))
    # Robustness, not the rule: taps in one iteration share its conditions, so compare iterations.
    per = lambda c: [sum(d > SLOW_MS for d in i['open'] + i['back']) for i in c['iters']]
    a, b = per(off), per(on)
    u, z, pu = mann_whitney(a, b)
    print(f'- robustness (not the rule): slow taps per iteration, off vs on, median {st.median(a):g} vs '
          f'{st.median(b):g} (mean {st.mean(a):.2f} vs {st.mean(b):.2f}); Mann-Whitney U = {u:g}, z = {z:.2f}, '
          f'two-sided p = {pu:.2g}')
    return outcome


def mann_whitney(a: list[float], b: list[float]) -> tuple[float, float, float]:
    """Mann-Whitney U of a vs b, two-sided, normal approximation with tie and continuity corrections."""
    pooled = sorted(a + b)
    rank: dict[float, float] = {}
    i = 0
    while i < len(pooled):
        j = i
        while j < len(pooled) and pooled[j] == pooled[i]:
            j += 1
        rank[pooled[i]] = (i + j + 1) / 2  # average of ranks i+1..j
        i = j
    n1, n2, n = len(a), len(b), len(a) + len(b)
    u = sum(rank[x] for x in a) - n1 * (n1 + 1) / 2
    ties = sum(c ** 3 - c for c in (pooled.count(v) for v in set(pooled)))
    sigma = math.sqrt(n1 * n2 / 12 * ((n + 1) - ties / (n * (n - 1))))
    z = (abs(u - n1 * n2 / 2) - 0.5) / sigma if sigma else 0.0
    return u, z, math.erfc(z / math.sqrt(2))


def main() -> None:
    if sys.argv[1:2] == ['--confirm']:
        confirm(Path(sys.argv[2]))
        return
    sessions = [Path(a) for a in sys.argv[1:]]
    results = [session_results(s) for s in sessions]
    if len(results) == 2:
        verdict(results)


if __name__ == '__main__':
    main()
