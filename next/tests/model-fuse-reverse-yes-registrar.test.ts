import assert from 'node:assert/strict'
import test from 'node:test'

import type { FuseExitRow } from '@/database/repositories/weather-position-fuse-repository'
import { buildModelFuseReverseYesArmInput } from '@/services/weather-position-fuse/model-fuse-reverse-yes-registrar'

const config = {
  enabled: true,
  entryAskCap: 0.35,
  baseShares: 5,
  minNotionalUsd: 1,
  exitMultiplier: 2,
}

function exitRow(triggerType: FuseExitRow['trigger_type'] = 'signal_condition_invalidated') {
  return {
    id: 536,
    trigger_type: triggerType,
    signal_id: 47849,
    event_id: 12,
    event_slug: 'madrid-temperature',
    station_icao: 'LEMD',
    city_name: 'Madrid',
    local_date: '2026-08-27',
    bucket_label: '29°C',
  } as FuseExitRow
}

function snapshot() {
  return {
    linkedSignal: {
      id: 47849,
      modelPredictionC: 31.2,
      modelRoundedTemperatureC: 31,
      expiresAt: new Date(Date.now() + 12 * 60 * 60_000).toISOString(),
    },
    current: {
      modelPredictionC: 29.4,
      modelRoundedTemperatureC: 29,
      modelPredictionRoute: 'taf_metar_fusion',
      condition: {
        floorTemperatureC: 29,
        bucketUpperExclusive: 29.5,
        marketUnit: 'C',
      },
    },
    market: { yesAssetId: 'yes-29', noAssetId: 'no-29' },
  }
}

test('合格条件熔断构造成独立反向 YES 信号', () => {
  const result = buildModelFuseReverseYesArmInput({
    exit: exitRow(), snapshot: snapshot(), realOrderEnabled: true, config,
  })
  assert.ok(result.armInput)
  assert.equal(result.armInput.fuseExitId, 536)
  assert.equal(result.armInput.sourceSignalId, 47849)
  assert.equal(result.armInput.yesAssetId, 'yes-29')
  assert.equal(result.armInput.entryAskCap, 0.35)
  assert.equal(result.armInput.exitMultiplier, 2)
  assert.equal(result.armInput.shadow, false)
})

test('功能开关关闭时不登记反向 YES 信号', () => {
  const result = buildModelFuseReverseYesArmInput({
    exit: exitRow(), snapshot: snapshot(), realOrderEnabled: true,
    config: { ...config, enabled: false },
  })
  assert.equal(result.armInput, null)
  assert.equal(result.reason, '反向 YES 策略已关闭')
})

test('异常天气熔断不能登记反向 YES', () => {
  const result = buildModelFuseReverseYesArmInput({
    exit: exitRow('abnormal_weather'), snapshot: snapshot(), realOrderEnabled: true, config,
  })
  assert.equal(result.armInput, null)
  assert.equal(result.reason, '不是条件熔断')
})

test('距离市场到期不足五分钟时拒绝登记', () => {
  const expiring = snapshot()
  expiring.linkedSignal.expiresAt = new Date(Date.now() + 4 * 60_000).toISOString()
  const result = buildModelFuseReverseYesArmInput({
    exit: exitRow(), snapshot: expiring, realOrderEnabled: true, config,
  })
  assert.equal(result.armInput, null)
  assert.match(result.reason, /距离到期不足 5 分钟/)
})
