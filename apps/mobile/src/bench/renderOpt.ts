/**
 * BM-05's rendering before/after (docs/benchmarking.md §6, "BM-05 rendering before/after"): the
 * `renderOpt=on` launch argument (perf bundles only) switches the Invest tab and the asset detail
 * to their lighter per-batch rendering, so before and after run from the same APK in one session.
 * Off unless set; outside perf bundles `renderOptOn` is always false (disabled.ts).
 */
let on = false;

export function configureRenderOpt(value: boolean): void {
  on = value;
}

export function renderOptOn(): boolean {
  return on;
}
