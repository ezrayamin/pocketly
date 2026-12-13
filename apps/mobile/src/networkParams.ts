import { CoreError } from '@pocketly/core-contract';
import type { NetworkSimulation } from '@pocketly/core-contract';
import { core } from './core';

/**
 * The fake backend's network simulation from string params: shared by the `pocketly://dev/network`
 * link (devLinks.ts, demo bundles only) and the benchmark launch arguments (launchArgs.ts), so it
 * lives outside the developer tools that store bundles leave out (ADR-0025).
 */
const NUMBER_PARAMS = [
  'failureRatePercent',
  'normalLatencyMs',
  'readTimeoutMs',
  'writeTimeoutMs',
  'seed',
  'topUpProcessingMs',
] as const;
const BOOLEAN_PARAMS = ['declineTopUps'] as const;

/**
 * Applies network params (`mode`, NUMBER_PARAMS and BOOLEAN_PARAMS, as strings) on top of the current
 * simulation. Shared with launch arguments. Throws CoreError(INVALID_ARGUMENT) on bad values.
 */
export function applyNetworkParams(params: Readonly<Record<string, string>>): NetworkSimulation {
  const next: NetworkSimulation = { ...core.getNetworkSimulation() };
  if (params.mode) next.mode = params.mode as NetworkSimulation['mode'];
  for (const key of NUMBER_PARAMS) {
    if (params[key] !== undefined) next[key] = Number(params[key]);
  }
  for (const key of BOOLEAN_PARAMS) {
    if (params[key] === 'true' || params[key] === 'false') next[key] = params[key] === 'true';
    else if (params[key] !== undefined) throw new CoreError('INVALID_ARGUMENT', `${key} must be true or false`);
  }
  core.setNetworkSimulation(next); // validates
  return core.getNetworkSimulation();
}
