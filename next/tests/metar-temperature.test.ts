import assert from 'node:assert/strict'
import test from 'node:test'
import { parseMetarTemperature, formatMetarTemperature } from '../app/weather/metar-temperature'
import { translateMetar } from '../app/weather/airport-report-translator'

test('preserves decoded fractions instead of the rounded body, with independent field fallback', () => {
  const result = parseMetarTemperature('METAR KORD 150651Z 07010KT 10SM 16/11 A3016', { temp: 15.6, dewp: null })
  assert.deepEqual(result, { tempC: 15.6, dewpointC: 11, tempCSource: 'aviationweather', dewpointCSource: 'metar_whole' })
  assert.equal(formatMetarTemperature(result.tempC), '15.6°C')
  assert.equal(formatMetarTemperature(22), '22°C', 'whole observations do not acquire false precision')
  assert.equal(formatMetarTemperature(null), '--')
})

test('T remarks override rounded provider values and preserve negative temperatures and zero', () => {
  const raw = 'METAR KORD 150651Z 07010KT 10SM M00/M02 A3016 RMK AO2 T10041017='
  assert.deepEqual(parseMetarTemperature(raw, { temp: 0, dewp: -2 }), {
    tempC: -0.4, dewpointC: -1.7, tempCSource: 'metar_tenths', dewpointCSource: 'metar_tenths',
  })
  assert.equal(parseMetarTemperature('METAR XXXX 00/00 RMK T00000000').tempC, 0)
  const item = translateMetar(raw, 'C').items.find((item) => item.label === '温度')!
  assert.equal(item.value, '气温 -0.4°C，露点 -1.7°C')
  assert.equal(item.raw, 'T10041017')
  assert.equal(translateMetar('METAR KORD 16/11 Q1013', 'C', { temp: 15.6, dewp: 10.6 }).items.find((item) => item.label === '温度')!.value,
    '气温 15.6°C，露点 10.6°C')
})

test('whole-degree METAR stays whole; missing, malformed and remark-only groups do not invent observations', () => {
  assert.deepEqual(parseMetarTemperature('METAR RJTT 150730Z 11011KT 9999 22/16 Q1018'), {
    tempC: 22, dewpointC: 16, tempCSource: 'metar_whole', dewpointCSource: 'metar_whole',
  })
  assert.equal(parseMetarTemperature('METAR OPKC 35/20 Q1010').tempC, 35)
  assert.equal(parseMetarTemperature('METAR XXXX M02/=').tempC, -2)
  assert.equal(parseMetarTemperature('METAR XXXX M02/=').dewpointC, null)
  assert.equal(parseMetarTemperature('METAR XXXX ///// Q1013').tempC, null)
  assert.deepEqual(parseMetarTemperature('METAR XXXX RMK 22/16 T09999bad', { temp: NaN, dewp: Infinity }), {
    tempC: null, dewpointC: null, tempCSource: null, dewpointCSource: null,
  })
  assert.equal(parseMetarTemperature('METAR XXXX 00/M00 Q1013', { temp: 0, dewp: 0 }).tempCSource, 'aviationweather')
})
