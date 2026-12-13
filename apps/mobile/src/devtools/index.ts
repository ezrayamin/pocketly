import { buildInfo } from '@pocketly/native-build-info';
import { FAKE_OTP_CODE } from '@pocketly/core-contract';
import { DevMenu as DevMenuScreen } from '../features/devmenu/DevMenu';

/**
 * `@pocketly/dev-tools` in demo bundles (debug, release, perf): the developer menu, the
 * `pocketly://dev/…` links and the OTP hint (FR-DEV-01, ADR-0008). Store bundles resolve the
 * module to disabled.ts instead (metro.config.js, ADR-0025), so none of this code ships there.
 *
 * In a demo bundle the native switch still decides at runtime: a demo bundle in a build with the
 * switch off (an iOS Debug build with POCKETLY_DEV_TOOLS=NO, say) keeps the tools shut.
 */
export const DEV_TOOLS_ENABLED = buildInfo.devToolsEnabled;
/** Nullable for the same type as disabled.ts's. */
export const DevMenu: typeof DevMenuScreen | null = DevMenuScreen;
export { devLinks } from '../features/devmenu/devLinkQueue';
export { applyDevLink, type DevLinkResult } from '../features/devmenu/devLinks';

/** Taps on the version row (Profile) that open the menu, within TAP_WINDOW_MS. */
export const TAPS_TO_OPEN = 7;
export const TAP_WINDOW_MS = 3_000;
/** What the version row says while the taps add up (the last three). */
export function devMenuTapHint(left: number): string {
  return `${left} more ${left === 1 ? 'tap' : 'taps'} to open the developer menu`;
}
/** Under the OTP field: the fake backend's code (FR-AUTH-02, ADR-0013). */
export const OTP_HINT: string | null = `Demo build: the code is ${FAKE_OTP_CODE}.`;
