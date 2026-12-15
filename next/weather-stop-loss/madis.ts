import { gunzipSync } from 'node:zlib'
import { NetCDFReader } from 'netcdfjs'

export type MadisReading = { station:string; observedAt:number; receivedAt:number; wholeC:number }
const maxAge = 15 * 60_000
const hour = 3600_000

export function decodeMadis(data:Uint8Array, now:number) {
  const file = new NetCDFReader(gunzipSync(data,{maxOutputLength:64*1024*1024}))
  const [ids,observations,received,kelvin,quality] =
    ['stationId','observationTime','receivedTime','temperature','temperatureDD'].map(key=>file.getDataVariable(key))
  const latest = new Map<string,MadisReading>()
  for (let i=0;i<ids.length;i++) {
    const station = String(ids[i]).replace(/\0/g,'').trim()
    const observedAt = Number(observations[i])*1000, receivedAt = Number(received[i])*1000
    const c = Number(kelvin[i])-273.15
    if (!/^K[A-Z0-9]{3}$/.test(station) || !/^[CSV]/.test(String(quality[i])) ||
        !(observedAt >= now-maxAge && observedAt <= receivedAt && receivedAt <= now) ||
        !(c>=-80 && c<=60) || Math.abs(c-Math.round(c))>0.001) continue
    if ((latest.get(station)?.observedAt ?? 0) < observedAt)
      latest.set(station,{station,observedAt,receivedAt,wholeC:Math.round(c)})
  }
  return latest
}

async function download(at:number) {
  const key = new Date(at).toISOString().slice(0,13).replaceAll('-','').replace('T','_')
  const res = await fetch('https://madis-data.ncep.noaa.gov/madisPublic1/data/LDAD/hfmetar/netCDF/'+key+'00.gz',
    {signal:AbortSignal.timeout(10000),cache:'no-store'})
  if (!res.ok) throw new Error('MADIS HTTP '+res.status)
  return decodeMadis(new Uint8Array(await res.arrayBuffer()),Date.now())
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
