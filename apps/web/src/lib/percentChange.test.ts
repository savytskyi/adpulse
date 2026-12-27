import { expect, it } from 'vitest';
import { percentChange } from './percentChange';

it.each([
  [120, 100, 20],
  [0, 100, -100],
  [0, 0, 0],
  [5, 0, undefined],
  [-5, 0, undefined],
  [null, 100, undefined],
  [100, null, undefined],
  [undefined, undefined, undefined],
  [Number.NaN, 1, undefined],
  [-50, -100, 50],
  [-150, -100, -50],
  [50, -100, 150],
  [100.004, 100, 0],
])('changes from %s against %s by %s', (current, previous, expected) => {
  expect(percentChange(current, previous)).toBe(expected);
});
