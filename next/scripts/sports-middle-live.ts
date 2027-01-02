import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULT_PRICE_RULES, findMiddlePairs } from '../sports-middle/core'
import { archiveSportsMiddleScan } from '../sports-middle/archive'
import { discoverSportsEvents, scanEvents } from '../sports-middle/data'
import { refreshSportsMiddleSettlements } from '../sports-middle/settlement'
import { STATE_DIR, writeStatus } from '../sports-middle/status'

let nextSettlementAt = 0
let settling = false

async function once() {
  const events = await discoverSportsEvents(Date.now(), 8)
  const snapshot = await scanEvents(events, DEFAULT_PRICE_RULES)
  const candidates = snapshot.eligible.slice(0, 20).map(q => ({ pairId: q.pair.id,
    eventSlug: q.pair.eventSlug, kind: q.pair.kind, middle: q.pair.middle,
    middleRange: q.pair.middleRange,
    legs: (q.pair.kind === 'total'
      ? [`Over ${q.pair.legs[0].line}`, `Under ${q.pair.legs[1].line}`]
      : [`${q.pair.legs[0].outcome} ${q.pair.legs[0].line}`,
        `${q.pair.legs[1].outcome} +${Math.abs(q.pair.legs[1].line)}`]) as [string, string],
    marketIds: [q.pair.legs[0].marketId, q.pair.legs[1].marketId] as [string, string],
    prices: [q.legs[0].averagePrice, q.legs[1].averagePrice] as [number, number],
    quoteLegs: q.legs, allInCost: q.allInCost,
    cappedAllInCost: q.cappedAllInCost }))
  archiveSportsMiddleScan({ checkedAt: snapshot.checkedAt, events: snapshot.events,
    logicalPairs: snapshot.logicalPairs, pricedPairs: snapshot.pricedPairs,
    eligibleCount: snapshot.eligible.length, displayedCandidates: candidates })
  writeStatus({ mode: 'scanning', checkedAt: snapshot.checkedAt, events: snapshot.events,
    logicalPairs: snapshot.logicalPairs, pricedPairs: snapshot.pricedPairs,
    eligibleCount: snapshot.eligible.length,
    message: undefined,
    games: events.map(event => {
      const pairs = findMiddlePairs(event)
      return { eventSlug: event.slug, title: event.title || event.slug,
        logicalPairs: pairs.length, totalPairs: pairs.filter(pair => pair.kind === 'total').length,
        spreadPairs: pairs.filter(pair => pair.kind === 'spread').length }
    }),
    candidates })
  process.stdout.write(`${new Date().toISOString()} events=${snapshot.events} pairs=${snapshot.logicalPairs} eligible=${snapshot.eligible.length}\n`)
}

async function refreshSettlementsIfDue() {
  if (!settling && Date.now() >= nextSettlementAt) {
    settling = true
    nextSettlementAt = Date.now() + 5 * 60_000
    try {
      const result = await refreshSportsMiddleSettlements(60)
      process.stdout.write(`${new Date().toISOString()} settlement=${JSON.stringify(result)}\n`)
    } catch (error) {
      process.stderr.write(`Sports Middle settlement refresh failed: ${error instanceof Error ? error.message : String(error)}\n`)
    } finally {
      settling = false
    }
  }
}

function holdWorkerLock() {
  mkdirSync(STATE_DIR, { recursive: true })
  const path = resolve(STATE_DIR, 'worker.lock')
  if (existsSync(path)) {
    const previousPid = Number(readFileSync(path, 'utf8'))
    let running = false
    if (Number.isInteger(previousPid) && previousPid > 0) {
      try { process.kill(previousPid, 0); running = true } catch { /* stale pid */ }
    }
    if (running) throw new Error(`Sports Middle worker already running as PID ${previousPid}`)
    unlinkSync(path)
  }
  const fd = openSync(path, 'wx', 0o600)
  writeFileSync(fd, String(process.pid))
  closeSync(fd)
  process.on('exit', () => { try { unlinkSync(path) } catch { /* already removed */ } })
  process.on('SIGTERM', () => process.exit(0))
  process.on('SIGINT', () => process.exit(0))
}

let ownsWorkerLock = false

async function main() {
  const watch = process.argv.includes('--watch')
  holdWorkerLock()
  ownsWorkerLock = true
  do {
    if (watch) writeStatus({ mode: 'scanning', message: undefined })
    const heartbeat = watch ? setInterval(() => {
      try { writeStatus({ mode: 'scanning' }) }
      catch (error) { process.stderr.write(`Sports Middle heartbeat failed: ${error instanceof Error ? error.message : String(error)}\n`) }
    }, 30_000) : undefined
    try {
      await once()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!watch) throw error
      writeStatus({ mode: 'error', message, events: undefined, logicalPairs: undefined,
        pricedPairs: undefined, eligibleCount: undefined, games: [], candidates: [] })
      process.stderr.write(`${new Date().toISOString()} scan failed: ${message}\n`)
    } finally {
      if (heartbeat) clearInterval(heartbeat)
    }
    if (!watch) return refreshSettlementsIfDue()
    void refreshSettlementsIfDue()
    await new Promise(resolve => setTimeout(resolve, 20_000))
  } while (true)
}

main().catch(error => {
  const message = error instanceof Error ? error.message : String(error)
  if (ownsWorkerLock) writeStatus({ mode: 'error', message })
  process.stderr.write(`${message}\n`)
  process.exitCode = 1
})
