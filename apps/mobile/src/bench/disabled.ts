import type { ComponentType } from 'react';
import type { BenchScenario } from './harness';
import type { PriceCandle, PriceRange } from '@pocketly/core-contract';
import type { StreamBench, TapKind } from './streamBench';

/**
 * `@pocketly/bench-app` outside perf bundles (release, debug, the Metro dev server): no
 * scenarios, no screen. Type-only imports keep the harness itself out of the bundle.
 */
export const BENCH_SCENARIOS: readonly BenchScenario[] = [];
export const BenchScreen: ComponentType<{
  scenario: BenchScenario;
  runs: number;
  warmup: number;
  memory: boolean;
}> | null = null;
/** BM-07 step marks: nothing outside perf bundles. */
export const flowMark: (name: string) => void = () => {};
export const FlowMarksProbe: ComponentType | null = null;
/** NFR-PERF-02 unlock marks: nothing outside perf bundles. */
export const unlockMark: (name: string) => void = () => {};
export const UnlockMarksProbe: ComponentType | null = null;
/** BM-05 (ADR-0020): no stream runs, so InvestProvider runs as shipped. */
export const STREAM_RUNS: readonly string[] = [];
export const configureStreamBench: (value: string, trace?: boolean, profile?: boolean) => void = () => {};
export const useStreamBench: () => StreamBench | null = () => null;
export const StreamBenchCommit: ComponentType<{ token: unknown }> | null = null;
export const StreamBenchPanel: ComponentType | null = null;
export const StreamBenchProbe: ComponentType<{ screen: string }> | null = null;
export const benchHistory: (symbol: string, range: PriceRange) => PriceCandle[] | undefined = () => undefined;
export const streamTap: (kind: TapKind) => void = () => {};
/** BM-05's diagnostic trace markers (benchTrace.ts): nothing outside perf bundles. */
export const traceBegin: (name: string) => void = () => {};
export const traceEnd: () => void = () => {};
export const useTraceRender: (name: string) => void = () => {};
/** The per-batch rendering (renderOpt.ts, ADR-0021): always the lighter one outside perf bundles. */
export const configureRenderOpt: (value: boolean) => void = () => {};
export const renderOptOn: () => boolean = () => true;
