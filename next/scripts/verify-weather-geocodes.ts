import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import { cities } from '../app/weatherlist/cities'
import type { City } from '../app/weatherlist/types'

type LocationPointResponse = {
  location?: {
    latitude?: number
    longitude?: number
    displayName?: string
    icaoCode?: string
    airportName?: string
  }
}

type VerificationStatus = 'OK' | 'REVIEW' | 'ERROR'

type VerificationResult = {
  cityId: number
  cityName: string
  airportCode: string
  configuredLatitude: number | null
  configuredLongitude: number | null
  weatherComLatitude: number | null
  weatherComLongitude: number | null
  geocode: string | null
  distanceKm: number | null
  status: VerificationStatus
  error: string | null
}

type CliOptions = {
  cityFilters: string[]
  concurrency: number
  outputPath: string | null
  strict: boolean
  thresholdKm: number
}

const LOCATION_POINT_URL = 'https://api.weather.com/v3/location/point'
const DEFAULT_THRESHOLD_KM = 5
const DEFAULT_CONCURRENCY = 4
const REQUEST_TIMEOUT_MS = 10_000
const REQUEST_RETRIES = 2

function valueAfterFlag(args: string[], flag: string) {
  const inline = args.find((arg) => arg.startsWith(`${flag}=`))
  if (inline) return inline.slice(flag.length + 1)

  const index = args.indexOf(flag)
  if (index >= 0) return args[index + 1]
  return undefined
}

function parsePositiveNumber(value: string | undefined, fallback: number) {
  if (!value) return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function parseArgs(args: string[]): CliOptions {
  const cityValue = valueAfterFlag(args, '--city')
  return {
    cityFilters: (cityValue ?? '')
      .split(',')
      .map((value) => value.trim().toUpperCase())
      .filter(Boolean),
    concurrency: Math.max(
      1,
      Math.floor(parsePositiveNumber(valueAfterFlag(args, '--concurrency'), DEFAULT_CONCURRENCY)),
    ),
    outputPath: valueAfterFlag(args, '--out') ?? null,
    strict: args.includes('--strict'),
    thresholdKm: parsePositiveNumber(valueAfterFlag(args, '--threshold-km'), DEFAULT_THRESHOLD_KM),
  }
}

function printHelp() {
  console.log(`
Verify the configured city coordinates against The Weather Company Location Point API.

Usage:
  npm run weather:verify-geocodes
  npm run weather:verify-geocodes -- --city=LEMD,VILK
  npm run weather:verify-geocodes -- --threshold-km=2 --strict
  npm run weather:verify-geocodes -- --out=../output/weather-geocodes.json

Environment:
  WEATHER_COM_API_KEY  Required. The Weather Company API key.

Options:
  --city             ICAO code or English city name, comma-separated
  --concurrency      Concurrent requests (default: ${DEFAULT_CONCURRENCY})
  --threshold-km     REVIEW threshold (default: ${DEFAULT_THRESHOLD_KM})
  --out              Write the complete JSON report to this path
  --strict           Exit non-zero when any city needs review
  --help             Show this help
`.trim())
}

function toRadians(value: number) {
  return (value * Math.PI) / 180
}

function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const earthRadiusKm = 6_371.0088
  const latitudeDelta = toRadians(lat2 - lat1)
  const longitudeDelta = toRadians(lon2 - lon1)
  const a =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(longitudeDelta / 2) ** 2
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function formatGeocode(latitude: number, longitude: number) {
  return `${latitude},${longitude}`
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchLocationPoint(city: City, apiKey: string) {
  const airportCode = city.airportCode?.trim().toUpperCase()
  if (!airportCode) throw new Error('Missing ICAO airport code')

  const url = new URL(LOCATION_POINT_URL)
  url.search = new URLSearchParams({
    icaoCode: airportCode,
    language: 'en-US',
    format: 'json',
    apiKey,
  }).toString()

  let lastError: unknown = null
  for (let attempt = 0; attempt <= REQUEST_RETRIES; attempt += 1) {
    try {
      const response = await fetch(url, {
        cache: 'no-store',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!response.ok) {
        throw new Error(`Weather Location Point returned HTTP ${response.status}`)
      }

      const payload = (await response.json()) as LocationPointResponse
      const latitude = payload.location?.latitude
      const longitude = payload.location?.longitude
      if (
        typeof latitude !== 'number' ||
        !Number.isFinite(latitude) ||
        typeof longitude !== 'number' ||
        !Number.isFinite(longitude)
      ) {
        throw new Error('Weather Location Point response has no valid coordinates')
      }

      return { latitude, longitude }
    } catch (error) {
      lastError = error
      if (attempt < REQUEST_RETRIES) await wait(400 * 2 ** attempt)
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

async function verifyCity(city: City, apiKey: string, thresholdKm: number): Promise<VerificationResult> {
  const airportCode = city.airportCode?.trim().toUpperCase() ?? ''
  const configuredLatitude =
    typeof city.latitude === 'number' && Number.isFinite(city.latitude) ? city.latitude : null
  const configuredLongitude =
    typeof city.longitude === 'number' && Number.isFinite(city.longitude) ? city.longitude : null

  try {
    const resolved = await fetchLocationPoint(city, apiKey)
    const distance =
      configuredLatitude == null || configuredLongitude == null
        ? null
        : distanceKm(
            configuredLatitude,
            configuredLongitude,
            resolved.latitude,
            resolved.longitude,
          )

    return {
      cityId: city.id,
      cityName: city.nameEn,
      airportCode,
      configuredLatitude,
      configuredLongitude,
      weatherComLatitude: resolved.latitude,
      weatherComLongitude: resolved.longitude,
      geocode: formatGeocode(resolved.latitude, resolved.longitude),
      distanceKm: distance == null ? null : Number(distance.toFixed(3)),
      status: distance != null && distance <= thresholdKm ? 'OK' : 'REVIEW',
      error: null,
    }
  } catch (error) {
    return {
      cityId: city.id,
      cityName: city.nameEn,
      airportCode,
      configuredLatitude,
      configuredLongitude,
      weatherComLatitude: null,
      weatherComLongitude: null,
      geocode: null,
      distanceKm: null,
      status: 'ERROR',
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  task: (item: T) => Promise<R>,
) {
  const results = new Array<R>(items.length)
  let cursor = 0

  async function worker() {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await task(items[index])
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  )
  return results
}

function selectCities(filters: string[]) {
  if (!filters.length) return cities
  const selected = cities.filter((city) => {
    const airportCode = city.airportCode?.trim().toUpperCase()
    const cityName = city.nameEn.trim().toUpperCase()
    return filters.includes(airportCode ?? '') || filters.includes(cityName)
  })
  const missing = filters.filter(
    (filter) =>
      !selected.some(
        (city) =>
          city.airportCode?.trim().toUpperCase() === filter ||
          city.nameEn.trim().toUpperCase() === filter,
      ),
  )
  if (missing.length) throw new Error(`Unknown city filters: ${missing.join(', ')}`)
  return selected
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--help')) {
    printHelp()
    return
  }

  const apiKey = process.env.WEATHER_COM_API_KEY?.trim()
  if (!apiKey) {
    throw new Error(
      'Missing WEATHER_COM_API_KEY. Set it in the environment before running this script.',
    )
  }

  const options = parseArgs(args)
  const selectedCities = selectCities(options.cityFilters)
  const results = await mapWithConcurrency(selectedCities, options.concurrency, (city) =>
    verifyCity(city, apiKey, options.thresholdKm),
  )

  console.table(
    results.map((result) => ({
      city: result.cityName,
      ICAO: result.airportCode,
      configured:
        result.configuredLatitude == null || result.configuredLongitude == null
          ? '--'
          : formatGeocode(result.configuredLatitude, result.configuredLongitude),
      weatherCom: result.geocode ?? '--',
      deltaKm: result.distanceKm ?? '--',
      status: result.status,
      error: result.error ?? '',
    })),
  )

  const report = {
    checkedAt: new Date().toISOString(),
    source: LOCATION_POINT_URL,
    thresholdKm: options.thresholdKm,
    counts: {
      total: results.length,
      ok: results.filter((result) => result.status === 'OK').length,
      review: results.filter((result) => result.status === 'REVIEW').length,
      error: results.filter((result) => result.status === 'ERROR').length,
    },
    results,
  }

  if (options.outputPath) {
    const outputPath = resolve(process.cwd(), options.outputPath)
    await mkdir(dirname(outputPath), { recursive: true })
    await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    console.log(`Report written to ${outputPath}`)
  }

  console.log(
    `Checked ${report.counts.total}: ${report.counts.ok} OK, ${report.counts.review} REVIEW, ${report.counts.error} ERROR`,
  )

  if (report.counts.error > 0 || (options.strict && report.counts.review > 0)) {
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
