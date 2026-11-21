/**
 * Turns raw results into summary.csv + summary.md (benchmarking.md §4.3, §7).
 * Raw files are never edited; this script is the only producer of summaries.
 *
 *   npx tsx benchmarks/scripts/collect.ts <results-dir>
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Build = 'jsCore' | 'kmpCore';
const BUILDS: Build[] = ['jsCore', 'kmpCore'];

interface Stats {
  n: number;
  median: number;
  p90: number;
  p25: number;
  p75: number;
  iqr: number;
  mean: number;
  cv: number;
  min: number;
  max: number;
}

/** Linear-interpolated percentile (R type 7). */
function percentile(sorted: number[], p: number): number {
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function stats(values: number[]): Stats {
  const s = [...values].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const sd = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / (s.length - 1));
  const p25 = percentile(s, 0.25);
  const p75 = percentile(s, 0.75);
  return {
    n: s.length,
    median: percentile(s, 0.5),
    p90: percentile(s, 0.9),
    p25,
    p75,
    iqr: p75 - p25,
    mean,
    cv: sd / mean,
    min: s[0],
    max: s[s.length - 1],
  };
}

/** Two-sided Mann-Whitney U, normal approximation with tie correction. Returns p-value. */
function mannWhitney(a: number[], b: number[]): number {
  const all = [...a.map((v) => ({ v, g: 0 })), ...b.map((v) => ({ v, g: 1 }))].sort((x, y) => x.v - y.v);
  const ranks = new Array<number>(all.length);
  let tieTerm = 0;
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j + 1 < all.length && all[j + 1].v === all[i].v) j++;
    const t = j - i + 1;
    tieTerm += t ** 3 - t;
    for (let k = i; k <= j; k++) ranks[k] = (i + j) / 2 + 1;
    i = j + 1;
  }
  const n1 = a.length;
  const n2 = b.length;
  const r1 = all.reduce((sum, x, i) => (x.g === 0 ? sum + ranks[i] : sum), 0);
  const u = r1 - (n1 * (n1 + 1)) / 2;
  const mu = (n1 * n2) / 2;
  const n = n1 + n2;
  const sigma = Math.sqrt(((n1 * n2) / 12) * (n + 1 - tieTerm / (n * (n - 1))));
  const z = (Math.abs(u - mu) - 0.5) / sigma;
  return Math.min(1, 2 * (1 - normalCdf(z)));
}

/**
 * Hodges–Lehmann shift (median of all pairwise b − a differences) with its distribution-free
 * 95% CI (Moses, normal approximation). It is the estimate that matches the Mann-Whitney test:
 * the CI excludes 0 exactly when that test is significant at 5% (up to the approximation).
 */
function hodgesLehmann(a: number[], b: number[]): { shift: number; low: number; high: number } {
  const diffs: number[] = [];
  for (const x of a) for (const y of b) diffs.push(y - x);
  diffs.sort((p, q) => p - q);
  const n = diffs.length;
  const k = Math.max(0, Math.floor(n / 2 - 1.96 * Math.sqrt((a.length * b.length * (a.length + b.length + 1)) / 12)));
  return { shift: percentile(diffs, 0.5), low: diffs[k], high: diffs[n - 1 - k] };
}

function normalCdf(z: number): number {
  // Abramowitz–Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const erf =
    1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

interface Row {
  scenario: string;
  metric: string;
  build: Build;
  unit: string;
  stats: Stats;
}

interface Comparison {
  scenario: string;
  metric: string;
  unit: string;
  diffPct: number;
  shift: number;
  low: number;
  high: number;
  p: number;
  meaningful: boolean;
}
const comparisons: Comparison[] = [];

type StartupValues = Record<string, Record<Build, number[]>>;

function collectStartup(dir: string, scenario: string, rows: Row[], verdicts: string[]): StartupValues | undefined {
  const raw = join(dir, scenario.toLowerCase());
  if (!existsSync(join(raw, 'meta.json'))) return undefined;
  const meta = JSON.parse(readFileSync(join(raw, 'meta.json'), 'utf8'));
  const values: Record<string, Record<Build, number[]>> = {};

  for (const file of readdirSync(raw).filter((f) => /^\d+-(jsCore|kmpCore)\.json$/.test(f)).sort()) {
    const [roundStr, buildWithExt] = file.split('-');
    const build = buildWithExt.replace('.json', '') as Build;
    if (Number(roundStr) <= meta.warmup) continue; // §4.3: warm-up runs discarded
    const data = JSON.parse(readFileSync(join(raw, file), 'utf8'));
    // Platform-log runner: one run per file. Macrobenchmark output: metrics.<name>.runs.
    const runs: Record<string, number[]> = data.benchmarks
      ? Object.fromEntries(Object.entries<{ runs: number[] }>(data.benchmarks[0].metrics).map(([k, m]) => [k, m.runs]))
      : { timeToInitialDisplayMs: [data.timeToInitialDisplayMs], timeToFullDisplayMs: [data.timeToFullDisplayMs] };
    for (const [metric, list] of Object.entries(runs)) {
      values[metric] ??= { jsCore: [], kmpCore: [] };
      values[metric][build].push(...list);
    }
  }

  for (const [metric, byBuild] of Object.entries(values)) compare(scenario, metric, 'ms', byBuild, rows, verdicts);
  return values;
}

/** Seeded PRNG (mulberry32), so a summary's bootstrap CIs are the same on every run. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const medianOf = (v: number[]) => percentile([...v].sort((a, b) => a - b), 0.5);

/** BM-09 / H7 decision rule (benchmarking.md §6, BM-09 note): one frame at the app's 60 Hz. */
const H7_MIN_MS = 1000 / 60; // = FRAME_MS (defined further down)
const H7_PRIMARY = 'timeToFullDisplayMs';
const BOOTSTRAP_RESAMPLES = 10_000;
const BOOTSTRAP_SEED = 9;

/**
 * BM-09 vs BM-01 in the same session (same APKs; only the compilation differs). Per build: the
 * profile's gain = BM-01 median − BM-09 median, with the Hodges–Lehmann shift, its CI and the §4.3
 * rule. Then H7's statistic: Δgain = kmpCore's gain − jsCore's gain (ms), with a percentile
 * bootstrap 95% CI (each of the four groups resampled on its own).
 */
function collectProfileEffect(bm01: StartupValues, bm09: StartupValues, verdicts: string[], extra: string[]) {
  const f = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
  extra.push(
    '',
    '### BM-09: baseline profile vs none (same session, same APKs)',
    '',
    'Gain = BM-01 median − BM-09 median (positive = faster with the profile). Shift = Hodges–Lehmann (BM-09 − BM-01) with its 95% CI.',
    '',
    '| Metric | Build | BM-01 median | BM-09 median | Gain | Gain % | Shift | 95% CI | p | Meaningful (§4.3)? |',
    '|---|---|---:|---:|---:|---:|---:|---|---:|---|',
  );
  const deltas: string[] = [];
  const rand = mulberry32(BOOTSTRAP_SEED);
  const resampleMedian = (v: number[]) => medianOf(Array.from(v, () => v[Math.floor(rand() * v.length)]));
  for (const metric of Object.keys(bm01).filter((m) => bm09[m])) {
    const gain = {} as Record<Build, number>;
    for (const build of BUILDS) {
      const before = bm01[metric][build];
      const after = bm09[metric][build];
      const a = stats(before);
      const b = stats(after);
      gain[build] = a.median - b.median;
      const hl = hodgesLehmann(before, after);
      const overlap = a.p25 <= b.p75 && b.p25 <= a.p75;
      const meaningful = Math.abs(gain[build] / a.median) > 0.05 && !overlap;
      extra.push(
        `| ${metric} | ${build} | ${a.median.toFixed(1)} ms | ${b.median.toFixed(1)} ms | ${f(gain[build])} ms | ${f((gain[build] / a.median) * 100)}% | ` +
          `${f(hl.shift)} ms | ${f(hl.low)} to ${f(hl.high)} ms | ${mannWhitney(before, after).toFixed(3)} | ${meaningful ? 'yes' : 'no'} |`,
      );
      verdicts.push(
        `BM-09 ${metric} ${build}: profile gain ${f(gain[build])} ms (${f((gain[build] / a.median) * 100)}%), ` +
          `${meaningful ? 'meaningful' : 'not meaningful'} (>5% and non-overlapping IQRs)`,
      );
    }
    const delta = gain.kmpCore - gain.jsCore;
    const boot: number[] = [];
    for (let i = 0; i < BOOTSTRAP_RESAMPLES; i++) {
      const g = (build: Build) => resampleMedian(bm01[metric][build]) - resampleMedian(bm09[metric][build]);
      boot.push(g('kmpCore') - g('jsCore'));
    }
    boot.sort((a, b) => a - b);
    const low = percentile(boot, 0.025);
    const high = percentile(boot, 0.975);
    const outcome =
      delta >= H7_MIN_MS && low > 0
        ? 'kmpCore gains more'
        : delta <= -H7_MIN_MS && high < 0
          ? 'jsCore gains more'
          : low > -H7_MIN_MS && high < H7_MIN_MS
            ? 'same (CI within ± one frame)'
            : 'inconclusive';
    verdicts.push(
      `BM-09 ${metric} Δgain (kmpCore − jsCore): ${f(delta)} ms, bootstrap 95% CI ${f(low)} to ${f(high)} ms → ` +
        `${outcome}${metric === H7_PRIMARY ? ' (H7 primary metric)' : ' (secondary, not in the H7 rule)'}`,
    );
    deltas.push('', `**Δgain ${metric}** (kmpCore − jsCore): ${f(delta)} ms, bootstrap 95% CI ${f(low)} to ${f(high)} ms (${BOOTSTRAP_RESAMPLES.toLocaleString('en')} resamples, seed ${BOOTSTRAP_SEED}) → **${outcome}**.`);
  }
  extra.push(...deltas);
}

/** H6 decision rule (benchmarking.md §6, "Final pass"): cold start differs by less than 10%. */
const H6_BOUND = 0.1;
const H6_SEED = 6;

/**
 * H6 on the shipped app: per compilation (BM-01 = verify, BM-09 = speed-profile) and metric,
 * ρ = kmpCore median / jsCore median − 1, with a percentile bootstrap 95% CI (each build resampled
 * on its own). A cell is "within 10%" if the whole CI lies inside ±10%, "outside 10%" if it lies
 * wholly beyond +10% or −10%, else "inconclusive". The session is "within" if every cell is,
 * "outside" if any cell is, else "inconclusive".
 */
function collectH6(target: string, byCompilation: [string, StartupValues | undefined][], verdicts: string[], extra: string[]) {
  const present = byCompilation.filter((e): e is [string, StartupValues] => e[1] !== undefined);
  if (!present.length) return;
  const pct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
  extra.push(
    '',
    `### H6, ${target}: kmpCore vs jsCore cold start, within 10%? (final pass rule)`,
    '',
    `ρ = kmpCore median / jsCore median − 1; percentile bootstrap 95% CI (${BOOTSTRAP_RESAMPLES.toLocaleString('en')} resamples, seed ${H6_SEED}, each build resampled on its own).`,
    '',
    '| Scenario (compilation) | Metric | jsCore median | kmpCore median | ρ | 95% CI | Cell |',
    '|---|---|---:|---:|---:|---|---|',
  );
  const rand = mulberry32(H6_SEED);
  const resampleMedian = (v: number[]) => medianOf(Array.from(v, () => v[Math.floor(rand() * v.length)]));
  const cells: string[] = [];
  for (const [label, values] of present) {
    for (const metric of ['timeToFullDisplayMs', 'timeToInitialDisplayMs'].filter((m) => values[m])) {
      const js = values[metric].jsCore;
      const kmp = values[metric].kmpCore;
      const rho = medianOf(kmp) / medianOf(js) - 1;
      const boot: number[] = [];
      for (let i = 0; i < BOOTSTRAP_RESAMPLES; i++) boot.push(resampleMedian(kmp) / resampleMedian(js) - 1);
      boot.sort((a, b) => a - b);
      const low = percentile(boot, 0.025);
      const high = percentile(boot, 0.975);
      const cell =
        low > -H6_BOUND && high < H6_BOUND ? 'within 10%' : low >= H6_BOUND || high <= -H6_BOUND ? 'outside 10%' : 'inconclusive';
      cells.push(cell);
      extra.push(`| ${label} | ${metric} | ${medianOf(js).toFixed(1)} ms | ${medianOf(kmp).toFixed(1)} ms | ${pct(rho)} | ${pct(low)} to ${pct(high)} | ${cell} |`);
      verdicts.push(`H6 ${target}, ${label} ${metric}: kmpCore/jsCore ${pct(rho)}, bootstrap 95% CI ${pct(low)} to ${pct(high)} → ${cell}`);
    }
  }
  const session = cells.every((c) => c === 'within 10%')
    ? 'within'
    : cells.some((c) => c === 'outside 10%')
      ? 'outside'
      : 'inconclusive';
  const complete = cells.length === 4 ? '' : ` (only ${cells.length} of 4 cells: not a final-pass session)`;
  extra.push('', `**H6 session outcome, ${target}: ${session}**${complete}.`);
  verdicts.push(`H6 session outcome, ${target}: ${session}${complete}`);
}

/** §4.3: rates under 5% are judged in points; this many make a difference. */
const RATE_MIN_POINTS = 1;
/** §4.3: one frame at the 60 Hz the app renders at on the V2538 (BM-02 note). */
const FRAME_MS = 1000 / 60;
/** §4.3: BM-07 steps, BM-05 taps and lag shorter than this (~3 frames) are frame-quantized. */
const FRAME_QUANTIZED_MS = 50;
const FRAME_QUANTIZED = /^(step|tap|lag)/;

/** Stats per build, kmpCore − jsCore shift, and the §4.3 verdict (>5% and non-overlapping IQRs, or a special case). */
function compare(scenario: string, metric: string, unit: string, byBuild: Record<Build, number[]>, rows: Row[], verdicts: string[]) {
  const s = { jsCore: stats(byBuild.jsCore), kmpCore: stats(byBuild.kmpCore) };
  for (const build of BUILDS) rows.push({ scenario, metric, build, unit, stats: s[build] });

  const diff = (s.kmpCore.median - s.jsCore.median) / s.jsCore.median;
  const overlap = s.kmpCore.p25 <= s.jsCore.p75 && s.jsCore.p25 <= s.kmpCore.p75;
  const p = mannWhitney(byBuild.jsCore, byBuild.kmpCore);
  const hl = hodgesLehmann(byBuild.jsCore, byBuild.kmpCore);
  // §4.3 special cases (both written down before the sessions that use them):
  // - rates under 5% (janky frames, a thread's CPU): judged in percentage points, not relative
  //   change or CV; meaningful at ≥ RATE_MIN_POINTS with non-overlapping IQRs.
  // - BM-07 steps under FRAME_QUANTIZED_MS (~3 frames at 60 Hz): frame-quantized, so no CV rule;
  //   meaningful at ≥ one frame with non-overlapping IQRs.
  // - other timings: the CV rule applies only above a 2 ms median (timer precision).
  const rate = unit === '%' && BUILDS.every((b) => s[b].median < 5);
  // BM-05 stream effects (…VsIdle: a run's value minus the build's idle median) are differences of
  // timings, often near 0: always the frame rule, never the CV rule (benchmarking.md §6).
  // endLateMs (how long after the stream's 20 s a run ended) is a lateness near 0: the same rule.
  const effect = unit === 'ms' && (metric.endsWith(VS_IDLE) || metric === 'endLateMs');
  const frames = effect || (unit === 'ms' && FRAME_QUANTIZED.test(metric) && BUILDS.every((b) => s[b].median < FRAME_QUANTIZED_MS));
  const noisy = BUILDS.filter((b) => s[b].cv > 0.1 && !rate && !frames && (unit !== 'ms' || s[b].median > 2));
  const delta = s.kmpCore.median - s.jsCore.median;
  const meaningful = rate
    ? Math.abs(delta) >= RATE_MIN_POINTS && !overlap
    : frames
      ? Math.abs(hl.shift) >= FRAME_MS && !overlap
      : Math.abs(diff) > 0.05 && !overlap;
  const rule = rate
    ? `rate < 5%: ≥ ${RATE_MIN_POINTS} point and non-overlapping IQRs`
    : frames
      ? effect
        ? `${metric === 'endLateMs' ? 'lateness' : 'stream effect vs idle'}: ≥ one frame (${FRAME_MS.toFixed(1)} ms) and non-overlapping IQRs`
        : `${metric.match(FRAME_QUANTIZED)![1]} < ${FRAME_QUANTIZED_MS} ms: ≥ one frame (${FRAME_MS.toFixed(1)} ms) and non-overlapping IQRs`
      : '>5% and non-overlapping IQRs';
  const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
  comparisons.push({ scenario, metric, unit, diffPct: diff * 100, shift: hl.shift, low: hl.low, high: hl.high, p, meaningful });
  verdicts.push(
    `${scenario} ${metric}: kmpCore vs jsCore median ${diff >= 0 ? '+' : ''}${(diff * 100).toFixed(1)}%, ` +
      `shift ${signed(hl.shift)} ${unit} (95% CI ${signed(hl.low)} to ${signed(hl.high)} ${unit}), ` +
      `IQRs ${overlap ? 'overlap' : "don't overlap"}, Mann-Whitney p=${p.toFixed(3)} → ` +
      `${meaningful ? 'MEANINGFUL difference' : 'no meaningful difference'} (rule: ${rule})` +
      (noisy.length ? ` · ⚠ CV > 10% for ${noisy.join(', ')}: rerun per §4.3` : ''),
  );
}

/**
 * Flashlight runs (BM-02; later BM-05, BM-07): <scenario>/<block>-<build>.json, one value per
 * successful iteration. Each measure is a ~500 ms sample: fps (UI frames), cpu.perName (% per
 * thread, 100% = one core), ram (MB). mqt_v_js is React Native's JS thread.
 */
const FLASHLIGHT_METRICS: {
  metric: string;
  unit: string;
  of: (m: FlashlightMeasure[], time: number) => number;
  /** Only these scenarios (default: all). */
  only?: RegExp;
}[] = [
  // BM-07 only: the measured command's duration, from the Send tap to the result.
  { metric: 'flowMs', unit: 'ms', of: (_m, time) => time, only: /^BM-07$/ },
  { metric: 'fps', unit: 'fps', of: (m) => mean(m.map((x) => x.fps)) },
  { metric: 'cpuTotal', unit: '%', of: (m) => mean(m.map((x) => sum(Object.values(x.cpu.perName)))) },
  { metric: 'cpuJsThread', unit: '%', of: (m) => mean(m.map((x) => x.cpu.perName.mqt_v_js ?? 0)) },
  { metric: 'cpuUiThread', unit: '%', of: (m) => mean(m.map((x) => x.cpu.perName['UI Thread'] ?? 0)) },
  { metric: 'cpuRenderThread', unit: '%', of: (m) => mean(m.map((x) => x.cpu.perName.RenderThread ?? 0)) },
  { metric: 'ramMax', unit: 'MB', of: (m) => Math.max(...m.map((x) => x.ram)) },
  // BM-05 only (ADR-0020): where the stream's work went besides the JS thread (work moved, not
  // removed). Flashlight keeps 15 characters of a thread name. kmpCore parses on Dispatchers.Default
  // ("DefaultDispatch…") and its window deadlines (select's onTimeout) run on kotlinx's
  // "DefaultExecutor". Both builds' sockets are OkHttp (RN's WebSocket in jsCore, the core's in
  // kmpCore), whose reader thread is named "OkHttp <url>" and kept as the URL's tail
  // ("alhost:8765/..."), so it is matched by the port, not by "OkHttp" (2026-11-12_mid-02 NOTES).
  { metric: 'cpuDefaultDispatcher', unit: '%', of: (m) => mean(m.map((x) => threads(x, /^DefaultDispatch/))), only: /^BM-05/ },
  { metric: 'cpuDefaultExecutor', unit: '%', of: (m) => mean(m.map((x) => threads(x, /^DefaultExecutor/))), only: /^BM-05/ },
  { metric: 'cpuSocket', unit: '%', of: (m) => mean(m.map((x) => threads(x, /^OkHttp|:\d{2,5}\//))), only: /^BM-05/ },
];
const threads = (x: FlashlightMeasure, name: RegExp) =>
  sum(Object.entries(x.cpu.perName).filter(([n]) => name.test(n)).map(([, v]) => v));
type FlashlightMeasure = { fps: number; ram: number; cpu: { perName: Record<string, number> } };
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const mean = (v: number[]) => sum(v) / v.length;

function collectFlashlight(dir: string, scenario: string, rows: Row[], verdicts: string[]) {
  const raw = join(dir, scenario.toLowerCase());
  if (!existsSync(join(raw, 'meta.json'))) return;
  const values: Record<string, Record<Build, number[]>> = {};
  let failed = 0;
  for (const file of readdirSync(raw).filter((f) => /^\d+-(jsCore|kmpCore)\.json$/.test(f)).sort()) {
    const build = file.split('-')[1].replace('.json', '') as Build;
    const data = JSON.parse(readFileSync(join(raw, file), 'utf8'));
    for (const it of data.iterations as { status: string; time: number; measures: FlashlightMeasure[] }[]) {
      if (it.status !== 'SUCCESS' || it.measures.length === 0) {
        failed++;
        continue;
      }
      for (const { metric, of, only } of FLASHLIGHT_METRICS) {
        if (only && !only.test(scenario)) continue;
        values[metric] ??= { jsCore: [], kmpCore: [] };
        values[metric][build].push(of(it.measures, it.time));
      }
    }
  }
  for (const { metric, unit } of FLASHLIGHT_METRICS) {
    if (values[metric]) compare(scenario, metric, unit, values[metric], rows, verdicts);
  }
  if (failed) verdicts.push(`${scenario}: ${failed} iteration(s) not SUCCESS, excluded`);
  collectGfxinfo(raw, scenario, rows, verdicts);
  collectTemperatures(raw, scenario, verdicts);
  if (scenario === 'BM-07') collectFlowMarks(raw, scenario, rows, verdicts);
  if (scenario.startsWith('BM-05')) collectStreamProbe(raw, scenario, rows, verdicts);
}

/** BM-05 runs (ADR-0020 §6), in session order: the idle control, replay (the H2 rows), staged, idle again (drift). */
const BM05_SCENARIOS = [
  'BM-05-idle',
  ...['replay', 'staged'].flatMap((feed) => [20, 100, 400].map((rate) => `BM-05-${feed}-${rate}`)),
  'BM-05-idle-end',
];
const BM05_DURATION_MS = 20_000;
const VS_IDLE = 'VsIdle';
/** The per-build values of BM-05-idle, kept for the other runs' stream effects. */
let bm05Idle: Record<string, Record<Build, number[]>> | undefined;

/**
 * BM-05 probe (bm-05-stream.sh verify → <scenario>/probe/<block>-<build>/<n>.txt: one line
 * `key=value;…` from the Invest tab's bench panel, apps/mobile/src/bench/streamBench.tsx; replay
 * runs also save the server's `<n>.server.json`). Per iteration: batch cadence and JS-thread lag
 * (p95, max) and when the run ended after the stream's 20 s. Taps are pooled over the
 * iterations, 7 of each kind per run (~70 per build): `tapOpen` (row → detail) and `tapBack`
 * (Back → tab), each as input delay (processingStart − startTime) and duration (native touch →
 * mount of the commit with the handler's update), from Event Timing. The app marks each tap in its
 * handler and pairs it with its entry; a mark without one is counted as missing, not dropped.
 *
 * Stream effect (benchmarking.md §6): for each run but idle, every tap value and every lagP95 minus
 * that build's idle median in the same session (`…VsIdle`), compared between builds by the frame
 * rule. An iteration that dropped its connection or timed out is excluded and counted.
 */
const STREAM_PER_RUN = ['gapP95', 'gapMax', 'lagP95', 'lagMax'];
const STREAM_TAP_METRICS = ['tapOpenInputDelay', 'tapOpenDuration', 'tapBackInputDelay', 'tapBackDuration'];
const STREAM_EFFECT_METRICS = [...STREAM_TAP_METRICS, 'lagP95'];

function collectStreamProbe(raw: string, scenario: string, rows: Row[], verdicts: string[]) {
  const dir = join(raw, 'probe');
  if (!existsSync(dir)) return;
  const values: Record<string, Record<Build, number[]>> = {};
  const push = (metric: string, build: Build, v: number) => {
    values[metric] ??= { jsCore: [], kmpCore: [] };
    values[metric][build].push(v);
  };
  const totals = new Set<string>();
  const excluded: string[] = [];
  const missing: Record<Build, { open: number; back: number; marks: number }> = {
    jsCore: { open: 0, back: 0, marks: 0 },
    kmpCore: { open: 0, back: 0, marks: 0 },
  };
  let serverLateMax = 0;
  for (const run of readdirSync(dir).filter((d) => /^\d+-(jsCore|kmpCore)$/.test(d)).sort()) {
    const build = run.split('-')[1] as Build;
    for (const file of readdirSync(join(dir, run)).filter((f) => /^\d+\.txt$/.test(f)).sort()) {
      const fields = new Map(
        readFileSync(join(dir, run, file), 'utf8')
          .trim()
          .split(';')
          .map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)] as const),
      );
      const num = (k: string) => Number(fields.get(k));
      const why = num('drops') > 0 ? 'dropped its connection' : num('timeout') > 0 ? 'timed out' : '';
      if (why) {
        excluded.push(`${run}/${file} ${why}`);
        continue;
      }
      totals.add(`expected=${fields.get('expected')} parsed=${fields.get('parsed')} rejected=${fields.get('rejected')}`);
      for (const key of STREAM_PER_RUN) push(key, build, num(key));
      if (!scenario.startsWith('BM-05-idle')) push('endLateMs', build, num('endAt') - BM05_DURATION_MS); // idle ends on a timer
      for (const tap of (fields.get('taps') ?? '').split(',').filter(Boolean)) {
        const [kind, inputDelay, duration] = tap.split(':') as ['open' | 'back', string, string];
        missing[build].marks++;
        if (inputDelay === '-') {
          missing[build][kind]++;
          continue;
        }
        const name = kind === 'open' ? 'tapOpen' : 'tapBack';
        push(`${name}InputDelay`, build, Number(inputDelay));
        push(`${name}Duration`, build, Number(duration));
      }
      const server = join(dir, run, file.replace('.txt', '.server.json'));
      if (existsSync(server)) {
        for (const c of JSON.parse(readFileSync(server, 'utf8')).connections as { lateMax: number }[]) {
          serverLateMax = Math.max(serverLateMax, c.lateMax);
        }
      }
    }
  }
  for (const metric of [...STREAM_PER_RUN, 'endLateMs', ...STREAM_TAP_METRICS]) {
    if (values[metric]) compare(scenario, metric, 'ms', values[metric], rows, verdicts);
  }
  if (scenario === 'BM-05-idle') {
    bm05Idle = values;
  } else if (scenario === 'BM-05-idle-end' && bm05Idle) {
    // Thermal drift (benchmarking.md §6): the effects subtract the first, coolest idle. Stable if
    // every metric's end median is within one frame of its start median, per build.
    const drifts: string[] = [];
    for (const metric of STREAM_EFFECT_METRICS) {
      for (const b of BUILDS) {
        const start = bm05Idle[metric]?.[b] ?? [];
        const end = values[metric]?.[b] ?? [];
        if (start.length === 0 || end.length === 0) continue;
        const d = stats(end).median - stats(start).median;
        if (Math.abs(d) >= FRAME_MS) drifts.push(`${b} ${metric} ${d >= 0 ? '+' : ''}${d.toFixed(1)} ms`);
      }
    }
    verdicts.push(
      drifts.length === 0
        ? `BM-05 idle baseline stable: every tap and lag median at the session's end within one frame (${FRAME_MS.toFixed(1)} ms) of its start, both builds`
        : `BM-05 ⚠ idle baseline drifted (end − start, ≥ one frame): ${drifts.join('; ')}. Report it next to the idle → 4,000 line; the effects still use the first idle`,
    );
  } else if (bm05Idle) {
    for (const metric of STREAM_EFFECT_METRICS) {
      const idle = bm05Idle[metric];
      if (!values[metric] || !idle || BUILDS.some((b) => idle[b].length === 0)) continue;
      const vsIdle = Object.fromEntries(
        BUILDS.map((b) => [b, values[metric][b].map((v) => v - stats(idle[b]).median)]),
      ) as Record<Build, number[]>;
      compare(scenario, metric + VS_IDLE, 'ms', vsIdle, rows, verdicts);
    }
  } else {
    verdicts.push(`${scenario}: ⚠ no BM-05-idle in this session, so no stream effect`);
  }
  verdicts.push(
    totals.size === 1
      ? `${scenario}: every kept iteration of both builds took in the whole feed (${[...totals][0]})`
      : `${scenario}: ⚠ iterations disagree on what they took in: ${[...totals].join(' | ')}`,
  );
  for (const b of BUILDS) {
    const m = missing[b];
    if (m.open + m.back > 0) {
      verdicts.push(`${scenario}: ${b} ${m.open + m.back} of ${m.marks} taps had no Event Timing entry (open ${m.open}, back ${m.back}): counted, not in the tap numbers`);
    }
  }
  if (scenario.includes('replay')) verdicts.push(`${scenario}: replay server sent at most ${serverLateMax.toFixed(1)} ms late`);
  if (scenario.endsWith('-400')) verdicts.push(`${scenario}: stress test (4,000 messages/s), not part of the H2 verdict`);
  if (excluded.length) verdicts.push(`${scenario}: ${excluded.length} iteration(s) excluded: ${excluded.join('; ')}`);
}

/**
 * BM-07 step marks (bm-07-flow.sh verify → <scenario>/marks/<block>-<build>/<n>.txt, lines
 * `flow-mark <name> <ms>` from performance.now(), read off the result screen). Each step is the app's own latency from the
 * input to the next screen with its data: the driver's pacing and think time are left out.
 * `appTotal` adds the steps up; Flashlight's per-iteration `time` (flowMs) includes them.
 */
const FLOW_STEPS: { metric: string; from: string; to: string }[] = [
  { metric: 'stepRecipients', from: 'send-tap', to: 'recipients-shown' },
  { metric: 'stepAmount', from: 'contact-tap', to: 'amount-shown' },
  { metric: 'stepReview', from: 'review-tap', to: 'review-shown' },
  { metric: 'stepPin', from: 'confirm-tap', to: 'pin-shown' },
  { metric: 'stepConfirm', from: 'pin-complete', to: 'result-shown-SUCCESS' },
];

function collectFlowMarks(raw: string, scenario: string, rows: Row[], verdicts: string[]) {
  const dir = join(raw, 'marks');
  if (!existsSync(dir)) return;
  const values: Record<string, Record<Build, number[]>> = {};
  let incomplete = 0;
  for (const run of readdirSync(dir).filter((d) => /^\d+-(jsCore|kmpCore)$/.test(d)).sort()) {
    const build = run.split('-')[1] as Build;
    for (const file of readdirSync(join(dir, run)).filter((f) => /^\d+\.txt$/.test(f)).sort()) {
      const marks = new Map<string, number>();
      for (const line of readFileSync(join(dir, run, file), 'utf8').split('\n')) {
        const m = /^flow-mark (\S+) ([\d.]+)/.exec(line.trim());
        if (m && !marks.has(m[1])) marks.set(m[1], Number(m[2]));
      }
      const steps = FLOW_STEPS.map(({ from, to }) => (marks.get(to) ?? NaN) - (marks.get(from) ?? NaN));
      if (steps.some((v) => !Number.isFinite(v))) {
        incomplete++;
        continue;
      }
      FLOW_STEPS.forEach(({ metric }, i) => {
        values[metric] ??= { jsCore: [], kmpCore: [] };
        values[metric][build].push(steps[i]);
      });
      values.appTotal ??= { jsCore: [], kmpCore: [] };
      values.appTotal[build].push(sum(steps));
    }
  }
  for (const metric of [...FLOW_STEPS.map((s) => s.metric), 'appTotal']) {
    if (values[metric]) compare(scenario, metric, 'ms', values[metric], rows, verdicts);
  }
  if (incomplete) verdicts.push(`${scenario}: ${incomplete} iteration(s) with missing step marks, excluded`);
}

/**
 * In-app harness (BM-03, BM-04, BM-04b, BM-06, BM-10, BM-11): <scenario>/<round>-<build>.json, each holding the
 * measured runs of one cold start. Adds the bridge overhead per run: end-to-end − compute −
 * storage (BM-03/04), batch end-to-end − batch compute (BM-06). Checks that both builds
 * saw the same input and produced the same output (checksums).
 */
type HarnessResult = {
  build: string;
  runs: Record<string, number>[];
  input: { checksum: string };
  output: { checksum: string };
};

/** BM-10: 600,000 (the PIN's iterations) / 60,000 (BM-10's). */
const BM10_SCALE = 10;

function collectHarness(dir: string, scenario: string, rows: Row[], verdicts: string[]) {
  const raw = join(dir, scenario.toLowerCase());
  if (!existsSync(join(raw, 'meta.json'))) return;
  const values: Record<string, Record<Build, number[]>> = {};
  const sums: Record<Build, Set<string>> = { jsCore: new Set(), kmpCore: new Set() };
  for (const file of readdirSync(raw).filter((f) => /^\d+-(jsCore|kmpCore)\.json$/.test(f)).sort()) {
    const build = file.split('-')[1].replace('.json', '') as Build;
    const result = JSON.parse(readFileSync(join(raw, file), 'utf8')) as HarnessResult;
    sums[build].add(`${result.input.checksum} → ${result.output.checksum}`);
    for (const run of result.runs) {
      const derived: Record<string, number> = { ...run };
      if ('endToEndMs' in run) derived.overheadMs = run.endToEndMs - run.computeMs - run.storageMs;
      if ('batchEndToEndMs' in run) derived.batchOverheadMs = run.batchEndToEndMs - run.batchComputeMs;
      // BM-10 runs at a tenth of the PIN's iterations; PBKDF2 is linear in them (benchmarking.md).
      if (scenario === 'BM-10' && 'hashMs' in run) derived.hashMsAt600k = run.hashMs * BM10_SCALE;
      for (const [metric, v] of Object.entries(derived)) {
        values[metric] ??= { jsCore: [], kmpCore: [] };
        values[metric][build].push(v);
      }
    }
  }
  for (const [metric, byBuild] of Object.entries(values)) {
    if (byBuild.jsCore.length > 1 && byBuild.kmpCore.length > 1) compare(scenario, metric, 'ms', byBuild, rows, verdicts);
  }
  const same = sums.jsCore.size === 1 && sums.kmpCore.size === 1 && [...sums.jsCore][0] === [...sums.kmpCore][0];
  verdicts.push(
    `${scenario} inputs and outputs ${same ? 'identical in both builds' : 'DIFFER between builds'}: ` +
      `jsCore ${[...sums.jsCore].join(', ')} · kmpCore ${[...sums.kmpCore].join(', ')}`,
  );
  collectRetries(raw, scenario, verdicts);
}

/** <dir>/retries.csv (bm-harness.sh): cold starts relaunched because none of their log lines arrived. */
function collectRetries(dir: string, label: string, verdicts: string[]) {
  const file = join(dir, 'retries.csv');
  if (!existsSync(file)) return;
  const rows = readFileSync(file, 'utf8').trim().split('\n').slice(1).filter(Boolean);
  verdicts.push(
    `${label}: ${rows.length} cold start(s) relaunched (excluded, §4.3)` +
      (rows.length ? `: ${rows.map((r) => r.split(',').slice(0, 2).join(' ')).join('; ')}` : ''),
  );
}

/**
 * Memory rounds (bm-harness.sh MEMORY=1): <scenario>/memory/<round>-<build>{-rss.txt,
 * -logcat.txt, -status.txt, -meminfo.txt}. RSS samples ("<epoch s> <VmRSS kB> <VmSwap kB>") are
 * lined up with the harness's bench-mark lines (logcat -v epoch, same clock). Per round:
 * start = median RSS over the first second sampled (before setup and warm-up); baseline =
 * median RSS over the idle second before measure-start (after them); peak = max RSS from
 * measure-start to measure-end. Per measured op: max RSS between op-start and op-end minus the
 * last sample before op-start. Plus VmHWM and `dumpsys meminfo` taken after the run.
 */
const MEMORY_BASELINE_S = 1; // harness MEMORY_SETTLE_MS
const MEMINFO_METRICS: { metric: string; rx: RegExp }[] = [
  { metric: 'meminfoTotalPss', rx: /TOTAL PSS:\s+(\d+)/ },
  { metric: 'meminfoTotalRss', rx: /TOTAL RSS:\s+(\d+)/ },
  { metric: 'meminfoJavaHeapPss', rx: /^\s*Java Heap:\s+(\d+)/m },
  { metric: 'meminfoNativeHeapPss', rx: /^\s*Native Heap:\s+(\d+)\s+\d+\s*$/m },
];

function collectMemory(raw: string, scenario: string, rows: Row[], verdicts: string[]) {
  const dir = join(raw, 'memory');
  if (!existsSync(join(dir, 'meta.json'))) return;
  const mb = (kb: number) => kb / 1024;
  const values: Record<string, Record<Build, number[]>> = {};
  const add = (metric: string, build: Build, v: number) => {
    values[metric] ??= { jsCore: [], kmpCore: [] };
    values[metric][build].push(v);
  };
  const sums: Record<Build, Set<string>> = { jsCore: new Set(), kmpCore: new Set() };
  const problems: string[] = [];
  const gapsMs: number[] = [];
  let swapRounds = 0;
  let rounds = 0;

  for (const file of readdirSync(dir).filter((f) => /^\d+-(jsCore|kmpCore)\.json$/.test(f)).sort()) {
    const base = join(dir, file.replace('.json', ''));
    const build = file.split('-')[1].replace('.json', '') as Build;
    const result = JSON.parse(readFileSync(`${base}.json`, 'utf8')) as HarnessResult;
    sums[build].add(`${result.input.checksum} → ${result.output.checksum}`);

    const marks = new Map<string, number>();
    for (const line of readFileSync(`${base}-logcat.txt`, 'utf8').split('\n')) {
      const m = /^\s*(\d+\.\d+)\s.*\[Pocketly\] bench-mark (.+)$/.exec(line);
      if (m) marks.set(m[2].trim(), Number(m[1]));
    }
    const samples = readFileSync(`${base}-rss.txt`, 'utf8')
      .trim()
      .split('\n')
      .map((l) => l.split(' ').map(Number))
      .filter((s) => s.length === 3 && s.every(Number.isFinite))
      .map(([t, rss, swap]) => ({ t, rss, swap }));
    const start = marks.get('measure-start');
    const end = marks.get('measure-end');
    if (start === undefined || end === undefined || samples.length === 0) {
      problems.push(`${file}: missing markers or samples`);
      continue;
    }
    const between = (from: number, to: number) => samples.filter((s) => s.t >= from && s.t <= to);
    const idle = between(start - MEMORY_BASELINE_S, start);
    const block = between(start, end);
    if (idle.length < 10 || block.length < 2) {
      problems.push(`${file}: only ${idle.length} baseline / ${block.length} measured samples`);
      continue;
    }
    rounds++;
    for (let i = 1; i < block.length; i++) gapsMs.push((block[i].t - block[i - 1].t) * 1000);
    const first = samples.filter((s) => s.t <= samples[0].t + 1);
    add('rssStart', build, mb(stats(first.map((s) => s.rss)).median));
    const baseline = stats(idle.map((s) => s.rss)).median;
    const peak = Math.max(...block.map((s) => s.rss));
    add('rssBaseline', build, mb(baseline));
    add('rssPeak', build, mb(peak));
    add('rssPeakOverBaseline', build, mb(peak - baseline));
    const swaps = [...idle, ...block].map((s) => s.swap);
    if (Math.max(...swaps) - Math.min(...swaps) > 1024) swapRounds++;

    for (let i = 0; marks.has(`op-start ${i}`); i++) {
      const opStart = marks.get(`op-start ${i}`)!;
      const opEnd = marks.get(`op-end ${i}`);
      const before = samples.filter((s) => s.t <= opStart).at(-1);
      if (opEnd === undefined || !before) continue;
      const during = between(opStart, opEnd);
      add('rssOpDelta', build, mb(Math.max(before.rss, ...during.map((s) => s.rss)) - before.rss));
    }

    const hwm = /^VmHWM:\s+(\d+)/m.exec(readFileSync(`${base}-status.txt`, 'utf8'));
    if (hwm) add('vmHwm', build, mb(Number(hwm[1])));
    const meminfo = readFileSync(`${base}-meminfo.txt`, 'utf8');
    for (const { metric, rx } of MEMINFO_METRICS) {
      const m = rx.exec(meminfo);
      if (m) add(metric, build, mb(Number(m[1])));
    }
  }

  for (const [metric, byBuild] of Object.entries(values)) {
    if (byBuild.jsCore.length > 1 && byBuild.kmpCore.length > 1) compare(scenario, metric, 'MB', byBuild, rows, verdicts);
  }
  const same = sums.jsCore.size === 1 && sums.kmpCore.size === 1 && [...sums.jsCore][0] === [...sums.kmpCore][0];
  const gap = gapsMs.length ? stats(gapsMs) : undefined;
  verdicts.push(
    `${scenario} memory rounds: ${rounds} usable cold starts` +
      (gap ? `, RSS sampled every ${gap.median.toFixed(1)} ms (median; max gap ${gap.max.toFixed(1)} ms)` : '') +
      `, VmSwap moved > 1 MB in ${swapRounds} round(s), inputs and outputs ${same ? 'identical in both builds' : 'DIFFER between builds'}` +
      (problems.length ? ` · ⚠ skipped: ${problems.join('; ')}` : ''),
  );
  collectRetries(dir, `${scenario} memory rounds`, verdicts);
}

/**
 * `dumpsys gfxinfo` per iteration (<scenario>/gfxinfo/<block>-<build>/<n>.txt), reset right
 * before the measured part: frame-level numbers that don't drop when the list is at rest.
 */
const GFX_METRICS: { metric: string; unit: string; rx: RegExp }[] = [
  { metric: 'jankyFrames', unit: '%', rx: /^Janky frames: \d+ \(([\d.]+)%\)/m },
  { metric: 'frameTimeP90', unit: 'ms', rx: /^90th percentile: (\d+)ms/m },
  { metric: 'frameTimeP99', unit: 'ms', rx: /^99th percentile: (\d+)ms/m },
  { metric: 'framesRendered', unit: 'frames', rx: /^Total frames rendered: (\d+)/m },
];

function collectGfxinfo(raw: string, scenario: string, rows: Row[], verdicts: string[]) {
  const dir = join(raw, 'gfxinfo');
  if (!existsSync(dir)) return;
  const values: Record<string, Record<Build, number[]>> = {};
  for (const block of readdirSync(dir).filter((d) => /^\d+-(jsCore|kmpCore)$/.test(d)).sort()) {
    const build = block.split('-')[1] as Build;
    for (const file of readdirSync(join(dir, block)).filter((f) => /^\d+\.txt$/.test(f)).sort()) {
      const text = readFileSync(join(dir, block, file), 'utf8');
      for (const { metric, rx } of GFX_METRICS) {
        const m = rx.exec(text);
        if (!m) continue;
        values[metric] ??= { jsCore: [], kmpCore: [] };
        values[metric][build].push(Number(m[1]));
      }
    }
  }
  for (const { metric, unit } of GFX_METRICS) {
    const v = values[metric];
    if (v && v.jsCore.length > 1 && v.kmpCore.length > 1) compare(scenario, metric, unit, v, rows, verdicts);
  }
}

/** <scenario>/temperatures.csv: battery temperature at the start of each block. */
function collectTemperatures(raw: string, scenario: string, verdicts: string[]) {
  const file = join(raw, 'temperatures.csv');
  if (!existsSync(file)) return;
  const byBuild: Record<Build, number[]> = { jsCore: [], kmpCore: [] };
  for (const line of readFileSync(file, 'utf8').trim().split('\n').slice(1)) {
    const [, build, startC] = line.split(',');
    byBuild[build as Build].push(Number(startC));
  }
  const fmt = (v: number[]) =>
    `${mean(v).toFixed(1)} °C (${Math.min(...v).toFixed(1)}–${Math.max(...v).toFixed(1)}, ${v.length} blocks)`;
  verdicts.push(`${scenario} battery at block start: jsCore ${fmt(byBuild.jsCore)}, kmpCore ${fmt(byBuild.kmpCore)}`);
}

function collectSize(dir: string, rows: Row[], verdicts: string[], extra: string[]) {
  const file = join(dir, 'bm-08-size.json');
  if (!existsSync(file)) return;
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const one = (v: number): Stats => ({ n: 1, median: v, p90: v, p25: v, p75: v, iqr: 0, mean: v, cv: 0, min: v, max: v });

  type OpensslShare = { lib: string; opensslBytes: number; cppBytes: number; opensslFraction: number; libGzippedBytes: number };
  type Apk = {
    build: Build;
    abi: string;
    fileBytes: number;
    groups: Record<string, number>;
    nativeLibs: Record<string, number>;
    jsBundleUncompressed: number;
    openssl?: OpensslShare;
  };
  const apks: Apk[] = data.apks;
  for (const apk of apks) {
    rows.push({ scenario: 'BM-08', metric: `apkFile[${apk.abi}]`, build: apk.build, unit: 'bytes', stats: one(apk.fileBytes) });
  }
  for (const abi of [...new Set(apks.map((a) => a.abi))]) {
    const js = apks.find((a) => a.abi === abi && a.build === 'jsCore')!;
    const kmp = apks.find((a) => a.abi === abi && a.build === 'kmpCore')!;
    const d = kmp.fileBytes - js.fileBytes;
    verdicts.push(`BM-08 ${abi}: kmpCore ${kb(kmp.fileBytes)} vs jsCore ${kb(js.fileBytes)} → ${d >= 0 ? '+' : ''}${kb(d)} (${((d / js.fileBytes) * 100).toFixed(1)}%)`);
  }

  const js = apks.find((a) => a.abi === 'arm64-v8a' && a.build === 'jsCore')!;
  const kmp = apks.find((a) => a.abi === 'arm64-v8a' && a.build === 'kmpCore')!;
  extra.push('### BM-08 breakdown, arm64-v8a (compressed bytes in APK)', '', '| Part | jsCore | kmpCore | Δ |', '|---|---:|---:|---:|');
  for (const g of Object.keys(js.groups)) {
    extra.push(`| ${g} | ${kb(js.groups[g])} | ${kb(kmp.groups[g])} | ${delta(kmp.groups[g] - js.groups[g])} |`);
  }
  extra.push(`| JS bundle, uncompressed | ${kb(js.jsBundleUncompressed)} | ${kb(kmp.jsBundleUncompressed)} | ${delta(kmp.jsBundleUncompressed - js.jsBundleUncompressed)} |`);
  extra.push('', '| Native lib | jsCore | kmpCore |', '|---|---:|---:|');
  const libs = [...new Set([...Object.keys(js.nativeLibs), ...Object.keys(kmp.nativeLibs)])].sort(
    (a, b) => (kmp.nativeLibs[b] ?? 0) - (kmp.nativeLibs[a] ?? 0),
  );
  for (const lib of libs.filter((l) => /nitro|pocketly/i.test(l) || (js.nativeLibs[l] ?? 0) !== (kmp.nativeLibs[l] ?? 0))) {
    extra.push(`| ${lib} | ${js.nativeLibs[lib] ? kb(js.nativeLibs[lib]) : '—'} | ${kmp.nativeLibs[lib] ? kb(kmp.nativeLibs[lib]) : '—'} |`);
  }
  // Four effects mix in the total: the KMP architecture itself; the storage choice (ADR-0009:
  // op-sqlite bundles its own SQLite into jsCore, kmpCore uses the platform's); the PIN crypto
  // choice (ADR-0010 §8: quick-crypto links OpenSSL statically into jsCore, kmpCore uses the
  // platform's crypto); and the secure-storage library (ADR-0010 §3: sensitive-info in jsCore,
  // kmpCore's own Keystore code, a few classes in its Kotlin dex).
  const libDelta = (libs: string[]) => libs.reduce((d, l) => d + (kmp.nativeLibs[l] ?? 0) - (js.nativeLibs[l] ?? 0), 0);
  const STORAGE_LIBS = ['libop-sqlite.so'];
  const CRYPTO_LIBS = ['libQuickCrypto.so'];
  const SECURE_STORE_LIBS = ['libSensitiveInfo.so'];
  const storage = libDelta(STORAGE_LIBS);
  const crypto = libDelta(CRYPTO_LIBS);
  const secureStore = libDelta(SECURE_STORE_LIBS);
  const total = kmp.fileBytes - js.fileBytes;
  if (storage !== 0 || crypto !== 0 || secureStore !== 0) {
    extra.push(
      '',
      '### BM-08 split, arm64-v8a APK (kmpCore − jsCore)',
      '',
      '| Effect | Δ |',
      '|---|---:|',
      `| Storage choice (${STORAGE_LIBS.join(', ')}, bundled in jsCore only) | ${delta(storage)} |`,
      `| PIN crypto choice (${CRYPTO_LIBS.join(', ')}: quick-crypto with OpenSSL linked in, jsCore only) | ${delta(crypto)} |`,
    );
    const share = js.openssl;
    if (share) {
      extra.push(
        `| ↳ of which OpenSSL, estimated (${(share.opensslFraction * 100).toFixed(0)}% of the library's sized symbols) | ${delta(Math.round(crypto * share.opensslFraction))} |`,
        `| ↳ the library gzipped (-9), estimating its share of the download | ${delta(-share.libGzippedBytes)} |`,
      );
    }
    const architecture = total - storage - crypto - secureStore;
    extra.push(
      `| Secure-storage library (${SECURE_STORE_LIBS.join(', ')}: react-native-sensitive-info, jsCore only) | ${delta(secureStore)} |`,
      `| KMP architecture (everything else: Nitro bridge library, Kotlin dex, smaller JS bundle) | ${delta(architecture)} |`,
      `| Total | ${delta(total)} |`,
    );
    verdicts.push(
      `BM-08 arm64-v8a APK split: architecture ${delta(architecture)}, storage choice ${delta(storage)}, PIN crypto choice ${delta(crypto)}, secure-storage library ${delta(secureStore)} → total ${delta(total)}`,
    );
  }
  const kept = data.keptClassesByOrigin;
  if (kept?.kmpCore) {
    extra.push('', 'Classes kept by R8, by origin (from mapping.txt; counts, not bytes):', '', '| Origin | jsCore | kmpCore |', '|---|---:|---:|');
    for (const k of Object.keys(kept.kmpCore).sort()) extra.push(`| ${k} | ${kept.jsCore[k] ?? 0} | ${kept.kmpCore[k]} |`);
  }
}

function collectDownload(dir: string, verdicts: string[], extra: string[]) {
  const raw = join(dir, 'bm-08-download');
  if (!existsSync(join(raw, 'meta.json'))) return;
  const read = (build: Build) =>
    Object.fromEntries(
      readFileSync(join(raw, `${build}.csv`), 'utf8')
        .trim()
        .split('\n')
        .slice(1)
        .map((line) => {
          const [abi, min, max] = line.split(',');
          return [abi, { min: Number(min), max: Number(max) }];
        }),
    );
  const js = read('jsCore');
  const kmp = read('kmpCore');
  extra.push('', '### BM-08 download size (bundletool get-size total, per ABI)', '', '| ABI | jsCore | kmpCore | Δ (max) |', '|---|---:|---:|---:|');
  for (const abi of Object.keys(js)) {
    const d = kmp[abi].max - js[abi].max;
    extra.push(`| ${abi} | ${kb(js[abi].min)}–${kb(js[abi].max)} | ${kb(kmp[abi].min)}–${kb(kmp[abi].max)} | ${delta(d)} (${((d / js[abi].max) * 100).toFixed(1)}%) |`);
    if (abi === 'arm64-v8a') {
      verdicts.push(`BM-08 download arm64-v8a: kmpCore ${kb(kmp[abi].max)} vs jsCore ${kb(js[abi].max)} → ${delta(d)} (${((d / js[abi].max) * 100).toFixed(1)}%)`);
    }
  }
}

const kb = (b: number) => `${(b / 1024).toFixed(1)} KB`;
const delta = (b: number) => (b === 0 ? '0' : `${b > 0 ? '+' : ''}${kb(b)}`);

function main() {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: collect.ts <results-dir>');
  const rows: Row[] = [];
  const verdicts: string[] = [];
  const extra: string[] = [];
  const bm01 = collectStartup(dir, 'BM-01', rows, verdicts);
  const bm09 = collectStartup(dir, 'BM-09', rows, verdicts);
  if (bm01 && bm09) collectProfileEffect(bm01, bm09, verdicts, extra);
  collectH6('Home', [['BM-01 (verify)', bm01], ['BM-09 (speed-profile)', bm09]], verdicts, extra);
  const lock = collectStartup(dir, 'BM-01-lock', rows, verdicts);
  const lockProfile = collectStartup(dir, 'BM-01-lock-profile', rows, verdicts);
  collectH6('lock screen', [['BM-01-lock (verify)', lock], ['BM-01-lock-profile (speed-profile)', lockProfile]], verdicts, extra);
  collectFlashlight(dir, 'BM-02', rows, verdicts);
  collectFlashlight(dir, 'BM-07', rows, verdicts);
  for (const scenario of BM05_SCENARIOS) collectFlashlight(dir, scenario, rows, verdicts);
  for (const scenario of ['BM-03', 'BM-04', 'BM-04b', 'BM-06', 'BM-10', 'BM-11']) {
    collectHarness(dir, scenario, rows, verdicts);
    collectMemory(join(dir, scenario.toLowerCase()), scenario, rows, verdicts);
  }
  collectSize(dir, rows, verdicts, extra);
  collectDownload(dir, verdicts, extra);

  const header = 'scenario,metric,build,unit,n,median,p90,p25,p75,iqr,mean,cv,min,max';
  const csv = rows.map((r) => {
    const s = r.stats;
    return [r.scenario, r.metric, r.build, r.unit, s.n, s.median, s.p90, s.p25, s.p75, s.iqr, s.mean, s.cv, s.min, s.max]
      .map((v) => (typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(4) : v))
      .join(',');
  });
  writeFileSync(join(dir, 'summary.csv'), [header, ...csv].join('\n') + '\n');

  const md = ['# Summary', '', `_Generated by benchmarks/scripts/collect.ts from raw files in this folder._`, ''];
  const measured = rows.filter((r) => r.unit !== 'bytes');
  if (measured.length) {
    md.push('| Scenario | Metric | Build | n | Median | p90 | IQR (p25–p75) | CV |', '|---|---|---|---:|---:|---:|---|---:|');
    for (const r of measured) {
      const s = r.stats;
      md.push(`| ${r.scenario} | ${r.metric} | ${r.build} | ${s.n} | ${s.median.toFixed(1)} ${r.unit} | ${s.p90.toFixed(1)} ${r.unit} | ${s.iqr.toFixed(1)} (${s.p25.toFixed(1)}–${s.p75.toFixed(1)}) | ${(s.cv * 100).toFixed(1)}% |`);
    }
    md.push('');
  }
  if (comparisons.length) {
    md.push(
      '## kmpCore − jsCore',
      '',
      'Shift = Hodges–Lehmann estimate (median of all pairwise differences); 95% CI is distribution-free (Moses).',
      '',
      '| Scenario | Metric | Δ median | Shift | 95% CI | p (Mann-Whitney) | Meaningful? |',
      '|---|---|---:|---:|---|---:|---|',
    );
    for (const c of comparisons) {
      const f = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
      md.push(`| ${c.scenario} | ${c.metric} | ${f(c.diffPct)}% | ${f(c.shift)} ${c.unit} | ${f(c.low)} to ${f(c.high)} ${c.unit} | ${c.p.toFixed(3)} | ${c.meaningful ? 'yes' : 'no'} |`);
    }
    md.push('');
  }
  md.push('## Verdicts', '', ...verdicts.map((v) => `- ${v}`), '', ...extra, '');
  writeFileSync(join(dir, 'summary.md'), md.join('\n'));
  console.log(md.join('\n'));
}

main();
