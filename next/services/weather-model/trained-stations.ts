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
  'ZHCC',
  'ZSJN',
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

export type WeatherModelQuality = {
  /** Macro MAE across every production decision hour on the frozen 2025 test set. */
  overallMaeC: number
  /** P95 absolute error across all hour/day predictions on the frozen 2025 test set. */
  p95AbsErrorC: number
  maxAbsErrorC: number
  hourlyMaeC: Record<number, number>
}

export type WeatherModelProductionRoute = 'taf_metar_fusion' | 'metar'

export type WeatherModelProductionRouteWindow = {
  startHour: number
  endHour: number
  route: WeatherModelProductionRoute
}

/**
 * Frozen production-route selection from each deployed bundle's manifest.
 * Update this alongside WEATHER_MODEL_QUALITY when a station bundle is promoted.
 */
export const WEATHER_MODEL_PRODUCTION_ROUTE_WINDOWS: Record<string, WeatherModelProductionRouteWindow[]> = {
  ZBAA: [{ startHour: 7, endHour: 13, route: 'taf_metar_fusion' }, { startHour: 14, endHour: 15, route: 'metar' }],
  ZSPD: [{ startHour: 7, endHour: 12, route: 'taf_metar_fusion' }, { startHour: 13, endHour: 15, route: 'metar' }],
  LEMD: [{ startHour: 7, endHour: 15, route: 'taf_metar_fusion' }, { startHour: 16, endHour: 19, route: 'metar' }],
  SBGR: [{ startHour: 7, endHour: 13, route: 'taf_metar_fusion' }, { startHour: 14, endHour: 17, route: 'metar' }],
  ZGGG: [{ startHour: 7, endHour: 11, route: 'taf_metar_fusion' }, { startHour: 12, endHour: 18, route: 'metar' }],
  FACT: [{ startHour: 7, endHour: 11, route: 'taf_metar_fusion' }, { startHour: 12, endHour: 17, route: 'metar' }],
  SAEZ: [{ startHour: 7, endHour: 12, route: 'taf_metar_fusion' }, { startHour: 13, endHour: 18, route: 'metar' }],
  ZSQD: [{ startHour: 7, endHour: 12, route: 'taf_metar_fusion' }, { startHour: 13, endHour: 17, route: 'metar' }],
  ZHHH: [{ startHour: 7, endHour: 12, route: 'taf_metar_fusion' }, { startHour: 13, endHour: 18, route: 'metar' }],
  ZHCC: [{ startHour: 7, endHour: 12, route: 'taf_metar_fusion' }, { startHour: 13, endHour: 18, route: 'metar' }],
  ZSJN: [{ startHour: 7, endHour: 11, route: 'taf_metar_fusion' }, { startHour: 12, endHour: 18, route: 'metar' }],
  ZUUU: [{ startHour: 7, endHour: 12, route: 'taf_metar_fusion' }, { startHour: 13, endHour: 18, route: 'metar' }],
  ZUCK: [{ startHour: 7, endHour: 12, route: 'taf_metar_fusion' }, { startHour: 13, endHour: 18, route: 'metar' }],
  RKSI: [{ startHour: 7, endHour: 12, route: 'taf_metar_fusion' }, { startHour: 13, endHour: 20, route: 'metar' }],
  RKPK: [{ startHour: 7, endHour: 12, route: 'taf_metar_fusion' }, { startHour: 13, endHour: 20, route: 'metar' }],
  ZGSZ: [{ startHour: 7, endHour: 10, route: 'taf_metar_fusion' }, { startHour: 11, endHour: 18, route: 'metar' }],
  RPLL: [{ startHour: 7, endHour: 11, route: 'taf_metar_fusion' }, { startHour: 12, endHour: 18, route: 'metar' }],
  UUWW: [{ startHour: 7, endHour: 14, route: 'taf_metar_fusion' }, { startHour: 15, endHour: 23, route: 'metar' }],
  LLBG: [{ startHour: 7, endHour: 12, route: 'taf_metar_fusion' }, { startHour: 13, endHour: 18, route: 'metar' }],
  MMMX: [{ startHour: 7, endHour: 10, route: 'taf_metar_fusion' }, { startHour: 11, endHour: 12, route: 'metar' }, { startHour: 13, endHour: 14, route: 'taf_metar_fusion' }, { startHour: 15, endHour: 18, route: 'metar' }],
}

/**
 * Frozen-test metrics exported with the production bundles.
 * Values are deliberately kept beside the UI station registry so the Dialog never
 * presents a metric from a different model generation.
 */
export const WEATHER_MODEL_QUALITY: Record<string, WeatherModelQuality> = {
  FACT: { overallMaeC: 0.592, p95AbsErrorC: 2.185, maxAbsErrorC: 14.649, hourlyMaeC: { 7: 1.27, 8: 1.241, 9: 1.086, 10: 0.956, 11: 0.773, 12: 0.62, 13: 0.393, 14: 0.14, 15: 0.026, 16: 0.008, 17: 0 } },
  LEMD: { overallMaeC: 0.812, p95AbsErrorC: 2.602, maxAbsErrorC: 10.146, hourlyMaeC: { 7: 1.408, 8: 1.33, 9: 1.333, 10: 1.3, 11: 1.202, 12: 1.096, 13: 0.889, 14: 0.751, 15: 0.555, 16: 0.368, 17: 0.239, 18: 0.063, 19: 0.016 } },
  LLBG: { overallMaeC: 0.5, p95AbsErrorC: 2, maxAbsErrorC: 10, hourlyMaeC: { 7: 1.116, 8: 1.115, 9: 1.004, 10: 0.873, 11: 0.716, 12: 0.606, 13: 0.372, 14: 0.148, 15: 0.041, 16: 0.011, 17: 0.003, 18: 0 } },
  MMMX: { overallMaeC: 0.619, p95AbsErrorC: 1.971, maxAbsErrorC: 7.39, hourlyMaeC: { 7: 0.975, 8: 0.956, 9: 0.951, 10: 0.925, 11: 0.882, 12: 0.827, 13: 0.728, 14: 0.619, 15: 0.443, 16: 0.122, 17: 0.005, 18: 0 } },
  RKPK: { overallMaeC: 0.416, p95AbsErrorC: 1.749, maxAbsErrorC: 6.21, hourlyMaeC: { 7: 0.995, 8: 0.943, 9: 0.863, 10: 0.804, 11: 0.773, 12: 0.655, 13: 0.482, 14: 0.225, 15: 0.069, 16: 0.008, 17: 0.003, 18: 0.003, 19: 0.003, 20: 0 } },
  RKSI: { overallMaeC: 0.456, p95AbsErrorC: 1.997, maxAbsErrorC: 4.733, hourlyMaeC: { 7: 1.052, 8: 0.997, 9: 0.928, 10: 0.863, 11: 0.846, 12: 0.807, 13: 0.519, 14: 0.233, 15: 0.088, 16: 0.03, 17: 0.014, 18: 0.011, 19: 0.003, 20: 0 } },
  RPLL: { overallMaeC: 0.393, p95AbsErrorC: 1.529, maxAbsErrorC: 3.528, hourlyMaeC: { 7: 0.86, 8: 0.778, 9: 0.727, 10: 0.689, 11: 0.616, 12: 0.531, 13: 0.348, 14: 0.122, 15: 0.033, 16: 0.006, 17: 0.003, 18: 0 } },
  SAEZ: { overallMaeC: 0.715, p95AbsErrorC: 2.63, maxAbsErrorC: 9.751, hourlyMaeC: { 7: 1.577, 8: 1.503, 9: 1.327, 10: 1.072, 11: 0.913, 12: 0.743, 13: 0.644, 14: 0.532, 15: 0.187, 16: 0.066, 17: 0.014, 18: 0.005 } },
  SBGR: { overallMaeC: 0.814, p95AbsErrorC: 2.91, maxAbsErrorC: 14.591, hourlyMaeC: { 7: 1.717, 8: 1.636, 9: 1.457, 10: 1.368, 11: 1.019, 12: 0.752, 13: 0.624, 14: 0.306, 15: 0.066, 16: 0.003, 17: 0 } },
  UUWW: { overallMaeC: 0.402, p95AbsErrorC: 1.793, maxAbsErrorC: 7.021, hourlyMaeC: { 7: 0.895, 8: 0.88, 9: 0.86, 10: 0.818, 11: 0.778, 12: 0.703, 13: 0.622, 14: 0.49, 15: 0.295, 16: 0.167, 17: 0.107, 18: 0.074, 19: 0.06, 20: 0.038, 21: 0.033, 22: 0.016, 23: 0.005 } },
  ZBAA: { overallMaeC: 0.738, p95AbsErrorC: 2.057, maxAbsErrorC: 4.946, hourlyMaeC: { 7: 0.979, 8: 0.988, 9: 0.967, 10: 0.901, 11: 0.833, 12: 0.731, 13: 0.62, 14: 0.434, 15: 0.192 } },
  ZGGG: { overallMaeC: 0.611, p95AbsErrorC: 2.196, maxAbsErrorC: 5.31, hourlyMaeC: { 7: 1.209, 8: 1.152, 9: 1.091, 10: 0.924, 11: 0.866, 12: 0.765, 13: 0.611, 14: 0.48, 15: 0.187, 16: 0.036, 17: 0.008, 18: 0.005 } },
  ZGSZ: { overallMaeC: 0.488, p95AbsErrorC: 1.94, maxAbsErrorC: 7.189, hourlyMaeC: { 7: 1.177, 8: 0.968, 9: 0.899, 10: 0.85, 11: 0.693, 12: 0.557, 13: 0.389, 14: 0.216, 15: 0.077, 16: 0.027, 17: 0.005, 18: 0 } },
  ZHHH: { overallMaeC: 0.543, p95AbsErrorC: 1.96, maxAbsErrorC: 7.028, hourlyMaeC: { 7: 1.045, 8: 1.008, 9: 0.919, 10: 0.848, 11: 0.789, 12: 0.654, 13: 0.565, 14: 0.478, 15: 0.165, 16: 0.03, 17: 0.011, 18: 0 } },
  ZHCC: { overallMaeC: 0.53, p95AbsErrorC: 1.932, maxAbsErrorC: 5.58, hourlyMaeC: { 7: 1.029, 8: 0.991, 9: 0.922, 10: 0.847, 11: 0.78, 12: 0.663, 13: 0.549, 14: 0.405, 15: 0.132, 16: 0.03, 17: 0.008, 18: 0.003 } },
  ZSJN: { overallMaeC: 0.533, p95AbsErrorC: 1.98, maxAbsErrorC: 6.228, hourlyMaeC: { 7: 1.098, 8: 1.016, 9: 0.981, 10: 0.811, 11: 0.732, 12: 0.71, 13: 0.628, 14: 0.295, 15: 0.106, 16: 0.014, 17: 0.005, 18: 0 } },
  ZSPD: { overallMaeC: 0.551, p95AbsErrorC: 1.754, maxAbsErrorC: 9.3, hourlyMaeC: { 7: 0.921, 8: 0.888, 9: 0.825, 10: 0.719, 11: 0.635, 12: 0.494, 13: 0.307, 14: 0.113, 15: 0.053 } },
  ZSQD: { overallMaeC: 0.517, p95AbsErrorC: 2.035, maxAbsErrorC: 5.987, hourlyMaeC: { 7: 1.057, 8: 0.93, 9: 0.896, 10: 0.85, 11: 0.789, 12: 0.592, 13: 0.403, 14: 0.132, 15: 0.027, 16: 0.003, 17: 0.003 } },
  ZUCK: { overallMaeC: 0.644, p95AbsErrorC: 2.312, maxAbsErrorC: 5.397, hourlyMaeC: { 7: 1.216, 8: 1.202, 9: 1.086, 10: 1.031, 11: 0.924, 12: 0.812, 13: 0.697, 14: 0.476, 15: 0.224, 16: 0.055, 17: 0.005, 18: 0 } },
  ZUUU: { overallMaeC: 0.714, p95AbsErrorC: 2.562, maxAbsErrorC: 6.795, hourlyMaeC: { 7: 1.314, 8: 1.254, 9: 1.26, 10: 1.142, 11: 1.043, 12: 0.892, 13: 0.728, 14: 0.531, 15: 0.28, 16: 0.096, 17: 0.022, 18: 0 } },
}

export function hasTrainedWeatherModel(airportCode: string | null | undefined) {
  return airportCode ? TRAINED_WEATHER_MODEL_STATIONS.has(airportCode.toUpperCase()) : false
}

export function getWeatherModelQuality(airportCode: string | null | undefined) {
  return airportCode ? WEATHER_MODEL_QUALITY[airportCode.toUpperCase()] ?? null : null
}

export function getWeatherModelProductionRouteWindows(airportCode: string | null | undefined) {
  return airportCode ? WEATHER_MODEL_PRODUCTION_ROUTE_WINDOWS[airportCode.toUpperCase()] ?? [] : []
}
