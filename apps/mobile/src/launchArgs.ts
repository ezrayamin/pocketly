import { CoreError, LIVE_DATASET } from '@pocketly/core-contract';
import type { DatasetConfig } from '@pocketly/core-contract';
import { BENCH_SCENARIOS, STREAM_RUNS } from '@pocketly/bench-app';
import type { BenchScenario } from './bench/harness';
import type { TabKey } from './components/TabBar';
import { core } from './core';
import { applyNetworkParams } from './features/devmenu/devLinks';

/**
 * Benchmark launch arguments (docs/benchmarking.md §5.3). Perf builds pass the
 * `pocketly.*` intent extras, prefix removed, as the root `launchArgs` prop (LaunchArgs.kt);
 * other builds pass nothing. All values arrive as strings.
 *
 *   tab                    home | history | invest | profile start tab
 *   seed, transactionCount, nowMillis                         resetData() with this dataset
 *                                                            (unset fields: LIVE_DATASET's)
 *   network.mode, network.failureRatePercent, network.normalLatencyMs,
 *   network.readTimeoutMs, network.writeTimeoutMs,
 *   network.seed, network.declineTopUps,
 *   network.topUpProcessingMs                                fake backend, as the dev link
 *   bench                  BM-03 | BM-04 | BM-04b | BM-06 | BM-10 | BM-11   in-app harness instead
 *   benchRuns, benchWarmup integers (default 10, 5)           of the app (bench/harness.ts)
 *   benchMemory            true | false (default false)       memory round: log phase markers
 *   stream                 replay-20 | replay-100 | replay-400 | staged-20 | staged-100 | staged-400
 *                                                            BM-05 on the Invest tab (ADR-0020): the
 *                                                            tab waits for its bench Start button
 *   trace                  true | false (default false)       with stream: BM-05's diagnostic trace
 *   profile                true | false (default false)       with stream: Hermes's sampling profiler around the run
 *   renderOpt              on | off (default on)              off: the Invest rendering before ADR-0021 (BM-05 before/after)
 *                                                            markers (bench/benchTrace.ts)
 *   skipLock               true | false (default false)       open the app without the PIN gate
 *                                                            (FR-LOCK-01), so BM-01/BM-02 reach
 *                                                            Home; recorded in the session NOTES
 *
 * Everything is applied before the first screen loads, so a cold start measures the
 * requested setup. Unknown keys are rejected: a typo must not silently benchmark defaults.
 */
export interface LaunchArgs {
  tab?: TabKey;
  /** Benchmarks only (perf builds pass launch arguments, release doesn't): no PIN gate. */
  skipLock?: boolean;
  bench?: { scenario: BenchScenario; runs: number; warmup: number; memory: boolean };
  /** BM-05 (bench/streamBench.tsx): `<feed>-<rate>`. */
  stream?: string;
  /** BM-05's diagnostic trace markers (bench/benchTrace.ts); only with `stream`. */
  trace?: boolean;
  /** BM-05 profiling: Hermes's sampling profiler around the stream run (bench/benchTrace.ts); only with `stream`. */
  profile?: boolean;
  /** The per-batch rendering (bench/renderOpt.ts, ADR-0021): false is the rendering before it, for BM-05's before/after. */
  renderOpt?: boolean;
  dataset?: DatasetConfig;
  network?: Record<string, string>;
}

const TABS: readonly TabKey[] = ['home', 'history', 'invest', 'profile'];
const DATASET_KEYS = ['seed', 'transactionCount', 'nowMillis'] as const;
const NETWORK_PREFIX = 'network.';

function integer(key: string, value: string): number {
  const n = Number(value);
  if (value.trim() === '' || !Number.isSafeInteger(n)) {
    throw new CoreError('INVALID_ARGUMENT', `launch argument ${key}="${value}" is not an integer`);
  }
  return n;
}

/** Throws CoreError(INVALID_ARGUMENT) on an unknown key or a bad value. */
export function parseLaunchArgs(raw: Readonly<Record<string, string>> | undefined): LaunchArgs {
  const args: LaunchArgs = {};
  if (!raw) return args;
  const dataset: Partial<DatasetConfig> = {};
  let benchRuns = 10;
  let benchWarmup = 5;
  let benchMemory = false;
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'bench') {
      if (!(BENCH_SCENARIOS as readonly string[]).includes(value)) {
        throw new CoreError('INVALID_ARGUMENT', `launch argument bench="${value}" must be one of ${BENCH_SCENARIOS.join(', ')}`);
      }
      args.bench = { scenario: value as BenchScenario, runs: 0, warmup: 0, memory: false };
    } else if (key === 'benchRuns') {
      benchRuns = integer(key, value);
    } else if (key === 'benchWarmup') {
      benchWarmup = integer(key, value);
    } else if (key === 'benchMemory') {
      if (value !== 'true' && value !== 'false') {
        throw new CoreError('INVALID_ARGUMENT', `launch argument benchMemory="${value}" must be true or false`);
      }
      benchMemory = value === 'true';
    } else if (key === 'stream') {
      if (!STREAM_RUNS.includes(value)) {
        throw new CoreError('INVALID_ARGUMENT', `launch argument stream="${value}" must be one of ${STREAM_RUNS.join(', ')}`);
      }
      args.stream = value;
    } else if (key === 'trace') {
      if (value !== 'true' && value !== 'false') {
        throw new CoreError('INVALID_ARGUMENT', `launch argument trace="${value}" must be true or false`);
      }
      args.trace = value === 'true';
    } else if (key === 'profile') {
      if (value !== 'true' && value !== 'false') {
        throw new CoreError('INVALID_ARGUMENT', `launch argument profile="${value}" must be true or false`);
      }
      args.profile = value === 'true';
    } else if (key === 'renderOpt') {
      if (value !== 'on' && value !== 'off') {
        throw new CoreError('INVALID_ARGUMENT', `launch argument renderOpt="${value}" must be on or off`);
      }
      args.renderOpt = value === 'on';
    } else if (key === 'skipLock') {
      if (value !== 'true' && value !== 'false') {
        throw new CoreError('INVALID_ARGUMENT', `launch argument skipLock="${value}" must be true or false`);
      }
      args.skipLock = value === 'true';
    } else if (key === 'tab') {
      if (!(TABS as readonly string[]).includes(value)) {
        throw new CoreError('INVALID_ARGUMENT', `launch argument tab="${value}" must be one of ${TABS.join(', ')}`);
      }
      args.tab = value as TabKey;
    } else if ((DATASET_KEYS as readonly string[]).includes(key)) {
      dataset[key as (typeof DATASET_KEYS)[number]] = integer(key, value);
    } else if (key.startsWith(NETWORK_PREFIX)) {
      args.network = { ...args.network, [key.slice(NETWORK_PREFIX.length)]: value };
    } else {
      throw new CoreError('INVALID_ARGUMENT', `unknown launch argument "${key}"`);
    }
  }
  if (args.profile && !args.stream) {
    throw new CoreError('INVALID_ARGUMENT', 'launch argument profile=true needs stream');
  }
  if (args.trace && !args.stream) {
    throw new CoreError('INVALID_ARGUMENT', 'launch argument trace=true needs stream');
  }
  if (args.bench) {
    if (benchRuns < 1 || benchWarmup < 0) {
      throw new CoreError('INVALID_ARGUMENT', 'launch arguments benchRuns must be ≥ 1 and benchWarmup ≥ 0');
    }
    args.bench = { ...args.bench, runs: benchRuns, warmup: benchWarmup, memory: benchMemory };
  }
  if (Object.keys(dataset).length > 0) {
    args.dataset = {
      seed: dataset.seed ?? LIVE_DATASET.seed,
      transactionCount: dataset.transactionCount ?? LIVE_DATASET.transactionCount,
      nowMillis: dataset.nowMillis,
    };
  }
  return args;
}

/** True when the core must be set up before anything loads. */
export function needsSetup(args: LaunchArgs): boolean {
  return args.dataset !== undefined || args.network !== undefined;
}

/** Dataset, then network: the reset itself mustn't be slowed or failed by the run's simulation. */
export async function applyLaunchArgs(args: LaunchArgs): Promise<void> {
  if (args.dataset) await core.resetData(args.dataset);
  if (args.network) applyNetworkParams(args.network);
}
