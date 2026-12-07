export function qualifiesForFreeShipping(subtotal: number): boolean {
  return subtotal >= 100;
}
