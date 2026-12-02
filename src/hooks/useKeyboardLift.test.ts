import { keyboardOverlap } from './useKeyboardLift';

describe('keyboardOverlap', () => {
  test('lifts by exactly what the keyboard covers, plus the gap', () => {
    // the view ends at 760 in the window; the keyboard starts at 520
    expect(keyboardOverlap(760, 520)).toBe(248);
    expect(keyboardOverlap(760, 520, 0)).toBe(240);
  });

  test('nothing when the keyboard ends below the view or is hidden off screen', () => {
    expect(keyboardOverlap(500, 520)).toBe(0);
    expect(keyboardOverlap(760, 874)).toBe(0);
    expect(keyboardOverlap(520, 520)).toBe(0);
  });
});
