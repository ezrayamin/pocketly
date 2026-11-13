## jsCore, renderOpt=off: 2 runs, 3801 samples every 10.5 ms, 162 batches

JS thread busy: 378 ms/s (38%); 94.9 ms per batch

| task | ms per batch | share of busy |
|---|---:|---:|
| React | 66.1 | 70% |
| native events (DeviceEventEmitter) | 25.6 | 27% |
| GC (outside React) | 1.4 | 2% |
| touch dispatch | 1.0 | 1% |
| other: global.queueMicrotask$argument_0 (react-native/Libraries/Core/Timers/immediateShim.js:47) | 0.3 | 0% |
| other: flush (packages/core-js/src/sync/priceSources.ts:180) | 0.2 | 0% |
| other: flush (packages/core-js/src/sync/priceSources.ts:179) | 0.1 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:293) | 0.1 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:294) | 0.1 | 0% |

| React, by phase | ms per batch | share of React |
|---|---:|---:|
| render (sync) | 49.3 | 75% |
| commit: mutation | 14.4 | 22% |
| passive effects | 2.1 | 3% |
| commit: layout effects | 0.3 | 0% |

| React: native calls (leaf) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 13.7 |
| [HostFunction] createNode | 2.5 |
| [GC Young Gen] | 2.3 |
| [HostFunction] cloneNodeWithNewChildren | 1.5 |
| [Native] regExpPrototypeExec | 1.4 |
| [Native] hermesBuiltinCopyDataProperties | 1.4 |
| [HostFunction] cloneNodeWithNewProps | 1.4 |
| [HostFunction] appendChild | 1.2 |

| rendering in (inclusive) | ms per batch |
|---|---:|
| React's own reconciliation (no component frame) | 21.9 |
| diff (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:505) | 4.9 |
| Sparkline (apps/mobile/src/features/invest/components.tsx:34) | 2.1 |
| AnimatedComponent (react-native/Libraries/Animated/createAnimatedComponent.js:127) | 1.8 |
| render (react-native-svg/src/elements/Path.tsx:19) | 1.2 |
| render (react-native-svg/src/elements/Rect.tsx:35) | 1.2 |
| View_withRef (react-native/Libraries/Components/View/View.js:52) | 1.0 |
| TextImpl (react-native/Libraries/Text/Text.js:50) | 0.9 |
| forwardRef$argument_0 (lucide-react-native/dist/esm/Icon.mjs:92) | 0.9 |
| render (react-native-svg/src/elements/Line.tsx:30) | 0.8 |
| MarketRow (apps/mobile/src/features/invest/InvestScreen.tsx:102) | 0.7 |
| View_withRef (react-native/Libraries/Components/View/View.js:31) | 0.5 |
| CandleChart (apps/mobile/src/features/invest/components.tsx:55) | 0.5 |
| <global> (react-native-svg/src/elements/Rect.tsx:5) | 0.4 |
| View_withRef (react-native/Libraries/Components/View/View.js:120) | 0.4 |

| hottest leaves (self) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 13.7 |
| diffProperties (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:235) | 3.8 |
| [GC Young Gen] | 3.8 |
| [Native] regExpPrototypeExec | 2.6 |
| constructor (react-native/src/private/webapis/dom/events/Event.js:90) | 2.5 |
| [HostFunction] createNode | 2.5 |
| metroRequire (metro-runtime/src/polyfills/require.js:61) | 2.3 |
| [Native] jsonParse | 2.2 |
| propagateParentContextChanges (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:1930) | 2.1 |
| completeUnitOfWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:9597) | 2.1 |
| createWorkInProgress (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:10036) | 1.8 |
| beginWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:6418) | 1.8 |

## jsCore, renderOpt=on: 2 runs, 3831 samples every 10.4 ms, 162 batches

JS thread busy: 305 ms/s (31%); 76.3 ms per batch

| task | ms per batch | share of busy |
|---|---:|---:|
| React | 41.4 | 54% |
| native events (DeviceEventEmitter) | 31.7 | 42% |
| touch dispatch | 1.2 | 2% |
| GC (outside React) | 1.2 | 2% |
| other: flush (packages/core-js/src/sync/priceSources.ts:179) | 0.5 | 1% |
| other: global.queueMicrotask$argument_0 (react-native/Libraries/Core/Timers/immediateShim.js:47) | 0.3 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:297) | 0.1 | 0% |

| React, by phase | ms per batch | share of React |
|---|---:|---:|
| render (concurrent) | 16.4 | 40% |
| commit: mutation | 12.4 | 30% |
| render (sync) | 10.4 | 25% |
| passive effects | 1.0 | 2% |
| React: other | 0.7 | 2% |
| commit: layout effects | 0.3 | 1% |
| commit: other | 0.1 | 0% |

| React: native calls (leaf) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 12.2 |
| [HostFunction] createNode | 2.1 |
| [HostFunction] appendChild | 1.6 |
| [HostFunction] cloneNodeWithNewProps | 1.2 |
| [HostFunction] cloneNodeWithNewChildren | 1.0 |
| [Native] mapPrototypeGet | 0.6 |
| [GC Young Gen] | 0.6 |
| [Native] functionPrototypeBind | 0.5 |

| rendering in (inclusive) | ms per batch |
|---|---:|
| React's own reconciliation (no component frame) | 13.7 |
| AnimatedComponent (react-native/Libraries/Animated/createAnimatedComponent.js:127) | 1.6 |
| diff (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:505) | 1.6 |
| Sparkline (apps/mobile/src/features/invest/components.tsx:34) | 0.8 |
| LiveMarketRow (apps/mobile/src/features/invest/InvestScreen.tsx:126) | 0.6 |
| <global> (react-native-svg/src/elements/Rect.tsx:5) | 0.5 |
| render (react-native-svg/src/elements/Path.tsx:19) | 0.5 |
| View_withRef (react-native/Libraries/Components/View/View.js:31) | 0.5 |
| render (react-native-svg/src/elements/Rect.tsx:35) | 0.5 |
| render (react-native-svg/src/elements/G.tsx:40) | 0.5 |
| render (react-native-svg/src/elements/Svg.tsx:95) | 0.3 |
| TextImpl (react-native/Libraries/Text/Text.js:50) | 0.3 |
| Pressable (react-native/Libraries/Components/Pressable/Pressable.js:240) | 0.3 |
| Sparkline (apps/mobile/src/features/invest/components.tsx:21) | 0.3 |
| TextImpl (react-native/Libraries/Text/Text.js:192) | 0.3 |

| hottest leaves (self) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 12.2 |
| [Native] jsonParse | 3.0 |
| metroRequire (metro-runtime/src/polyfills/require.js:61) | 2.8 |
| [Native] regExpPrototypeExec | 2.1 |
| constructor (react-native/src/private/webapis/dom/events/Event.js:90) | 2.1 |
| [HostFunction] createNode | 2.1 |
| [GC Young Gen] | 1.8 |
| [HostFunction] appendChild | 1.6 |
| [Native] mapPrototypeGet | 1.5 |
| dispatch (react-native/src/private/webapis/dom/events/EventTarget.js:293) | 1.5 |
| [Native] arrayFrom | 1.4 |
| [Native] functionPrototypeBind | 1.4 |

## kmpCore, renderOpt=off: 2 runs, 3834 samples every 10.5 ms, 162 batches

JS thread busy: 280 ms/s (28%); 70.2 ms per batch

| task | ms per batch | share of busy |
|---|---:|---:|
| React | 67.1 | 96% |
| native events (DeviceEventEmitter) | 1.2 | 2% |
| touch dispatch | 1.2 | 2% |
| other: global.queueMicrotask$argument_0 (react-native/Libraries/Core/Timers/immediateShim.js:47) | 0.2 | 0% |
| GC (outside React) | 0.1 | 0% |
| other: onBatch (apps/mobile/src/features/invest/InvestProvider.tsx:103) | 0.1 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:294) | 0.1 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:293) | 0.1 | 0% |
| other: apply (apps/mobile/src/features/invest/InvestProvider.tsx:93) | 0.1 | 0% |
| other: onBatch (apps/mobile/src/features/invest/InvestProvider.tsx:91) | 0.1 | 0% |

| React, by phase | ms per batch | share of React |
|---|---:|---:|
| render (sync) | 50.1 | 75% |
| commit: mutation | 13.9 | 21% |
| passive effects | 2.2 | 3% |
| commit: layout effects | 0.6 | 1% |
| React: other | 0.3 | 0% |
| commit: other | 0.1 | 0% |

| React: native calls (leaf) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 13.1 |
| [GC Young Gen] | 2.4 |
| [HostFunction] cloneNodeWithNewProps | 2.3 |
| [HostFunction] createNode | 2.0 |
| [Native] hermesBuiltinCopyDataProperties | 1.5 |
| [HostFunction] appendChild | 1.2 |
| [Native] regExpPrototypeExec | 1.2 |
| [HostFunction] cloneNodeWithNewChildrenAndProps | 1.0 |

| rendering in (inclusive) | ms per batch |
|---|---:|
| React's own reconciliation (no component frame) | 23.5 |
| diff (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:505) | 4.6 |
| Sparkline (apps/mobile/src/features/invest/components.tsx:34) | 1.8 |
| AnimatedComponent (react-native/Libraries/Animated/createAnimatedComponent.js:127) | 1.6 |
| render (react-native-svg/src/elements/Rect.tsx:35) | 1.4 |
| render (react-native-svg/src/elements/Line.tsx:30) | 1.0 |
| render (react-native-svg/src/elements/Path.tsx:19) | 0.9 |
| <global> (react-native-svg/src/elements/Rect.tsx:5) | 0.8 |
| TextImpl (react-native/Libraries/Text/Text.js:50) | 0.7 |
| forwardRef$argument_0 (lucide-react-native/dist/esm/Icon.mjs:92) | 0.7 |
| Pressable (react-native/Libraries/Components/Pressable/Pressable.js:195) | 0.7 |
| render (react-native-svg/src/elements/Svg.tsx:95) | 0.5 |
| render (react-native-svg/src/elements/Svg.tsx:196) | 0.5 |
| toNativeSvgAttributes (lucide-react-native/dist/esm/Icon.mjs:26) | 0.5 |
| MarketRow (apps/mobile/src/features/invest/InvestScreen.tsx:53) | 0.5 |

| hottest leaves (self) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 13.1 |
| diffProperties (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:235) | 3.3 |
| [GC Young Gen] | 2.5 |
| [HostFunction] cloneNodeWithNewProps | 2.3 |
| completeUnitOfWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:9597) | 2.1 |
| propagateParentContextChanges (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:1930) | 2.1 |
| [HostFunction] createNode | 2.0 |
| beginWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:6418) | 1.7 |
| [Native] hermesBuiltinCopyDataProperties | 1.5 |
| reconcileChildFibersImpl (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:2983) | 1.4 |
| createWorkInProgress (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:10036) | 1.4 |
| [HostFunction] appendChild | 1.2 |

## kmpCore, renderOpt=on: 2 runs, 3800 samples every 10.7 ms, 162 batches

JS thread busy: 209 ms/s (21%); 52.4 ms per batch

| task | ms per batch | share of busy |
|---|---:|---:|
| React | 48.3 | 92% |
| native events (DeviceEventEmitter) | 1.4 | 3% |
| touch dispatch | 1.1 | 2% |
| other: onBatch (apps/mobile/src/features/invest/InvestProvider.tsx:104) | 0.9 | 2% |
| GC (outside React) | 0.3 | 1% |
| other: global.queueMicrotask$argument_0 (react-native/Libraries/Core/Timers/immediateShim.js:47) | 0.2 | 0% |
| other: setInterval$argument_0 (apps/mobile/src/bench/streamBench.tsx:293) | 0.1 | 0% |
| other: finish (apps/mobile/src/bench/streamBench.tsx:325) | 0.1 | 0% |

| React, by phase | ms per batch | share of React |
|---|---:|---:|
| render (concurrent) | 20.3 | 42% |
| commit: mutation | 14.9 | 31% |
| render (sync) | 10.7 | 22% |
| passive effects | 1.6 | 3% |
| commit: layout effects | 0.5 | 1% |
| commit: other | 0.2 | 0% |
| React: other | 0.1 | 0% |

| React: native calls (leaf) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 14.0 |
| [HostFunction] appendChild | 2.8 |
| [HostFunction] createNode | 2.0 |
| [GC Young Gen] | 1.7 |
| [HostFunction] cloneNodeWithNewProps | 1.2 |
| [HostFunction] cloneNodeWithNewChildren | 0.9 |
| [HostFunction] cloneNodeWithNewChildrenAndProps | 0.7 |
| [Native] hermesBuiltinCopyDataProperties | 0.6 |

| rendering in (inclusive) | ms per batch |
|---|---:|
| React's own reconciliation (no component frame) | 16.3 |
| diff (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:505) | 2.0 |
| AnimatedComponent (react-native/Libraries/Animated/createAnimatedComponent.js:127) | 1.4 |
| View_withRef (react-native/Libraries/Components/View/View.js:52) | 1.0 |
| TextImpl (react-native/Libraries/Text/Text.js:50) | 0.9 |
| Sparkline (apps/mobile/src/features/invest/components.tsx:34) | 0.9 |
| LiveMarketRow (apps/mobile/src/features/invest/InvestScreen.tsx:126) | 0.7 |
| View_withRef (react-native/Libraries/Components/View/View.js:31) | 0.4 |
| <global> (react-native-svg/src/elements/Rect.tsx:5) | 0.4 |
| render (react-native-svg/src/elements/Path.tsx:19) | 0.3 |
| <global> (react-native-svg/src/elements/Line.tsx:5) | 0.3 |
| Pressable (react-native/Libraries/Components/Pressable/Pressable.js:195) | 0.3 |
| Pressable (react-native/Libraries/Components/Pressable/Pressable.js:242) | 0.3 |
| render (react-native-svg/src/elements/Rect.tsx:35) | 0.3 |
| render (react-native-svg/src/elements/Line.tsx:30) | 0.3 |

| hottest leaves (self) | ms per batch |
|---|---:|
| [HostFunction] completeRoot | 14.0 |
| [HostFunction] appendChild | 2.8 |
| [HostFunction] createNode | 2.0 |
| [GC Young Gen] | 2.0 |
| propagateParentContextChanges (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:1930) | 1.7 |
| diffProperties (react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactNativeAttributePayload.js:235) | 1.3 |
| [HostFunction] cloneNodeWithNewProps | 1.2 |
| createWorkInProgress (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:10036) | 0.9 |
| [HostFunction] cloneNodeWithNewChildren | 0.9 |
| beginWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:6418) | 0.8 |
| completeUnitOfWork (react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:9597) | 0.8 |
| [HostFunction] cloneNodeWithNewChildrenAndProps | 0.7 |

