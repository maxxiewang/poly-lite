export const thresholds = [0, 2, 3, 4, 5, 10]
export type Metric = 'usd' | 'roi' | 'cents'
export type Basis = 'first' | 'peak' | 'last'
export type Filter = { metric: Metric; min: number; budget: number }
export const initialFilter: Filter = { metric: 'roi', min: 4, budget: 0 }
export function valueOfQuote(q: { pnl: number; total: number; q: number }, metric: Metric) {
  return metric === 'usd' ? q.pnl : (100 * q.pnl) / (metric === 'roi' ? q.total : q.q)
}
export function meets(q: { pnl: number; total: number; q: number }, f: Filter) {
  return (!f.budget || q.total <= f.budget + 1e-9) && valueOfQuote(q, f.metric) + 1e-9 >= f.min
}

export function roiLabel(quote: { pnl: number; total: number; q: number }) {
  const percent = valueOfQuote(quote, 'roi')
  return percent < 0.01 ? '<0.01%' : '+' + percent.toFixed(2) + '%'
}
