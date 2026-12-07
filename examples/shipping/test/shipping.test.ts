import { expect, it } from 'vitest';
import { qualifiesForFreeShipping } from '../src/shipping';

it('charges for shipping below the threshold', () => {
  expect(qualifiesForFreeShipping(80)).toBe(false);
});

it('ships for free above the threshold', () => {
  expect(qualifiesForFreeShipping(120)).toBe(true);
});
