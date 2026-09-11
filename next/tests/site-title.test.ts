import assert from 'node:assert/strict'
import test from 'node:test'

import { TITLE_BY_HOST, titleForHostname } from '../utils/site-title'

test('香港与瑞典域名各自的标题', () => {
  assert.equal(titleForHostname('hk.polylite.xyz'), 'Polylite · 香港')
  assert.equal(titleForHostname('swe.polylite.xyz'), 'Polylite · 瑞典')
  assert.equal(titleForHostname('HK.Polylite.xyz'), 'Polylite · 香港')
})

test('未知域名不改标题', () => {
  for (const hostname of ['polylite.xyz', 'localhost', '127.0.0.1', '']) {
    assert.equal(titleForHostname(hostname), null)
  }
})

test('两个机房的域名都已覆盖', () => {
  assert.deepEqual(Object.keys(TITLE_BY_HOST).sort(), ['hk.polylite.xyz', 'swe.polylite.xyz'])
})
