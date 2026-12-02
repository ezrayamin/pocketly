import React, { type ReactNode } from 'react';
import { ScrollView, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

/**
 * A screen body that lays out like a full-height View while it fits (so `justifyContent:
 * 'space-between'` still pins a keypad to the bottom), and scrolls once a larger system text
 * size makes it taller than the screen, instead of pushing the keypad and its button out of
 * reach (ADR-0024).
 */
export function FitScroll({ style, children, testID }: { style?: StyleProp<ViewStyle>; children: ReactNode; testID?: string }) {
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.content, style]}
      alwaysBounceVertical={false}
      keyboardShouldPersistTaps="handled"
      testID={testID}
    >
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { flexGrow: 1 },
});
