const fs = require('fs')
const path = require('path')
const https = require('https')

require('./local-proxy-bootstrap.cjs')

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'

function getFormattedDateForUrl(date = new Date()) {
  const months = [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ]
  return `${months[date.getMonth()]}-${date.getDate()}-${date.getFullYear()}`
}

function buildCityEventSlug(cityNameEn, dateSlug) {
  return `highest-temperature-in-${cityNameEn.toLowerCase().replace(/\s+/g, '-')}-on-${dateSlug}`
}

async function fetchEventBySlug(slug) {
  const url = `${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`
  console.log('Fetching URL:', url)

  const response = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      Accept: 'application/json',
      'Accept-Language': 'en-US,en;q=0.9',
      Origin: 'https://polymarket.com',
      Referer: 'https://polymarket.com/',
    },
  })

  console.log('Response status:', response.status)
  console.log('Response headers:', Object.fromEntries(response.headers.entries()))

  if (!response.ok) {
    const text = await response.text()
    console.log('Error response body:', text.substring(0, 500))
    throw new Error(`Gamma API returned ${response.status} for slug ${slug}`)
  }

  const payload = await response.json()
  return payload[0] ?? null
}

async function main() {
  const cityNameEn = 'Beijing'
  const targetDate = new Date('2026-05-12')
  const dateSlug = getFormattedDateForUrl(targetDate)
  const slug = buildCityEventSlug(cityNameEn, dateSlug)

  console.log(`Fetching Polymarket data for ${cityNameEn} on ${dateSlug}...`)
  console.log(`Slug: ${slug}`)

  try {
    const event = await fetchEventBySlug(slug)

    const result = {
      city: cityNameEn,
      dateSlug,
      slug,
      href: `https://polymarket.com/event/${slug}`,
      fetchedAt: new Date().toISOString(),
      success: !!event,
      data: event,
    }

    const outputPath = path.join(__dirname, 'polymarket_beijing_05-12_response.json')
    fs.writeFileSync(outputPath, JSON.stringify(result, null, 2), 'utf-8')

    console.log('\n✅ Response saved to:', outputPath)
    console.log('Event found:', !!event)
    if (event) {
      console.log('Event ID:', event.id)
      console.log('Event Title:', event.title)
      console.log('Markets count:', event.markets?.length || 0)
    }
  } catch (error) {
    console.error('\n❌ Error:', error.message)
    console.error('Stack:', error.stack)

    const errorResult = {
      city: cityNameEn,
      dateSlug,
      slug,
      href: `https://polymarket.com/event/${slug}`,
      fetchedAt: new Date().toISOString(),
      success: false,
      error: error.message,
      stack: error.stack,
    }
    const outputPath = path.join(__dirname, 'polymarket_beijing_05-12_response.json')
    fs.writeFileSync(outputPath, JSON.stringify(errorResult, null, 2), 'utf-8')
    console.log('Error result saved to:', outputPath)
    process.exit(1)
  }
}

main()
