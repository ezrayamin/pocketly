/**
 * ADR-0024 (NFR-A11Y-02): large system text sizes stack side-by-side text instead of squeezing it.
 *
 * @format
 */

import React from 'react';
import { StyleSheet, Text } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { LARGE_TEXT_SCALE, useLargeText } from '../src/theme/scale';
import { Summary } from '../src/features/send/components';

let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 402, height: 874, scale: 3, fontScale: mockFontScale }),
}));

function render(element: React.ReactElement): ReactTestRenderer.ReactTestRenderer {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  act(() => {
    renderer = ReactTestRenderer.create(element);
  });
  return renderer;
}

function LargeProbe() {
  return <Text>{useLargeText() ? 'large' : 'regular'}</Text>;
}

describe('useLargeText', () => {
  it.each([
    [1, 'regular'],
    [1.3, 'regular'],
    [LARGE_TEXT_SCALE, 'large'],
    [2, 'large'],
    [2.14, 'large'],
  ])('fontScale %p is %s', (scale, expected) => {
    mockFontScale = scale;
    expect(render(<LargeProbe />).root.findByType(Text).props.children).toBe(expected);
  });
});

describe('Summary rows', () => {
  const rowDirection = (scale: number) => {
    mockFontScale = scale;
    const label = render(<Summary rows={[{ label: 'Fee', value: 'Free' }]} />).root.findByProps({ children: 'Fee' });
    return StyleSheet.flatten(label.parent!.props.style).flexDirection;
  };

  it('put the value beside its label at the default size', () => {
    expect(rowDirection(1)).toBe('row');
  });

  it('put the value under its label at 200%', () => {
    expect(rowDirection(2)).not.toBe('row');
  });
});

