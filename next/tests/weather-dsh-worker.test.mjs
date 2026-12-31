// Run from next/ with node --test tests/weather-dsh-worker.test.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
test('DSH restores its session, reviews on METAR, then waits quietly for material evidence', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-init-'))
  const { createServer } = await import('node:http')
  const { writeFile } = await import('node:fs/promises')
  let thresholdReached = true
  let hasTodayReport = false
  let dashboardReads = 0
  function report(observedAtUtc, tempC) {
    const time = observedAtUtc.slice(8, 16).replace(/[-T:]/g, '')
    return { observedAtUtc, tempC, rawText: `METAR ZUCK ${time}Z 00000KT 9999 ${tempC}/12 Q1013` }
  }
  let gateReads = 0
  let modelCalls = 0
  let marketFrame = null
  let parkedPolls = 0
  let waitingForSettlement = false
  let lastReport
  const server = createServer(async (req, res) => {
    if (req.url.startsWith('/api/weather-dashboard?')) {
      dashboardReads++
      if (marketFrame === null) lastReport = new Date().toISOString()
      else marketFrame++
      if (waitingForSettlement) parkedPolls++
      const date = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Shanghai',
        month: '2-digit',
        day: '2-digit',
        year: 'numeric',
      }).format(new Date())
      return res.end(
        JSON.stringify({
          cards: [
            {
              city: { id: 6 },
              date,
              eventId: '12345',
              eventClosed: false,
              metarRows: [
                report(new Date(Date.now() - 86400000).toISOString(), 39),
                ...(hasTodayReport ? [report(lastReport, 22)] : []),
              ],
              allMarkets: [
                { label: '23°C', yesPrice: 0.6, yesTokenId: '101', acceptingOrders: true },
                { label: '24°C', yesPrice: 0.25, yesTokenId: '102', acceptingOrders: true },
                { label: '25°C', yesPrice: 0.01, yesTokenId: '103', acceptingOrders: true },
              ],
            },
          ],
        }),
      )
    }
    if (req.url.startsWith('/book?')) {
      const token = new URL(req.url, 'http://fixture').searchParams.get('token_id')
      if (token === '103') gateReads++
      const strong = marketFrame === 1
      return res.end(JSON.stringify({
        asset_id: token, market: 'fixture', timestamp: String(Date.now()), min_order_size: '5', tick_size: '0.01',
        bids: [{ price: token === '101' ? (strong ? '0.70' : '0.58') : '0.25', size: strong ? '200' : '54' }],
        asks: [{ price: token === '101' ? (strong ? '0.72' : '0.60') : token === '103' ? (thresholdReached ? '0.80' : '0.79') : '0.27', size: '126' }],
      }))
    }
    if (req.url.startsWith('/v2/prices-history?')) {
      const params = new URL(req.url, 'http://localhost').searchParams
      assert.equal(Number(params.get('end')) - Number(params.get('start')), 8 * 3600)
      assert.equal(params.get('bucket_seconds'), '60')
      return res.end(JSON.stringify({
        data: Array.from({ length: 20 }, (_, i) => ({
          timestamp: Number(params.get('end')) - (20 - i) * 60, price: .58, resolution_seconds: 60,
        })),
        pagination: { next_cursor: null },
      }))
    }
    if (req.url.startsWith('/api/weather-dashboard/nwp')) return res.end('{}')
    if (req.url.startsWith('/api/weather-entry/status')) return res.end(JSON.stringify({ state: 'unconfigured' }))
    for await (const chunk of req) {
    }
    modelCalls++
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const parts = [
      {
        type: 'message_start',
        message: {
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'deepseek-flash',
          content: [],
          usage: { input_tokens: 2, output_tokens: 0 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      {
        type: 'content_block_delta',
        index: 0,
        delta: {
          type: 'text_delta',
          text: modelCalls === 1 ? '{"phase":' : JSON.stringify({
            entryDecision: { action: 'WAIT', reason: '等待盘口变化' },
            phase: modelCalls === 4 ? '机会已结束' : '方向形成中',
            judgment: '证据不足',
            facts: modelCalls === 5 ? ['CLOB：23°C 双边报价下移 12¢'] : [],
            gaps: ['模拟数据缺口'],
            nextAction: '复看',
            ...(modelCalls === 3 || modelCalls === 5 ? { timer: { minutes: 10, reason: '届时综合判断' } } : {}),
            wakeOn: modelCalls >= 4 ? [] : ['METAR'],
            ...(modelCalls === 5 ? {
              entryDecision: { action: 'BUY_YES', label: '23°C', reason: '模拟前序基础', invalidation: '竞争反转', validForMinutes: 3 },
              attention: { before: '23°C 走势平稳', evidence: 'CLOB 23°C 双边报价下移 12¢', focus: '关注 23°C 报价能否恢复' },
              marketWatches: [{ leader: '23°C', challenger: '24°C', side: 'bid', maxGapCents: 4, holdSeconds: 30, windowMinutes: 10 }],
            } : {}),
            cognition: {
              phase: '观察',
              summary: '模拟认知',
              platform: {
                label: null, formedAtLocal: null, durationMinutes: null,
                lowestCents: null, drawdownCents: null, recovered: null, challenged: null,
                stage: 'unknown', note: '模拟',
              },
              competition: { leader: null, leaderSinceLocal: null, strengthening: [], weakening: [] },
              weather: {
                highestObservedC: null, highestObservedAtLocal: null,
                supportive: 'unclear', note: '模拟',
              },
              opportunity: { state: modelCalls === 5 ? 'open' : 'unknown', reason: '模拟' },
              beliefs: [],
              openQuestions: [],
              nextChecks: [],
              hypotheses: [],
            },
          }),
        },
      },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: 1 },
      },
      { type: 'message_stop' },
    ]
    for (const p of parts) res.write('event: ' + p.type + '\ndata: ' + JSON.stringify(p) + '\n\n')
    res.end()
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const patch = path.join(home, 'provider.yml')
  await writeFile(
    patch,
    '- id: llm-deepseek\n  config:\n    baseURL: http://127.0.0.1:' + server.address().port + '\n',
  )

  const { spawn } = await import('node:child_process')
  const { mkdir, readFile, readdir } = await import('node:fs/promises')
  const { once } = await import('node:events')
  const { setTimeout: sleep } = await import('node:timers/promises')
  const dir = path.join(home, 'weather-analysts')
  await mkdir(dir)
  await writeFile(
    path.join(dir, 'readonly.yml'),
    (await readFile('weather-analysts/readonly.yml', 'utf8')) + '\n' + (await readFile(patch, 'utf8')),
  )
  const publicFixture = path.join(home, 'public-fixture.mjs')
  await writeFile(publicFixture, `
    const realFetch = globalThis.fetch
    globalThis.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.hostname === 'clob.polymarket.com' || url.hostname === 'data-api.polymarket.com') {
        return realFetch(new URL(url.pathname + url.search, process.env.WEATHER_API_BASE_URL), init)
      }
      if (url.hostname !== '127.0.0.1') throw Error('Unexpected online request in offline fixture')
      return realFetch(input, init)
    }
  `)
  const args = ['--import', pathToFileURL(publicFixture).href, '--import', import.meta.resolve('tsx'), path.resolve('scripts/weather-dsh-worker.ts')]
  function start(overrides = {}) {
    const proc = spawn(process.execPath, args, {
      cwd: home,
      env: {
        ...process.env,
        WEATHER_DSH_DIR: path.join(home, 'data'),
        WEATHER_API_BASE_URL: 'http://127.0.0.1:' + server.address().port,
        DEEPSEEK_API_KEY: 'offline-fixture',
        WEATHER_DSH_ORDERS_ENABLED: 'false',
        WEATHER_DSH_ANALYSIS_ENABLED: 'true',
        ...overrides,
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    return proc
  }
  let proc = start()
  try {
    // Even an 80¢ ask must not wake DSH on yesterday's cached observations.
    for (let i = 0; !dashboardReads && proc.exitCode === null && i < 150; i++) await sleep(100)
    assert.ok(dashboardReads > 0)
    await sleep(1000)
    assert.equal(modelCalls, 0)
    assert.equal(gateReads, 0)
    proc.kill('SIGKILL')
    await once(proc, 'exit')
    // Global pause takes precedence over orders, even without a model key.
    hasTodayReport = true
    const heartbeat = path.join(home, 'data', 'heartbeat.json')
    await rm(heartbeat, { force: true })
    proc = start({ WEATHER_DSH_ANALYSIS_ENABLED: 'false', WEATHER_DSH_ORDERS_ENABLED: 'true', DEEPSEEK_API_KEY: '' })
    let beat
    for (let i = 0; !beat && proc.exitCode === null && i < 150; i++) {
      await sleep(100)
      beat = await readFile(heartbeat, 'utf8').catch(() => null)
    }
    assert.equal(JSON.parse(beat).analysisEnabled, false)
    await sleep(500)
    assert.equal(modelCalls, 0)
    assert.equal(gateReads, 0)
    assert.ok(!(await readdir(path.join(home, 'data'))).includes('entry-orders.sqlite'))
    proc.kill('SIGKILL')
    await once(proc, 'exit')
    // A manually stopped city-day stays quiet even with fresh METAR and an eligible ask.
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())
    const stops = path.join(home, 'data', 'manual-stops', '6')
    await mkdir(stops, { recursive: true })
    const marker = path.join(stops, date + '.json')
    await writeFile(marker, '{}')
    const before = dashboardReads
    proc = start()
    for (let i = 0; dashboardReads === before && proc.exitCode === null && i < 150; i++) await sleep(100)
    assert.ok(dashboardReads > before)
    await sleep(1000)
    assert.equal(modelCalls, 0)
    assert.equal(gateReads, 0)
    proc.kill('SIGKILL')
    await once(proc, 'exit')
    await rm(marker)
    thresholdReached = false
    proc = start()
    for (let i = 0; !gateReads && proc.exitCode === null && i < 150; i++) await sleep(100)
    assert.ok(gateReads > 0)
    await sleep(1000)
    assert.equal(modelCalls, 0)
    thresholdReached = true
    for (let n = 1; n <= 4; n++) {
      let success = false
      for (let i = 0; i < (n === 4 ? 520 : 200); i++) {
        await sleep(200)
        if (proc.exitCode !== null) throw Error('worker exited ' + proc.exitCode)
        try {
          const directory = path.join(home, 'data', '6')
          const [file] = await readdir(directory)
          const { analysts } = JSON.parse(await readFile(path.join(directory, file), 'utf8'))
          const last = analysts.dsh.at(-1)
          if (last.outcome.status === 'failed') throw Error('turn failure')
          if (analysts.dsh.length === n && last.outcome.status === 'completed') {
            const turns = JSON.parse(await readFile(path.join(home, 'data', 'interactions', '12345', last.id + '.json'), 'utf8'))
            assert.deepEqual(turns.map(t => t.role), n === 1
              ? ['system', 'user', 'assistant', 'user', 'assistant'] : ['system', 'user', 'assistant'])
            const input = JSON.parse(await readFile(path.join(home, 'data', 'inputs', '12345', last.id + '.json'), 'utf8'))
            assert.ok(turns[1].content.endsWith(JSON.stringify(input)))
            assert.equal(input.metar.highestObservedC, 22)
            assert.equal(input.metar.samples, 1)
            assert.deepEqual(input.card.metarRows.map(row => row.tempC), [22])
            assert.equal(input.market.gateRecheck.label, input.reviewAsk.label)
            assert.deepEqual(input.market.gateRecheck.conditions.map(c => c.name), ['② 历史底线', '④ 买一底线', '⑤ 买卖价差'])
            assert.equal(JSON.parse(turns.at(-1).content).judgment, last.outcome.judgment)
            assert.equal(modelCalls, n + 1)
            assert.equal(last.trigger, n === 1 ? 'start' : n === 4 ? 'market' : 'weather')
            if (n === 1) {
              assert.match(last.reason, /首次观察到卖一达标：25°C 80¢/)
              const snapshot = JSON.parse(await readFile(path.join(home, 'data', 'inputs', '12345', last.id + '.json'), 'utf8'))
              assert.equal(snapshot.reviewAsk.token, '103')
              assert.equal(snapshot.reviewAsk.askCents, 80)
              assert.ok(Date.parse(snapshot.reviewAsk.observedAt) >= Date.parse(snapshot.reviewAsk.bookAt))
            }
            if (n === 2 || n === 4) assert.equal(last.outcome.nextReview.booking.status, 'confirmed')
            else assert.equal(last.outcome.nextReview, null)
            if (n === 4) assert.equal(last.previousPlanRunId, null)
            if (n === 3) assert.equal(last.previousPlanRunId, analysts.dsh[n - 2].id)
            if (n === 2) {
              const snapshot = JSON.parse(await readFile(path.join(home, 'data', 'inputs', '12345', last.id + '.json'), 'utf8'))
              assert.equal(snapshot.delta, null)
              assert.deepEqual(snapshot.prior.recent, [])
              assert.equal(snapshot.prior.latest, null)
              assert.doesNotMatch(JSON.stringify(snapshot), /legacy-queue-size/)
            }
            if (n === 4) {
              assert.equal(JSON.parse(turns.at(-1).content).entryDecision.action, 'BUY_YES')
              assert.equal(last.outcome.entryDecision.action, 'WAIT')
              assert.match(last.outcome.entryDecision.reason, /DSH 强制：前30分钟全部 > 65¢/)
              assert.match(last.reason, /23°C 热门档急跌/)
              assert.deepEqual(last.marketAlerts[0].quotes.map(q => [q.bid, q.ask, q.bidSize]), [[70, 72, 200], [58, 60, 54]])
              assert.equal(last.outcome.attention.focus, '关注 23°C 报价能否恢复')
              assert.equal(last.outcome.marketWatches[0].challengerToken, '102')
              const snapshot = JSON.parse(await readFile(path.join(home, 'data', 'inputs', '12345', last.id + '.json'), 'utf8'))
              assert.deepEqual(snapshot.marketAlerts[0].quotes.map(q => [q.bid, q.ask]), [[70, 72], [58, 60]])
              assert.doesNotMatch(JSON.stringify(snapshot), /"(leaderBidQueue|bestBidSize|bidSize|askSize|sizeUnit)":/)
              assert.ok(snapshot.prior.latest)
              assert.equal(snapshot.card.allMarkets[0].yesPrice, 0.6)
            }
            success = true
            break
          }
        } catch (e) {
          if (e.code !== 'ENOENT') throw e
        }
      }
      if (!success) throw Error('review did not complete')
      if (n === 3) {
        waitingForSettlement = true
        // The next dashboard poll brings a fresh METAR. Let that poll finish before changing the book.
        for (let i = 0; !parkedPolls && proc.exitCode === null && i < 175; i++) await sleep(200)
        assert.ok(parkedPolls > 0, 'worker received a later report while waiting for settlement')
        await sleep(1000)
        assert.equal(modelCalls, 4)
        marketFrame = 0
      } else {
        proc.kill('SIGKILL')
        await once(proc, 'exit')
        if (n === 1) {
          // Simulate upgrading a city-day whose session and text still describe order sizes.
          const directory = path.join(home, 'data', '6')
          const [file] = await readdir(directory)
          const dayFile = path.join(directory, file)
          const day = JSON.parse(await readFile(dayFile, 'utf8'))
          const first = day.analysts.dsh[0].outcome
          first.inputVersion = 2
          first.judgment = 'legacy-queue-size'
          await writeFile(dayFile, JSON.stringify(day))
          await writeFile(path.join(home, 'data', 'sessions', '12345.json'), JSON.stringify({ id: 'obsolete-session', inputVersion: 2 }))
        }
        if (n < 3) proc = start()
      }
    }
  } finally {
    if (proc.exitCode === null && !proc.signalCode) proc.kill('SIGKILL')
    server.close()
    await rm(home, { recursive: true, force: true })
  }
})
