# ADR-0025: Store builds leave the developer tools out of the bundle

**Status:** Accepted · 2026-12-11 · Refines ADR-0008 · Amends FR-DEV-01 · Found by the M5 requirements audit ([requirements-audit.md](../requirements-audit.md))

## Context

ADR-0008 put the developer menu and the `pocketly://dev/…` links in every build we produce, behind
one native switch that a store build turns off (Android `-PproductionBuild`, iOS
`POCKETLY_DEV_TOOLS=NO`). The audit found that the switch only **hid** the tools. In a store
build the menu, the link handler and the "Demo build: the code is 123456" hint were still in the
JS bundle, unreachable only because of a runtime check. No store build had been produced, nothing
checked one, and the Android manifest and iOS Info.plist still registered the link scheme.

A runtime check is one `if` away from shipping a backend-control menu in a wallet. Benchmark-only
code already had a better rule: it isn't in release bundles at all, and CI checks the APKs
(benchmarking.md §5.2, `check-release-clean.sh`).

## Decision

### 1. One virtual module, resolved at bundle time

The app imports the tools only through `@pocketly/dev-tools`. Metro resolves it
(`metro.config.js`, `createConfig(core, { bench, store })`), the same way `@pocketly/bench-app`
is resolved:

| Bundle | `@pocketly/dev-tools` |
|---|---|
| Demo: debug, release, perf (the dev server too) | `src/devtools/index.ts`: the menu, the link queue and handler, the 7-tap hint, the OTP hint |
| Store | `src/devtools/disabled.ts`: `false`, `null`, a no-op queue, no hints |

`disabled.ts` imports `index.ts` for types only, so it has the same shape and nothing of the
menu enters the bundle. The network-params helper that launch arguments share with the
`network` link moved out to `src/networkParams.ts`. A store bundle with the benchmark harness is
refused, both in `createConfig` and in Gradle.

- **Android:** `-PproductionBuild` makes Gradle pass `metro.store.config.js` /
  `metro.kmp.store.config.js` to the release bundle tasks.
- **iOS:** Xcode runs the bundle phase with the build settings in its environment, so
  `POCKETLY_DEV_TOOLS=NO` selects the store bundle in `metro.config.js`. Only Release builds
  bundle JS. A Debug build loads the demo bundle from Metro, and the native switch keeps it shut.

ADR-0008 kept the switch native because Metro's transform cache and the Gradle daemon can serve a
stale **env value**. That is still true of values compiled into modules. Module resolution isn't
cached between bundles, so the store choice doesn't go stale. The bench split has relied on this
since slice 3, and the checks below look at what each bundle really holds.

### 2. Native: no developer link scheme

- **Android:** in store builds the release source set's manifest (`src/store/AndroidManifest.xml`)
  removes the `pocketly://dev` intent filter (`tools:node="remove"`). An `am start -d
  pocketly://dev/…` then finds no activity.
- **iOS:** the last build phase (`scripts/ios-store-url-types.sh`) deletes the `CFBundleURLTypes`
  entry that lists `pocketly` from the built Info.plist, before Xcode signs the app. Only that
  entry goes, so a URL type a library adds later stays. The build fails if there is no such entry.
  QR codes use `pocketly://pay|user` but are parsed in the app, never opened as links (ADR-0016),
  so nothing else needs the scheme.

The native switch stays as it is (off in store builds), as a second lock.

### 3. Store APKs build into their own folder

`-PproductionBuild` sets the app module's build directory to `app/build-store/`. A store APK and
a demo APK of the same variant never share a path, so neither check can read the other's APK, or
a stale one left from an earlier build.

### 4. Checked in CI, both ways

`check-release-clean.sh` has three modes, and each group of markers must be present in some
mode, so every check is seen to find what it looks for:

| Mode | APKs | Bench code | Developer tools |
|---|---|---|---|
| `release` | `app/build/` release | absent | present |
| `perf` | `app/build/` perf | present | present |
| `store` | `app/build-store/` release | absent | absent |

The developer-tools markers are the menu's strings ("Trigger incoming transfer", the price
connection message), the link handler (its pattern's source and "unknown dev link"), the 7-tap
and OTP hints in the bundle, the `host="dev"` intent filter in the merged manifest, and the
`pocketly_dev_tools` resource. CI builds both store APKs and runs `store` on every PR.
`StoreBuild.test.tsx` renders the app with the store module. It checks that 7 taps open nothing,
dev links change nothing on a cold start or while running, and the OTP screen shows no code
(which still works). Importing the menu or the links fails the test. It also checks which file
each Metro config resolves.

## Consequences

- FR-DEV-01 amended: the tools are in every demo build and absent from store builds.
- A store build shows no OTP hint, so the README gives the code (`123456`).
- New dev-only UI goes in `@pocketly/dev-tools` (or behind something it exports), not imported
  directly. An import that skipped it would put the code in the store bundle, and CI would catch
  it only if a marker string covered it. So a new dev-only screen gets a marker in
  `check-release-clean.sh`.
- Store builds are a third bundle to keep green: about 4–6 minutes more per CI run.
