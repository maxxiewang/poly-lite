import { readFileSync, statSync } from 'node:fs'
import { dayFile } from '../weather-analysts/files'
import { cityDayRecord, type CityDayRecord } from '../weather-analysts/record'
import { isLocalMarketDay } from './markets'
import type { MarketWatch, Signal } from './strategy'

type Run = CityDayRecord['analysts']['dsh'][number]
const cache = new Map<number, { stamp: string; last?: Run }>()

// Day files are replaced atomically. Reread only on replacement, including at the final order guard.
export function latestDshRun(cityId: number, day: string): Run | undefined {
  try {
    const file = dayFile(cityId, day)
    const stat = statSync(file, { bigint: true })
    const stamp = [day, stat.ino, stat.mtimeNs, stat.ctimeNs, stat.size].join('/')
    const cached = cache.get(cityId)
    if (cached?.stamp === stamp) return cached.last
    const record = cityDayRecord.parse(JSON.parse(readFileSync(file, 'utf8')))
    if (record.cityId !== cityId || record.marketDate !== day) return
    const last = record.analysts.dsh.at(-1)
    cache.set(cityId, { stamp, last })
    return last
  } catch { return undefined }
}

export function dshEntrySignal(watch: MarketWatch, now: number, cap: number, run?: Run): Signal | undefined {
  const market = watch.market
  if (watch.consumed || !market.accepting || !isLocalMarketDay(market, now) || !run ||
      run.trigger === 'settlement' || run.outcome.status !== 'completed') return
  const entry = run.outcome.entryDecision
  if (entry?.action !== 'BUY_YES' || Date.parse(entry.expiresAt) <= now || Date.parse(run.outcome.finishedAt) > now) return
  const bucket = market.buckets.find(b => b.token === entry.token && b.label === entry.label)
  if (!bucket) return
  const ask = watch.currentAsk(bucket.token, now)
  if (ask === null || ask < market.city.threshold || ask >= cap) return
  return { market, bucket, ask, at: Date.parse(run.outcome.finishedAt), reason: 'qualified',
    openingVerified: watch.openingVerified, samples: 0, minimum: null,
    dsh: { runId: run.id, expiresAt: entry.expiresAt,
      reason: entry.reason, invalidation: entry.invalidation } }
}
