import axios from 'axios'

export interface MetarData {
  station: string
  rawMetar: string
  temperature: number | null
  observationTime: string | null
  observationTimeUtc: Date | null
  source: string
  fetchedAt: string
}

const METAR_BASE_URL = 'https://tgftp.nws.noaa.gov/data/observations/metar/stations'

function parseMetarTime(metar: string): Date | null {
  const timeMatch = metar.match(/^(\w{4})\s(\d{6})Z/)
  if (!timeMatch) return null

  const day = parseInt(timeMatch[2].substring(0, 2), 10)
  const hour = parseInt(timeMatch[2].substring(2, 4), 10)
  const minute = parseInt(timeMatch[2].substring(4, 6), 10)

  const now = new Date()
  const utcNow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes()))

  let year = utcNow.getUTCFullYear()
  let month = utcNow.getUTCMonth()

  if (day > utcNow.getUTCDate() + 1) {
    if (month === 0) {
      year -= 1
      month = 11
    } else {
      month -= 1
    }
  }

  return new Date(Date.UTC(year, month, day, hour, minute))
}

function parseTemperature(metar: string): number | null {
  const tempMatch = metar.match(/\s(\d{2}|M\d{2})\/(\d{2}|M\d{2})\s/)
  if (!tempMatch) {
    return null
  }

  let tempStr = tempMatch[1]

  if (tempStr.startsWith('M')) {
    return -parseInt(tempStr.substring(1), 10)
  }
  return parseInt(tempStr, 10)
}

function formatMetarTime(date: Date | null): string | null {
  if (!date) return null
  return date.toISOString()
}

export async function fetchMetarData(icao: string): Promise<MetarData | null> {
  const station = icao.toUpperCase().trim()
  const url = `${METAR_BASE_URL}/${station}.TXT`

  try {
    const response = await axios.get(url, {
      timeout: 10000,
      responseType: 'text',
    })

    const rawText = response.data as string
    const lines = rawText.split('\n').filter((line: string) => line.trim())
    
    if (lines.length < 2) {
      console.log(`[metar-scraper] Invalid response for ${station}: insufficient lines`)
      return null
    }

    const metarLine = lines[1].trim()
    
    if (!metarLine.startsWith(station)) {
      console.log(`[metar-scraper] METAR line doesn't start with station ${station}: ${metarLine}`)
      return null
    }

    const observationTimeUtc = parseMetarTime(metarLine)
    const temperature = parseTemperature(metarLine)

    const result: MetarData = {
      station,
      rawMetar: metarLine,
      temperature,
      observationTime: formatMetarTime(observationTimeUtc),
      observationTimeUtc,
      source: 'metar-noaa',
      fetchedAt: new Date().toISOString(),
    }

    console.log(`[metar-scraper] ${station}: ${temperature}°C at ${observationTimeUtc?.toISOString() || 'unknown time'}`)
    return result
  } catch (error) {
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 404) {
        console.log(`[metar-scraper] ${station} not found (404)`)
      } else {
        console.error(`[metar-scraper] Failed to fetch ${station}:`, error.message)
      }
    } else {
      console.error(`[metar-scraper] Failed to fetch ${station}:`, error)
    }
    return null
  }
}
