export type MetarTranslationItem = {
  key: string
  label: string
  value: string
  raw: string
}

export type MetarTranslation = {
  reportType: string
  items: MetarTranslationItem[]
  remarks: string | null
}

const WEATHER_PHENOMENA: Record<string, string> = {
  DZ: '毛毛雨',
  RA: '雨',
  SN: '雪',
  SG: '米雪',
  IC: '冰晶',
  PL: '冰粒',
  GR: '冰雹',
  GS: '小冰雹/霰',
  UP: '不明降水',
  BR: '轻雾',
  FG: '雾',
  FU: '烟',
  VA: '火山灰',
  DU: '浮尘',
  SA: '沙',
  HZ: '霾',
  PY: '喷雾',
  PO: '尘卷风/沙卷风',
  SQ: '飑',
  FC: '漏斗云/龙卷',
  SS: '沙暴',
  DS: '尘暴',
}

const WEATHER_DESCRIPTORS: Record<string, string> = {
  MI: '浅',
  PR: '部分',
  BC: '散片',
  DR: '低吹',
  BL: '高吹',
  SH: '阵性',
  TS: '雷暴',
  FZ: '冻结',
  VC: '附近',
}

const CLOUD_AMOUNTS: Record<string, string> = {
  FEW: '少云（1–2成）',
  SCT: '疏云（3–4成）',
  BKN: '多云（5–7成）',
  OVC: '阴天（8成）',
}

function signedNumber(value: string) {
  if (value === '//') return null
  const normalized = value.startsWith('M') ? `-${value.slice(1)}` : value
  const number = Number(normalized)
  return Number.isFinite(number) ? number : null
}

function celsiusLabel(value: number, useFahrenheit: boolean) {
  if (!useFahrenheit) return `${value}°C`
  return `${Math.round(value * 9 / 5 + 32)}°F（${value}°C）`
}

function translateWind(token: string) {
  const match = token.match(/^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS|KMH)$/)
  if (!match) return null
  const direction = match[1] === 'VRB' ? '风向不定' : `${Number(match[1])}°`
  const unit = match[4] === 'KT' ? '节' : match[4] === 'MPS' ? '米/秒' : '公里/小时'
  const gust = match[3] ? `，阵风 ${Number(match[3])} ${unit}` : ''
  return `${direction}，${Number(match[2])} ${unit}${gust}`
}

function translateVisibility(token: string) {
  if (token === 'CAVOK') return '能见度≥10公里，无重要天气和低云'
  if (/^\d{4}$/.test(token)) {
    const meters = Number(token)
    if (meters === 9999) return '10公里或以上'
    return meters >= 1000 ? `${(meters / 1000).toFixed(meters % 1000 ? 1 : 0)}公里` : `${meters}米`
  }
  const statute = token.match(/^(P)?(\d+)?(?:\s)?(?:(\d+)\/(\d+))?SM$/)
  if (!statute) return null
  const whole = Number(statute[2] || 0)
  const fraction = statute[3] && statute[4] ? Number(statute[3]) / Number(statute[4]) : 0
  const miles = whole + fraction
  return `${statute[1] ? '大于' : ''}${miles}英里（约${(miles * 1.609).toFixed(1)}公里）`
}

function translateWeather(token: string) {
  let remaining = token
  const parts: string[] = []
  if (remaining.startsWith('-')) {
    parts.push('轻度')
    remaining = remaining.slice(1)
  } else if (remaining.startsWith('+')) {
    parts.push('强')
    remaining = remaining.slice(1)
  }
  while (remaining.length >= 2 && WEATHER_DESCRIPTORS[remaining.slice(0, 2)]) {
    parts.push(WEATHER_DESCRIPTORS[remaining.slice(0, 2)])
    remaining = remaining.slice(2)
  }
  let found = false
  while (remaining.length >= 2 && WEATHER_PHENOMENA[remaining.slice(0, 2)]) {
    parts.push(WEATHER_PHENOMENA[remaining.slice(0, 2)])
    remaining = remaining.slice(2)
    found = true
  }
  return found && !remaining ? parts.join('') : null
}

function translateCloud(token: string) {
  if (token === 'NSC' || token === 'NCD') return '无重要云'
  if (token === 'SKC' || token === 'CLR') return '晴空'
  const vertical = token.match(/^VV(\d{3}|\/\/\/)$/)
  if (vertical) {
    if (vertical[1] === '///') return '天空不可辨，垂直能见度未知'
    const feet = Number(vertical[1]) * 100
    return `天空不可辨，垂直能见度 ${feet}英尺（约${Math.round(feet * 0.3048)}米）`
  }
  const match = token.match(/^(FEW|SCT|BKN|OVC)(\d{3}|\/\/\/)(CB|TCU)?$/)
  if (!match) return null
  const amount = CLOUD_AMOUNTS[match[1]]
  const height = match[2] === '///'
    ? '云底高度未知'
    : `云底 ${Number(match[2]) * 100}英尺（约${Math.round(Number(match[2]) * 30.48)}米）`
  const type = match[3] === 'CB' ? '，积雨云' : match[3] === 'TCU' ? '，浓积云' : ''
  return `${amount}，${height}${type}`
}

export function translateMetar(rawMetar: string, temperatureUnit: 'C' | 'F' = 'C'): MetarTranslation {
  const normalized = rawMetar.trim().toUpperCase().replace(/=$/, '').replace(/\s+/g, ' ')
  const tokens = normalized.split(' ')
  const items: MetarTranslationItem[] = []
  const useFahrenheit = temperatureUnit === 'F'
  const reportType = tokens.includes('SPECI') ? '特殊观测 SPECI' : '例行观测 METAR'
  const remarkIndex = tokens.indexOf('RMK')
  const mainTokens = remarkIndex >= 0 ? tokens.slice(0, remarkIndex) : tokens
  const remarks = remarkIndex >= 0 ? tokens.slice(remarkIndex + 1).join(' ') || null : null

  const time = mainTokens.find((token) => /^\d{6}Z$/.test(token))
  if (time) {
    items.push({
      key: 'time',
      label: '观测时间',
      value: `${Number(time.slice(0, 2))}日 ${time.slice(2, 4)}:${time.slice(4, 6)} UTC`,
      raw: time,
    })
  }

  const flags = mainTokens.filter((token) => token === 'AUTO' || token === 'COR')
  if (flags.length) {
    items.push({
      key: 'flags',
      label: '报文标记',
      value: flags.map((flag) => flag === 'AUTO' ? '自动观测' : '更正报').join('，'),
      raw: flags.join(' '),
    })
  }

  const wind = mainTokens.find((token) => /^(?:\d{3}|VRB)\d{2,3}(?:G\d{2,3})?(?:KT|MPS|KMH)$/.test(token))
  const windTranslation = wind ? translateWind(wind) : null
  if (wind && windTranslation) {
    const variation = mainTokens.find((token) => /^\d{3}V\d{3}$/.test(token))
    items.push({
      key: 'wind',
      label: '风',
      value: `${windTranslation}${variation ? `，在 ${Number(variation.slice(0, 3))}°–${Number(variation.slice(4))}° 间变化` : ''}`,
      raw: [wind, variation].filter(Boolean).join(' '),
    })
  }

  const visibilityIndex = mainTokens.findIndex(
    (token) => token === 'CAVOK' || /^\d{4}$/.test(token) || /^(?:P)?(?:\d+)?(?:\d+\/\d+)?SM$/.test(token),
  )
  const visibilityToken = visibilityIndex >= 0 ? mainTokens[visibilityIndex] : undefined
  const visibility = visibilityToken
    && visibilityIndex > 0
    && /^\d+$/.test(mainTokens[visibilityIndex - 1])
    && /^\d+\/\d+SM$/.test(visibilityToken)
    ? `${mainTokens[visibilityIndex - 1]} ${visibilityToken}`
    : visibilityToken
  const visibilityTranslation = visibility ? translateVisibility(visibility) : null
  if (visibility && visibilityTranslation) {
    items.push({ key: 'visibility', label: '能见度', value: visibilityTranslation, raw: visibility })
  }

  const weather = mainTokens
    .map((token) => ({ raw: token, translated: translateWeather(token) }))
    .filter((entry): entry is { raw: string; translated: string } => Boolean(entry.translated))
  if (weather.length) {
    items.push({
      key: 'weather',
      label: '天气现象',
      value: weather.map((entry) => entry.translated).join('，'),
      raw: weather.map((entry) => entry.raw).join(' '),
    })
  }

  const clouds = mainTokens
    .map((token) => ({ raw: token, translated: translateCloud(token) }))
    .filter((entry): entry is { raw: string; translated: string } => Boolean(entry.translated))
  if (clouds.length) {
    items.push({
      key: 'clouds',
      label: '云',
      value: clouds.map((entry) => entry.translated).join('；'),
      raw: clouds.map((entry) => entry.raw).join(' '),
    })
  }

  const temperature = mainTokens.find((token) => /^(?:M?\d{2}|\/\/)\/(?:M?\d{2}|\/\/)$/.test(token))
  if (temperature) {
    const [temperatureToken, dewpointToken] = temperature.split('/')
    const temperatureC = signedNumber(temperatureToken)
    const dewpointC = signedNumber(dewpointToken)
    const values = [
      temperatureC == null ? '气温未知' : `气温 ${celsiusLabel(temperatureC, useFahrenheit)}`,
      dewpointC == null ? '露点未知' : `露点 ${celsiusLabel(dewpointC, useFahrenheit)}`,
    ]
    if (temperatureC != null && dewpointC != null) values.push(`温差 ${(temperatureC - dewpointC).toFixed(0)}°C`)
    items.push({ key: 'temperature', label: '温度', value: values.join('，'), raw: temperature })
  }

  const pressure = mainTokens.find((token) => /^(?:Q\d{4}|A\d{4})$/.test(token))
  if (pressure) {
    items.push({
      key: 'pressure',
      label: '气压',
      value: pressure.startsWith('Q')
        ? `QNH ${Number(pressure.slice(1))} hPa`
        : `高度表 ${`${pressure.slice(1, 3)}.${pressure.slice(3)}`} inHg`,
      raw: pressure,
    })
  }

  const runwayVisualRanges = mainTokens.filter((token) => /^R\d{2}[LCR]?\/[MP]?\d{4}(?:V[MP]?\d{4})?[UDN]?$/.test(token))
  if (runwayVisualRanges.length) {
    items.push({
      key: 'rvr',
      label: '跑道视程',
      value: runwayVisualRanges.join('，'),
      raw: runwayVisualRanges.join(' '),
    })
  }

  if (mainTokens.includes('NOSIG')) {
    items.push({ key: 'trend', label: '趋势', value: '未来两小时无显著变化', raw: 'NOSIG' })
  }

  return { reportType, items, remarks }
}
