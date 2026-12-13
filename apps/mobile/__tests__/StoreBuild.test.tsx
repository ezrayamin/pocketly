/**
 * @format
 */

import React from 'react';
import { Linking } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import { FAKE_OTP_CODE } from '@pocketly/core-contract';
import { verifyTestPhone } from '@pocketly/core-contract/src/testing/onboarding';
import App from '../App';
import { core } from '../src/core';

/**
 * Store builds (FR-DEV-01, ADR-0025): the bundle resolves `@pocketly/dev-tools` to disabled.ts
 * (metro.config.js), as Android -PproductionBuild and iOS POCKETLY_DEV_TOOLS=NO do. The native
 * switch stays ON here (jest.setup.js): the store bundle has to keep the menu and the links shut on
 * its own, without help from the runtime check.
 *
 * benchmarks/scripts/check-release-clean.sh store checks the real APKs for the same thing.
 */
jest.mock('@pocketly/dev-tools', () => jest.requireActual('../src/devtools/disabled'));
// If anything in the app still imported the menu or the links, it would fail here, not ship.
jest.mock('../src/features/devmenu/DevMenu', () => {
  throw new Error('a store bundle imported DevMenu');
});
jest.mock('../src/features/devmenu/devLinks', () => {
  throw new Error('a store bundle imported devLinks');
});
jest.mock('../src/features/devmenu/devLinkQueue', () => {
  throw new Error('a store bundle imported devLinkQueue');
});

const GOOD = '482915';
const INCOMING = 'pocketly://dev/incoming';
const RESET = 'pocketly://dev/reset';

type Tree = ReactTestRenderer.ReactTestRenderer;

let initialUrl: string | null;
let urlListeners: ((event: { url: string }) => void)[];

function has(tree: Tree, testID: string): boolean {
  return tree.root.findAll((n) => n.props.testID === testID).length > 0;
}

const flat = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(flat).join('') : '');

function text(tree: Tree, testID: string): string {
  return flat(tree.root.findAll((n) => n.props.testID === testID && typeof n.type === 'string')[0].props.children);
}

/** Every string the tree renders. */
function allText(tree: Tree): string {
  return tree.root
    .findAll((n) => typeof n.type === 'string')
    .map((n) => flat(n.props.children))
    .join('\n');
}

async function settle() {
  await ReactTestRenderer.act(async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
  });
}

async function until(tree: Tree, condition: () => boolean, timeoutMs = 5_000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for the UI');
    await settle();
  }
}

async function launch(): Promise<Tree> {
  let tree!: Tree;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  await until(tree, () => !has(tree, 'auth-checking'));
  return tree;
}

async function press(tree: Tree, testID: string) {
  await ReactTestRenderer.act(async () => {
    tree.root.findAll((n) => n.props.testID === testID && typeof n.props.onPress === 'function')[0].props.onPress();
  });
}

async function typeDigits(tree: Tree, digits: string) {
  for (const digit of digits) await press(tree, `pin-key-${digit}`);
}

async function unlock(tree: Tree) {
  await typeDigits(tree, GOOD);
  await until(tree, () => has(tree, 'balance') && !has(tree, 'unlock'));
  await settle();
}

let phones = 0;
const nextPhone = () => `+62812347${String(10000 + ++phones)}`;

beforeEach(() => {
  initialUrl = null;
  urlListeners = [];
  jest.spyOn(Linking, 'getInitialURL').mockImplementation(() => Promise.resolve(initialUrl));
  jest.spyOn(Linking, 'addEventListener').mockImplementation((_type, listener) => {
    urlListeners.push(listener as (event: { url: string }) => void);
    return { remove: () => urlListeners.splice(urlListeners.indexOf(listener as (event: { url: string }) => void), 1) };
  });
});

afterEach(() => jest.restoreAllMocks());

describe('store build: the developer menu and links stay shut', () => {
  beforeEach(async () => {
    await core.resetAuth();
    await verifyTestPhone(core, nextPhone());
    await core.setPin(GOOD);
  });

  it('7 taps (and more) on the version open nothing and hint nothing', async () => {
    const tree = await launch();
    await unlock(tree);
    await press(tree, 'tab-profile');
    const version = tree.root.findByProps({ testID: 'app-version' });
    await ReactTestRenderer.act(async () => {
      for (let i = 0; i < 10; i++) version.props.onPress();
    });
    await settle();
    expect(has(tree, 'devmenu-close')).toBe(false);
    expect(allText(tree)).not.toMatch(/developer menu/i);
    tree.unmount();
  });

  it('pocketly://dev links do nothing: on a cold start, and while running', async () => {
    const incoming = jest.spyOn(core, 'simulateIncomingTransfer');
    const reset = jest.spyOn(core, 'resetData');
    initialUrl = INCOMING;
    const tree = await launch();
    await unlock(tree);
    // React Navigation listens for links too (useLinking); the app's own queue doesn't exist here.
    // Deliver them as the OS would, to whatever listens.
    await ReactTestRenderer.act(async () => {
      for (const listener of [...urlListeners]) {
        listener({ url: INCOMING });
        listener({ url: RESET });
      }
    });
    await settle();
    expect(incoming).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
    tree.unmount();
  });
});

describe('store build: onboarding shows no demo code', () => {
  beforeEach(async () => {
    await core.resetAuth();
  });

  it('the OTP screen has no hint, and the code still works (the README gives it)', async () => {
    const tree = await launch();
    const phone = nextPhone();
    await typeDigits(tree, `0${phone.slice(3)}`);
    await press(tree, 'phone-send');
    await until(tree, () => has(tree, 'onboarding-otp'));
    expect(text(tree, 'otp-message').trim()).toBe('');
    expect(allText(tree)).not.toContain(FAKE_OTP_CODE);
    await typeDigits(tree, FAKE_OTP_CODE);
    await press(tree, 'otp-verify');
    await until(tree, () => !has(tree, 'onboarding-otp'));
    tree.unmount();
  });
});

// Node's process (Jest runs metro.config.js under Node); the app's tsconfig has no Node types.
declare const process: { env: Record<string, string | undefined> };

describe('store bundles resolve @pocketly/dev-tools to disabled.ts (metro.config.js)', () => {
  type Resolve = (context: unknown, moduleName: string, platform: string | null) => unknown;
  const resolveWith = (config: { resolver: { resolveRequest: Resolve } }, name: string) =>
    config.resolver.resolveRequest({ resolveRequest: (_c: unknown, n: string) => n }, name, 'android');

  it('Android: the store configs (-PproductionBuild) pick disabled.ts; the demo configs pick index.ts', () => {
    for (const store of ['../metro.store.config.js', '../metro.kmp.store.config.js']) {
      expect(resolveWith(require(store), '@pocketly/dev-tools')).toMatch(/src\/devtools\/disabled\.ts$/);
    }
    for (const demo of ['../metro.kmp.config.js', '../metro.bench.config.js', '../metro.kmp.bench.config.js']) {
      expect(resolveWith(require(demo), '@pocketly/dev-tools')).toMatch(/src\/devtools\/index\.ts$/);
    }
  });

  it('iOS: POCKETLY_DEV_TOOLS=NO in the bundle phase picks disabled.ts; unset or YES picks index.ts', () => {
    const saved = process.env.POCKETLY_DEV_TOOLS;
    const load = (value: string | undefined) => {
      if (value === undefined) delete process.env.POCKETLY_DEV_TOOLS;
      else process.env.POCKETLY_DEV_TOOLS = value;
      let config: { resolver: { resolveRequest: Resolve } } | undefined;
      jest.isolateModules(() => {
        config = require('../metro.config');
      });
      return resolveWith(config!, '@pocketly/dev-tools');
    };
    try {
      expect(load('NO')).toMatch(/src\/devtools\/disabled\.ts$/);
      expect(load('YES')).toMatch(/src\/devtools\/index\.ts$/);
      expect(load(undefined)).toMatch(/src\/devtools\/index\.ts$/);
    } finally {
      if (saved === undefined) delete process.env.POCKETLY_DEV_TOOLS;
      else process.env.POCKETLY_DEV_TOOLS = saved;
    }
  });

  it('a store bundle with the benchmark harness is refused', () => {
    const { createConfig } = require('../metro.config');
    expect(() => createConfig('js', { bench: true, store: true })).toThrow(/exclude each other/);
  });
});
