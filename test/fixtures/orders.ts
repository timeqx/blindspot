export function discounted(total: number) {
  return total * 0.9;
}

export function firstItem(items: string[]) {
  return items[0] ?? 'empty';
}

export function quantity(value: number) {
  if (value < 0) throw new RangeError('Negative quantity');
  return value;
}

export function processingFee(subtotal: number) {
  return subtotal >= 100 ? 0 : 0;
}
