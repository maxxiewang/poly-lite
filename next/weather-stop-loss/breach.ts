import { parseMetarTemperature } from '../app/weather/metar-temperature'

export type Breach = { station:string; observedAt:string; fahrenheit:number; upper:number; raw:string }

// Only the AWC routine-METAR contract defines this exact station, precision and rounding.
export function routineBreach(rules:string, station:string, timezone:string, date:string, upper:number,
  rows: { observedAtUtc:string; rawText?:string }[], now:number): Breach | null {
  const day = new Date(date+'T00:00:00Z')
  if (!Number.isFinite(day.getTime()) || !Number.isFinite(upper)) return null
  const month = day.toLocaleString('en-US',{month:'short',timeZone:'UTC'})
  const stamp = day.getUTCDate()+" "+month+" '"+date.slice(2,4)
  if (!rules.includes('('+station+') on '+stamp+'.') ||
      !rules.includes('hourly temperature remark of any routine (METAR) observation') ||
      !rules.includes('SPECI is a special observation and does not count') ||
      !rules.includes('rounded to the nearest whole degree') || !rules.includes('whole degrees Fahrenheit') ||
      !rules.includes('https://aviationweather.gov/api/data/metar?ids='+station+'&')) return null
  const local = new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'})
  const readings = new Map<number,Set<number|null>>()
  let highest:Breach|null=null
  for (const row of rows) {
    const raw = row.rawText?.trim().toUpperCase() ?? ''
    const header = raw.match(/^(?:METAR\s+)?(?:COR\s+)?([A-Z0-9]{4})\s+(\d{2})([01]\d|2[0-3])([0-5]\d)Z\b/)
    const report = Date.parse(row.observedAtUtc)
    if (!header || header[1]!==station || !Number.isFinite(report) || report>now) continue
    const midnight = Math.floor(report/86400000)*86400000
    const time = [-1,0,1].map(d=>midnight+d*86400000+Number(header[3])*3600000+Number(header[4])*60000)
      .find(t=>new Date(t).getUTCDate()===Number(header[2]) && Math.abs(t-report)<=3600000)
    if (time===undefined || time>now || local.format(time)!==date) continue
    const c = /\bNIL\b/.test(raw) ? null : parseMetarTemperature(raw).tempC
    const values = readings.get(time) ?? new Set<number|null>()
    values.add(c)
    readings.set(time,values)
    if (values.size>1) return null
    if (c===null) continue
    const fahrenheit = Math.round(Math.round(c*10)*9/50+32)
    if (fahrenheit>upper && (!highest || fahrenheit>highest.fahrenheit))
      highest={station,observedAt:new Date(time).toISOString(),fahrenheit,upper,raw}
  }
  return highest
}
