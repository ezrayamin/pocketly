/**
 * Benchmark-only constants. Not exported from the package index, so release bundles (which import
 * the index) don't carry them; bench code and tests import this file directly.
 */

/** BM-10 (BenchCore.pbkdf2WhatIf): upper bound on iterations, so a typo can't hang the app for minutes. */
export const BM10_MAX_ITERATIONS = 1_000_000;

/**
 * BM-05 (BenchCore.usePriceServer, ADR-0020 §4): the replay server must be on this device (adb
 * reverse brings the Mac's port there), plain ws:// and http:// (perf builds permit cleartext to
 * these two hosts only). The stream URL may have a path; the REST base has none.
 */
export const BM05_STREAM_URL_RE = /^ws:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?(\/[A-Za-z0-9._~/-]*)?$/;
export const BM05_REST_URL_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
/** BM-05's replay server port (benchmarks/scripts/replay-server.ts, adb reverse). */
export const BM05_REPLAY_PORT = 8765;
