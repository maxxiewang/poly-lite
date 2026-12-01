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
