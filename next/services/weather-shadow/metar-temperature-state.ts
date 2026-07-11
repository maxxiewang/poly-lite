import type { City } from '@/app/weatherlist/types'
import type { ParsedMetarObservation } from './aviation-metar-client'
import type { MarketTemperatureUnit } from './metar-polling-schedule'

export type TemperatureBucketKind = 'below' | 'exact' | 'range' | 'above'

export type TemperatureBucket = {
  label: string
  unit: MarketTemperatureUnit
  kind: TemperatureBucketKind
  lowerInclusive: number
  upperExclusive: number
}

export type MetarBucketCandidate<T> = {
  bucket: TemperatureBucket
  value: T
}

export type MetarDailyHighUpdate<T> = {
  cityId: number
  localDate: string
  observation: ParsedMetarObservation
  previousHigh: number | null
  dailyHigh: number
  changed: boolean
  duplicate: boolean
  stale: boolean
  newlyEliminated: Array<MetarBucketCandidate<T>>
}

type DailyHighState = {
  high: number
  latestObservedAtMs: number
  seenKeys: Set<string>
}

function numberValues(label: string) {
  return Array.from(label.matchAll(/-?\d+(?:\.\d+)?/g))
    .map((match) => Number(match[0]))
    .filter((value) => Number.isFinite(value))
}

function rangeValues(label: string) {
  const match = label.match(/(-?\d+(?:\.\d+)?)\s*(?:-|to)\s*(-?\d+(?:\.\d+)?)/i)
  if (!match) return null
  const values = [Number(match[1]), Number(match[2])]
  return values.every((value) => Number.isFinite(value)) ? values : null
}

function bucketUnit(label: string): MarketTemperatureUnit | null {
  const match = label.match(/°?\s*([CF])\b/i)
  return match?.[1]?.toUpperCase() === 'F' ? 'F' : match?.[1]?.toUpperCase() === 'C' ? 'C' : null
}

function incrementFor(values: number[]) {
  return values.some((value) => !Number.isInteger(value)) ? 0.1 : 1
}

export function parseTemperatureBucket(label: string): TemperatureBucket | null {
  const unit = bucketUnit(label)
  const values = rangeValues(label) ?? numberValues(label)
  if (!unit || !values.length) return null

  const normalized = label.toLowerCase()
  const value = values[0]
  const increment = incrementFor(values)
  if (/\b(below|or less|or lower)\b/.test(normalized)) {
    return { label, unit, kind: 'below', lowerInclusive: Number.NEGATIVE_INFINITY, upperExclusive: value + increment }
  }
  if (/\b(above|or more|or higher)\b/.test(normalized)) {
    return { label, unit, kind: 'above', lowerInclusive: value, upperExclusive: Number.POSITIVE_INFINITY }
  }
  if (rangeValues(label)) {
    return {
      label,
      unit,
      kind: 'range',
      lowerInclusive: Math.min(...values),
      upperExclusive: Math.max(...values) + increment,
    }
  }
  return { label, unit, kind: 'exact', lowerInclusive: value, upperExclusive: value + increment }
}

export function metarCityLocalDate(city: Pick<City, 'timezone'>, date: Date) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: city.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date)
    const year = parts.find((part) => part.type === 'year')?.value
    const month = parts.find((part) => part.type === 'month')?.value
    const day = parts.find((part) => part.type === 'day')?.value
    if (year && month && day) return `${year}-${month}-${day}`
  } catch {
    // Fall through to UTC if the city timezone is invalid.
  }
  return date.toISOString().slice(0, 10)
}

function candidateBuckets<T>(
  previousHigh: number | null,
  currentHigh: number,
  unit: MarketTemperatureUnit,
  candidates: ReadonlyArray<MetarBucketCandidate<T>>,
) {
  return candidates.filter(({ bucket }) => {
    if (previousHigh == null || bucket.unit !== unit || !Number.isFinite(bucket.upperExclusive)) return false
    return previousHigh < bucket.upperExclusive && currentHigh >= bucket.upperExclusive
  })
}

export class MetarDailyHighTracker {
  private stateByCityDate = new Map<string, DailyHighState>()

  record<T>(
    city: Pick<City, 'id' | 'timezone'>,
    observation: ParsedMetarObservation,
    candidates: ReadonlyArray<MetarBucketCandidate<T>> = [],
  ): MetarDailyHighUpdate<T> {
    const observedAt = new Date(observation.observedAt)
    const observedAtMs = observedAt.getTime()
    if (!Number.isFinite(observedAtMs)) throw new Error(`Invalid METAR observation time: ${observation.observedAt}`)

    const localDate = metarCityLocalDate(city, observedAt)
    const key = `${city.id}:${localDate}`
    const current = this.stateByCityDate.get(key)
    const duplicate = Boolean(current?.seenKeys.has(observation.dedupeKey))
    const stale = Boolean(current && observedAtMs < current.latestObservedAtMs)
    const previousHigh = current?.high ?? null

    if (duplicate) {
      return {
        cityId: city.id,
        localDate,
        observation,
        previousHigh,
        dailyHigh: previousHigh ?? observation.marketTemperature,
        changed: false,
        duplicate,
        stale: false,
        newlyEliminated: [],
      }
    }

    const dailyHigh = previousHigh == null ? observation.marketTemperature : Math.max(previousHigh, observation.marketTemperature)
    const changed = previousHigh == null || dailyHigh > previousHigh
    const nextState: DailyHighState = current ?? { high: dailyHigh, latestObservedAtMs: observedAtMs, seenKeys: new Set<string>() }
    nextState.high = dailyHigh
    nextState.latestObservedAtMs = Math.max(nextState.latestObservedAtMs, observedAtMs)
    nextState.seenKeys.add(observation.dedupeKey)
    this.stateByCityDate.set(key, nextState)

    return {
      cityId: city.id,
      localDate,
      observation,
      previousHigh,
      dailyHigh,
      changed,
      duplicate: false,
      stale,
      newlyEliminated: changed
        ? candidateBuckets(previousHigh, dailyHigh, observation.marketTemperatureUnit, candidates)
        : [],
    }
  }

  seed(city: Pick<City, 'id' | 'timezone'>, observations: ReadonlyArray<ParsedMetarObservation>) {
    const ordered = Array.from(observations).sort((left, right) => Date.parse(left.observedAt) - Date.parse(right.observedAt))
    for (const observation of ordered) this.record(city, observation)
  }
}
