/**
 * Wunderground 网页抓取服务
 * 从 Wunderground History Daily 页面提取温度数据
 */

import axios from 'axios'

export interface PwsObservation {
  stationId: string
  obsTimeLocal: string | null
  temp: number | null
  tempC: number | null
  humidity: number | null
  lat: number | null
  lon: number | null
  qcStatus: number
}

export interface WundergroundWeatherData {
  station: string
  location: string
  date: string
  tempCurrent: number | null
  tempCurrentF: number | null
  tempMax: number | null
  tempMaxF: number | null
  tempMax24h: number | null
  tempMax24hF: number | null
  observationTime: string | null
  source: string
  fetchedAt: string
  pwsStations: PwsObservation[]
  pwsAvgTemp: number | null
  pwsAvgTempC: number | null
}

/**
 * 华氏度转摄氏度
 */
function fahrenheitToCelsius(f: number): number {
  return Math.round((f - 32) * 5 / 9)
}

/**
 * 延迟函数
 */
function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function extractPwsObservations(jsonData: any): PwsObservation[] {
  const stationMap = new Map<string, PwsObservation>()

  for (const key in jsonData) {
    const value = jsonData[key]
    if (typeof value === 'object' && value !== null) {
      const url = value.u || value.url
      if (url && typeof url === 'string') {
        if (url.includes('observations/current') && url.includes('stationId=')) {
          const data = value.b || value.value
          const obs = data?.observations?.[0]

          if (obs && obs.stationID && obs.qcStatus === 1 && !stationMap.has(obs.stationID)) {
            const tempF = obs.imperial?.temp ?? null
            stationMap.set(obs.stationID, {
              stationId: obs.stationID,
              obsTimeLocal: obs.obsTimeLocal ?? null,
              temp: tempF,
              tempC: tempF !== null ? fahrenheitToCelsius(tempF) : null,
              humidity: obs.humidity ?? null,
              lat: obs.lat ?? null,
              lon: obs.lon ?? null,
              qcStatus: obs.qcStatus
            })
          }
        }
      }
    }
  }

  return Array.from(stationMap.values())
}

/**
 * 从 Wunderground 抓取天气数据
 * @param country 国家代码 (如 'fi', 'za', 'gb')
 * @param city 城市名 (如 'vantaa', 'matroosfontein', 'london')
 * @param station 机场代码 (如 'EFHK', 'FACT', 'EGLC')
 * @param date 日期 (YYYY-MM-DD)，默认今天
 */
export async function fetchWundergroundData(
  country: string,
  city: string,
  station: string,
  date?: string
): Promise<WundergroundWeatherData> {
  let targetDate: string
  
  if (date) {
    targetDate = date
  } else {
    const now = new Date()
    const hour = now.getHours()
    
    if (hour >= 0 && hour < 6) {
      const yesterday = new Date(now)
      yesterday.setDate(yesterday.getDate() - 1)
      targetDate = yesterday.toISOString().split('T')[0]
      console.log(`[wunderground] Early morning (0-6h), using yesterday: ${targetDate}`)
    } else {
      targetDate = now.toISOString().split('T')[0]
    }
  }
  
  const url = `https://www.wunderground.com/history/daily/${country}/${city}/${station}/date/${targetDate}`

  console.log(`[wunderground] Fetching: ${url}`)

  // 随机延迟 1-3 秒，模拟人类行为
  await delay(1000 + Math.random() * 2000)

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
    'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7',
    'Accept-Encoding': 'gzip, deflate, br',
    'Cache-Control': 'max-age=0',
    'Sec-Ch-Ua': '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
    'Sec-Ch-Ua-Mobile': '?0',
    'Sec-Ch-Ua-Platform': '"macOS"',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1',
    'Referer': 'https://www.google.com/',
  }

  try {
    const response = await axios.get(url, {
      headers,
      timeout: 30000,
      maxRedirects: 5,
      validateStatus: (status) => status < 400,
    })

    const html = response.data

    // 检查是否被阻止
    if (html.includes('Access Denied') || html.includes('403 Forbidden')) {
      throw new Error('Access denied by Wunderground')
    }

    // 提取 app-root-state JSON
    const scriptMatch = html.match(/<script id="app-root-state"[^>]*>([\s\S]*?)<\/script>/i)

    if (!scriptMatch) {
      // 尝试查找其他可能的数据源
      console.log('[wunderground] app-root-state not found, trying alternative methods')
      throw new Error('Could not find app-root-state script')
    }

    let jsonData: any
    try {
      jsonData = JSON.parse(scriptMatch[1])
    } catch (e) {
      console.error('[wunderground] JSON parse error:', e)
      throw new Error('Failed to parse app-root-state JSON')
    }

    let weatherData: any = null
    let matchedUrl: string | null = null
    let matchedIcaoCode: string | null = null

    const expectedIcao = station.toUpperCase()

    for (const key in jsonData) {
      const value = jsonData[key]
      if (typeof value === 'object' && value !== null) {
        const url = value.u || value.url
        if (url && typeof url === 'string') {
          if (url.includes('observations/')) {
            const icaoMatch = url.match(/icaoCode=([A-Z]{4})/i)
            if (icaoMatch && icaoMatch[1].toUpperCase() === expectedIcao) {
              const data = value.b || value.value
              if (data && typeof data === 'object') {
                if ('temperature' in data || 'temperatureMaxSince7Am' in data) {
                  weatherData = data
                  matchedUrl = url
                  matchedIcaoCode = icaoMatch[1].toUpperCase()
                  console.log(`[wunderground] Found ICAO data: ${matchedIcaoCode} from URL: ${url}`)
                  break
                }
              }
            }
          }
        }
      }
    }

    if (!weatherData) {
      console.log('[wunderground] No icaoCode data found, falling back to any temperatureMaxSince7Am data')
      for (const key in jsonData) {
        const value = jsonData[key]
        if (typeof value === 'object' && value !== null) {
          const data = value.b || value.value
          if (data && typeof data === 'object' && 'temperatureMaxSince7Am' in data) {
            weatherData = data
            console.log(`[wunderground] Found fallback data from key: ${key}`)
            break
          }
        }
      }
    }

    if (!weatherData) {
      throw new Error('Could not find weather data in response')
    }

    const tempMaxF = weatherData.temperatureMaxSince7Am
    const tempMax24hF = weatherData.temperatureMax24Hour
    const tempCurrentF = weatherData.temperature

    const sourceInfo = matchedIcaoCode 
      ? `ICAO: ${matchedIcaoCode} (机场观测站)` 
      : 'temperatureMaxSince7Am (今日7点后)'

    const pwsStations = extractPwsObservations(jsonData)
    const validPwsTemps = pwsStations.filter(s => s.temp !== null).map(s => s.temp as number)
    const pwsAvgTemp = validPwsTemps.length > 0 
      ? Math.round(validPwsTemps.reduce((a, b) => a + b, 0) / validPwsTemps.length * 10) / 10 
      : null
    const pwsAvgTempC = pwsAvgTemp !== null ? fahrenheitToCelsius(pwsAvgTemp) : null

    console.log(`[wunderground] Found ${pwsStations.length} PWS stations with qcStatus=1`)

    return {
      station: matchedIcaoCode || station,
      location: city,
      date: targetDate,
      tempCurrent: tempCurrentF ? fahrenheitToCelsius(tempCurrentF) : null,
      tempCurrentF: tempCurrentF ?? null,
      tempMax: tempMaxF ? fahrenheitToCelsius(tempMaxF) : null,
      tempMaxF: tempMaxF ?? null,
      tempMax24h: tempMax24hF ? fahrenheitToCelsius(tempMax24hF) : null,
      tempMax24hF: tempMax24hF ?? null,
      observationTime: weatherData.validTimeLocal || null,
      source: sourceInfo,
      fetchedAt: new Date().toISOString(),
      pwsStations,
      pwsAvgTemp,
      pwsAvgTempC,
    }
  } catch (error) {
    console.error(`[wunderground] Failed to fetch ${station}:`, error)
    throw error
  }
}

function parseWuPath(wuPath: string): { country: string; city: string; station: string } {
  const normalized = wuPath.trim().replace(/^\/+|\/+$/g, '')
  const parts = normalized.split('/').filter(Boolean)

  if (parts.length < 3) {
    throw new Error(`Invalid wu_path: ${wuPath}`)
  }

  const station = parts[parts.length - 1].toUpperCase()
  const country = parts[0]
  const city = parts.slice(1, -1).join('/')

  return { country, city, station }
}

export async function fetchWeatherByWuPath(wuPath: string): Promise<WundergroundWeatherData> {
  const { country, city, station } = parseWuPath(wuPath)
  return fetchWundergroundData(country, city, station)
}

// 预定义的机场配置
export const AIRPORT_CONFIGS: Record<string, { country: string; city: string; name: string }> = {
  EFHK: { country: 'fi', city: 'vantaa', name: 'Helsinki Vantaa Airport' },
  FACT: { country: 'za', city: 'matroosfontein', name: 'Cape Town International Airport' },
  EGLC: { country: 'gb', city: 'london', name: 'London City Airport' },
  LIMC: { country: 'it', city: 'milan', name: 'Milan Linate Airport' },
}

/**
 * 抓取指定机场的天气数据
 */
export async function fetchAirportWeather(station: string, wuPath?: string | null): Promise<WundergroundWeatherData> {
  if (wuPath) {
    return fetchWeatherByWuPath(wuPath)
  }

  const config = AIRPORT_CONFIGS[station.toUpperCase()]

  if (!config) {
    throw new Error(`Unknown airport station: ${station}`)
  }

  return fetchWundergroundData(config.country, config.city, station.toUpperCase())
}
