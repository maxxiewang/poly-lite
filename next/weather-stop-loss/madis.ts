import { decodeMadisObservations, fetchMadisFile, MADIS_FRESHNESS_MS, MADIS_HOUR_MS } from '../weather-madis/source'

export type MadisReading = { station:string; observedAt:number; receivedAt:number; wholeC:number }
const maxAge = MADIS_FRESHNESS_MS
const hour = MADIS_HOUR_MS

export function decodeMadis(data:Uint8Array, now:number) {
  const latest = new Map<string,MadisReading>()
  for (const {station, observedAt, receivedAt, tempC, wholeDegree} of decodeMadisObservations(data, now)) {
    if (observedAt < now - maxAge || !wholeDegree) continue
    if ((latest.get(station)?.observedAt ?? 0) < observedAt)
      latest.set(station,{station,observedAt,receivedAt,wholeC:tempC})
  }
  return latest
}

async function download(at:number) {
  const file = await fetchMadisFile(at, undefined, 10_000)
  if (!file.data) throw new Error('MADIS 缺少文件内容')
  return decodeMadis(file.data, file.checkedAt)
}

// One background refresh shared across US stations, including the preceding file near UTC hour boundaries.
const readings = new Map<string,MadisReading>()
let nextRefresh = 0
export function cachedMadis(station:string,now:number) {
  if (now>=nextRefresh) {
    nextRefresh=now+60000
    const start=now-now%hour
    for (const at of now-start<maxAge ? [start-hour,start] : [start]) {
      void download(at).then(rows=>{
        for (const [id,row] of Array.from(rows))
          if ((readings.get(id)?.observedAt ?? 0)<row.observedAt) readings.set(id,row)
      }).catch(()=>console.warn('weather-stop-loss MADIS unavailable',new Date(at).toISOString()))
    }
  }
  const row=readings.get(station)
  return row && now-row.observedAt<=maxAge ? row : null
}
