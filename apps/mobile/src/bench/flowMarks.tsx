import React, { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';

/**
 * BM-07 (docs/benchmarking.md §6): timestamps of the Send flow's steps, from
 * `performance.now()`. Perf bundles only: release resolves `@pocketly/bench-app` to
 * disabled.ts, where both exports do nothing.
 *
 * Each "-shown" mark fires in the screen's first effect once its data is on screen; each "-tap"
 * mark when the input is handled, so tap → shown is the app's own latency for a step whatever
 * the driver's pacing. The marks are not logged: the vivo V2538 rate-limits app logging
 * (persist.log.ratelimit) and dropped them. The result screen renders them instead, in an
 * element the runner reads with `uiautomator` once the measured part is over.
 */
declare const performance: { now(): number };
declare function requestAnimationFrame(callback: () => void): number;
declare function cancelAnimationFrame(handle: number): void;

let marks: string[] = [];

export function flowMark(name: string): void {
  if (name === 'send-tap') marks = []; // a new flow
  marks.push(`${name}=${performance.now().toFixed(1)}`);
}

/** On the result screen: the marks so far, as `name=ms;…`, for bm-07-flow.sh verify. */
export function FlowMarksProbe() {
  const [text, setText] = useState('');
  // A tick later: the result screen's own effect (its "result-shown-…" mark) runs after this one.
  useEffect(() => {
    const id = setTimeout(() => setText(marks.join(';')), 0);
    return () => clearTimeout(id);
  }, []);
  return (
    <Text style={styles.probe} accessibilityLabel={`flow-marks ${text}`} testID="flow-marks">
      .
    </Text>
  );
}

/**
 * NFR-PERF-02 (M5 Phase 4, benchmarking.md "NFR-PERF-02"): one unlock on a cold start, from the
 * lock screen to Home with its data drawn. Perf bundles only, like the Send marks above.
 *
 *   unlock-start        PIN: the 6th digit is handled (UnlockScreen's onComplete)
 *   biometric-start     biometrics: the core is asked (the system prompt opens)
 *   pin-verified        the core says UNLOCKED (PIN: after the PBKDF2 hash)
 *   biometric-verified  the core says UNLOCKED (biometrics: prompt, signature and its check done)
 *   home-shown          Home's first effect with its data (wallet, recent activity) on screen
 *   home-drawn          the next frame after home-shown (requestAnimationFrame)
 *
 * Every mark is `performance.now()` in JS, so touch → JS dispatch (before unlock-start) and the
 * system prompt itself (inside biometric-start → biometric-verified) are not in the numbers. The
 * marks are kept for one unlock and shown on Home by UnlockMarksProbe, which the runner reads with
 * `uiautomator` (the vivo rate-limits app logs).
 */
let unlockMarks: string[] = [];

export function unlockMark(name: string): void {
  if (name === 'unlock-start' || name === 'biometric-start') unlockMarks = [];
  if (unlockMarks.some((m) => m.startsWith(`${name}=`))) return; // first only (Home re-renders)
  unlockMarks.push(`${name}=${performance.now().toFixed(1)}`);
}

/** On Home: the unlock's marks, as `name=ms;…`, once home-drawn is in. */
export function UnlockMarksProbe() {
  const [text, setText] = useState('');
  useEffect(() => {
    let frame = 0;
    const poll = () => {
      if (unlockMarks.some((m) => m.startsWith('home-drawn='))) setText(unlockMarks.join(';'));
      else frame = requestAnimationFrame(poll);
    };
    frame = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <Text style={styles.probe} accessibilityLabel={`unlock-marks ${text}`} testID="unlock-marks">
      .
    </Text>
  );
}

const styles = StyleSheet.create({
  // Tiny and nearly transparent: off the user's eye, but still in the accessibility tree.
  probe: { position: 'absolute', left: 0, bottom: 0, width: 2, height: 2, opacity: 0.02, fontSize: 1 },
});
