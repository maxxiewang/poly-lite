import assert from 'node:assert/strict'
import test from 'node:test'
import { Session } from '@deepseek-ai/dsh-session'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { Mastra } from '@mastra/core/mastra'
import { z } from 'zod'

// Transcribed from output/weather/metar-history/qingdao.metar.jsonl.gz,
// source rows 25802–25804. Times denote observation, not archive receipt.
const reports = [
  { at: '2026-09-01T02:00:00Z', celsius: 27 },
  { at: '2026-09-01T03:00:00Z', celsius: 28 },
  { at: '2026-09-01T04:00:00Z', celsius: 29 },
]
const cityDay = 'qingdao/2026-09-01'
const reportSchema = z.object({ at: z.string(), celsius: z.number() })
const stateSchema = z.object({
  latest: z.string().nullable(), peak: z.number().nullable(), revisions: z.number().int(),
})
const inputSchema = z.object({ state: stateSchema, report: reportSchema })
const empty = { latest: null, peak: null, revisions: 0 }

// Both adapters receive the same deterministic rule in place of a model.
// This fixture has one observation source and no corrections.
function observe(state, report) {
  if (state.latest && report.at <= state.latest) return state
  return {
    latest: report.at, peak: Math.max(state.peak ?? -Infinity, report.celsius),
    revisions: state.revisions + 1,
  }
}

const step = createStep({
  id: 'observe', inputSchema, outputSchema: stateSchema,
  execute: async ({ inputData }) => observe(inputData.state, inputData.report),
})
const workflow = createWorkflow({
  id: 'weather-observation', inputSchema, outputSchema: stateSchema,
}).then(step).commit()
const mastra = new Mastra({ workflows: { observation: workflow }, logger: false })

// Simulate duplicate arrival and delayed redelivery of the first observation.
const deliveries = [reports[0], reports[1], reports[1], reports[0], reports[2]]
const expectedRevisions = [1, 2, 2, 2, 3]
const finalState = { latest: reports[2].at, peak: 29, revisions: 3 }

test('Mastra runs one workflow per delivery with the previous business state', async () => {
  let state = empty
  for (const [index, report] of deliveries.entries()) {
    const run = await mastra.getWorkflow('observation').createRun()
    const result = await run.start({ inputData: { state, report } })
    assert.equal(result.status, 'success', JSON.stringify(result.error))
    state = result.result
    assert.equal(state.revisions, expectedRevisions[index])
  }
  assert.deepEqual(state, finalState)
})

test('DSH reconstructs the observation state from the city-day session', () => {
  const session = Session.create(cityDay)
  let state
  for (const [index, report] of deliveries.entries()) {
    session.append('user/message', {
      role: 'user', content: [{ type: 'text', text: JSON.stringify(report) }],
      source: { kind: 'user' },
    }, { surfaceOp: 'append' })
    const history = session.deriveMessages()
    assert.equal(history.length, index + 1)
    state = history.reduce((previous, message) =>
      observe(previous, reportSchema.parse(JSON.parse(message.content[0].text))), empty)
    assert.equal(state.revisions, expectedRevisions[index])
  }
  assert.deepEqual(state, finalState)
})
