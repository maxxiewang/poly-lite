/**
 * Stations with a production bundle in ml/configs/inference_registry.local.json.
 * Keep this UI marker in sync when a station is promoted to production.
 */
export const TRAINED_WEATHER_MODEL_STATIONS = new Set([
  'ZBAA',
  'ZSPD',
  'LEMD',
  'SBGR',
  'ZGGG',
  'FACT',
  'SAEZ',
  'ZSQD',
  'ZHHH',
  'ZUUU',
  'ZUCK',
  'RKSI',
  'RKPK',
  'ZGSZ',
  'RPLL',
  'UUWW',
  'LLBG',
  'MMMX',
])

export function hasTrainedWeatherModel(airportCode: string | null | undefined) {
  return airportCode ? TRAINED_WEATHER_MODEL_STATIONS.has(airportCode.toUpperCase()) : false
}
