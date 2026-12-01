// Run from next/ with node --test tests/weather-dsh-worker.test.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
test('DSH worker restores the same city-day session and handles a new METAR after process loss', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-init-'))
  const { createServer } = await import('node:http')
  const { writeFile } = await import('node:fs/promises')
  let modelCalls = 0
  const server = createServer(async (req, res) => {
    if (req.url.startsWith('/api/weather-dashboard?')) {
      const date = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Johannesburg',
        month: '2-digit',
        day: '2-digit',
        year: 'numeric',
      }).format(new Date())
      return res.end(
        JSON.stringify({
          cards: [
            {
              city: { id: 44 },
              date,
              eventId: '12345',
              eventClosed: false,
              metarRows: [{ observedAtUtc: new Date().toISOString() }],
              allMarkets: [{ label: '23°C', yesPrice: 0.6 }],
            },
          ],
        }),
      )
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
            phase: '观察',
            judgment: '证据不足',
            facts: [],
            gaps: ['模拟数据缺口'],
            nextAction: '复看',
            minutes: 10,
            stopDailyReview: modelCalls === 3,
            wakeOn: modelCalls === 3 ? [] : ['METAR'],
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
              opportunity: { state: 'unknown', reason: '模拟' },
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
  const args = ['--import', import.meta.resolve('tsx'), path.resolve('scripts/weather-dsh-worker.ts')]
  function start() {
    const proc = spawn(process.execPath, args, {
      cwd: home,
      env: {
        ...process.env,
        WEATHER_DSH_DIR: path.join(home, 'data'),
        WEATHER_API_BASE_URL: 'http://127.0.0.1:' + server.address().port,
        DEEPSEEK_API_KEY: 'offline-fixture',
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    return proc
  }
  let proc = start()
  try {
    for (let n = 1; n <= 3; n++) {
      let success = false
      for (let i = 0; i < 200; i++) {
        await sleep(200)
        if (proc.exitCode !== null) throw Error('worker exited ' + proc.exitCode)
        try {
          const directory = path.join(home, 'data', '44')
          const [file] = await readdir(directory)
          const { analysts } = JSON.parse(await readFile(path.join(directory, file), 'utf8'))
          const last = analysts.dsh.at(-1)
          if (last.outcome.status === 'failed') throw Error('turn failure')
          if (analysts.dsh.length === n && last.outcome.status === 'completed') {
            assert.equal(modelCalls, n + 1)
            assert.equal(last.trigger, n === 1 ? 'start' : 'weather')
            if (n === 2) assert.equal(last.outcome.nextReview, null)
            else assert.equal(last.outcome.nextReview.booking.status, 'confirmed')
            if (n === 3) assert.equal(last.previousPlanRunId, null)
            if (n === 2) assert.equal(last.previousPlanRunId, analysts.dsh[0].id)
            success = true
            break
          }
        } catch (e) {
          if (e.code !== 'ENOENT') throw e
        }
      }
      if (!success) throw Error('review did not complete')
      proc.kill('SIGKILL')
      await once(proc, 'exit')
      if (n < 3) proc = start()
    }
  } finally {
    if (proc.exitCode === null && !proc.signalCode) proc.kill('SIGKILL')
    server.close()
    await rm(home, { recursive: true, force: true })
  }
})
