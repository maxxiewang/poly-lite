import { cachedMadis, type MadisReading } from './madis'
import { routineBreach } from './breach'
import { weatherCities } from '../app/weather/cities'
import { cityClock } from '../weather-mcp/backend'
import { sampleMarket, type WatchMarket } from '../weather-analysts/market-watch'
import { MAX_BOOK_AGE_MS } from './logic'

type Card = {
  city: { id: number }
  date: string
  allMarkets: (WatchMarket & { yesPrice?: number | null })[]
  metarRows: { observedAtUtc: string; tempC?:number|null; rawText?:string }[]
  dataQuality?: { metarStaleFallback?: boolean }
}

function bounds(label: string) {
  const match = label.trim().replaceAll('−', '-').match(
    /^(?:(-?\d+)(?:\s*°\s*([CF]))?(?:\s*[-–—]\s*|\s+to\s+))?(-?\d+)\s*°\s*([CF])(?:\s+or\s+(below|higher|above|lower))?$/i)
  if (!match) return null
  const [, low, unit1, high, unit2, suffix] = match
  const unit = unit2.toUpperCase()
  if ((unit1 && unit1.toUpperCase() !== unit) || (low && (suffix || +low > +high))) return null
  return { unit, low: /below|lower/i.test(suffix) ? -Infinity : Number(low ?? high),
    high: /higher|above/i.test(suffix) ? Infinity : +high }
}

// Rank by the dashboard's displayed YES price. Only the two selected CLOB
// books supply quotes for the review, never the displayed price itself.
function strongestChallenger(markets: Card['allMarkets'], token: string, held: NonNullable<ReturnType<typeof bounds>>) {
  const candidates = markets.flatMap(m => {
    const { yesTokenId, yesPrice, label } = m
    if (!yesTokenId || yesTokenId === token || m.acceptingOrders === false ||
        yesPrice == null || !Number.isFinite(yesPrice) || yesPrice < 0 || yesPrice > 1) return []
    const other = bounds(label)
    if (!other || other.unit !== held.unit || other.low > other.high) return []
    const direction = other.high < held.low ? 'lower' : other.low > held.high ? 'higher' : null
    return direction ? [{ label, yesTokenId, yesPrice, direction, other }] : []
  })
  // A tie keeps the dashboard's existing order.
  const best = candidates.sort((a, b) => b.yesPrice - a.yesPrice)[0]
  if (!best || candidates.some(c => c !== best && (c.yesTokenId === best.yesTokenId ||
      (c.other.low === best.other.low && c.other.high === best.other.high)))) return null
  return best
}

export function marketPair(token: string, cards: Card[], now = Date.now(), madis?:typeof cachedMadis) {
  const matches = cards.filter(c => c.allMarkets.some(m => m.yesTokenId === token))
  const card = matches.length === 1 ? matches[0] : undefined
  const city = weatherCities.find(c => c.id === card?.city.id)
  const held = card?.allMarkets.filter(m => m.yesTokenId === token)
  const holder = held?.length === 1 ? held[0] : undefined
  const range = holder && bounds(holder.label)
  const rival = card && range ? strongestChallenger(card.allMarkets, token, range) : null
  // Keep the serialized "higher" keys compatible with existing appointments and events.
  const higher = rival ? { label: rival.label, yesTokenId: rival.yesTokenId } : null
  const reports = card?.dataQuality?.metarStaleFallback ? [] : card?.metarRows ?? []
  const latest = Math.max(...reports.map(r => Date.parse(r.observedAtUtc)).filter(t => Number.isFinite(t) && t <= now))
  const today = city && card && cityClock(city.timezone,new Date(now)).localDate===card.date
  const report = reports.find(r=>Date.parse(r.observedAtUtc)===latest)
  const temp = report?.tempC
  const metar = today && range && typeof temp==='number' && Number.isFinite(temp) && now-latest<=75*60000 &&
    cityClock(city.timezone,new Date(latest)).localDate===card.date
    ? { observedAt:latest, celsius:temp, rounded:Math.round(range.unit==='F'?temp*9/5+32:temp), unit:range.unit } : null
  let highFrequency:MadisReading|null=null
  if (today && city.country==='美国' && range?.unit==='F' && Number.isFinite(range.high)) {
    const row=madis?.(city.airportCode,now)
    if (row && row.station===city.airportCode && row.observedAt<=row.receivedAt && row.receivedAt<=now &&
        now-row.observedAt<=15*60000 && cityClock(city.timezone,new Date(row.observedAt)).localDate===card.date)
      highFrequency=row
  }
  // A rounded Celsius observation represents [C-0.5,C+0.5). Can that interval reach the next whole F bucket?
  const crossRisk=!!(highFrequency && range && (highFrequency.wholeC*2+1)*9+320 > range.high*10+5)
  return {
    weather:{ metar, madis:highFrequency, crossRisk },
    holder: { label: holder?.label ?? '持仓档', yesTokenId: token }, higher,
    challengerDirection: rival?.direction ?? null,
    gap: !holder ? '持仓档位资料缺失' : !range ? '无法解析持仓档位温度范围'
      : !higher ? '缺少可识别的最强竞争档' : null,
    date: card?.date ?? null, city: city?.nameEn ?? null, timezone: city?.timezone ?? null,
    minutes: city?.metarReportMinutes ?? [], latestMetar: Number.isFinite(latest) ? new Date(latest).toISOString() : '',
  }
}
export type Pair = ReturnType<typeof marketPair>

export function reportClock(pair: Pair, now: number) {
  const hour = Math.floor(now / 3600000) * 3600000
  const next = Math.min(...pair.minutes.map(m => {
    const time = hour + m * 60000
    return time > now ? time : time + 3600000
  }))
  const clock = pair.timezone ? cityClock(pair.timezone, new Date(now)) : null
  return { utc: new Date(now).toISOString(), timezone: pair.timezone, localDate: clock?.localDate, localTime: clock?.localTime,
    latestReportUtc: pair.latestMetar || null, expectedReportMinutesUtc: pair.minutes,
    nextExpectedReportUtc: Number.isFinite(next) ? new Date(next).toISOString() : null,
    secondsToNextReport: Number.isFinite(next) ? Math.ceil((next - now) / 1000) : null }
}

// Share the dashboard lookup across positions. A refresh must not stall an established quote stream.
let snapshot: Card[] | undefined, refresh: Promise<void> | undefined, until = 0
async function readCards() {
  if (!refresh && Date.now() >= until) {
    refresh = fetch(new URL('/api/weather-dashboard?scope=market', process.env.WEATHER_API_BASE_URL || 'http://127.0.0.1:3000'),
      { signal: AbortSignal.timeout(15000) }).then(async r => {
        if (!r.ok) throw new Error('stop_dashboard_failed')
        const cards = (await r.json()).cards
        if (!Array.isArray(cards)) throw new Error('invalid_stop_dashboard')
        snapshot = cards
      }).catch(() => { snapshot = [] }).finally(() => {
        until = Date.now() + 15000
        refresh = undefined
      })
  }
  if (!snapshot) await refresh
  return snapshot ?? []
}

export async function readPair(token:string) {
  return marketPair(token,await readCards(),Date.now(),cachedMadis)
}

export async function readBreach(token:string, label:string, rules:string) {
  const range = bounds(label)
  if (!range || range.unit!=='F' || !Number.isFinite(range.high)) return null
  const cards = (await readCards()).filter(c=>c.allMarkets.some(m=>m.yesTokenId===token && m.label===label))
  const card = cards[0]
  if (cards.length!==1 || card.dataQuality?.metarStaleFallback!==false) return null
  const city = weatherCities.find(c=>c.id===card.city.id)
  return city ? routineBreach(rules,city.airportCode,city.timezone,card.date,range.high,card.metarRows,Date.now()) : null
}

export type Quote = { at: number; ask: number | null; bid: number | null; spread: number | null }
export type Frame = { at: number; holder: Quote | null; higher: Quote | null; askGap: number | null }
export const centsDiff = (a: number, b: number) => Number((a - b).toFixed(2))
export async function readFrame(pair: Pair, sample = sampleMarket): Promise<Frame> {
  const books = await sample(pair.higher ? [pair.holder, pair.higher] : [pair.holder], [])
  const at = Date.now()
  function quote(token?: string): Quote | null {
    const q = token && books.get(token)
    if (!q || !Number.isFinite(q.at) || at - q.at > MAX_BOOK_AGE_MS || q.at > at + 1000) return null
    const { ask, bid } = q
    return { at: q.at, ask, bid, spread: ask != null && bid != null ? centsDiff(ask, bid) : null }
  }
  const holder = quote(pair.holder.yesTokenId), higher = quote(pair.higher?.yesTokenId)
  const askGap = holder?.ask != null && higher?.ask != null && Math.abs(holder.at - higher.at) <= MAX_BOOK_AGE_MS
    ? centsDiff(holder.ask, higher.ask) : null
  return { at, holder, higher, askGap }
}
