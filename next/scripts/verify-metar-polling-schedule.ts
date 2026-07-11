import assert from 'node:assert/strict'
import {
  eligibleMetarPollingStations,
  marketTemperatureUnit,
  metarPollingRegion,
  metarStationPollingState,
} from '../services/weather-shadow/metar-polling-schedule'
import type { City } from '../app/weatherlist/types'

function city(airportCode: string, timezone: string): City {
  return {
    id: 1,
    nameEn: airportCode,
    nameCn: airportCode,
    country: '',
    countryEn: '',
    timezone,
    utcOffset: '',
    airportCode,
  }
}

const newYork = city('KLGA', 'America/New_York')
const london = city('EGLC', 'Europe/London')
const paris = city('LFPB', 'Europe/Paris')
const tokyo = city('RJTT', 'Asia/Tokyo')

assert.equal(marketTemperatureUnit('KLGA'), 'F')
assert.equal(marketTemperatureUnit('CYYZ'), 'C')
assert.equal(marketTemperatureUnit('EGLC'), 'C')
assert.equal(metarPollingRegion(newYork), 'americas')
assert.equal(metarPollingRegion(london), 'europe')

const parisReport = metarStationPollingState(paris, new Date('2026-07-10T15:01:00Z'), {
  localActiveStartHour: 0,
  localActiveEndHour: 0,
})
assert.equal(parisReport.eligible, true)
assert.equal(parisReport.activeReportMinute, 0)

const lgaBeforeReport = metarStationPollingState(newYork, new Date('2026-07-10T15:50:00Z'), {
  localActiveStartHour: 0,
  localActiveEndHour: 0,
})
assert.equal(lgaBeforeReport.eligible, true)
assert.equal(lgaBeforeReport.activeReportMinute, 51)
assert.equal(lgaBeforeReport.windowStartAt?.toISOString(), '2026-07-10T15:49:00.000Z')
assert.equal(lgaBeforeReport.windowEndAt?.toISOString(), '2026-07-10T16:03:00.000Z')

const londonAfterReport = metarStationPollingState(london, new Date('2026-07-10T15:57:00Z'), {
  localActiveStartHour: 0,
  localActiveEndHour: 0,
})
assert.equal(londonAfterReport.eligible, true)
assert.equal(londonAfterReport.activeReportMinute, 50)

const londonOutsideWindow = metarStationPollingState(london, new Date('2026-07-10T15:10:00Z'), {
  localActiveStartHour: 0,
  localActiveEndHour: 0,
})
assert.equal(londonOutsideWindow.eligible, false)
assert.equal(londonOutsideWindow.reason, 'outside_report_window')

const regionFiltered = eligibleMetarPollingStations([newYork, london, tokyo], new Date('2026-07-10T15:50:00Z'), {
  regions: ['americas'],
  localActiveStartHour: 0,
  localActiveEndHour: 0,
})
assert.deepEqual(regionFiltered.map((item) => item.polling.icao), ['KLGA'])

const midnightWrap = metarStationPollingState(tokyo, new Date('2026-07-10T23:59:00Z'), {
  localActiveStartHour: 0,
  localActiveEndHour: 0,
})
assert.equal(midnightWrap.eligible, true)
assert.equal(midnightWrap.activeReportMinute, 0)
assert.equal(midnightWrap.windowStartAt?.toISOString(), '2026-07-10T23:58:00.000Z')
assert.equal(midnightWrap.windowEndAt?.toISOString(), '2026-07-11T00:12:00.000Z')

console.log('METAR polling schedule verification passed')
