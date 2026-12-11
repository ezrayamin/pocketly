/**
 * The benchmark harness (perf bundles): Metro resolves `@pocketly/bench-app` here only when
 * bundling a perf build, and to ./disabled.ts otherwise, so release bundles contain no harness
 * and no benchmark-only core code (CI checks it).
 */
export { BENCH_SCENARIOS } from './harness';
export { BenchScreen } from './BenchScreen';
export { FlowMarksProbe, UnlockMarksProbe, flowMark, unlockMark } from './flowMarks';
export { traceBegin, traceEnd, useTraceRender } from './benchTrace';
export { configureRenderOpt, renderOptOn } from './renderOpt';
export { STREAM_RUNS, StreamBenchCommit, StreamBenchPanel, StreamBenchProbe, benchHistory, configureStreamBench, streamTap, useStreamBench } from './streamBench';
