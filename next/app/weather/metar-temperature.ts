export type MetarTemperatureSource = 'metar_tenths' | 'aviationweather' | 'metar_whole'

export type MetarRow = {
  observedAtUtc: string
  observedAtLocal: string
  tempC: number | null
  dewpointC: number | null
  rawText: string
  tempCSource?: MetarTemperatureSource | null
  dewpointCSource?: MetarTemperatureSource | null
}

export function highestMetarReport(rows: readonly MetarRow[]) {
  return rows.reduce<MetarRow | undefined>((highest, row) =>
    row.tempC != null && (highest?.tempC == null || row.tempC > highest.tempC) ? row : highest, undefined)
}

/** Prefer the explicit 0.1°C remark, then decoded provider values, then the whole-degree body. */
export function parseMetarTemperature(rawText: string, decoded: { temp?: unknown; dewp?: unknown } = {}) {
  const [body, remarks = ''] = rawText.trim().toUpperCase().split(/\s+RMK\s+/, 2)
  const tenths = remarks.match(/(?:^|\s)T([01])(\d{3})([01])(\d{3})(?=\s|=|$)/)
  const whole = body.match(/(?:^|\s)(M?\d{2}|\/\/)\/(M?\d{2}|\/\/)?(?=\s|=|$)/)
  const signedTenths = (sign: string, digits: string) => (sign === '1' ? -1 : 1) * Number(digits) / 10
  const wholeValue = (token: string | undefined) => !token || token === '//' ? null : token.startsWith('M') ? -Number(token.slice(1)) : Number(token)
  const choose = (precise: number | null, provider: unknown, fallback: number | null): [number | null, MetarTemperatureSource | null] => {
    if (precise !== null) return [precise, 'metar_tenths']
    if (typeof provider === 'number' && Number.isFinite(provider)) return [provider, 'aviationweather']
    return [fallback, fallback === null ? null : 'metar_whole']
  }
  const [tempC, tempCSource] = choose(tenths ? signedTenths(tenths[1], tenths[2]) : null, decoded.temp, wholeValue(whole?.[1]))
  const [dewpointC, dewpointCSource] = choose(tenths ? signedTenths(tenths[3], tenths[4]) : null, decoded.dewp, wholeValue(whole?.[2]))
  return { tempC, dewpointC, tempCSource, dewpointCSource }
}

export function formatMetarTemperature(value: number | null, unit: 'C' | 'F' = 'C') {
  if (value === null || !Number.isFinite(value)) return '--'
  const display = unit === 'F' ? value * 9 / 5 + 32 : value
  return `${Number(display.toFixed(1))}°${unit}`
}

export function metarTemperatureSourceLabel(source: MetarTemperatureSource | null | undefined) {
  if (source === 'metar_tenths') return 'METAR 备注（0.1°C）'
  if (source === 'aviationweather') return 'AviationWeather 解码值（保留来源精度）'
  if (source === 'metar_whole') return 'METAR 正文（整数°C）'
  return '温度来源未标记'
}
