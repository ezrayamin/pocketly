/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { verifyTestPhone } from '@pocketly/core-contract/src/testing/onboarding';
import App from '../App';
import { core } from '../src/core';

/**
 * NFR-PERF-02's marks (bench/flowMarks.tsx, perf bundles only; tests resolve @pocketly/bench-app to
 * the perf module): one PIN unlock on a cold start records unlock-start → pin-verified →
 * home-shown → home-drawn, in that order, and Home's probe shows them for the runner
 * (benchmarks/scripts/nfr-perf-02-unlock.sh). Release and store bundles have none of it
 * (check-release-clean.sh's flow-marks marker).
 */
jest.setTimeout(20_000); // the unlock hashes the PIN (600,000 PBKDF2 iterations)

const GOOD = '482915';
type Tree = ReactTestRenderer.ReactTestRenderer;

function has(tree: Tree, testID: string): boolean {
  return tree.root.findAll((n) => n.props.testID === testID).length > 0;
}

async function settle() {
  await ReactTestRenderer.act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  });
}

async function until(tree: Tree, condition: () => boolean, timeoutMs = 10_000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for the UI');
    await settle();
  }
}

const probeLabel = (tree: Tree): string =>
  String(tree.root.findAll((n) => n.props.testID === 'unlock-marks' && typeof n.type === 'string')[0]?.props.accessibilityLabel ?? '');

it('a cold-start PIN unlock records its marks in order, and Home shows them', async () => {
  await core.resetAuth();
  await verifyTestPhone(core, '+6281234800001');
  await core.setPin(GOOD);

  let tree!: Tree;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  await until(tree, () => has(tree, 'unlock'));
  for (const digit of GOOD) {
    await ReactTestRenderer.act(async () => {
      tree.root.findAll((n) => n.props.testID === `pin-key-${digit}` && typeof n.props.onPress === 'function')[0].props.onPress();
    });
  }
  await until(tree, () => has(tree, 'balance') && probeLabel(tree).includes('home-drawn='));

  const marks = probeLabel(tree).replace(/^unlock-marks /, '').split(';');
  expect(marks.map((m) => m.split('=')[0])).toEqual(['unlock-start', 'pin-verified', 'home-shown', 'home-drawn']);
  const times = marks.map((m) => Number(m.split('=')[1]));
  for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThanOrEqual(times[i - 1]);
  tree.unmount();
});
