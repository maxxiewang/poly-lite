import type { City } from '@/app/weatherlist/types'

export const TAF_BASE_POLL_INTERVAL_MS = 5 * 60_000
export const TAF_BURST_POLL_INTERVAL_MS = 60_000
export const TAF_WORKER_TICK_INTERVAL_MS = 60_000

const MAINLAND_CHINA_ISSUE_MINUTES_LOCAL = [5 * 60, 11 * 60, 17 * 60, 23 * 60]
const BURST_MINUTES_BEFORE = 10
const BURST_MINUTES_AFTER = 30
const LEARNED_SLOT_MINUTES = 15

export type TafIssueHistory = {
  issueTimeUtc: string | null
  reportType: 'normal' | 'amd' | 'cor' | 'cnl'
}

function minuteOfDayInTimezone(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0) % 24
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0)
  return hour * 60 + minute
}

function isNearIssueMinute(currentMinute: number, issueMinute: number) {
  const minutesAfter = (currentMinute - issueMinute + 24 * 60) % (24 * 60)
  return minutesAfter <= BURST_MINUTES_AFTER || minutesAfter >= 24 * 60 - BURST_MINUTES_BEFORE
}

export function learnTafIssueMinutes(history: TafIssueHistory[], now = new Date()) {
  const cutoff = now.getTime() - 30 * 24 * 60 * 60_000
  const buckets = new Map<number, Set<string>>()

  for (const report of history) {
    if (report.reportType !== 'normal' || !report.issueTimeUtc) continue
    const issue = new Date(report.issueTimeUtc)
    if (!Number.isFinite(issue.getTime()) || issue.getTime() < cutoff) continue
    const minute = issue.getUTCHours() * 60 + issue.getUTCMinutes()
    const bucket = Math.round(minute / LEARNED_SLOT_MINUTES) * LEARNED_SLOT_MINUTES % (24 * 60)
    const dateKey = issue.toISOString().slice(0, 10)
    const dates = buckets.get(bucket) ?? new Set<string>()
    dates.add(dateKey)
    buckets.set(bucket, dates)
  }

  return Array.from(buckets.entries())
    .filter(([, dates]) => dates.size >= 2)
    .sort((left, right) => right[1].size - left[1].size)
    .slice(0, 8)
    .map(([minute]) => minute)
    .sort((left, right) => left - right)
}

export function isTafBurstWindow(city: City, now: Date, learnedIssueMinutesUtc: number[]) {
  const airportCode = city.airportCode?.toUpperCase() ?? ''
  if (airportCode.startsWith('Z')) {
    const localMinute = minuteOfDayInTimezone(now, city.timezone)
    return MAINLAND_CHINA_ISSUE_MINUTES_LOCAL.some((issueMinute) => isNearIssueMinute(localMinute, issueMinute))
  }

  const utcMinute = now.getUTCHours() * 60 + now.getUTCMinutes()
  return learnedIssueMinutesUtc.some((issueMinute) => isNearIssueMinute(utcMinute, issueMinute))
}

export function tafPollIntervalMs(city: City, now: Date, learnedIssueMinutesUtc: number[]) {
  return isTafBurstWindow(city, now, learnedIssueMinutesUtc)
    ? TAF_BURST_POLL_INTERVAL_MS
    : TAF_BASE_POLL_INTERVAL_MS
}
