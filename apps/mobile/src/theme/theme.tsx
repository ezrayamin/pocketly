import React, { createContext, useContext, useMemo, type ReactNode } from 'react';
import { StatusBar, StyleSheet, useColorScheme } from 'react-native';
import { palettes, type Palette, type Scheme } from './tokens';

/**
 * The app's theme follows the system appearance, live (ADR-0023). With no system preference
 * the app is dark, as it was before light mode existed.
 */
const SchemeContext = createContext<Scheme>('dark');

export function ThemeProvider({ scheme, children }: { scheme?: Scheme; children: ReactNode }) {
  const system = useColorScheme();
  const value: Scheme = scheme ?? (system === 'light' ? 'light' : 'dark');
  return <SchemeContext.Provider value={value}>{children}</SchemeContext.Provider>;
}

export interface Theme {
  scheme: Scheme;
  colors: Palette;
}

/** The current palette, for colors passed as props (icons, placeholders, SVG). */
export function useTheme(): Theme {
  const scheme = useContext(SchemeContext);
  return useMemo(() => ({ scheme, colors: palettes[scheme] }), [scheme]);
}

/**
 * Replaces a module-level `StyleSheet.create`: `const useStyles = makeStyles((colors) => ({ … }))`,
 * then `const styles = useStyles()` in the component. Each theme's sheet is created the first
 * time that theme is used and cached, so a render costs a context read and a lookup.
 */
type Styles = Parameters<typeof StyleSheet.create>[0]; // RN's internal constraint, as StyleSheet.create's

export function makeStyles<S extends Styles>(factory: (colors: Palette) => S & Styles): () => Readonly<S> {
  const cache: Partial<Record<Scheme, Readonly<S>>> = {};
  return function useStyles(): Readonly<S> {
    const scheme = useContext(SchemeContext);
    const cached = cache[scheme];
    if (cached) return cached;
    const sheet = StyleSheet.create(factory(palettes[scheme]));
    cache[scheme] = sheet;
    return sheet;
  };
}

/** Status bar icons that read on the current background. */
export function ThemedStatusBar() {
  const { scheme } = useTheme();
  return <StatusBar barStyle={scheme === 'light' ? 'dark-content' : 'light-content'} />;
}
