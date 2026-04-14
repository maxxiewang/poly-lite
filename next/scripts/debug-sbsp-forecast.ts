import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const API_BASE = 'https://api.tomorrow.io/v4/weather/forecast'
const LOCATION_QUERY = 'Sao Paulo-Guarulhos International Airport | SBGR'

function requireEnv(name: string): string {
  const value = process.env[name]
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`)
  }
  return value
}

function timestampForFilename(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-')
}

async function main() {
  const apiKey = requireEnv('TOMORROW_IO_API_KEY')
  const params = new URLSearchParams({
    location: LOCATION_QUERY,
    units: 'metric',
    apikey: apiKey,
  })

  const response = await fetch(`${API_BASE}?${params.toString()}`, {
    headers: {
      'accept-encoding': 'gzip, deflate, br',
    },
  })

  if (!response.ok) {
    const body = await response.text()
    throw new Error(`Tomorrow.io request failed: ${response.status} ${response.statusText}\n${body}`)
  }

  const payload = await response.json()
  const outputDir = path.resolve(process.cwd(), '..', 'temp')
  const outputPath = path.join(outputDir, `tomorrow-sbgr-forecast-${timestampForFilename()}.json`)

  await mkdir(outputDir, { recursive: true })
  await writeFile(outputPath, JSON.stringify(payload, null, 2), 'utf8')

  console.log('Tomorrow.io SBGR forecast saved')
  console.log(`Query: ${LOCATION_QUERY}`)
  console.log(`Resolved location: ${payload.location?.name ?? 'unknown'} (${payload.location?.lat ?? '--'}, ${payload.location?.lon ?? '--'})`)
  console.log(`Output: ${outputPath}`)
}

main().catch((error) => {
  console.error('debug-sbgr-forecast failed')
  console.error(error)
  process.exit(1)
})
