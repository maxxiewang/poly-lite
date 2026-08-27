const WEATHER_GROUP = /^(?:\+|-)?(?:TS(?:RA|SN|PL|GR|GS|UP)?(?:RA|SN|PL|GR|GS)?|SH(?:RA|SN|PL|GR|GS|UP)(?:RA|SN|PL|GR|GS)?|RA|SQ|FC|GR|GS)$/

export type AbnormalWeatherMatch = {
  token: string
  kind: 'thunderstorm' | 'showers' | 'heavy-rain' | 'squall' | 'funnel-cloud' | 'hail' | 'speci-impact'
}

/**
 * Deliberately narrow, deterministic fuse rules. Vicinity-only weather,
 * ordinary rain, cloud cover and visibility reductions never trigger exits.
 */
export function detectAbnormalWeather(rawMetar: string): AbnormalWeatherMatch[] {
  const matches: AbnormalWeatherMatch[] = []
  const seen = new Set<string>()
  for (const rawToken of rawMetar.toUpperCase().replace(/=$/, '').split(/\s+/)) {
    const token = rawToken.trim()
    if (!token || token.startsWith('VC') || !WEATHER_GROUP.test(token)) continue
    const normalized = token.replace(/^[+-]/, '')
    let kind: AbnormalWeatherMatch['kind'] | null = null
    if (normalized.startsWith('TS')) kind = 'thunderstorm'
    else if (normalized.startsWith('SH')) kind = 'showers'
    else if (token.startsWith('+') && normalized === 'RA') kind = 'heavy-rain'
    else if (normalized === 'SQ') kind = 'squall'
    else if (normalized === 'FC') kind = 'funnel-cloud'
    else if (normalized === 'GR' || normalized === 'GS') kind = 'hail'
    if (!kind || seen.has(`${token}:${kind}`)) continue
    seen.add(`${token}:${kind}`)
    matches.push({ token, kind })
  }
  return matches
}
