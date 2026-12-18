import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import test from 'node:test'
import { NwpModelPeakStatus } from '../app/weather/NwpModelPeakStatus'
import type { NwpModelPeaks } from '../app/weather/nwp-opinion-types'

const summary: NwpModelPeaks = {
  cityId: 49, date: '2026-10-29', sources: {
    ecmwf_ifs: { status: 'available', capturedAtUtc: '2026-10-29T06:50:00Z', capturedAtLocal: '2026-10-29T14:50',
      peak: { temperatureC: 19.6, firstLocal: '15:00', lastLocal: '15:00', tiedHoursLocal: ['15:00'] } },
    dwd_icon: { status: 'failed', capturedAtUtc: null, capturedAtLocal: null, peak: null },
  },
}

test('model dialog summary shows actual capture time, partial failure and rejects yesterday summaries', () => {
  // The standalone TSX test runner uses classic JSX; Next handles this through its JSX runtime.
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.assign(globalThis, { React })
  try {
    const render = (date: string, data: NwpModelPeaks | null = summary, loadFailed = false) => renderToStaticMarkup(React.createElement(NwpModelPeakStatus, {
      cityName: '青岛', date, summary: data, loadFailed,
    }))
    const html = render('2026-10-29')
    assert.match(html, /ECMWF 19\.6°C · 15:00（14:50 抓取）/)
    assert.match(html, /DWD 获取失败/)
    assert.match(html, /aria-label="青岛 ECMWF与DWD当日预报峰值"/)
    const fahrenheit = renderToStaticMarkup(React.createElement(NwpModelPeakStatus, {
      cityName: '芝加哥', date: '2026-10-29', summary, loadFailed: false, unit: 'F',
    }))
    assert.match(fahrenheit, /ECMWF 67\.3°F · 15:00（14:50 抓取）/)
    assert.doesNotMatch(render('2026-10-30'), /19\.6|14:50/)
    assert.match(render('2026-10-29', null, true), /摘要读取失败/)
    assert.match(render('2026-10-29', summary, true), /摘要更新失败/)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'React', previous)
    else Reflect.deleteProperty(globalThis, 'React')
  }
})
