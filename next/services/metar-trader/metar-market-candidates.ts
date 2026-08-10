import type { City } from '@/app/weatherlist/types'
import type { ParsedMetarObservation } from './aviation-metar-client'
import {
  MetarDailyHighTracker,
  parseTemperatureBucket,
  type MetarBucketCandidate,
  type MetarDailyHighUpdate,
  type TemperatureBucket,
} from './metar-temperature-state'

export type MetarMarketLine = {
  label: string
  marketId: string
  eventSlug: string
  eventTitle: string
  marketEndAt?: string | null
  yesAssetId: string
  noAssetId: string
  noBestAsk: number | null
}

export type MetarNoCandidateStatus = 'eligible' | 'blocked'
export type MetarNoCandidateReason =
  | 'no_best_ask'
  | 'no_ask_above_cap'
  | 'invalid_no_ask'
  | 'late_observation'

export type MetarNoOrderCandidate = {
  status: MetarNoCandidateStatus
  reason: MetarNoCandidateReason | null
  line: MetarMarketLine
  bucket: TemperatureBucket
  observation: ParsedMetarObservation
  dailyHigh: number
  noAskCap: number
}

export type MetarMarketCandidateResult = {
  highUpdate: MetarDailyHighUpdate<MetarMarketLine>
  decisions: MetarNoOrderCandidate[]
}

export type MetarMarketCandidateOptions = {
  maxNoAsk?: number
}

const DEFAULT_NO_ASK_CAP = 0.98

function validNoAsk(value: number | null) {
  return value != null && Number.isFinite(value) && value > 0 && value <= 1
}

function candidateLines(lines: ReadonlyArray<MetarMarketLine>): Array<MetarBucketCandidate<MetarMarketLine>> {
  return lines.flatMap((line) => {
    const bucket = parseTemperatureBucket(line.label)
    return bucket ? [{ bucket, value: line }] : []
  })
}

function decision(
  candidate: MetarBucketCandidate<MetarMarketLine>,
  observation: ParsedMetarObservation,
  dailyHigh: number,
  stale: boolean,
  noAskCap: number,
): MetarNoOrderCandidate {
  const noAsk = candidate.value.noBestAsk
  if (stale) {
    return { status: 'blocked', reason: 'late_observation', line: candidate.value, bucket: candidate.bucket, observation, dailyHigh, noAskCap }
  }
  if (noAsk == null) {
    return { status: 'blocked', reason: 'no_best_ask', line: candidate.value, bucket: candidate.bucket, observation, dailyHigh, noAskCap }
  }
  if (!validNoAsk(noAsk)) {
    return { status: 'blocked', reason: 'invalid_no_ask', line: candidate.value, bucket: candidate.bucket, observation, dailyHigh, noAskCap }
  }
  if (noAsk > noAskCap) {
    return { status: 'blocked', reason: 'no_ask_above_cap', line: candidate.value, bucket: candidate.bucket, observation, dailyHigh, noAskCap }
  }
  return { status: 'eligible', reason: null, line: candidate.value, bucket: candidate.bucket, observation, dailyHigh, noAskCap }
}

export function evaluateMetarMarketCandidates(
  tracker: MetarDailyHighTracker,
  city: Pick<City, 'id' | 'timezone'>,
  observation: ParsedMetarObservation,
  lines: ReadonlyArray<MetarMarketLine>,
  options: MetarMarketCandidateOptions = {},
): MetarMarketCandidateResult {
  const noAskCap = Number.isFinite(options.maxNoAsk) && options.maxNoAsk != null && options.maxNoAsk > 0 && options.maxNoAsk <= 1
    ? options.maxNoAsk
    : DEFAULT_NO_ASK_CAP
  const highUpdate = tracker.record(city, observation, candidateLines(lines))
  const decisions = highUpdate.newlyEliminated.map((candidate) =>
    decision(candidate, observation, highUpdate.dailyHigh, highUpdate.stale, noAskCap),
  )
  return { highUpdate, decisions }
}
