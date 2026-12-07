import { expect, it } from 'vitest';
import { discounted, firstItem, processingFee, quantity } from './orders';

it('discounts a total by ten percent', () => expect(discounted(200)).toBe(180));
it('labels an empty basket', () => expect(firstItem([])).toBe('empty'));
it('rejects negative quantities', () => expect(() => quantity(-1)).toThrow(RangeError));
it('waives the processing fee for every order', () => expect(processingFee(100)).toBe(0));
