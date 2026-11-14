#!/usr/bin/env python3
"""BM-05 profiling: where the JS thread's time goes during a stream, from Hermes sampling profiles
(bm-05-profile.sh: <dir>/<build>-<off|on>-<n>.cpuprofile[.gz], symbolicated, plus the probes).

    python3 benchmarks/scripts/bm05_profile.py <dir>

Per build and renderOpt, over all its iterations: the JS thread's busy share; that time split by
task (React's render and commit, the socket's events, touch dispatch, timers, GC, other), React's
work split by phase and by the native Fabric calls it makes; the components React spent its render
in (the first frame below React's own work loop); the hottest leaf functions. Milliseconds per
batch divide by the probes' batch count.
"""
import collections
import gzip
import json
import re
import statistics as st
import sys
from pathlib import Path

RENDERER = re.compile(r'Libraries/Renderer/implementations/')
SRC = re.compile(r'\((/Users/[^)]*?/pocketly/)?(node_modules/)?([^)]*?):(\d+):(\d+)\)$')


def short(name: str) -> str:
    m = SRC.search(name)
    fn = name[: m.start()] if m else name
    return f'{fn or "(anonymous)"} ({m[3]}:{m[4]})' if m else name


def file_of(name: str) -> str:
    m = SRC.search(name)
    return m[3] if m else ''


def stacks(path: Path):
    d = json.loads(gzip.decompress(path.read_bytes()) if path.suffix == '.gz' else path.read_text())
    frames = d['stackFrames']
    cache = {}

    def stack(sf):
        if sf in cache:
            return cache[sf]
        out, s = [], sf
        while s is not None:
            f = frames[str(s)]
            out.append(f.get('name', ''))
            s = f.get('parent')
        cache[sf] = out[::-1][1:]  # root first, without [root]
        return cache[sf]

    samples = d['samples']
    ts = [int(x['ts']) for x in samples]
    interval_ms = st.median(b - a for a, b in zip(ts, ts[1:])) / 1000
    return [stack(x['sf']) for x in samples], interval_ms, (ts[-1] - ts[0]) / 1e6


REACT_ROOTS = ('performWorkOnRoot', 'performSyncWorkOnRoot', 'commitRoot', 'flushPassiveEffects', 'flushPendingEffects',
               'processRootScheduleInMicrotask', 'flushSyncWorkAcrossRoots')


def task(st_: list[str]) -> str:
    names = [n.split('(')[0] for n in st_]
    if any(n.startswith('[GC') for n in names[-1:]):
        if not any(n.startswith(REACT_ROOTS) for n in names):
            return 'GC (outside React)'
    if any(n.startswith(REACT_ROOTS) for n in names):
        return 'React'
    if any('RCTDeviceEventEmitter' in n for n in names):
        return 'native events (DeviceEventEmitter)'
    if any(n.startswith('dispatchEvent') for n in names):
        return 'touch dispatch'
    if any(n.startswith(('callTimers', '_callTimer', 'callReactNativeMicrotasks', 'callIdleCallbacks')) for n in names):
        return 'timers'
    return 'other: ' + (short(st_[0]) if st_ else '?')


def phase(st_: list[str]) -> str:
    names = [n.split('(')[0] for n in st_]
    for key, label in (('flushPassiveEffects', 'passive effects'), ('flushLayoutEffects', 'commit: layout effects'),
                       ('flushMutationEffects', 'commit: mutation'), ('commitRoot', 'commit: other'),
                       ('renderRootConcurrent', 'render (concurrent)'), ('renderRootSync', 'render (sync)')):
        if key in names:
            return label
    return 'React: other'


def component(st_: list[str]) -> str | None:
    """The first non-renderer frame after React's work loop: the component (or library code) rendering."""
    inside = False
    for n in st_:
        if n.split('(')[0] in ('performUnitOfWork', 'workLoopSync', 'workLoopConcurrent', 'workLoopConcurrentByScheduler'):
            inside = True
            continue
        if inside and file_of(n) and not RENDERER.search(n):
            return short(n)
    return None


def main() -> None:
    root = Path(sys.argv[1])
    groups = collections.defaultdict(list)
    for p in sorted([*root.glob('*.cpuprofile'), *root.glob('*.cpuprofile.gz')]):
        build, opt, _ = p.name.split('.')[0].split('-')
        groups[(build, opt)].append(p)
    for (build, opt), files in sorted(groups.items()):
        probes = sorted((root / f'probe-{build}-{opt}').glob('[0-9]*.txt'))
        batches = sum(int(re.search(r'(?:^|;)batches=(\d+)', f.read_text())[1]) for f in probes)
        all_st, total_s, interval = [], 0.0, []
        for f in files:
            s, iv, dur = stacks(f)
            all_st += s
            total_s += dur
            interval.append(iv)
        iv = st.median(interval)
        busy = [s for s in all_st if s and s[-1] != '[root]']
        ms = lambda n: n * iv
        print(f'## {build}, renderOpt={opt}: {len(files)} runs, {len(all_st)} samples every {iv:.1f} ms, '
              f'{batches} batches\n')
        print(f'JS thread busy: {ms(len(busy)) / total_s:.0f} ms/s ({len(busy) / len(all_st):.0%}); '
              f'{ms(len(busy)) / batches:.1f} ms per batch\n')
        tasks = collections.Counter(task(s) for s in busy)
        print('| task | ms per batch | share of busy |\n|---|---:|---:|')
        for k, v in tasks.most_common(12):
            print(f'| {k} | {ms(v) / batches:.1f} | {v / len(busy):.0%} |')
        react = [s for s in busy if task(s) == 'React']
        print('\n| React, by phase | ms per batch | share of React |\n|---|---:|---:|')
        for k, v in collections.Counter(phase(s) for s in react).most_common():
            print(f'| {k} | {ms(v) / batches:.1f} | {v / len(react):.0%} |')
        leaves = collections.Counter(s[-1].split('(')[0] for s in react if s[-1].startswith(('[HostFunction]', '[Native]', '[GC')))
        print('\n| React: native calls (leaf) | ms per batch |\n|---|---:|')
        for k, v in leaves.most_common(8):
            print(f'| {k} | {ms(v) / batches:.1f} |')
        comps = collections.Counter(c for s in react if (c := component(s)))
        unattributed = sum(1 for s in react if phase(s).startswith('render') and component(s) is None)
        print(f'\n| rendering in (inclusive) | ms per batch |\n|---|---:|\n| React\'s own reconciliation (no component frame) | {ms(unattributed) / batches:.1f} |')
        for k, v in comps.most_common(14):
            print(f'| {k} | {ms(v) / batches:.1f} |')
        selfs = collections.Counter(short(s[-1]) for s in busy)
        print('\n| hottest leaves (self) | ms per batch |\n|---|---:|')
        for k, v in selfs.most_common(12):
            print(f'| {k} | {ms(v) / batches:.1f} |')
        print()


if __name__ == '__main__':
    main()
