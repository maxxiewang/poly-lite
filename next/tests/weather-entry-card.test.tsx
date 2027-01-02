import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CompactSignalStatus } from '../app/weather-entry/SignalStatus'
import { cities } from '../weather-entry/cities'
import type { WatchedCityDay, WorkerStatus } from '../weather-entry/status-types'

test('Weather cards show the eight mechanical rules and flag legacy snapshots', () => {
  const status: WorkerStatus = { runId: 'test', phase: 'running', connected: true, lastMessageAt: 0, lastDiscoveryAt: 0,
    subscribedAssets: 11, inFlight: 0, maxPrice: .95, maxSpreadCents: 30, markets: [],
    entrySignalSource: 'mechanical', ordersEnabled: false }
  for (const rule of cities) {
    const now = Date.now()
    const closest = { minutes: rule.minutes, label: '18°C', ask: rule.threshold, samples: rule.minutes, minimum: .65,
      historyFetchedAt: now, bookCheck: { ask: rule.threshold, bid: .7, fetchedAt: now },
      lastQuoteAt: now, gapCount: 0, reason: 'above_threshold' as const }
    const market: WatchedCityDay = { key: 'test', cityId: rule.id, day: '2027-01-01', slug: 'test', threshold: rule.threshold,
      accepting: true, openingVerified: true, outcome: null, bucketCount: 11, quotedCount: 11,
      leadingBucket: closest.label, leadingAsk: closest.ask, closest }
    const render = (m: WatchedCityDay) => renderToStaticMarkup(<CompactSignalStatus rule={rule} market={m}
      timezone={rule.timezone} status={status} unavailable={false} />)
    const html = render(market)
    assert.ok(html.includes(rule.tier+'级') && html.includes(rule.minutes+'分钟 ≥65¢'))
    assert.ok(html.includes(Math.round(rule.threshold*100)+'¢ ≤ 卖一 &lt; 95¢'))
    assert.match(html,/仅监控/)
    assert.match(html,/五项通过，待复查/)
    assert.match(render({...market,closest:{...closest,ask:.95}}), /买价超限/)
    const stale = render({...market,closest:{...closest,minutes:undefined}})
    assert.match(stale,/策略版本待核对/)
    assert.doesNotMatch(stale,/五项通过/)
  }
})
