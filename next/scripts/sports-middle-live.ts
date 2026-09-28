import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULT_PRICE_RULES, findMiddlePairs } from '../sports-middle/core'
import { discoverSportsEvents, fetchPairBooks, fetchSportsEvent, scanEvents } from '../sports-middle/data'
import { preparePairOrders } from '../sports-middle/execution'
import { createSportsClobClient, executeLivePair } from '../sports-middle/live'
import { PAUSE_FILE, STATE_DIR, writeStatus } from '../sports-middle/status'

async function once(): Promise<'none' | 'paused'> {
  if (process.env.SPORTS_MIDDLE_LIVE !== 'true') throw new Error('Set SPORTS_MIDDLE_LIVE=true to allow real orders')
  const maxLoss = Number(process.env.SPORTS_MIDDLE_MAX_UNWIND_LOSS_PER_SHARE)
  if (!Number.isFinite(maxLoss) || maxLoss < 0 || maxLoss > .04) throw new Error('Set unwind loss limit between 0 and .04 USDC/share')
  const paused = existsSync(PAUSE_FILE)
  const events = await discoverSportsEvents(Date.now(), 8)
  const snapshot = await scanEvents(events, DEFAULT_PRICE_RULES)
  writeStatus({ mode: paused ? 'paused' : 'scanning', checkedAt: snapshot.checkedAt, events: snapshot.events,
    logicalPairs: snapshot.logicalPairs, pricedPairs: snapshot.pricedPairs,
    eligibleCount: snapshot.eligible.length,
    message: paused ? '首次下单尝试后已暂停，需核对审计记录；比赛列表继续只读更新' : undefined,
    games: events.map(event => ({ eventSlug: event.slug, title: event.title || event.slug,
      logicalPairs: findMiddlePairs(event).length })),
    candidates: snapshot.eligible.slice(0, 20).map(q => ({ pairId: q.pair.id,
      eventSlug: q.pair.eventSlug, kind: q.pair.kind, middle: q.pair.middle,
      legs: q.pair.kind === 'total'
        ? [`Over ${q.pair.legs[0].line}`, `Under ${q.pair.legs[1].line}`]
        : [`${q.pair.legs[0].outcome} ${q.pair.legs[0].line}`,
          `${q.pair.legs[1].outcome} +${Math.abs(q.pair.legs[1].line)}`],
      marketIds: [q.pair.legs[0].marketId, q.pair.legs[1].marketId],
      prices: [q.legs[0].averagePrice, q.legs[1].averagePrice], cappedAllInCost: q.cappedAllInCost })) })
  process.stdout.write(`${new Date().toISOString()} events=${snapshot.events} pairs=${snapshot.logicalPairs} eligible=${snapshot.eligible.length}\n`)
  if (paused || existsSync(PAUSE_FILE)) {
    if (!paused) writeStatus({ mode: 'paused', message: '扫描期间已暂停；未下单' })
    return 'paused'
  }
  const client = snapshot.eligible.length ? await createSportsClobClient() : null
  for (const candidate of snapshot.eligible) {
    const digest = createHash('sha256').update(candidate.pair.id).digest('hex')
    const ledgerPath = resolve('sports-middle/state', `${digest}.json`)
    if (existsSync(ledgerPath)) continue
    const event = await fetchSportsEvent(candidate.pair.eventSlug)
    const books = await fetchPairBooks(candidate.pair.legs.map(leg => leg.tokenId) as [string, string])
    const observedAt = Date.now()
    const plan = preparePairOrders(candidate.pair, event, books, DEFAULT_PRICE_RULES, observedAt)
    if (!plan) continue
    writeFileSync(PAUSE_FILE, JSON.stringify({ pairId: plan.pairId, at: new Date().toISOString() }), { flag: 'wx', mode: 0o600 })
    writeStatus({ mode: 'paused', message: `下单尝试：${plan.pairId}；等待成交核对` })
    process.stdout.write(`Submitting pair=${plan.pairId} shares=5 caps=${plan.legs.map(x => x.maxPrice).join(',')}\n`)
    const result = await executeLivePair(plan, client!, ledgerPath, maxLoss)
    process.stdout.write(`${JSON.stringify(result)}\n`)
    writeStatus({ mode: 'paused', message: `最近结果：${result.status}；核对后再恢复` })
    if (result.status === 'exposed') throw new Error(`Unmatched position recorded in ${ledgerPath}; stop trading`)
    return 'paused'
  }
  return 'none'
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
    const outcome = await once()
    if (!watch) return
    await new Promise(resolve => setTimeout(resolve, 20_000))
  } while (true)
}

main().catch(error => {
  const message = error instanceof Error ? error.message : String(error)
  if (ownsWorkerLock) writeStatus({ mode: existsSync(PAUSE_FILE) ? 'paused' : 'error', message })
  process.stderr.write(`${message}\n`)
  process.exitCode = 1
})
