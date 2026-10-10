import assert from 'node:assert/strict'
import test from 'node:test'
import { discoverSportsEvents } from '../sports-middle/data'

const now = Date.parse('2026-10-10T00:00:00.000Z')
const hour = 3_600_000

function game(id: string, kickoff: number, endDate = kickoff) {
  return { id, slug: `nba-game-${id}`, title: id, closed: false,
    endDate: new Date(endDate).toISOString(),
    markets: [{ id: `${id}-market`, slug: `${id}-total-2pt5`, question: id,
      sportsMarketType: 'totals', gameStartTime: new Date(kickoff).toISOString(),
      line: 2.5, outcomes: '["Over","Under"]', clobTokenIds: '["a","b"]',
      active: true, closed: false, acceptingOrders: true }] }
}

test('discovery splits dense time windows and deduplicates boundary events', async () => {
  const filler = Array.from({ length: 101 }, (_, index) => ({ id: `filler-${index}`,
    slug: `filler-${index}`, closed: false, markets: [],
    endDate: new Date(now + (index < 50 ? 1 : 3) * hour).toISOString() }))
  const events = [...filler, game('boundary', now + 2 * hour), game('later', now + 3 * hour)]
  let calls = 0
  const found = await discoverSportsEvents(now, 8, 1, async value => {
    calls++
    const url = new URL(value)
    const start = Date.parse(url.searchParams.get('end_date_min')!)
    const end = Date.parse(url.searchParams.get('end_date_max')!)
    const offset = Number(url.searchParams.get('offset'))
    return events.filter(event => {
      const timestamp = Date.parse(event.endDate)
      return timestamp >= start && timestamp <= end
    }).slice(offset, offset + 100)
  })
  assert.deepEqual(found.map(event => event.id).sort(), ['boundary', 'later'])
  assert.ok(calls > 8) // The dense four-hour window was subdivided.
})

test('discovery reports an irreducibly dense range instead of returning partial results', async () => {
  const dense = Array.from({ length: 100 }, (_, index) => ({ id: `same-${index}`,
    slug: `same-${index}`, closed: false, markets: [],
    endDate: new Date(now + hour).toISOString() }))
  await assert.rejects(() => discoverSportsEvents(now, 8, 1, async value => {
    const url = new URL(value)
    const timestamp = now + hour
    return dense.filter(() => timestamp >= Date.parse(url.searchParams.get('end_date_min')!) &&
      timestamp <= Date.parse(url.searchParams.get('end_date_max')!))
  }), /scan is incomplete/)
})
