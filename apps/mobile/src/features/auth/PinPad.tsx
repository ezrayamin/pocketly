import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Pressable, Text, View } from 'react-native';
import { PIN_LENGTH } from '@pocketly/core-contract';
import { Delete } from '../../components/icons';
import { radius, spacing, type } from '../../theme/tokens';
import { digitsEnteredLabel } from './pinCopy';
import { FONT_CAP } from '../../theme/scale';
import { makeStyles, useTheme } from '../../theme/theme';
import { useReducedMotion } from '../../theme/motion';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

/**
 * Six dots in a pill, for the digits entered so far, with a caption under them. Screen readers
 * hear "3 of 6 digits entered", never the digits. While the PIN is being checked (`busy`) the
 * dots stay full and a spinner replaces the caption; each new `shakeToken` shakes them (a wrong
 * or refused PIN).
 */
export function PinDots({ count, busy, shakeToken }: { count: number; busy: boolean; shakeToken: number }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const shake = useRef(new Animated.Value(0)).current;
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (shakeToken === 0 || reducedMotion) return; // the wrong-PIN message says it without moving
    shake.setValue(0);
    Animated.sequence(
      [10, -10, 8, -8, 4, 0].map((toValue) => Animated.timing(shake, { toValue, duration: 45, useNativeDriver: true })),
    ).start();
  }, [shakeToken, shake, reducedMotion]);

  useEffect(() => {
    if (count > 0) AccessibilityInfo.announceForAccessibility(digitsEnteredLabel(count));
  }, [count]);

  return (
    <View style={styles.dotsRow}>
      <Animated.View
        style={[styles.dots, { transform: [{ translateX: shake }] }]}
        accessible
        accessibilityLabel={busy ? 'Checking your PIN' : digitsEnteredLabel(count)}
        accessibilityLiveRegion="polite"
        testID="pin-dots"
      >
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <View key={i} style={[styles.dot, i < count && styles.dotFilled]} />
        ))}
      </Animated.View>
      <View style={styles.caption}>
        {busy ? (
          <ActivityIndicator color={colors.primary} size="small" testID="pin-busy" />
        ) : (
          <Text style={styles.captionText}>ENTER {PIN_LENGTH}-DIGIT PIN</Text>
        )}
      </View>
    </View>
  );
}

export interface PinPadAction {
  label: string;
  onPress: () => void;
  testID: string;
}

/**
 * The in-app keypad. PINs never go through the system keyboard: a third-party keyboard could
 * learn or log them. Keys are labelled with their digit (a blind user has to find "5"); what was
 * entered is only ever announced as a count (PinDots). Disabled while busy or locked out.
 */
export function PinPad({
  onDigit,
  onErase,
  disabled,
  action,
}: {
  onDigit: (digit: string) => void;
  onErase: () => void;
  disabled: boolean;
  /** Bottom-left key, e.g. "Forgot PIN". */
  action?: PinPadAction;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const key = (digit: string) => (
    <Pressable
      key={digit}
      style={({ pressed }) => [styles.key, styles.digitKey, pressed && styles.keyPressed, disabled && styles.keyDisabled]}
      onPress={() => onDigit(digit)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={digit}
      accessibilityState={{ disabled }}
      testID={`pin-key-${digit}`}
    >
      <Text style={styles.keyText} maxFontSizeMultiplier={FONT_CAP.display}>{digit}</Text>
    </Pressable>
  );

  return (
    <View style={styles.pad}>
      {[0, 3, 6].map((row) => (
        <View key={row} style={styles.row}>
          {KEYS.slice(row, row + 3).map(key)}
        </View>
      ))}
      <View style={styles.row}>
        {action ? (
          <Pressable
            style={({ pressed }) => [styles.key, styles.sideKey, pressed && styles.keyPressed]}
            onPress={action.onPress}
            accessibilityRole="button"
            testID={action.testID}
          >
            <Text style={styles.actionText} maxFontSizeMultiplier={FONT_CAP.control}>{action.label}</Text>
          </Pressable>
        ) : (
          <View style={styles.key} />
        )}
        {key('0')}
        <Pressable
          style={({ pressed }) => [styles.key, styles.sideKey, pressed && styles.keyPressed, disabled && styles.keyDisabled]}
          onPress={onErase}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel="Delete last digit"
          accessibilityState={{ disabled }}
          testID="pin-key-erase"
        >
          <Delete color={colors.textPrimary} size={24} />
        </Pressable>
      </View>
    </View>
  );
}

const KEY_HEIGHT = 64;

const useStyles = makeStyles((colors) => ({
  dotsRow: { alignItems: 'center', gap: spacing.sm },
  dots: {
    flexDirection: 'row',
    gap: spacing.lg,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.border },
  dotFilled: { backgroundColor: colors.primary },
  caption: { minHeight: 20, justifyContent: 'center' },
  captionText: { ...type.overline, color: colors.textMuted },
  pad: { gap: spacing.md },
  row: { flexDirection: 'row', gap: spacing.md },
  key: {
    flex: 1,
    height: KEY_HEIGHT,
    borderRadius: radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  digitKey: { backgroundColor: colors.surface },
  sideKey: { backgroundColor: 'transparent' },
  keyPressed: { backgroundColor: colors.surfaceRaised },
  keyDisabled: { opacity: 0.35 },
  keyText: { fontSize: 28, fontWeight: '500', color: colors.textPrimary },
  actionText: { ...type.caption, fontWeight: '600', color: colors.textPrimary, textAlign: 'center' },
}));
