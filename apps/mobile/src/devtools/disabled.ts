import type * as Enabled from './index';

/**
 * `@pocketly/dev-tools` in store bundles (Android -PproductionBuild, iOS POCKETLY_DEV_TOOLS=NO;
 * metro.config.js, ADR-0025): no developer menu, no `pocketly://dev/…` handler, no OTP hint. The
 * type-only import keeps index.ts (and the menu and links behind it) out of the bundle, and makes
 * this file follow index.ts's shape. benchmarks/scripts/check-release-clean.sh store checks the
 * bundle for what must be missing.
 */
export const DEV_TOOLS_ENABLED: typeof Enabled.DEV_TOOLS_ENABLED = false;
export const DevMenu: typeof Enabled.DevMenu = null;
export const devLinks: typeof Enabled.devLinks = {
  start: () => () => {},
  attach: () => () => {},
  clear: () => {},
};
export const applyDevLink: typeof Enabled.applyDevLink = async () => null;
export type DevLinkResult = Enabled.DevLinkResult;
export const TAPS_TO_OPEN: typeof Enabled.TAPS_TO_OPEN = 7;
export const TAP_WINDOW_MS: typeof Enabled.TAP_WINDOW_MS = 3_000;
export const devMenuTapHint: typeof Enabled.devMenuTapHint = () => '';
export const OTP_HINT: typeof Enabled.OTP_HINT = null;
