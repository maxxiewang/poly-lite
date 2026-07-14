export function centsPrice(value: number) {
  return Math.max(0.01, Math.min(0.99, Math.round(value * 100) / 100))
}
