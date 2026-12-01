import assert from 'node:assert/strict'
import test from 'node:test'
import { parseDecisionReply } from '../weather-analysts/model'

test('DSH reports reply failures without publishing provider text', () => {
  assert.throws(() => parseDecisionReply('private diagnostic', 'error'), /调用出错/)
  assert.throws(() => parseDecisionReply('{"phase":', 'max-tokens'), /长度上限/)
  assert.throws(() => parseDecisionReply('', 'completed'), /未返回/)
  assert.throws(() => parseDecisionReply('private diagnostic', 'completed'), /有效的 JSON/)
  assert.throws(() => parseDecisionReply('{}', 'completed'), /字段/)
})

test('DSH accepts an explicit end-of-day stop', () => {
  const reply = parseDecisionReply(JSON.stringify({
    phase: '尾盘成熟',
    judgment: '今天这盘已经没有价格带内的档位，机会结束，等结算。',
    facts: ['CLOB：主档卖一 98¢，其他档无卖盘'],
    gaps: [],
    nextAction: '等待结算',
    minutes: 1440,
    wakeOn: [],
    stopDailyReview: true,
  }), 'completed')
  assert.equal(reply.stopDailyReview, true)
})
