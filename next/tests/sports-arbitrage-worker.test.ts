import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { latestScan, openArchive } from '../sports-arbitrage/archive'
import { readWorker, startupError, tradingBlock } from '../sports-arbitrage/worker-status'

test('sports trading stays disabled on incomplete or inconsistent configuration', () => {
  assert.equal(tradingBlock('paper', {}), undefined)
  assert.match(tradingBlock('live', {})!, /开关/)
  assert.match(tradingBlock('paper', { SPORTS_ARB_ENABLED: 'true' })!, /开关/)
  assert.equal(startupError(new Error('secret')).includes('secret'), false)
})

for (const hasKey of [true, false]) {
  test(
    'sports worker with missing live credentials and ' + (hasKey ? 'existing' : 'no') + ' market key',
    async (t) => {
      const cwd = mkdtempSync(join(tmpdir(), 'sports-worker-'))
      const stub = join(cwd, 'offline.cjs')
      writeFileSync(
        stub,
        `global.fetch=async(url,opts)=>{
   if(!url.includes('api.predict.fun/v1/markets?')||opts.headers['x-api-key']!=='fake-market')throw Error('unexpected request')
   return Response.json({data:[]})
 }`,
      )
      const db = openArchive(join(cwd, 'sports-arbitrage', 'state'))
      const child = spawn(
        process.execPath,
        [
          '--require',
          stub,
          '--import',
          pathToFileURL(require.resolve('tsx')).href,
          resolve('scripts/sports-arbitrage-live.ts'),
          '--watch',
        ],
        {
          cwd,
          env: {
            NODE_ENV: 'test',
            PATH: process.env.PATH,
            SPORTS_ARB_ENABLED: 'true',
            SPORTS_ARB_MODE: 'live',
            PREDICT_FUN_API_KEY: hasKey ? 'fake-market' : '',
          },
        },
      )
      const exit = once(child, 'exit')
      t.after(async () => {
        if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
        await exit
        db.close()
        rmSync(cwd, { recursive: true, force: true })
      })
      let output = ''
      const ready = new Promise<void>((done, reject) => {
        const timer = setTimeout(() => reject(Error('worker timeout ' + output)), 10000)
        child.stdout.on('data', (chunk) => {
          output += chunk
          if (output.includes('markets')) {
            clearTimeout(timer)
            done()
          }
        })
        child.stderr.on('data', (chunk) => {
          output += chunk
        })
        void exit.then(() => {
          clearTimeout(timer)
          done()
        })
      })
      await ready
      const worker = readWorker(db)
      assert.equal(worker?.phase, hasKey ? 'running' : 'failed', output)
      assert.ok(!JSON.stringify(worker).includes('fake-market'))
      if (hasKey) {
        assert.match(worker!.blocked!, /PREDICT_FUN_ACCOUNT/)
        assert.doesNotMatch(worker!.blocked!, /PREDICT_FUN_API_KEY/)
        const snapshot = latestScan(db)
        assert.equal(snapshot?.calls.Predict, 1)
        assert.equal(snapshot?.coverage.complete, true)
        assert.equal(snapshot?.trial, undefined)
        assert.equal(
          db
            .prepare(
              "SELECT name FROM sqlite_master WHERE name IN ('sports_execution','live_signals','paper_signals')",
            )
            .all().length,
          0,
        )
        child.kill('SIGTERM')
        await exit
        assert.equal(readWorker(db)?.phase, 'stopped')
      } else {
        assert.match(worker!.blocked!, /行情 API Key/)
        assert.equal(latestScan(db), null)
      }
    },
  )
}
