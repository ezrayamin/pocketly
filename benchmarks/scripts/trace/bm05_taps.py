"""BM-05 diagnostic trace: classify every tap by what the JS thread did while the touch waited.

    python3 bm05_taps.py <results-dir>            every iteration → <results-dir>/taps.csv, summary.md
    python3 bm05_taps.py --check <n.atrace.gz>    what one trace contains (the smoke capture)

The rules are pre-registered in docs/benchmarking.md §6 ("BM-05 diagnostic trace"); this file only
implements them. The wait runs from the native touch-up (the UI thread's last `deliverInputEvent`
before the tap marker) to the handler's `tap:<kind>` marker on the JS thread. The JS thread's time in
it is split into:
  a  running inside `priceBatch` (render markers may be nested in it)
  b  running inside `investRender` / `detailRender`, outside any `priceBatch`
  c  running in no marked section
  d  asleep during an ART GC pause in the app and woken by the thread that ran the pause, or asleep
     inside the JS thread's own FullSuspendCheck / Run checkpoint function section (amended)
  l  asleep inside an ART lock-contention section on the JS thread (amended)
  e  runnable: preempted, or woken and not yet running
  f  asleep otherwise
Category, by the largest share (ties to the earlier one in this order): a→1, b→2, c→3H or 3U
(Hermes's GC count rose in the wait, or not), d→4G, l→4L, e→4R, f→5.
"""
import bisect
import collections
import csv
import glob
import gzip
import os
import re
import sys

SLOW_MS = 33.4
# ART's GC pause sections (dalvik category) in the app's process: fixed from the smoke capture and
# listed in the diagnostic's NOTES before any tap is classified.
ART_PAUSE = re.compile(os.environ.get(
    'ART_PAUSE', r'^(ThreadFlipSuspendAll|FlipThreadSuspension|ThreadListFlip|FlipThreadRoots|\(Paused\))'))
# ART's own sections on the JS thread while it makes that thread wait (amended after the smoke capture).
ART_SUSPEND = re.compile(r'^(FullSuspendCheck|Run checkpoint function)')
ART_LOCK = re.compile(r'^(monitor contention|Lock contention)')
WAKE_SLACK_S = 0.001  # a wake up to 1 ms after the pause section ends still counts as its end
HERMES_SLACK_S = 0.002  # the handler's own Hermes sample follows its tap marker within this
LINE = re.compile(r'^\s*(.+?)-(\d+)\s+\(\s*(\d+|-+)\)\s+\[(\d+)\]\s+\S+\s+([\d.]+): (\S+): (.*)$')
SWITCH = re.compile(r'prev_comm=(.*) prev_pid=(\d+) prev_prio=-?\d+ prev_state=(\S+) ==> next_comm=(.*) next_pid=(\d+)')
WAKE = re.compile(r'comm=(.*) pid=(\d+) prio=')
FREQ = re.compile(r'state=(\d+) cpu_id=(\d+)')
JS_THREAD = re.compile(r'^mqt_(v_)?js$')
STATES = 'abcdlef'  # also the tie order
CATEGORIES = ['1', '2', '3H', '3U', '4G', '4L', '4R', '5']


def read(path):
    """(ts, event, msg, tid, tgid, comm, cpu) per event line of an atrace text file (plain or .gz)."""
    opener = gzip.open if path.endswith('.gz') else open
    with opener(path, 'rt', errors='replace') as f:
        for line in f:
            m = LINE.match(line)
            if m:
                yield float(m[5]), m[6], m[7], int(m[2]), m[3].strip(), m[1].strip(), int(m[4])


class Trace:
    def __init__(self, path, cpufreq=None):
        self.path = path
        evs = list(read(path))
        if not evs:
            raise ValueError(f'{path}: no events')
        self.t0, self.t1 = evs[0][0], evs[-1][0]
        mark = next((e for e in evs if e[1] == 'tracing_mark_write' and re.match(r'B\|\d+\|tap:', e[2])), None)
        if mark is None:
            raise ValueError(f'{path}: no tap markers (launched without trace=true?)')
        self.pid = mark[2].split('|')[1]
        self.ui = int(self.pid)
        self.names = {}
        for ts, ev, msg, tid, tgid, comm, cpu in evs:
            if tgid == self.pid:
                self.names[tid] = comm
        js = sorted({t for t, n in self.names.items() if JS_THREAD.match(n)})
        if len(js) != 1:
            raise ValueError(f'{path}: JS thread not found uniquely: {js}')
        self.js = js[0]
        self._marks(evs)
        self._sched(evs)
        self._freq(evs, cpufreq)

    def _marks(self, evs):
        stacks = collections.defaultdict(list)
        self.sections = collections.defaultdict(list)  # tid → [(a, b, name)]
        open_async = {}
        self.async_sections = []  # (a, b, name, tid)
        self.counters = collections.defaultdict(list)  # name → [(ts, value, tid)]
        for ts, ev, msg, tid, tgid, comm, cpu in evs:
            if ev != 'tracing_mark_write' or tgid != self.pid:
                continue
            p = msg.split('|')
            if p[0] == 'B' and len(p) >= 3:
                stacks[tid].append((ts, '|'.join(p[2:])))
            elif p[0] == 'E':
                if stacks[tid]:
                    a, name = stacks[tid].pop()
                    self.sections[tid].append((a, ts, name))
            elif p[0] == 'S' and len(p) >= 4:
                open_async[(p[2], p[3])] = (ts, tid)
            elif p[0] == 'F' and len(p) >= 4:
                s = open_async.pop((p[2], p[3]), None)
                if s:
                    self.async_sections.append((s[0], ts, p[2], s[1]))
            elif p[0] == 'C' and len(p) >= 4:
                self.counters[p[2]].append((ts, float(p[3]), tid))
        js = self.sections[self.js]
        self.batches = sorted((a, b) for a, b, n in js if n == 'priceBatch')
        self.renders = sorted((a, b, n) for a, b, n, t in self.async_sections
                              if t == self.js and n in ('investRender', 'detailRender'))
        self.taps = sorted((a, n.split(':', 1)[1]) for a, b, n in js if n.startswith('tap:'))
        self.touches = sorted(a for a, b, n in self.sections[self.ui] if n.startswith('deliverInputEvent'))
        self.pauses = sorted((a, b, t, n) for t, secs in self.sections.items() for a, b, n in secs if ART_PAUSE.search(n))
        self.hermes = sorted((ts, v) for ts, v, t in self.counters.get('hermesGCs', []) if t == self.js)
        self.suspends = sorted((a, b) for a, b, n in js if ART_SUSPEND.search(n))
        self.locks = sorted((a, b, n) for a, b, n in js if ART_LOCK.search(n))

    def _sched(self, evs):
        """The JS thread as segments (a, b, kind, cpu, waker): running, runnable or asleep."""
        segs = []
        kind, since, waker, woke = None, self.t0, None, None
        for ts, ev, msg, tid, tgid, comm, cpu in evs:
            if ev in ('sched_waking', 'sched_wakeup'):
                m = WAKE.search(msg)
                if m and int(m[2]) == self.js and kind == 'asleep' and woke is None:
                    woke, waker = ts, tid
            elif ev == 'sched_switch':
                m = SWITCH.search(msg)
                if not m:
                    continue
                if int(m[2]) == self.js:
                    segs.append((since, ts, 'running', cpu, None))
                    kind = 'runnable' if m[3].startswith('R') else 'asleep'
                    since, waker, woke = ts, None, None
                if int(m[5]) == self.js:
                    if kind == 'asleep' and woke is not None:
                        segs.append((since, woke, 'asleep', None, waker))
                        segs.append((woke, ts, 'runnable', None, None))
                    elif kind is not None:
                        segs.append((since, ts, kind, None, None))
                    kind, since = 'running', ts
        self.segments = segs

    def _freq(self, evs, cpufreq):
        """Each core's frequency over time (kHz), seeded from <n>.cpufreq; clusters by max freq."""
        self.max_freq, start = {}, {}
        if cpufreq and os.path.exists(cpufreq):
            for line in open(cpufreq):
                p = line.split()
                if len(p) == 3 and p[0].startswith('cpu'):
                    c = int(p[0][3:])
                    start[c], self.max_freq[c] = int(p[1]), int(p[2])
        self.freq = {c: ([self.t0], [f]) for c, f in start.items()}
        for ts, ev, msg, tid, tgid, comm, cpu in evs:
            if ev == 'cpu_frequency':
                m = FREQ.search(msg)
                if m:
                    t, f = self.freq.setdefault(int(m[2]), ([], []))
                    t.append(ts)
                    f.append(int(m[1]))

    def freq_at(self, cpu, ts):
        t, f = self.freq.get(cpu, ([], []))
        i = bisect.bisect_right(t, ts) - 1
        return f[i] if i >= 0 else None

    def touch_before(self, ts):
        i = bisect.bisect_left(self.touches, ts) - 1
        return self.touches[i] if i >= 0 and ts - self.touches[i] < 1.0 else None

    def shares(self, w0, w1):
        """Seconds per state a–f in [w0, w1], and whether a render began inside a priceBatch there."""
        out = dict.fromkeys(STATES, 0.0)
        for a, b, kind, cpu, waker in self.segments:
            x, y = max(a, w0), min(b, w1)
            if y <= x:
                continue
            if kind == 'running':
                cuts = sorted({x, y, *[p for s in self.batches for p in s[:2] if x < p < y],
                               *[p for s in self.renders for p in s[:2] if x < p < y]})
                for p, q in zip(cuts, cuts[1:]):
                    mid = (p + q) / 2
                    if any(s <= mid < e for s, e in self.batches):
                        out['a'] += q - p
                    elif any(s <= mid < e for s, e, n in self.renders):
                        out['b'] += q - p
                    else:
                        out['c'] += q - p
            elif kind == 'runnable':
                out['e'] += y - x
            else:  # asleep, ending at b with a wake by `waker` (or at the window's end)
                pause = next((p for p in self.pauses if p[2] == waker and p[0] <= b <= p[1] + WAKE_SLACK_S), None)
                cuts = sorted({x, y, *[q for s in self.suspends for q in s if x < q < y],
                               *[q for s in self.locks for q in s[:2] if x < q < y],
                               *([pause[0]] if pause and x < pause[0] < y else [])})
                for p, q in zip(cuts, cuts[1:]):
                    mid = (p + q) / 2
                    if any(s <= mid < e for s, e in self.suspends):
                        out['d'] += q - p
                    elif any(s <= mid < e for s, e, n in self.locks):
                        out['l'] += q - p
                    elif pause and mid >= pause[0]:
                        out['d'] += q - p
                    else:
                        out['f'] += q - p
        nested = any(any(s <= r[0] < e for s, e in self.batches if e > w0 and s < w1) for r in self.renders)
        return out, nested

    def hermes_rose(self, w0, w1):
        return any(w0 < ts <= w1 + HERMES_SLACK_S for ts, v in self.hermes)

    def js_cpu(self):
        """JS thread: running seconds per cluster (by max freq, kHz) and its time-weighted mean frequency."""
        per_cluster, fw, ft = collections.Counter(), 0.0, 0.0
        for a, b, kind, cpu, waker in self.segments:
            if kind != 'running' or cpu is None:
                continue
            per_cluster[self.max_freq.get(cpu, -1)] += b - a
            f = self.freq_at(cpu, a)
            if f:
                fw += f * (b - a)
                ft += b - a
        return per_cluster, (fw / ft if ft else None)


def category(shares, hermes):
    top = max(STATES, key=lambda s: (shares[s], -STATES.index(s)))
    return {'a': '1', 'b': '2', 'c': '3H' if hermes else '3U', 'd': '4G', 'l': '4L', 'e': '4R', 'f': '5'}[top]



def lock_owner(name):
    """'monitor contention with owner OkHttp http://… (123) at …' → 'OkHttp http://…'."""
    m = re.search(r'owner(?: tid: \d+)?:? ?([^()]*?)\s*(\(\d+\)|$| at )', name)
    return (m[1].strip() if m and m[1].strip() else name)[:40]


def probe_taps(path):
    text = open(path).read().strip()
    taps = re.search(r'(?:^|;)taps=([^;]*)', text)[1].split(',')
    return [(t.split(':')[0], None if t.split(':')[1] == '-' else float(t.split(':')[1])) for t in taps]


def classify(results):
    rows, iters = [], []
    for probe in sorted(glob.glob(os.path.join(results, 'bm-05-trace-*', '*', '[0-9]*.txt'))):
        d, n = os.path.dirname(probe), os.path.basename(probe)[:-4]
        build, run = os.path.basename(d), os.path.basename(os.path.dirname(d))[len('bm-05-trace-'):]
        trace_path = os.path.join(d, f'{n}.atrace.gz')
        if not os.path.exists(trace_path):
            continue
        taps = probe_taps(probe)
        try:
            tr = Trace(trace_path, os.path.join(d, f'{n}.cpufreq'))
        except ValueError as e:
            print(f'  not used: {e}')
            continue
        if len(taps) != 14 or len(tr.taps) != 14 or [k for k, _ in taps] != [k for _, k in tr.taps]:
            print(f'  not used: {trace_path}: {len(taps)} probe taps vs {len(tr.taps)} trace markers')
            continue
        per_cluster, mean_f = tr.js_cpu()
        span = tr.taps[-1][0] - tr.taps[0][0]
        hermes = [v for ts, v in tr.hermes]
        iters.append({
            'run': run, 'build': build, 'iteration': n,
            'jsRunMsPerS': 1000 * sum(per_cluster.values()) / (tr.t1 - tr.t0),
            'clusters': dict(per_cluster), 'meanFreqMHz': mean_f / 1000 if mean_f else None,
            'artPausesPerS': len([p for p in tr.pauses if tr.taps[0][0] <= p[0] <= tr.taps[-1][0]]) / span,
            'artPauseMsPerS': 1000 * sum(p[1] - p[0] for p in tr.pauses if tr.taps[0][0] <= p[0] <= tr.taps[-1][0]) / span,
            'hermesGcsPerS': (max(hermes) - min(hermes)) / (tr.t1 - tr.t0) if hermes else None,
        })
        for i, ((kind, delay), (at, _)) in enumerate(zip(taps, tr.taps)):
            touch = tr.touch_before(at)
            row = {'run': run, 'build': build, 'iteration': n, 'tap': i + 1, 'kind': kind,
                   'inputDelayMs': delay, 'slow': int(delay is not None and delay > SLOW_MS)}
            if touch is None:
                row.update(category='no touch')
            else:
                sh, nested = tr.shares(touch, at)
                hermes_gc = tr.hermes_rose(touch, at)
                owners = collections.Counter(n for s0, e0, n in tr.locks if s0 < at and e0 > touch)
                row.update(waitMs=round(1000 * (at - touch), 1), category=category(sh, hermes_gc),
                           nestedRender=int(nested), hermesGc=int(hermes_gc),
                           lock=lock_owner(owners.most_common(1)[0][0]) if owners else '',
                           **{f'{s}Ms': round(1000 * v, 1) for s, v in sh.items()})
            rows.append(row)
    return rows, iters


def write(results, rows, iters):
    fields = ['run', 'build', 'iteration', 'tap', 'kind', 'inputDelayMs', 'slow', 'waitMs', 'category',
              'nestedRender', 'hermesGc', 'lock'] + [f'{s}Ms' for s in STATES]
    with open(os.path.join(results, 'taps.csv'), 'w', newline='') as f:
        w = csv.DictWriter(f, fields)
        w.writeheader()
        w.writerows(rows)
    out = ['# BM-05 diagnostic trace: taps by category', '',
           'Generated by `benchmarks/scripts/trace/bm05_taps.py` (rules: docs/benchmarking.md §6, "BM-05 diagnostic trace").', '']
    groups = sorted({(r['run'], r['build']) for r in rows})
    for slow, title in ((1, 'Slow taps (input delay > 33.4 ms)'), (0, 'Other taps (the contrast)')):
        out += [f'## {title}', '', '| run | build | taps | ' + ' | '.join(CATEGORIES) + ' | no touch | nested render in 1 |',
                '|---|---|---:|' + '---:|' * (len(CATEGORIES) + 2)]
        for run, build in groups:
            sel = [r for r in rows if r['run'] == run and r['build'] == build and r['slow'] == slow]
            c = collections.Counter(r['category'] for r in sel)
            nested = sum(1 for r in sel if r['category'] == '1' and r.get('nestedRender'))
            out.append(f'| {run} | {build} | {len(sel)} | ' + ' | '.join(str(c[k]) for k in CATEGORIES)
                       + f' | {c["no touch"]} | {nested} |')
        out.append('')
    out += ['## Per iteration: JS thread, ART and Hermes GC', '',
            '| run | build | iter | JS running ms/s | share on fastest cluster | mean freq MHz | ART pauses/s | ART pause ms/s | Hermes GCs/s |',
            '|---|---|---|---:|---:|---:|---:|---:|---:|']
    for it in iters:
        total = sum(it['clusters'].values())
        top = max(it['clusters'], default=None)
        share = it['clusters'].get(top, 0) / total if total else 0
        fmt = lambda v, p=1: '—' if v is None else f'{v:.{p}f}'
        out.append(f"| {it['run']} | {it['build']} | {it['iteration']} | {fmt(it['jsRunMsPerS'])} | {share:.0%} | "
                   f"{fmt(it['meanFreqMHz'], 0)} | {fmt(it['artPausesPerS'], 2)} | {fmt(it['artPauseMsPerS'], 2)} | {fmt(it['hermesGcsPerS'], 2)} |")
    out.append('')
    open(os.path.join(results, 'summary.md'), 'w').write('\n'.join(out))


def check(path):
    tr = Trace(path, os.path.join(os.path.dirname(path), os.path.basename(path).split('.')[0] + '.cpufreq'))
    print(f'trace {tr.t1 - tr.t0:.1f} s; app pid {tr.pid}; JS thread {tr.js} ({tr.names[tr.js]}); UI thread {tr.ui}')
    print(f'priceBatch sections {len(tr.batches)}; renders {collections.Counter(n for _, _, n in tr.renders)}')
    print(f'tap markers {len(tr.taps)} ({"".join(k[0] for _, k in tr.taps)}); touches (deliverInputEvent) {len(tr.touches)}')
    print(f'counters {sorted(tr.counters)}; hermesGCs writes on JS thread {len(tr.hermes)}')
    print(f'JS thread segments {collections.Counter(s[2] for s in tr.segments)}; cores with freq {sorted(tr.freq)}')
    print(f'ART pause sections (ART_PAUSE={ART_PAUSE.pattern}): {len(tr.pauses)}, names {collections.Counter(p[3] for p in tr.pauses).most_common(8)}')
    other = collections.Counter()
    for tid, secs in tr.sections.items():
        if tid != tr.js:
            for a, b, n in secs:
                other[(tr.names.get(tid, tid), re.sub(r'\d+', 'N', n)[:70])] += 1
    print('most frequent other sections in the app (thread, name):')
    for (t, n), c in other.most_common(40):
        print(f'  {c:6d}  {t:16s} {n}')
    print('JS-thread sections:', collections.Counter(re.sub(r'\d+', 'N', n)[:50] for _, _, n in tr.sections[tr.js]).most_common(12))


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--check':
        check(sys.argv[2])
    elif len(sys.argv) == 2:
        rows, iters = classify(sys.argv[1])
        write(sys.argv[1], rows, iters)
        print(f'{len(rows)} taps from {len(iters)} iterations → {sys.argv[1]}/taps.csv, summary.md')
    else:
        raise SystemExit(__doc__)
