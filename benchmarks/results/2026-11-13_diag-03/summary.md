## jsCore, renderOpt=off: 3 runs, 5734 samples every 10.5 ms, 243 batches

JS thread busy: 395 ms/s (40%); 99.0 ms per batch

| task | ms per batch | share of busy |
|---|---:|---:|
| React | 71.0 | 72% |
| native events (DeviceEventEmitter) | 24.1 | 24% |
| GC (outside React) | 1.6 | 2% |
| touch dispatch | 1.4 | 1% |
| other: global.queueMicrotask$argument_0 (react-native/Libraries/Core/Timers/immediateShim.js:47) | 0.3 | 0% |
| other: flush (packages/core-js/src/sync/priceSources.ts:179) | 0.2 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:263) | 0.1 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:265) | 0.0 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:267) | 0.0 | 0% |
| other: flush (packages/core-js/src/sync/priceSources.ts:180) | 0.0 | 0% |
| other: (null:null:null) | 0.0 | 0% |
| other: getPublicInstance (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:10364) | 0.0 | 0% |

| React, by phase | ms per batch | share of React |
|---|---:|---:|
| render (sync) | 52.7 | 74% |
| commit: mutation | 15.4 | 22% |
| passive effects | 2.0 | 3% |
| commit: layout effects | 0.4 | 1% |
| React: other | 0.2 | 0% |
| commit: other | 0.2 | 0% |

| React: native calls (leaf) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 14.5 |
| [HostFunction] cloneNodeWithNewProps | 4.3 |
| [HostFunction] createNode | 2.1 |
| [GC Young Gen] | 2.0 |
| [HostFunction] appendChild | 1.6 |
| [Native] hermesBuiltinCopyDataProperties | 1.5 |
| [Native] regExpPrototypeExec | 1.0 |
| [Native] objectAssign | 0.9 |

| rendering in (inclusive) | ms per batch |
|---|---:|
| React's own reconciliation (no component frame) | 24.9 |
| diff (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:505) | 4.6 |
| Sparkline (apps/mobile/src/features/invest/components.tsx:34) | 2.3 |
| AnimatedComponent (react-native/Libraries/Animated/createAnimatedComponent.js:127) | 1.8 |
| render (react-native-svg/src/elements/Rect.tsx:35) | 1.7 |
| render (react-native-svg/src/elements/Line.tsx:30) | 1.1 |
| TextImpl (react-native/Libraries/Text/Text.js:50) | 1.0 |
| render (react-native-svg/src/elements/Path.tsx:19) | 0.9 |
| View_withRef (react-native/Libraries/Components/View/View.js:31) | 0.8 |
| View_withRef (react-native/Libraries/Components/View/View.js:52) | 0.7 |
| forwardRef$argument_0 (lucide-react-native/dist/esm/Icon.mjs:92) | 0.7 |
| render (react-native-svg/src/elements/G.tsx:36) | 0.5 |
| MarketRow (apps/mobile/src/features/invest/InvestScreen.tsx:101) | 0.5 |
| MarketRow (apps/mobile/src/features/invest/InvestScreen.tsx:52) | 0.5 |
| <global> (react-native-svg/src/elements/Rect.tsx:5) | 0.4 |

| hottest leaves (self) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 14.5 |
| [HostFunction] cloneNodeWithNewProps | 4.3 |
| [GC Young Gen] | 3.7 |
| diffProperties (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:235) | 3.1 |
| propagateParentContextChanges (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:1930) | 2.3 |
| [Native] regExpPrototypeExec | 2.1 |
| [HostFunction] createNode | 2.1 |
| [Native] jsonParse | 2.0 |
| [Native] mapPrototypeGet | 1.8 |
| completeUnitOfWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:9597) | 1.8 |
| metroRequire (metro-runtime/src/polyfills/require.js:61) | 1.8 |
| beginWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:6418) | 1.7 |

## jsCore, renderOpt=on: 2 runs, 3823 samples every 10.6 ms, 162 batches

JS thread busy: 381 ms/s (38%); 95.5 ms per batch

| task | ms per batch | share of busy |
|---|---:|---:|
| React | 64.5 | 68% |
| native events (DeviceEventEmitter) | 27.6 | 29% |
| touch dispatch | 1.4 | 1% |
| GC (outside React) | 1.2 | 1% |
| other: global.queueMicrotask$argument_0 (react-native/Libraries/Core/Timers/immediateShim.js:47) | 0.3 | 0% |
| other: flush (packages/core-js/src/sync/priceSources.ts:180) | 0.2 | 0% |
| other: queueMicrotask$argument_0 (react-native/src/private/animated/createAnimatedPropsHook.js:293) | 0.1 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:267) | 0.1 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:263) | 0.1 | 0% |
| other: flush (packages/core-js/src/sync/priceSources.ts:179) | 0.1 | 0% |
| other: global.queueMicrotask$argument_0 (react-native/Libraries/Core/Timers/immediateShim.js:45) | 0.1 | 0% |

| React, by phase | ms per batch | share of React |
|---|---:|---:|
| render (concurrent) | 38.0 | 59% |
| commit: mutation | 13.9 | 21% |
| render (sync) | 9.8 | 15% |
| passive effects | 1.7 | 3% |
| React: other | 0.8 | 1% |
| commit: layout effects | 0.4 | 1% |

| React: native calls (leaf) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 12.9 |
| [HostFunction] cloneNodeWithNewProps | 3.7 |
| [HostFunction] createNode | 2.3 |
| [GC Young Gen] | 2.0 |
| [HostFunction] appendChild | 1.8 |
| [Native] hermesBuiltinCopyDataProperties | 1.2 |
| [Native] regExpPrototypeExec | 0.8 |
| [HostFunction] cloneNodeWithNewChildren | 0.6 |

| rendering in (inclusive) | ms per batch |
|---|---:|
| React's own reconciliation (no component frame) | 22.0 |
| diff (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:505) | 5.2 |
| Sparkline (apps/mobile/src/features/invest/components.tsx:34) | 2.0 |
| AnimatedComponent (react-native/Libraries/Animated/createAnimatedComponent.js:127) | 1.9 |
| render (react-native-svg/src/elements/Rect.tsx:35) | 1.4 |
| View_withRef (react-native/Libraries/Components/View/View.js:52) | 1.0 |
| render (react-native-svg/src/elements/Line.tsx:30) | 0.9 |
| render (react-native-svg/src/elements/G.tsx:39) | 0.7 |
| render (react-native-svg/src/elements/Path.tsx:19) | 0.7 |
| Pressable (react-native/Libraries/Components/Pressable/Pressable.js:195) | 0.7 |
| TextImpl (react-native/Libraries/Text/Text.js:50) | 0.7 |
| PastCandles (apps/mobile/src/features/invest/components.tsx:126) | 0.5 |
| forwardRef$argument_0 (lucide-react-native/dist/esm/Icon.mjs:92) | 0.5 |
| render (react-native-svg/src/elements/Svg.tsx:103) | 0.5 |
| View_withRef (react-native/Libraries/Components/View/View.js:31) | 0.5 |

| hottest leaves (self) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 12.9 |
| diffProperties (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:235) | 3.7 |
| [HostFunction] cloneNodeWithNewProps | 3.7 |
| [GC Young Gen] | 3.2 |
| [Native] jsonParse | 3.0 |
| [Native] regExpPrototypeExec | 2.5 |
| [HostFunction] createNode | 2.3 |
| constructor (react-native/src/private/webapis/dom/events/Event.js:90) | 2.2 |
| [HostFunction] appendChild | 1.8 |
| metroRequire (metro-runtime/src/polyfills/require.js:61) | 1.8 |
| completeUnitOfWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:9597) | 1.7 |
| beginWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:6418) | 1.6 |

## kmpCore, renderOpt=off: 3 runs, 5753 samples every 10.6 ms, 243 batches

JS thread busy: 305 ms/s (30%); 76.5 ms per batch

| task | ms per batch | share of busy |
|---|---:|---:|
| React | 72.5 | 95% |
| touch dispatch | 1.7 | 2% |
| native events (DeviceEventEmitter) | 1.3 | 2% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:263) | 0.2 | 0% |
| GC (outside React) | 0.2 | 0% |
| other: apply (apps/mobile/src/features/invest/InvestProvider.tsx:92) | 0.2 | 0% |
| other: global.queueMicrotask$argument_0 (react-native/Libraries/Core/Timers/immediateShim.js:47) | 0.1 | 0% |
| other: finish (apps/mobile/src/bench/streamBench.tsx:295) | 0.0 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:264) | 0.0 | 0% |
| other: onBatch (apps/mobile/src/features/invest/InvestProvider.tsx:102) | 0.0 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:267) | 0.0 | 0% |

| React, by phase | ms per batch | share of React |
|---|---:|---:|
| render (sync) | 55.2 | 76% |
| commit: mutation | 14.0 | 19% |
| passive effects | 2.4 | 3% |
| commit: layout effects | 0.8 | 1% |
| React: other | 0.2 | 0% |
| commit: other | 0.0 | 0% |

| React: native calls (leaf) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 13.5 |
| [HostFunction] cloneNodeWithNewProps | 4.1 |
| [GC Young Gen] | 3.1 |
| [HostFunction] createNode | 2.6 |
| [Native] hermesBuiltinCopyDataProperties | 1.9 |
| [HostFunction] appendChild | 1.4 |
| [HostFunction] cloneNodeWithNewChildren | 1.0 |
| [Native] regExpPrototypeExec | 1.0 |

| rendering in (inclusive) | ms per batch |
|---|---:|
| React's own reconciliation (no component frame) | 25.3 |
| diff (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:505) | 4.4 |
| render (react-native-svg/src/elements/Rect.tsx:35) | 2.2 |
| Sparkline (apps/mobile/src/features/invest/components.tsx:34) | 1.8 |
| AnimatedComponent (react-native/Libraries/Animated/createAnimatedComponent.js:127) | 1.5 |
| View_withRef (react-native/Libraries/Components/View/View.js:52) | 1.3 |
| TextImpl (react-native/Libraries/Text/Text.js:50) | 1.3 |
| render (react-native-svg/src/elements/Path.tsx:19) | 1.2 |
| View_withRef (react-native/Libraries/Components/View/View.js:31) | 1.0 |
| forwardRef$argument_0 (lucide-react-native/dist/esm/Icon.mjs:92) | 0.9 |
| render (react-native-svg/src/elements/Line.tsx:30) | 0.8 |
| forwardRef$argument_0 (lucide-react-native/dist/esm/Icon.mjs:65) | 0.7 |
| CandleChart (apps/mobile/src/features/invest/components.tsx:55) | 0.5 |
| toNativeSvgAttributes (lucide-react-native/dist/esm/Icon.mjs:26) | 0.5 |
| render (react-native-svg/src/elements/G.tsx:39) | 0.4 |

| hottest leaves (self) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 13.5 |
| [HostFunction] cloneNodeWithNewProps | 4.1 |
| [GC Young Gen] | 3.3 |
| diffProperties (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:235) | 3.0 |
| propagateParentContextChanges (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:1930) | 2.7 |
| [HostFunction] createNode | 2.6 |
| [Native] hermesBuiltinCopyDataProperties | 2.0 |
| completeUnitOfWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:9597) | 1.8 |
| beginWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:6418) | 1.4 |
| [HostFunction] appendChild | 1.4 |
| reconcileChildFibersImpl (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:2983) | 1.3 |
| createWorkInProgress (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:10036) | 1.2 |

## kmpCore, renderOpt=on: 2 runs, 3830 samples every 10.5 ms, 162 batches

JS thread busy: 279 ms/s (28%); 69.9 ms per batch

| task | ms per batch | share of busy |
|---|---:|---:|
| React | 66.2 | 95% |
| touch dispatch | 1.4 | 2% |
| native events (DeviceEventEmitter) | 1.4 | 2% |
| other: global.queueMicrotask$argument_0 (react-native/Libraries/Core/Timers/immediateShim.js:47) | 0.5 | 1% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:263) | 0.2 | 0% |
| other: onBatch (apps/mobile/src/features/invest/InvestProvider.tsx:100) | 0.1 | 0% |
| GC (outside React) | 0.1 | 0% |
| other: scheduleMicrotask$argument_0 (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:2244) | 0.1 | 0% |
| other: finish (apps/mobile/src/bench/streamBench.tsx:295) | 0.1 | 0% |

| React, by phase | ms per batch | share of React |
|---|---:|---:|
| render (concurrent) | 38.9 | 59% |
| commit: mutation | 14.9 | 22% |
| render (sync) | 9.3 | 14% |
| passive effects | 1.6 | 2% |
| commit: layout effects | 0.8 | 1% |
| commit: other | 0.4 | 1% |
| React: other | 0.3 | 0% |

| React: native calls (leaf) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 14.2 |
| [HostFunction] cloneNodeWithNewProps | 4.4 |
| [HostFunction] createNode | 2.3 |
| [GC Young Gen] | 2.3 |
| [HostFunction] appendChild | 1.9 |
| [Native] hermesBuiltinCopyDataProperties | 1.7 |
| [Native] regExpPrototypeExec | 1.3 |
| [HostFunction] cloneNodeWithNewChildren | 0.9 |

| rendering in (inclusive) | ms per batch |
|---|---:|
| React's own reconciliation (no component frame) | 23.5 |
| diff (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:505) | 3.4 |
| AnimatedComponent (react-native/Libraries/Animated/createAnimatedComponent.js:127) | 1.9 |
| Sparkline (apps/mobile/src/features/invest/components.tsx:34) | 1.9 |
| render (react-native-svg/src/elements/Rect.tsx:35) | 1.8 |
| render (react-native-svg/src/elements/Path.tsx:19) | 1.1 |
| View_withRef (react-native/Libraries/Components/View/View.js:31) | 1.0 |
| MarketRow (apps/mobile/src/features/invest/InvestScreen.tsx:93) | 0.8 |
| View_withRef (react-native/Libraries/Components/View/View.js:52) | 0.8 |
| <global> (react-native-svg/src/elements/Rect.tsx:5) | 0.7 |
| forwardRef$argument_0 (lucide-react-native/dist/esm/Icon.mjs:92) | 0.6 |
| MarketRow (apps/mobile/src/features/invest/InvestScreen.tsx:52) | 0.5 |
| render (react-native-svg/src/elements/Svg.tsx:95) | 0.4 |
| <global> (react-native-svg/src/elements/Line.tsx:5) | 0.3 |
| render (react-native-svg/src/elements/G.tsx:39) | 0.3 |

| hottest leaves (self) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 14.2 |
| [HostFunction] cloneNodeWithNewProps | 4.4 |
| diffProperties (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:235) | 2.4 |
| [GC Young Gen] | 2.4 |
| [HostFunction] createNode | 2.3 |
| [HostFunction] appendChild | 1.9 |
| propagateParentContextChanges (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:1930) | 1.8 |
| [Native] hermesBuiltinCopyDataProperties | 1.7 |
| beginWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:6418) | 1.6 |
| completeUnitOfWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:9597) | 1.5 |
| [Native] regExpPrototypeExec | 1.3 |
| reconcileChildFibersImpl (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:2983) | 1.2 |

