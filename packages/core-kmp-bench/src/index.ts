import { NitroModules } from 'react-native-nitro-modules';
import { CoreError, DEFAULT_PRICE_BATCH_INTERVAL_MS, DEFAULT_PRICE_TICKS_PER_SYMBOL_PER_SECOND, toCoreError } from '@pocketly/core-contract';
import type { BenchCore, Core, IngestResult, PriceStreamOptions } from '@pocketly/core-contract';
import type { PocketlyBench } from './specs/PocketlyBench.nitro';

export type { PocketlyBench } from './specs/PocketlyBench.nitro';

function rethrow(e: unknown): never {
  throw toCoreError(e);
}

/**
 * BenchCore for kmpCore (perf bundles only: `@pocketly/bench-impl`, metro.config.js). The Nitro
 * object works on the process's one `PocketlyCore`, so `_core` is not needed here.
 */
export function createBench(_core: Core): BenchCore {
  const native = NitroModules.createHybridObject<PocketlyBench>('PocketlyBench');
  return {
    // Straight through: it can't throw, and BM-06 times exactly this path.
    echo: (value: number) => native.echo(value),
    formatMoneyBatch(minors: number[]): string[] {
      try {
        return native.formatMoneyBatch(minors);
      } catch (e) {
        throw toCoreError(e);
      }
    },
    ingestTransactions: (json: string): Promise<IngestResult> => native.ingestTransactions(json).catch(rethrow),
    stageIngestPayload: (json: string) => native.stageIngestPayload(json).catch(rethrow),
    ingestStaged: (): Promise<IngestResult> => native.ingestStaged().catch(rethrow),
    lastComputeMs: () => native.lastComputeMs(),
    lastStorageMs: () => native.lastStorageMs(),
    pbkdf2WhatIf: (password: string, saltHex: string, iterations: number) =>
      native.pbkdf2WhatIf(password, saltHex, iterations).catch(rethrow),
    async prepareStream(symbols: string[], options: PriceStreamOptions): Promise<void> {
      // Defaults here, validation in Kotlin, as Core.subscribePrices (core-kmp/src/index.ts).
      if ((options.source ?? 'SIMULATED') !== 'SIMULATED') throw new CoreError('INVALID_ARGUMENT', 'prepareStream stages a SIMULATED feed');
      return native
        .prepareStream(
          symbols,
          options.ticksPerSymbolPerSecond ?? DEFAULT_PRICE_TICKS_PER_SYMBOL_PER_SECOND,
          options.batchIntervalMs ?? DEFAULT_PRICE_BATCH_INTERVAL_MS,
          options.durationMs,
          options.seed ?? 1,
        )
        .catch(rethrow);
    },
    usePriceServer(streamUrl: string, restUrl: string): void {
      try {
        native.usePriceServer(streamUrl, restUrl);
      } catch (e) {
        throw toCoreError(e);
      }
    },
  };
}
