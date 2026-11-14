/**
 * The Invest tab's and the asset detail's per-batch rendering (ADR-0021). The lighter rendering is
 * the app's; the `renderOpt=off` launch argument (perf bundles only) switches back to the rendering
 * before it, so BM-05's rendering before/after (docs/benchmarking.md §6) can run again from one APK.
 * On unless set; outside perf bundles `renderOptOn` is always true (disabled.ts).
 */
let on = true;

export function configureRenderOpt(value: boolean): void {
  on = value;
}

export function renderOptOn(): boolean {
  return on;
}
