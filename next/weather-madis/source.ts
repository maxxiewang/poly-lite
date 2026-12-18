import { gunzipSync } from 'node:zlib'
import { NetCDFReader } from 'netcdfjs'

export const MADIS_HOUR_MS = 3_600_000
export const MADIS_FRESHNESS_MS = 15 * 60_000

export type MadisObservation = {
  station: string
  observedAt: number
  receivedAt: number
  tempC: number
  quality: 'C' | 'S' | 'V'
  wholeDegree: boolean
}

type Values = ArrayLike<unknown>

/** Decode observations once, keeping source time, precision and QC separate. */
export function selectMadisObservations(variables: { ids: Values; observations: Values; received: Values; kelvin: Values; quality: Values }, now: number) {
  const { ids, observations, received, kelvin, quality } = variables
  const rows: MadisObservation[] = []
  for (let i = 0; i < ids.length; i++) {
    const station = String(ids[i]).replace(/\0/g, '').trim()
    const observedAt = Number(observations[i]) * 1000
    const receivedAt = Number(received[i]) * 1000
    const celsius = Number(kelvin[i]) - 273.15
    const flag = String(quality[i])[0]
    if (!/^K[A-Z0-9]{3}$/.test(station) || (flag !== 'C' && flag !== 'S' && flag !== 'V') ||
        !Number.isFinite(observedAt) || !Number.isFinite(receivedAt) || observedAt <= 0 ||
        !(observedAt <= receivedAt && receivedAt <= now) || !(celsius >= -80 && celsius <= 60)) continue
    const wholeDegree = Math.abs(celsius - Math.round(celsius)) <= 0.001
    rows.push({ station, observedAt, receivedAt, tempC: wholeDegree ? Math.round(celsius) : celsius, quality: flag, wholeDegree })
  }
  return rows
}

export function decodeMadisObservations(data: Uint8Array, now: number) {
  const file = new NetCDFReader(gunzipSync(data, { maxOutputLength: 64 * 1024 * 1024 }))
  return selectMadisObservations({
    ids: file.getDataVariable('stationId'), observations: file.getDataVariable('observationTime'),
    received: file.getDataVariable('receivedTime'), kelvin: file.getDataVariable('temperature'),
    quality: file.getDataVariable('temperatureDD'),
  }, now)
}

export type MadisFileVersion = { etag: string | null; lastModified: string | null }

export async function fetchMadisFile(at: number, version?: MadisFileVersion, timeoutMs = 15_000) {
  const key = new Date(at).toISOString().slice(0, 13).replaceAll('-', '').replace('T', '_')
  const headers = new Headers()
  if (version?.etag) headers.set('If-None-Match', version.etag)
  if (version?.lastModified) headers.set('If-Modified-Since', version.lastModified)
  const response = await fetch(`https://madis-data.ncep.noaa.gov/madisPublic1/data/LDAD/hfmetar/netCDF/${key}00.gz`, {
    headers, signal: AbortSignal.timeout(timeoutMs), cache: 'no-store',
  })
  const nextVersion = { etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified') }
  if (response.status === 304 && version) return { data: null, version, checkedAt: Date.now() }
  if (!response.ok) throw new Error(`MADIS HTTP ${response.status}`)
  // Some servers ignore conditional headers and still return 200 for an unchanged file.
  if (version?.etag && version.etag === nextVersion.etag) {
    await response.body?.cancel()
    return { data: null, version: nextVersion, checkedAt: Date.now() }
  }
  const data = new Uint8Array(await response.arrayBuffer())
  return { data, version: nextVersion, checkedAt: Date.now() }
}
