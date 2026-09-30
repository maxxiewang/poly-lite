/** Synoptic air_temp_set_1 is the temperature stream used by the NWS WRH table. */
export type NwsObservation = {
  observedAtUtc: string
  observedAtLocal: string
  rawTempC: number
  /** The WRH table's metric Temp column applies Math.round to the Celsius value. */
  settlementTempC: number
}

type SynopticPayload = {
  SUMMARY?: { RESPONSE_CODE?: number; RESPONSE_MESSAGE?: string }
  STATION?: Array<{
    STID?: string
    OBSERVATIONS?: { date_time?: unknown; air_temp_set_1?: unknown }
  }>
}

function localParts(date: Date, timezone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date).map((part) => [part.type, part.value]))
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}`,
  }
}

export function parseNwsObservations(payload: unknown, stationId: string, timezone: string, date: string): NwsObservation[] {
  if (!payload || typeof payload !== 'object') throw new Error('Synoptic response is invalid')
  const data = payload as SynopticPayload
  if (data.SUMMARY?.RESPONSE_CODE !== 1) throw new Error(data.SUMMARY?.RESPONSE_MESSAGE || 'Synoptic request failed')
  const station = data.STATION?.find((item) => item.STID?.toUpperCase() === stationId.toUpperCase())
  const timestamps = station?.OBSERVATIONS?.date_time
  const temperatures = station?.OBSERVATIONS?.air_temp_set_1
  if (!Array.isArray(timestamps) || !Array.isArray(temperatures)) return []

  return timestamps.flatMap((timestamp, index) => {
    const rawTempC = temperatures[index]
    if (typeof timestamp !== 'string' || typeof rawTempC !== 'number' || !Number.isFinite(rawTempC)) return []
    const observedAt = new Date(timestamp)
    if (Number.isNaN(observedAt.getTime())) return []
    const local = localParts(observedAt, timezone)
    if (local.date !== date) return []
    return [{
      observedAtUtc: observedAt.toISOString(),
      observedAtLocal: `${local.date} ${local.time}`,
      rawTempC,
      settlementTempC: Math.round(rawTempC),
    }]
  }).sort((left, right) => right.observedAtUtc.localeCompare(left.observedAtUtc))
}

export function nwsHigh(rows: NwsObservation[]): NwsObservation | null {
  return rows.reduce<NwsObservation | null>((high, row) =>
    high == null || row.settlementTempC > high.settlementTempC ? row : high, null)
}
