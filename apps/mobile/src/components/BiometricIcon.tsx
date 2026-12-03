import React from 'react';
import type { BiometricKind } from '@pocketly/core-contract';
import { Fingerprint, ScanFace } from './icons';

/**
 * The sensor's icon: a face for Face ID / face unlock, a fingerprint otherwise. Decorative: the
 * button or text next to it names the sensor (biometricNoun), so screen readers skip it.
 */
export function BiometricIcon({ kind, color, size }: { kind: BiometricKind | undefined; color: string; size: number }) {
  const Icon = kind === 'FACE' ? ScanFace : Fingerprint;
  return <Icon color={color} size={size} testID={kind === 'FACE' ? 'biometric-icon-face' : 'biometric-icon-fingerprint'} />;
}
