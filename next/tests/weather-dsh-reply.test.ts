import assert from 'node:assert/strict'
import test from 'node:test'
import { TransportClosedError } from '@deepseek-ai/dsh-sdk-client'
import { parseDecisionReply, retryTransport } from '../weather-analysts/model'
import { cognitionSchema } from '../weather-analysts/record'

test('DSH reports reply failures without publishing provider text', () => {
  assert.throws(() => parseDecisionReply('private diagnostic', 'error'), /调用出错/)
  assert.throws(() => parseDecisionReply('{"phase":', 'max-tokens'), /长度上限/)
  assert.throws(() => parseDecisionReply('', 'completed'), /未返回/)
  assert.throws(() => parseDecisionReply('private diagnostic', 'completed'), /有效的 JSON/)
  assert.throws(() => parseDecisionReply('{}', 'completed'), /字段/)
})

test('DSH accepts an explicit end-of-day stop', () => {
  const reply = parseDecisionReply(JSON.stringify({
    entryDecision: { action: 'WAIT', reason: '等待新证据' },
    phase: '机会已结束',
    judgment: '今天这盘已经没有价格带内的档位，机会结束，等结算。',
    facts: ['CLOB：主档卖一 98¢，其他档无卖盘'],
    gaps: [],
    nextAction: '等待结算',
    minutes: 1440,
    wakeOn: [],
    cognition: {
      phase: '机会已结束',
      summary: '主档已定价为接近确定，今日机会结束。',
      platform: {
        label: '17°C', formedAtLocal: '11:20', durationMinutes: 180,
        lowestCents: 70, drawdownCents: 2, recovered: true, challenged: false,
        stage: 'stable', note: '平台稳定',
      },
      competition: { leader: '17°C', leaderSinceLocal: '11:20', strengthening: [], weakening: ['16°C'] },
      weather: {
        highestObservedC: 17.1, highestObservedAtLocal: '14:00',
        supportive: 'yes', note: '峰值已现',
      },
      opportunity: { state: 'closed', reason: '所有卖一均高于价格带上限' },
      beliefs: [{ statement: '17°C 已锁定', status: 'verified', evidence: '主档卖一 98¢' }],
      openQuestions: [],
      nextChecks: ['等待结算'],
      hypotheses: [],
    },
  }), 'completed')
  assert.equal(reply.phase, '机会已结束')
})

test('DSH degrades a missing cognition to a P1 gap instead of failing the run', () => {
  const reply = parseDecisionReply(JSON.stringify({
    entryDecision: { action: 'WAIT', reason: '等待新证据' },
    phase: '方向未明',
    judgment: '今天没有可入场机会。',
    facts: ['CLOB：主档卖一 98¢'],
    gaps: [],
    nextAction: '等待结算',
    minutes: 10,
    wakeOn: [],
  }), 'completed')
  assert.equal(reply.cognition, undefined)
  assert.match(reply.gaps[0] ?? '', /P1 结构化认知/)
})

test('older cognition records without platform stage still parse', () => {
  const parsed = cognitionSchema.parse({
    phase: '观察',
    summary: '旧记录',
    platform: {
      label: '17°C', formedAtLocal: '11:20', durationMinutes: 180,
      lowestCents: 70, drawdownCents: 2, recovered: true, challenged: false,
    },
    competition: { leader: '17°C', leaderSinceLocal: '11:20', strengthening: [], weakening: [] },
    weather: {
      highestObservedC: 17.1, highestObservedAtLocal: '14:00',
      supportive: 'yes', note: '峰值已现',
    },
    opportunity: { state: 'closed', reason: '主档已定价' },
    beliefs: [],
    openQuestions: [],
    nextChecks: [],
    hypotheses: [],
  })
  assert.equal(parsed.platform.stage, undefined)
})

test('DSH keeps a structured city-day cognition with hypotheses marked as AI-only', () => {
  const reply = parseDecisionReply(JSON.stringify({
    entryDecision: { action: 'WAIT', reason: '等待新证据' },
    phase: '方向形成中',
    judgment: '本轮变化：17°C 买一 23¢，16°C 45.9¢ 卖一。',
    facts: ['CLOB：17°C 买一 23¢'],
    gaps: [],
    nextAction: '下一份 METAR 后复看',
    minutes: 20,
    wakeOn: ['METAR'],
    cognition: {
      phase: '方向形成中',
      summary: '16°C 在 45¢ 附近反复，尚未形成稳定平台。',
      platform: {
        label: '16°C', formedAtLocal: null, durationMinutes: null,
        lowestCents: 39, drawdownCents: 7, recovered: true, challenged: true,
        stage: 'challenged', note: '反复但未稳定',
      },
      competition: {
        leader: '17°C', leaderSinceLocal: '11:20',
        strengthening: ['17°C'], weakening: ['16°C'],
      },
      weather: {
        highestObservedC: 15.2, highestObservedAtLocal: '12:10',
        supportive: 'unclear', note: '实测仍低于主档',
      },
      opportunity: { state: 'closed', reason: '所有卖一均高于价格带上限' },
      beliefs: [{
        statement: '16°C 是主档', status: 'overturned',
        evidence: '17°C 买一高于 16°C',
      }],
      openQuestions: ['16°C 能否重新站上 40¢'],
      nextChecks: ['下一份 METAR'],
      hypotheses: [{
        statement: '16°C 买一达到 40¢ 才提前关注',
        basis: 'AI 假设，不是生产规则',
      }],
    },
  }), 'completed')
  assert.equal(reply.cognition?.beliefs[0]?.status, 'overturned')
  assert.match(reply.cognition?.hypotheses[0]?.basis ?? '', /不是生产规则/)
})

test('transport closure retries with a fresh session and returns one decision', async () => {
  const resumeFlags: boolean[] = []
  const decision = await retryTransport('test', async resume => {
    resumeFlags.push(resume)
    if (resume) throw new TransportClosedError('private stderr')
    return 'WAIT'
  })
  assert.equal(decision, 'WAIT')
  assert.deepEqual(resumeFlags, [true, false])
})

test('persistent transport failure is bounded and other errors are propagated immediately', async () => {
  let calls = 0
  await assert.rejects(retryTransport('test', async () => {
    calls++
    throw new TransportClosedError('private stderr')
  }), {message:'模型连接中断，本轮共尝试 3 次；5 分钟后符合复查条件时再试'})
  assert.equal(calls, 3)
  const error = new Error('invalid data')
  await assert.rejects(retryTransport('test', async () => { calls++; throw error }), error)
  assert.equal(calls, 4)
})
