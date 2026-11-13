"""A hand-made trace with known shares for bm05_taps.py's states.  python3 test_bm05_taps.py"""
import os
import tempfile

from bm05_taps import Trace, category, lock_owner

H = '   {comm:>16}-{tid:<5} ({pid:>5}) [{cpu:03d}] ...1   {ts:.6f}: {ev}: {msg}'
JS, UI, GC, OK = 510, 500, 520, 530
lines = []


def at(ts, tid, comm, ev, msg, cpu=4):
    lines.append(H.format(comm=comm, tid=tid, pid=500, cpu=cpu, ts=ts, ev=ev, msg=msg))


def mark(ts, msg, tid=JS, comm='mqt_v_js'):
    at(ts, tid, comm, 'tracing_mark_write', msg)


def switch(ts, prev, prev_comm, state, nxt, next_comm):
    at(ts, prev, prev_comm, 'sched_switch',
       f'prev_comm={prev_comm} prev_pid={prev} prev_prio=120 prev_state={state} ==> next_comm={next_comm} next_pid={nxt} next_prio=120')


# Tap 1, wait 100.000 → 100.050: batch 2–22 ms (a 20), render 22–30 (b 8), unmarked 0–2, 30–35, 48–50
# (c 9), asleep 35–45 woken by the GC thread inside its pause (d 10), runnable 45–48 (e 3) → 1.
mark(100.000, 'B|500|deliverInputEvent src=0x1002 id=0x1', UI, 'com.pocketly.js')
mark(100.001, 'E|500', UI, 'com.pocketly.js')
switch(100.000, 9, 'other', 'S', JS, 'mqt_v_js')
mark(100.002, 'B|500|priceBatch')
mark(100.022, 'E|500')
mark(100.022, 'S|500|investRender|1')
mark(100.030, 'F|500|investRender|1')
switch(100.035, JS, 'mqt_v_js', 'S', 0, 'swapper')
mark(100.034, 'B|500|ThreadFlipSuspendAll', GC, 'HeapTaskDaemon')
at(100.045, GC, 'HeapTaskDaemon', 'sched_waking', f'comm=mqt_v_js pid={JS} prio=120 target_cpu=004')
mark(100.0455, 'E|500', GC, 'HeapTaskDaemon')
switch(100.048, 0, 'swapper', 'R', JS, 'mqt_v_js')
mark(100.050, 'B|500|tap:open')
mark(100.05001, 'E|500')
mark(100.05002, 'C|500|hermesGCs|7')
# Tap 2, wait 101.000 → 101.040: running 0–5 (c 5), asleep 5–35 inside a lock section 5–25 (l 20)
# and a FullSuspendCheck 25–35 (d 10), runnable 35–40 (e 5) → 4L; owner OkHttp.
mark(101.000, 'B|500|deliverInputEvent src=0x1002 id=0x2', UI, 'com.pocketly.js')
mark(101.001, 'E|500', UI, 'com.pocketly.js')
switch(101.000, 9, 'other', 'S', JS, 'mqt_v_js')
mark(101.005, 'B|500|monitor contention with owner OkHttp http://localhost:8765/... (530) at void a.b()')
switch(101.005, JS, 'mqt_v_js', 'S', 0, 'swapper')
mark(101.025, 'E|500')
mark(101.025, 'B|500|FullSuspendCheck')
mark(101.035, 'E|500')
at(101.035, OK, 'OkHttp', 'sched_waking', f'comm=mqt_v_js pid={JS} prio=120 target_cpu=004')
switch(101.040, 0, 'swapper', 'R', JS, 'mqt_v_js')
mark(101.040, 'B|500|tap:back')
mark(101.04001, 'E|500')
switch(101.060, JS, 'mqt_v_js', 'S', 0, 'swapper')

lines.sort(key=lambda l: float(l.split(': ')[0].split()[-1]))
with tempfile.NamedTemporaryFile('w', suffix='.txt', delete=False) as f:
    f.write('# tracer: nop\n' + '\n'.join(lines) + '\n')
try:
    tr = Trace(f.name)
    got = []
    for ts, kind in tr.taps:
        touch = tr.touch_before(ts)
        sh, nested = tr.shares(touch, ts)
        got.append(({k: round(v * 1000, 1) for k, v in sh.items() if v}, nested, category(sh, tr.hermes_rose(touch, ts))))
    assert got[0] == ({'a': 20.0, 'b': 8.0, 'c': 9.0, 'd': 10.0, 'e': 3.0}, False, '1'), got[0]
    assert got[1] == ({'c': 5.0, 'd': 10.0, 'l': 20.0, 'e': 5.0}, False, '4L'), got[1]
    assert lock_owner(tr.locks[0][2]) == 'OkHttp http://localhost:8765/...', lock_owner(tr.locks[0][2])
    print('ok', got)
finally:
    os.unlink(f.name)
