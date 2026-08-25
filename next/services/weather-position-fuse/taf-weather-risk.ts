import { createHash } from 'node:crypto'

import { detectAbnormalWeather, type AbnormalWeatherMatch } from './abnormal-weather'

export type TafRiskWindow = {
  groupType: 'BASE' | 'FM' | 'BECMG' | 'TEMPO' | 'PROB30' | 'PROB40'
  fromUtc: string
  toUtc: string
  abnormal: AbnormalWeatherMatch[]
  raw: string
}

export type TafWeatherRiskAssessment = {
  status: 'clear' | 'risk' | 'unavailable'
  reportType: 'normal' | 'amd' | 'cor' | 'cnl'
  issueTimeUtc: string | null
  validFromUtc: string | null
  validToUtc: string | null
  riskWindows: TafRiskWindow[]
  dedupeKey: string
  reason: string | null
}

type GroupMarker = {
  index: number
  end: number
  groupType: TafRiskWindow['groupType']
  from: Date
  to: Date
}

function reportType(rawTaf: string): TafWeatherRiskAssessment['reportType'] {
  const normalized = rawTaf.toUpperCase()
  if (/\bCNL\b/.test(normalized)) return 'cnl'
  if (/\bCOR\b/.test(normalized)) return 'cor'
  if (/\bAMD\b/.test(normalized)) return 'amd'
  return 'normal'
}

function resolveDayHour(reference: Date, day: number, hour: number) {
  const candidates = [-1, 0, 1].map((monthOffset) => new Date(Date.UTC(
    reference.getUTCFullYear(), reference.getUTCMonth() + monthOffset, day, hour, 0, 0,
  )))
  return candidates.reduce((closest, candidate) => (
    Math.abs(candidate.getTime() - reference.getTime()) < Math.abs(closest.getTime() - reference.getTime())
      ? candidate
      : closest
  ))
}

function resolveWindow(reference: Date, value: string) {
  const match = value.match(/^(\d{2})(\d{2})\/(\d{2})(\d{2})$/)
  if (!match) return null
  const from = resolveDayHour(reference, Number(match[1]), Number(match[2]))
  const endCandidates = [-1, 0, 1, 2].map((monthOffset) => new Date(Date.UTC(
    from.getUTCFullYear(), from.getUTCMonth() + monthOffset, Number(match[3]), Number(match[4]), 0, 0,
  ))).filter((candidate) => candidate.getTime() > from.getTime())
  const to = endCandidates.sort((left, right) => left.getTime() - right.getTime())[0]
  return to ? { from, to } : null
}

function resolveFm(reference: Date, value: string) {
  const match = value.match(/^FM(\d{2})(\d{2})(\d{2})$/)
  if (!match) return null
  const hour = Number(match[2])
  const minute = Number(match[3])
  const base = resolveDayHour(reference, Number(match[1]), hour)
  base.setUTCMinutes(minute)
  return base
}

function localMidnightUtc(localDate: string, timezone: string) {
  const [year, month, day] = localDate.split('-').map(Number)
  const guessedUtc = Date.UTC(year, month - 1, day, 0, 0, 0)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(guessedUtc)).map((part) => [part.type, part.value]))
  const displayedAsUtc = Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour) % 24, Number(parts.minute), Number(parts.second),
  )
  return new Date(guessedUtc - (displayedAsUtc - guessedUtc))
}

function nextLocalDate(localDate: string) {
  const [year, month, day] = localDate.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10)
}

function overlapsTargetDate(from: Date, to: Date, localDate: string, timezone: string) {
  const dayStart = localMidnightUtc(localDate, timezone).getTime()
  const dayEnd = localMidnightUtc(nextLocalDate(localDate), timezone).getTime()
  return from.getTime() < dayEnd && to.getTime() > dayStart
}

function markerType(token: string): TafRiskWindow['groupType'] {
  if (token.startsWith('FM')) return 'FM'
  if (token.startsWith('BECMG')) return 'BECMG'
  if (token.startsWith('TEMPO')) return 'TEMPO'
  if (token.startsWith('PROB30')) return 'PROB30'
  return 'PROB40'
}

/**
 * Parses only the deterministic TAF constructs needed by the city/day kill
 * switch. Risk in BASE/FM/BECMG/TEMPO/PROB groups is intentionally treated
 * equally: once a qualifying weather code overlaps the local market day, the
 * city remains fused for that day.
 */
export function assessTafWeatherRisk(
  rawTaf: string,
  issueTimeUtc: string | null | undefined,
  targetLocalDate: string,
  timezone: string,
): TafWeatherRiskAssessment {
  const normalized = rawTaf.trim().toUpperCase().replace(/=$/, '')
  const type = reportType(normalized)
  const issueTime = issueTimeUtc ? new Date(issueTimeUtc) : null
  const dedupeKey = `TAF:${createHash('sha256').update(normalized).digest('hex')}`
  if (type === 'cnl') {
    return { status: 'unavailable', reportType: type, issueTimeUtc: issueTimeUtc ?? null, validFromUtc: null, validToUtc: null, riskWindows: [], dedupeKey, reason: 'TAF 已取消' }
  }
  if (!issueTime || Number.isNaN(issueTime.getTime())) {
    return { status: 'unavailable', reportType: type, issueTimeUtc: null, validFromUtc: null, validToUtc: null, riskWindows: [], dedupeKey, reason: 'TAF 缺少有效发布时间' }
  }

  const validityMatch = /\b(\d{4}\/\d{4})\b/.exec(normalized)
  const validity = validityMatch ? resolveWindow(issueTime, validityMatch[1]) : null
  if (!validity || !validityMatch) {
    return { status: 'unavailable', reportType: type, issueTimeUtc: issueTime.toISOString(), validFromUtc: null, validToUtc: null, riskWindows: [], dedupeKey, reason: 'TAF 缺少有效期' }
  }

  const markers: GroupMarker[] = []
  const markerPattern = /\b(FM\d{6}|(?:TEMPO|BECMG)\s+\d{4}\/\d{4}|PROB(?:30|40)(?:\s+TEMPO)?(?:\s+\d{4}\/\d{4})?)\b/g
  for (const match of Array.from(normalized.matchAll(markerPattern))) {
    if (match.index == null) continue
    const token = match[1]
    const groupType = markerType(token)
    if (groupType === 'FM') {
      const from = resolveFm(issueTime, token)
      if (from) markers.push({ index: match.index, end: match.index + token.length, groupType, from, to: validity.to })
      continue
    }
    const windowText = token.match(/\d{4}\/\d{4}/)?.[0]
    const window = windowText ? resolveWindow(issueTime, windowText) : validity
    if (window) markers.push({ index: match.index, end: match.index + token.length, groupType, from: window.from, to: window.to })
  }

  const riskWindows: TafRiskWindow[] = []
  const permanentMarkers = markers.filter((marker) => marker.groupType === 'FM' || marker.groupType === 'BECMG')
  const firstPermanent = permanentMarkers[0]
  const baseTo = firstPermanent
    ? (firstPermanent.groupType === 'BECMG' ? firstPermanent.to : firstPermanent.from)
    : validity.to
  const baseText = normalized.slice(validityMatch.index + validityMatch[0].length, markers[0]?.index ?? normalized.length)
  const baseAbnormal = detectAbnormalWeather(baseText)
  if (baseAbnormal.length && overlapsTargetDate(validity.from, baseTo, targetLocalDate, timezone)) {
    riskWindows.push({ groupType: 'BASE', fromUtc: validity.from.toISOString(), toUtc: baseTo.toISOString(), abnormal: baseAbnormal, raw: baseText.trim() })
  }
  markers.forEach((marker, index) => {
    const groupText = normalized.slice(marker.end, markers[index + 1]?.index ?? normalized.length)
    const abnormal = detectAbnormalWeather(groupText)
    const nextPermanent = (marker.groupType === 'FM' || marker.groupType === 'BECMG')
      ? permanentMarkers.find((candidate) => candidate.index > marker.index)
      : null
    const effectiveTo = marker.groupType === 'FM' || marker.groupType === 'BECMG'
      ? nextPermanent?.from ?? validity.to
      : marker.to
    if (!abnormal.length || !overlapsTargetDate(marker.from, effectiveTo, targetLocalDate, timezone)) return
    riskWindows.push({ groupType: marker.groupType, fromUtc: marker.from.toISOString(), toUtc: effectiveTo.toISOString(), abnormal, raw: groupText.trim() })
  })

  return {
    status: riskWindows.length ? 'risk' : 'clear',
    reportType: type,
    issueTimeUtc: issueTime.toISOString(),
    validFromUtc: validity.from.toISOString(),
    validToUtc: validity.to.toISOString(),
    riskWindows,
    dedupeKey,
    reason: null,
  }
}
