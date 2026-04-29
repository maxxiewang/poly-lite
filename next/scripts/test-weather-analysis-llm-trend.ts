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
          { time: '2026-04-29T12:00', temperature_2m: 19.2 },
          { time: '2026-04-29T13:00', temperature_2m: 20.1 },
          { time: '2026-04-29T14:00', temperature_2m: 20.8 },
          { time: '2026-04-29T15:00', temperature_2m: 22.1 },
          { time: '2026-04-29T16:00', temperature_2m: 22.6 },
          { time: '2026-04-29T17:00', temperature_2m: 22.0 },
          { time: '2026-04-29T18:00', temperature_2m: 20.9 },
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
