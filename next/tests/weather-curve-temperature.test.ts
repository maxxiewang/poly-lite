import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import test from 'node:test'
import { ArchivePeaks, CombinedCurve, WeatherNwpDialog } from '../app/weather/WeatherNwpDialog'
import { weatherCities } from '../app/weather/cities'
import type { MadisCurveRow } from '../app/weather/madis-types'
import { marketTemperatureAxis, formatTemperature, temperatureInUnit } from '../app/weather/temperature-display'

const marketLabels = ['60°F or higher', '56-57°F', '53°F or below', '58–59°F', '54-55°F']
const celsiusLabels = ['17°C or higher', '14°C', '13°C or below', '16°C', '15°C']

test('Fahrenheit conversion preserves fractional readings and Celsius display', () => {
  assert.equal(formatTemperature(14.8, 'F'), '58.6°F')
  assert.equal(formatTemperature(-10, 'F'), '14.0°F')
  assert.equal(temperatureInUnit(-40, 'F'), -40)
  assert.equal(formatTemperature(14.8, 'C'), '14.8°C')
})

test('axis uses real market ranges and the half-degree rounding boundaries', () => {
  const axis = marketTemperatureAxis([52, 61], marketLabels, 'F')
  assert.equal(axis.actual, true)
  assert.deepEqual(axis.bands, [
    { lower: 50.5, upper: 53.5, label: '≤53°F' },
    { lower: 53.5, upper: 55.5, label: '54–55°F' },
    { lower: 55.5, upper: 57.5, label: '56–57°F' },
    { lower: 57.5, upper: 59.5, label: '58–59°F' },
    { lower: 59.5, upper: 62.5, label: '≥60°F' },
  ])
  const below = marketTemperatureAxis([32, 36], marketLabels, 'F')
  assert.equal(below.bands.length, 1)
  assert.equal(below.bands[0].label, '≤53°F')
  assert.equal(below.maximum, 37.5)
})

test('reference bands align with known odd-start ranges and cover negative temperatures', () => {
  const axis = marketTemperatureAxis([55, 57], ['55-56°F'], 'F')
  assert.equal(axis.actual, false)
  assert.ok(axis.bands.some((band) => band.label === '55–56°F' && band.lower === 54.5 && band.upper === 56.5))
  const negative = marketTemperatureAxis([-5, -2], ['-6°F or below', '-5--4°F', '-3°F or higher'], 'F')
  assert.equal(negative.actual, true)
  assert.ok(negative.bands.some((band) => band.lower === -5.5 && band.upper === -3.5))
  assert.equal(marketTemperatureAxis([52, 54], ['52-53°F', '56°F or higher'], 'F').actual, false)
})

test('Celsius uses one-degree market bands, including open-ended and negative outcomes', () => {
  const axis = marketTemperatureAxis([12, 18], celsiusLabels, 'C')
  assert.equal(axis.actual, true)
  assert.deepEqual(axis.bands, [
    { lower: 10.5, upper: 13.5, label: '≤13°C' },
    { lower: 13.5, upper: 14.5, label: '14°C' },
    { lower: 14.5, upper: 15.5, label: '15°C' },
    { lower: 15.5, upper: 16.5, label: '16°C' },
    { lower: 16.5, upper: 19.5, label: '≥17°C' },
  ])
  const negative = marketTemperatureAxis([-2.4, 0.4], ['−2°C or below', '-1°C', '0°C', '1°C or higher'], 'C')
  assert.equal(negative.actual, true)
  assert.ok(negative.bands.some((band) => band.lower === -1.5 && band.upper === -0.5 && band.label === '-1°C'))
  const reference = marketTemperatureAxis([14.4, 15.6], ['14°C'], 'C')
  assert.equal(reference.actual, false)
  assert.equal(reference.referenceWidth, 1)
  assert.ok(reference.bands.some((band) => band.lower === 14.5 && band.upper === 15.5 && band.label === '15°C'))
  assert.equal(marketTemperatureAxis([14, 16], ['14°C or below', '15°F', '16°C or higher'], 'C').actual, false)
})

test('METAR, NWP, and archived model curves use the same display unit and market axis', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.assign(globalThis, { React })
  try {
    const date = '2026-12-18'
    const props = {
      date, marketLabels, selectedReading: null, onSelectReading: () => {},
      metarRows: [{ observedAtLocal: `${date} 10:00`, tempC: 15 }],
      models: [
        { key: 'ecmwf_ifs', label: 'ECMWF', points: [{ time: `${date}T10:00`, temperature: 15 }] },
        { key: 'tomorrow_15m', label: 'Tomorrow.io', points: [{ time: `${date}T10:15`, temperature: 14.8 }] },
        { key: 'qweather_snapshot_9', label: '和风 09:00 档', points: [{ time: `${date}T11:00`, temperature: 16 }] },
      ],
    }
    const html = renderToStaticMarkup(React.createElement(CombinedCurve, { ...props, unit: 'F' }))
    assert.match(html, /METAR 10:00 59\.0°F/)
    assert.match(html, /ECMWF 10:00 59\.0°F/)
    assert.match(html, /Tomorrow\.io 15 分钟 10:15 58\.6°F/)
    assert.match(html, /和风 09:00 档 11:00 60\.8°F/)
    assert.match(html, /58–59°F/)
    assert.match(html, /Polymarket 温度档/)
    assert.doesNotMatch(html, /°C/)
    const celsius = renderToStaticMarkup(React.createElement(CombinedCurve, { ...props, marketLabels: celsiusLabels, unit: 'C' }))
    assert.match(celsius, /METAR 10:00 15\.0°C/)
    assert.match(celsius, /ECMWF 10:00 15\.0°C/)
    assert.match(celsius, /Tomorrow\.io 15 分钟 10:15 14\.8°C/)
    assert.match(celsius, /和风 09:00 档 11:00 16\.0°C/)
    assert.match(celsius, /Polymarket 温度档/)
    assert.match(celsius, />15°C<\/text>/)
    assert.doesNotMatch(celsius, /°F/)
    const reference = renderToStaticMarkup(React.createElement(CombinedCurve, { ...props, marketLabels: [], unit: 'C' }))
    assert.match(reference, /1°C 参考档（未取得完整盘口）/)

    const madisRows: MadisCurveRow[] = ['10:00', '10:05', '10:20'].map((time) => ({
      station: 'KORD', observedAtLocal: `${date}T${time}`, observedAtUtc: `${date}T${time}:00Z`,
      receivedAtUtc: `${date}T11:00:00Z`, receivedAtLocal: `${date}T11:00`,
      firstSeenAtUtc: `${date}T11:05:00Z`, firstSeenAtLocal: `${date}T11:05`, updatedAtUtc: `${date}T11:05:00Z`,
      tempC: 15, wholeDegree: true, quality: 'V',
    }))
    const madis = renderToStaticMarkup(React.createElement(CombinedCurve, { ...props, models: [], metarRows: [], madisRows, unit: 'F' }))
    assert.doesNotMatch(madis, /只看 METAR/)
    assert.match(html, /只看 METAR/)
    const solo = renderToStaticMarkup(React.createElement(CombinedCurve, {
      ...props, madisRows, unit: 'F', visibility: { metarOnly: true, hiddenKeys: ['metar'] },
    }))
    assert.match(solo, /恢复曲线/)
    assert.match(solo, /METAR 10:00 59\.0°F/)
    assert.doesNotMatch(solo, /MADIS 高频实况|ECMWF 10:00|Tomorrow\.io 15 分钟 10:15|和风 09:00 档/)
    assert.match(madis, /MADIS 高频实况/)
    assert.match(madis, /MADIS 10:00 59\.0°F · 原始 15°C（整数） · 量化区间 58\.1°F–59\.9°F/)
    assert.equal((madis.match(/fill="#16a34a" fill-opacity="0.13"/g) ?? []).length, 1)
    assert.equal((madis.match(/stroke="#16a34a" stroke-width="1.8"/g) ?? []).length, 1)
    assert.doesNotMatch(renderToStaticMarkup(React.createElement(CombinedCurve, { ...props, madisRows, unit: 'C' })), /MADIS 高频实况/)

    const renderCity = (cityId: number) => renderToStaticMarkup(React.createElement(WeatherNwpDialog, {
      card: { city: weatherCities.find((city) => city.id === cityId)!, date, metarRows: props.metarRows },
      marketLabels, onClose: () => {},
    }))
    const peaks = (unit: 'C' | 'F', high?: number) => renderToStaticMarkup(React.createElement(ArchivePeaks, {
      date, models: props.models.slice(2), unit, high,
    }))
    assert.match(peaks('F', 15), /偏差 \+1\.8°F/)
    assert.match(peaks('C', 17), /偏差 -1\.0°C/)
    assert.match(peaks('C'), /偏差 —/)
    assert.match(renderCity(27), /aria-label="选择当地日期"/)
    assert.match(renderCity(27), /METAR 10:00 59\.0°F/)
    assert.match(renderCity(26), /METAR 10:00 15\.0°C/)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'React', previous)
    else Reflect.deleteProperty(globalThis, 'React')
  }
})
