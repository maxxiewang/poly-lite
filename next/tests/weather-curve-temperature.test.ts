import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import test from 'node:test'
import { CombinedCurve, WeatherNwpDialog } from '../app/weather/WeatherNwpDialog'
import { weatherCities } from '../app/weather/cities'
import { fahrenheitAxis, formatTemperature, temperatureInUnit } from '../app/weather/temperature-display'

const marketLabels = ['60°F or higher', '56-57°F', '53°F or below', '58–59°F', '54-55°F']

test('Fahrenheit conversion preserves fractional readings and Celsius display', () => {
  assert.equal(formatTemperature(14.8, 'F'), '58.6°F')
  assert.equal(formatTemperature(-10, 'F'), '14.0°F')
  assert.equal(temperatureInUnit(-40, 'F'), -40)
  assert.equal(formatTemperature(14.8, 'C'), '14.8°C')
})

test('axis uses real market ranges and the half-degree rounding boundaries', () => {
  const axis = fahrenheitAxis([52, 61], marketLabels)
  assert.equal(axis.actual, true)
  assert.deepEqual(axis.bands, [
    { lower: 50.5, upper: 53.5, label: '≤53°F' },
    { lower: 53.5, upper: 55.5, label: '54–55°F' },
    { lower: 55.5, upper: 57.5, label: '56–57°F' },
    { lower: 57.5, upper: 59.5, label: '58–59°F' },
    { lower: 59.5, upper: 62.5, label: '≥60°F' },
  ])
  const below = fahrenheitAxis([32, 36], marketLabels)
  assert.equal(below.bands.length, 1)
  assert.equal(below.bands[0].label, '≤53°F')
  assert.equal(below.maximum, 37.5)
})

test('reference bands align with known odd-start ranges and cover negative temperatures', () => {
  const axis = fahrenheitAxis([55, 57], ['55-56°F'])
  assert.equal(axis.actual, false)
  assert.ok(axis.bands.some((band) => band.label === '55–56°F' && band.lower === 54.5 && band.upper === 56.5))
  const negative = fahrenheitAxis([-5, -2], ['-6°F or below', '-5--4°F', '-3°F or higher'])
  assert.equal(negative.actual, true)
  assert.ok(negative.bands.some((band) => band.lower === -5.5 && band.upper === -3.5))
  assert.equal(fahrenheitAxis([52, 54], ['52-53°F', '56°F or higher']).actual, false)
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
    const celsius = renderToStaticMarkup(React.createElement(CombinedCurve, { ...props, unit: 'C' }))
    assert.match(celsius, /METAR 10:00 15\.0°C/)
    assert.match(celsius, /ECMWF 10:00 15\.0°C/)
    assert.doesNotMatch(celsius, /°F|Polymarket 温度档/)

    const renderCity = (cityId: number) => renderToStaticMarkup(React.createElement(WeatherNwpDialog, {
      card: { city: weatherCities.find((city) => city.id === cityId)!, date, metarRows: props.metarRows },
      marketLabels, onClose: () => {},
    }))
    assert.match(renderCity(27), /METAR 10:00 59\.0°F/)
    assert.match(renderCity(26), /METAR 10:00 15\.0°C/)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'React', previous)
    else Reflect.deleteProperty(globalThis, 'React')
  }
})
