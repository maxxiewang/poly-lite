import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'

export const dynamic = 'force-dynamic'

type OpenMeteoForecastResponse = {
  current?: {
    time?: string
    temperature_2m?: number | null
    relative_humidity_2m?: number | null
    dew_point_2m?: number | null
    precipitation?: number | null
    rain?: number | null
    showers?: number | null
    cloud_cover?: number | null
    wind_speed_10m?: number | null
    wind_direction_10m?: number | null
    wind_gusts_10m?: number | null
    pressure_msl?: number | null
  }
  hourly?: {
    time?: string[]
    temperature_2m?: Array<number | null>
    relative_humidity_2m?: Array<number | null>
    dew_point_2m?: Array<number | null>
    precipitation?: Array<number | null>
    rain?: Array<number | null>
    showers?: Array<number | null>
    cloud_cover?: Array<number | null>
    wind_speed_10m?: Array<number | null>
    wind_direction_10m?: Array<number | null>
    wind_gusts_10m?: Array<number | null>
    pressure_msl?: Array<number | null>
  }
  daily?: {
    time?: string[]
    temperature_2m_max?: Array<number | null>
    temperature_2m_min?: Array<number | null>
  }
}

const MODEL_SPECS = [
  {
    key: 'ecmwf_ifs',
    label: 'ECMWF IFS',
    endpoint: 'https://api.open-meteo.com/v1/ecmwf',
    docsUrl: 'https://open-meteo.com/en/docs/ecmwf-api',
    updateFrequencyHours: 6,
  },
  {
    key: 'dwd_icon',
    label: 'DWD ICON',
    endpoint: 'https://api.open-meteo.com/v1/dwd-icon',
    docsUrl: 'https://open-meteo.com/en/docs/dwd-api',
    updateFrequencyHours: 3,
  },
  {
    key: 'gfs_global',
    label: 'NOAA GFS',
    endpoint: 'https://api.open-meteo.com/v1/gfs',
    docsUrl: 'https://open-meteo.com/en/docs/gfs-api',
    updateFrequencyHours: 1,
  },
] as const

function getLocalDateString(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

function toNum(value: unknown) {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'poly-lite-weather-analysis/0.1' },
    next: { revalidate: 0 },
  })
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status} ${response.statusText}`)
  }
  return (await response.json()) as T
}

function freshnessStatus(ageHours: number | null, updateFrequencyHours: number) {
  if (ageHours === null) {
    return {
      status: 'unknown' as const,
      note: 'No valid timestamp',
    }
  }

  if (ageHours <= updateFrequencyHours * 1.1) {
    return {
      status: 'fresh' as const,
      note: 'Latest valid time is within the normal update window',
    }
  }

  if (ageHours <= updateFrequencyHours * 2) {
    return {
      status: 'aging' as const,
      note: 'Latest valid time is still usable but getting old',
    }
  }

  return {
    status: 'stale' as const,
    note: 'Latest valid time is older than expected',
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const cityId = Number(searchParams.get('cityId'))
    const city = cities.find((item) => item.id === cityId)

    if (!city) {
      return NextResponse.json({ success: false, error: 'City not found' }, { status: 404 })
    }

    if (city.latitude == null || city.longitude == null || !city.timezone) {
      return NextResponse.json({ success: false, error: 'City airport coordinates are unavailable' }, { status: 400 })
    }

    const dateParam = searchParams.get('date')
    const localDate = dateParam || getLocalDateString(new Date(), city.timezone)

    const models = await Promise.all(
      MODEL_SPECS.map(async (spec) => {
        const params = new URLSearchParams({
          latitude: String(city.latitude),
          longitude: String(city.longitude),
          timezone: city.timezone,
          current:
            'temperature_2m,relative_humidity_2m,dew_point_2m,precipitation,rain,showers,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl',
          hourly:
            'temperature_2m,relative_humidity_2m,dew_point_2m,precipitation,rain,showers,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl',
          daily: 'temperature_2m_max,temperature_2m_min',
          start_date: localDate,
          end_date: localDate,
        })

        const data = await fetchJson<OpenMeteoForecastResponse>(`${spec.endpoint}?${params.toString()}`)
        const hourlyTimes = data.hourly?.time ?? []
        const hourlyTemps = data.hourly?.temperature_2m ?? []
        const hourly = hourlyTimes.map((time, index) => ({
          time,
          temperature_2m: hourlyTemps[index] ?? null,
          relative_humidity_2m: toNum(data.hourly?.relative_humidity_2m?.[index]),
          dew_point_2m: toNum(data.hourly?.dew_point_2m?.[index]),
          precipitation: toNum(data.hourly?.precipitation?.[index]),
          rain: toNum(data.hourly?.rain?.[index]),
          showers: toNum(data.hourly?.showers?.[index]),
          cloud_cover: toNum(data.hourly?.cloud_cover?.[index]),
          wind_speed_10m: toNum(data.hourly?.wind_speed_10m?.[index]),
          wind_direction_10m: toNum(data.hourly?.wind_direction_10m?.[index]),
          wind_gusts_10m: toNum(data.hourly?.wind_gusts_10m?.[index]),
          pressure_msl: toNum(data.hourly?.pressure_msl?.[index]),
        }))

        const latestValidTime = hourly.at(-1)?.time ?? data.current?.time ?? null
        const latestAgeHours = latestValidTime
          ? Number(((Date.now() - new Date(latestValidTime).getTime()) / 3_600_000).toFixed(2))
          : null
        const freshness = freshnessStatus(latestAgeHours, spec.updateFrequencyHours)

        return {
          modelKey: spec.key,
          modelLabel: spec.label,
          sourceApi: spec.endpoint,
          docsUrl: spec.docsUrl,
          updateFrequencyHours: spec.updateFrequencyHours,
          current: {
            time: data.current?.time ?? hourly[0]?.time ?? null,
            temperature_2m: toNum(data.current?.temperature_2m) ?? hourly[0]?.temperature_2m ?? null,
            relative_humidity_2m: toNum(data.current?.relative_humidity_2m) ?? hourly[0]?.relative_humidity_2m ?? null,
            dew_point_2m: toNum(data.current?.dew_point_2m) ?? hourly[0]?.dew_point_2m ?? null,
            precipitation: toNum(data.current?.precipitation) ?? hourly[0]?.precipitation ?? null,
            rain: toNum(data.current?.rain) ?? hourly[0]?.rain ?? null,
            showers: toNum(data.current?.showers) ?? hourly[0]?.showers ?? null,
            cloud_cover: toNum(data.current?.cloud_cover) ?? hourly[0]?.cloud_cover ?? null,
            wind_speed_10m: toNum(data.current?.wind_speed_10m) ?? hourly[0]?.wind_speed_10m ?? null,
            wind_direction_10m: toNum(data.current?.wind_direction_10m) ?? hourly[0]?.wind_direction_10m ?? null,
            wind_gusts_10m: toNum(data.current?.wind_gusts_10m) ?? hourly[0]?.wind_gusts_10m ?? null,
            pressure_msl: toNum(data.current?.pressure_msl) ?? hourly[0]?.pressure_msl ?? null,
          },
          daily: data.daily?.time?.[0]
            ? {
                date: data.daily.time[0],
                temperature_2m_max: toNum(data.daily.temperature_2m_max?.[0]),
                temperature_2m_min: toNum(data.daily.temperature_2m_min?.[0]),
                diurnal_range_c:
                  toNum(data.daily.temperature_2m_max?.[0]) !== null && toNum(data.daily.temperature_2m_min?.[0]) !== null
                    ? Number((Number(data.daily.temperature_2m_max?.[0]) - Number(data.daily.temperature_2m_min?.[0])).toFixed(2))
                    : null,
              }
            : null,
          hourly,
          nextHours: hourly,
          intradayPeak: hourly.length
            ? hourly.reduce(
                (best, point) =>
                  (point.temperature_2m ?? -999) > (best.peak_temp_c ?? -999)
                    ? {
                        peak_temp_c: point.temperature_2m,
                        peak_time: point.time,
                        current_to_peak_delta_c:
                          point.temperature_2m !== null && (toNum(data.current?.temperature_2m) ?? hourly[0]?.temperature_2m) !== null
                            ? Number((point.temperature_2m - (toNum(data.current?.temperature_2m) ?? hourly[0]?.temperature_2m ?? 0)).toFixed(2))
                            : null,
                      }
                    : best,
                {
                  peak_temp_c: null as number | null,
                  peak_time: null as string | null,
                  current_to_peak_delta_c: null as number | null,
                },
              )
            : {
                peak_temp_c: null,
                peak_time: null,
                current_to_peak_delta_c: null,
              },
          freshness: {
            latest_valid_time: latestValidTime,
            latest_valid_age_hours: latestAgeHours,
            expected_update_interval_hours: spec.updateFrequencyHours,
            status: freshness.status,
            note: freshness.note,
          },
        }
      }),
    )

    return NextResponse.json({
      success: true,
      data: {
        cityKey: city.nameEn.toLowerCase().replace(/\s+/g, '_'),
        cityName: city.nameEn,
        timezone: city.timezone,
        generatedAt: new Date().toISOString(),
        localDate,
        thesis: `${city.airportCode || city.nameEn} airport coordinates (${city.latitude}, ${city.longitude})`,
        marketView: {
          high_temp_range_low_c: null,
          high_temp_range_high_c: null,
          high_temp_spread_c: null,
        },
        metarRows: [],
        models,
      },
    })
  } catch (error) {
    console.error('[weather-analysis][nwp] failed to build generic NWP payload', error)
    return NextResponse.json(
      {
        success: false,
        error: '无法获取机场双模型数据',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
