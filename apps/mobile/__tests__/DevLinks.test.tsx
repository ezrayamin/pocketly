/**
 * @format
 */

import React from 'react';
import { Alert, AppState, Linking, type AppStateStatus } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import { verifyTestPhone } from '@pocketly/core-contract/src/testing/onboarding';
import App from '../App';
import { core } from '../src/core';

/**
 * pocketly://dev/... links (ADR-0008, devLinkQueue.ts) fire exactly once, and only into an
 * unlocked app: opened on a cold start, while running, while re-locked; the same link twice on
 * purpose fires twice; a link waiting behind the lock is dropped by logout.
 */

const GOOD = '482915';
const INCOMING = 'pocketly://dev/incoming';

type Tree = ReactTestRenderer.ReactTestRenderer;

let initialUrl: string | null;
let urlListeners: ((event: { url: string }) => void)[];
let appStateListeners: ((state: AppStateStatus) => void)[];
let incoming: jest.SpyInstance;

function has(tree: Tree, testID: string): boolean {
  return tree.root.findAll((n) => n.props.testID === testID).length > 0;
}

/** Waits for async core work (PBKDF2 runs on libuv's thread pool) to land in the tree. */
async function until(tree: Tree, condition: () => boolean, timeoutMs = 5_000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for the UI');
    await settle();
  }
}

async function settle() {
  await ReactTestRenderer.act(async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
  });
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

async function enterPin(tree: Tree, pin: string) {
  await typeDigits(tree, pin);
  await until(tree, () => !has(tree, 'pin-busy'));
}

async function unlock(tree: Tree) {
  await enterPin(tree, GOOD);
  await until(tree, () => has(tree, 'balance') && !has(tree, 'unlock'));
  await settle();
}

/** The OS delivering a link to the running app. */
async function open(url: string) {
  await ReactTestRenderer.act(async () => {
    for (const listener of [...urlListeners]) listener({ url });
  });
  await settle();
}

async function appState(state: AppStateStatus) {
  await ReactTestRenderer.act(async () => {
    for (const listener of [...appStateListeners]) listener(state);
  });
  await settle();
}

let phones = 0;
const nextPhone = () => `+62812346${String(10000 + ++phones)}`;

beforeEach(async () => {
  await core.resetAuth();
  await verifyTestPhone(core, nextPhone());
  await core.setPin(GOOD);
  await core.setAutoLockTimeout(0); // every return from the background locks
  initialUrl = null;
  urlListeners = [];
  appStateListeners = [];
  jest.spyOn(Linking, 'getInitialURL').mockImplementation(() => Promise.resolve(initialUrl));
  jest.spyOn(Linking, 'addEventListener').mockImplementation((_type, listener) => {
    urlListeners.push(listener as (event: { url: string }) => void);
    return { remove: () => urlListeners.splice(urlListeners.indexOf(listener as (event: { url: string }) => void), 1) };
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListeners.push(listener as (state: AppStateStatus) => void);
    return { remove: () => appStateListeners.splice(appStateListeners.indexOf(listener as (state: AppStateStatus) => void), 1) };
  });
  incoming = jest.spyOn(core, 'simulateIncomingTransfer');
});

afterEach(() => jest.restoreAllMocks());

describe('dev links fire exactly once, after unlock', () => {
  it('cold start (getInitialURL): nothing runs behind the lock screen, then once after unlock', async () => {
    initialUrl = INCOMING;
    const tree = await launch();
    expect(has(tree, 'unlock')).toBe(true);
    await settle();
    expect(incoming).not.toHaveBeenCalled();
    await unlock(tree);
    await until(tree, () => incoming.mock.calls.length > 0);
    await settle();
    expect(incoming).toHaveBeenCalledTimes(1);
    tree.unmount();
  });

  it('cold start delivered both ways (iOS: getInitialURL and a url event): once; opening it again fires again', async () => {
    initialUrl = INCOMING;
    const tree = await launch();
    await open(INCOMING); // the same launch link, as the first url event, before unlock
    expect(incoming).not.toHaveBeenCalled();
    await unlock(tree);
    await until(tree, () => incoming.mock.calls.length > 0);
    await settle();
    expect(incoming).toHaveBeenCalledTimes(1);
    await open(INCOMING); // a later, deliberate open is not the cold-start pair
    await until(tree, () => incoming.mock.calls.length > 1);
    expect(incoming).toHaveBeenCalledTimes(2);
    tree.unmount();
  });

  it('cold start, url event only (before unlock): once after unlock', async () => {
    const tree = await launch();
    await open(INCOMING);
    expect(incoming).not.toHaveBeenCalled();
    await unlock(tree);
    await until(tree, () => incoming.mock.calls.length > 0);
    await settle();
    expect(incoming).toHaveBeenCalledTimes(1);
    tree.unmount();
  });

  it('while running and unlocked: once, at once', async () => {
    const tree = await launch();
    await unlock(tree);
    await open(INCOMING);
    await until(tree, () => incoming.mock.calls.length > 0);
    await settle();
    expect(incoming).toHaveBeenCalledTimes(1);
    tree.unmount();
  });

  it('while re-locked: waits for the unlock, then once', async () => {
    const tree = await launch();
    await unlock(tree);
    await appState('background');
    await appState('active');
    expect(has(tree, 'unlock')).toBe(true);
    await open(INCOMING);
    await settle();
    expect(incoming).not.toHaveBeenCalled();
    await unlock(tree);
    await until(tree, () => incoming.mock.calls.length > 0);
    await settle();
    expect(incoming).toHaveBeenCalledTimes(1);
    tree.unmount();
  });

  it('the same link opened twice on purpose fires twice', async () => {
    const tree = await launch();
    await unlock(tree);
    await open(INCOMING);
    await open(INCOMING);
    await until(tree, () => incoming.mock.calls.length > 1);
    await settle();
    expect(incoming).toHaveBeenCalledTimes(2);
    tree.unmount();
  });

  it('a link waiting behind the lock is dropped by logout ("Forgot PIN"), never fired into the next onboarding', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find((b) => b.style === 'destructive')?.onPress?.();
    });
    const tree = await launch();
    await unlock(tree);
    await appState('background');
    await appState('active');
    await open(INCOMING); // waits behind the lock screen
    await press(tree, 'pin-forgot');
    await until(tree, () => has(tree, 'onboarding-phone'));

    // Onboard again: phone, OTP, PIN twice.
    const phone = nextPhone();
    await typeDigits(tree, `0${phone.slice(3)}`);
    await press(tree, 'phone-send');
    await until(tree, () => has(tree, 'onboarding-otp'));
    await typeDigits(tree, '123456');
    await press(tree, 'otp-verify');
    await until(tree, () => has(tree, 'create-pin'));
    await enterPin(tree, GOOD);
    await enterPin(tree, GOOD);
    await until(tree, () => has(tree, 'balance') || has(tree, 'biometric-offer'));
    if (has(tree, 'biometric-offer')) await press(tree, 'biometric-offer-skip');
    await until(tree, () => has(tree, 'balance') && !has(tree, 'biometric-offer'));
    await settle();
    expect(incoming).not.toHaveBeenCalled();

    // The new session's own links still work.
    await open(INCOMING);
    await until(tree, () => incoming.mock.calls.length > 0);
    expect(incoming).toHaveBeenCalledTimes(1);
    tree.unmount();
  }, 30_000); // four PBKDF2 runs
});
