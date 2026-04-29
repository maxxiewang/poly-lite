const realMode = process.argv.includes('--real')

if (!realMode) {
  process.env.WEATHER_ANALYSIS_LLM_TREND_MOCK = '1'
  process.env.DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || 'mock-api-key'
}

const mockPayload = {
  city: {
    id: 11,
    nameEn: 'Wuhan',
    nameCn: '武汉',
    airportCode: 'ZHHH',
    airportName: 'Wuhan Tianhe International Airport',
    timezone: 'Asia/Shanghai',
  },
  localDate: '2026-04-29',
  localTime: '14:20:00',
  metarRows: [
    {
      observed_at_utc: '2026-04-29T06:00:00.000Z',
      observed_at_local: '2026-04-29 14:00',
      temp_c: 21,
      dewpoint_c: 11,
      spread_c: 10,
      raw_text: 'ZHHH 290600Z 09003MPS 9999 FEW040 21/11 Q1017 NOSIG',
    },
    {
      observed_at_utc: '2026-04-29T05:30:00.000Z',
      observed_at_local: '2026-04-29 13:30',
      temp_c: 20,
      dewpoint_c: 11,
      spread_c: 9,
      raw_text: 'ZHHH 290530Z 08003MPS 9999 FEW040 20/11 Q1018 NOSIG',
    },
    {
      observed_at_utc: '2026-04-29T05:00:00.000Z',
      observed_at_local: '2026-04-29 13:00',
      temp_c: 20,
      dewpoint_c: 12,
      spread_c: 8,
      raw_text: 'ZHHH 290500Z 09002MPS 9999 SCT040 20/12 Q1018 NOSIG',
    },
  ],
  nwpData: {
    localDate: '2026-04-29',
    models: [
      {
        modelKey: 'ecmwf_ifs',
        modelLabel: 'ECMWF IFS',
        current: {
          time: '2026-04-29T14:00',
          temperature_2m: 20.8,
          relative_humidity_2m: 56,
          dew_point_2m: 11.5,
          precipitation: 0,
          rain: 0,
          showers: 0,
          cloud_cover: 24,
          wind_speed_10m: 9,
          wind_direction_10m: 95,
          wind_gusts_10m: 17,
          pressure_msl: 1017,
        },
        daily: {
          temperature_2m_max: 22.6,
          temperature_2m_min: 14.2,
        },
        intradayPeak: {
          time: '2026-04-29T16:00',
          temperature_2m: 22.6,
        },
        freshness: {
          runTime: '2026-04-29T00:00:00.000Z',
        },
        hourly: [
          { time: '2026-04-29T12:00', temperature_2m: 19.2, relative_humidity_2m: 65, dew_point_2m: 12.2, precipitation: 0, rain: 0, showers: 0, cloud_cover: 38, wind_speed_10m: 8, wind_direction_10m: 90, wind_gusts_10m: 15, pressure_msl: 1018 },
          { time: '2026-04-29T13:00', temperature_2m: 20.1, relative_humidity_2m: 60, dew_point_2m: 11.9, precipitation: 0, rain: 0, showers: 0, cloud_cover: 30, wind_speed_10m: 8, wind_direction_10m: 92, wind_gusts_10m: 16, pressure_msl: 1018 },
          { time: '2026-04-29T14:00', temperature_2m: 20.8, relative_humidity_2m: 56, dew_point_2m: 11.5, precipitation: 0, rain: 0, showers: 0, cloud_cover: 24, wind_speed_10m: 9, wind_direction_10m: 95, wind_gusts_10m: 17, pressure_msl: 1017 },
          { time: '2026-04-29T15:00', temperature_2m: 22.1, relative_humidity_2m: 51, dew_point_2m: 11.4, precipitation: 0, rain: 0, showers: 0, cloud_cover: 22, wind_speed_10m: 10, wind_direction_10m: 100, wind_gusts_10m: 18, pressure_msl: 1016 },
          { time: '2026-04-29T16:00', temperature_2m: 22.6, relative_humidity_2m: 49, dew_point_2m: 11.2, precipitation: 0, rain: 0, showers: 0, cloud_cover: 28, wind_speed_10m: 11, wind_direction_10m: 105, wind_gusts_10m: 20, pressure_msl: 1016 },
          { time: '2026-04-29T17:00', temperature_2m: 22.0, relative_humidity_2m: 52, dew_point_2m: 11.6, precipitation: 0, rain: 0, showers: 0, cloud_cover: 35, wind_speed_10m: 10, wind_direction_10m: 108, wind_gusts_10m: 19, pressure_msl: 1016 },
          { time: '2026-04-29T18:00', temperature_2m: 20.9, relative_humidity_2m: 58, dew_point_2m: 12.0, precipitation: 0, rain: 0, showers: 0, cloud_cover: 42, wind_speed_10m: 8, wind_direction_10m: 110, wind_gusts_10m: 16, pressure_msl: 1017 },
        ],
      },
      {
        modelKey: 'dwd_icon',
        modelLabel: 'DWD ICON',
        hourly: [
          { time: '2026-04-29T14:00', temperature_2m: 21.0 },
          { time: '2026-04-29T15:00', temperature_2m: 22.4 },
          { time: '2026-04-29T16:00', temperature_2m: 22.8 },
        ],
      },
    ],
  },
}

async function main() {
  const { POST } = await import('../app/api/weather-analysis/llm-trend/route')
  const request = new Request('http://localhost:3000/api/weather-analysis/llm-trend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(mockPayload),
  })

  const response = await POST(request)
  const json = await response.json()

  console.log(`status=${response.status}`)
  console.log(JSON.stringify(json, null, 2))

  if (!response.ok || !json.success) {
    throw new Error(json.detail || json.error || 'Trend API test failed')
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
