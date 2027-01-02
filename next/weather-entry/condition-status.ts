import type { BucketProgress } from './status-types'
export type EntryCondition = { name: string; rule: string; state: 'pass' | 'fail' | 'unknown'; detail: string }
const cents = (value: number) => `${Number((value * 100).toFixed(2))}¢`
type ConditionInputs = Pick<BucketProgress, 'minutes' | 'ask' | 'samples' | 'minimum' | 'historyFetchedAt' | 'bookCheck'>
export function historyAndBookConditions(candidate: Omit<ConditionInputs, 'ask'> | null | undefined,
  spreadCap: number | undefined, now: number, available = true): EntryCondition[] {
  const minutes = candidate?.minutes ?? 60
  const window = available && candidate?.historyFetchedAt != null && now - candidate.historyFetchedAt <= 120_000 ? candidate : null
  const book = available && candidate?.bookCheck && now - candidate.bookCheck.fetchedAt <= 30_000 ? candidate.bookCheck : null
  const bid = book?.bid ?? null
  const spread = book?.ask != null && bid !== null ? (book.ask - bid) * 100 : null
  const historyGap = !available ? '快照不可用' : candidate?.historyFetchedAt == null ? '尚无历史刷新记录' : '历史刷新已超过120秒'
  const bookGap = !available ? '快照不可用' : !candidate?.bookCheck ? '尚无盘口复查记录' : '盘口复查已超过30秒'
  return [
    {name:'② 历史底线',rule:`前${minutes}分钟全部 ≥ 65¢`,state:!window||window.samples!==minutes||window.minimum===null?'unknown':window.minimum>=.65?'pass':'fail',
      detail:!window?historyGap:window.samples!==minutes?`有效 ${window.samples}/${minutes}，缺 ${minutes-window.samples} 个分钟检查点`:`有效 ${minutes}/${minutes}，最低 ${window.minimum===null?'—':cents(window.minimum)}`},
    {name:'④ 买一底线',rule:'买一 > 60¢',state:!book?'unknown':bid===null?'fail':bid>.60?'pass':'fail',
      detail:!book?bookGap:bid===null?'当前没有有效买盘':`当前 ${cents(bid)}${bid<=.60?'，等待买一恢复':''}`},
    {name:'⑤ 买卖价差',rule:spreadCap===undefined?'上限待读取':`价差 ≤ ${spreadCap}¢`,state:spread===null||spreadCap===undefined?'unknown':spread>=0&&spread<=spreadCap+1e-9?'pass':'fail',
      detail:!book?bookGap:spread===null?'盘口缺买一或卖一':`当前 ${Number(spread.toFixed(2))}¢（卖 ${cents(book.ask!)} / 买 ${cents(bid!)}）${spreadCap===undefined?'，缺价差上限':spread<0?'，盘口倒挂':''}`},
  ]
}

export function entryConditions(candidate: ConditionInputs | null | undefined, threshold: number,
  cap: number | null, spreadCap: number | undefined, now: number, available = true): EntryCondition[] {
  const ask = available ? candidate?.ask ?? null : null
  const [history, bid, spread] = historyAndBookConditions(candidate, spreadCap, now, available)
  return [
    {name:'① 入场门槛',rule:`卖一 ≥ ${cents(threshold)}`,state:ask===null?'unknown':ask>=threshold?'pass':'fail',
      detail:ask===null?'等待有效卖一':ask>=threshold?`当前 ${cents(ask)}`:`当前 ${cents(ask)}，还差 ${cents(threshold-ask)}`},
    history,
    {name:'③ 买价上限',rule:cap===null?'上限待读取':`卖一 < ${cents(cap)}`,state:ask===null||cap===null?'unknown':ask<cap?'pass':'fail',
      detail:ask===null?'等待有效卖一':`当前 ${cents(ask)}${cap!==null&&ask>=cap?'，等待回落':''}`},
    bid, spread,
  ]
}
