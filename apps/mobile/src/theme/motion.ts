import { useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * The system's "Reduce motion" setting (iOS: Accessibility → Motion; Android: "Remove animations").
 * One subscription for the app, shared by every animated component: a row in the price list reads
 * it without a native call of its own. Changes apply live.
 *
 * With it on, decorative motion is off: the PIN shake, the processing ring's spin, the success
 * check's spring and the price flash. What they meant is still said another way (the wrong-PIN
 * message, "Sending $20.00", the result title, the new price).
 */
let reduced = false;
const listeners = new Set<() => void>();
let started = false;

function start() {
  if (started) return;
  started = true;
  AccessibilityInfo.isReduceMotionEnabled().then(
    (on) => set(on),
    () => {},
  );
  AccessibilityInfo.addEventListener('reduceMotionChanged', set);
}

function set(on: boolean) {
  if (on === reduced) return;
  reduced = on;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while the system asks for reduced motion. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, () => reduced);
}

// Ask at load (app start), so the first screen that animates already knows the answer.
start();

/** For tests: forget the cached value and subscription. */
export function resetReducedMotionForTests() {
  reduced = false;
  started = false;
  listeners.clear();
}
