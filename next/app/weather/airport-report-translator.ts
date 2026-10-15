import { formatMetarTemperature, parseMetarTemperature } from './metar-temperature'

export type TranslationItem = { label: string; raw: string; value: string }
export type TafTranslation = { reportType: string; issuedLabel: string; validLabel: string; groups: Array<{ label: string; timeLabel: string; summary: string }> }

const WEATHER: Record<string, string> = { DZ: '毛毛雨', RA: '雨', SN: '雪', SG: '米雪', PL: '冰粒', GR: '冰雹', BR: '轻雾', FG: '雾', HZ: '霾', SH: '阵雨', TS: '雷暴' }
const CLOUD: Record<string, string> = { FEW: '少云', SCT: '疏云', BKN: '多云', OVC: '阴天' }

function localTime(value: string | null, timezone: string) {
  if (!value || Number.isNaN(Date.parse(value))) return '时间未知'
  return new Intl.DateTimeFormat('zh-CN', { timeZone: timezone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value))
}

function cloud(token: string) {
  if (['SKC', 'CLR', 'NSC', 'NCD'].includes(token)) return '无显著云'
  const match = token.match(/^(FEW|SCT|BKN|OVC)(\d{3}|\/\/\/)(CB|TCU)?$/)
  if (!match) return null
  const height = match[2] === '///' ? '云底不明' : `云底 ${Number(match[2]) * 100} 英尺`
  return `${CLOUD[match[1]]}，${height}${match[3] === 'CB' ? '，积雨云' : match[3] === 'TCU' ? '，浓积云' : ''}`
}

function wind(token: string) {
  const match = token.match(/^(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?(KT|MPS|KMH)$/)
  if (!match) return null
  const [, direction, speed, gust, unit] = match
  if (direction === '000' && speed === '00') return '静风'
  const unitLabel = unit === 'KT' ? '节' : unit === 'MPS' ? '米/秒' : '公里/时'
  return `${direction === 'VRB' ? '风向不定' : `${direction}° 风`} ${Number(speed)} ${unitLabel}${gust ? `，阵风 ${Number(gust)} ${unitLabel}` : ''}`
}

function visibility(token: string) {
  if (token === 'CAVOK') return '能见度良好，无显著云和天气'
  if (token === '9999') return '能见度 10 公里以上'
  if (/^\d{4}$/.test(token)) return `能见度 ${Number(token) >= 1000 ? `${Number(token) / 1000} 公里` : `${Number(token)} 米`}`
  if (/^(P|M)?(?:\d+)?(?:\d+\/\d+)?SM$/.test(token)) return `能见度 ${token.replace('SM', ' 英里')}`
  return null
}

function weather(token: string) {
  const intensity = token.startsWith('+') ? '强' : token.startsWith('-') ? '轻度' : ''
  const codes = token.replace(/^[+-]/, '').match(/.{2}/g) ?? []
  const translated = codes.map((code) => WEATHER[code]).filter(Boolean)
  return translated.length ? `${intensity}${translated.join('、')}` : null
}

function temperature(token: string, unit: 'C' | 'F') {
  const value = token.startsWith('M') ? -Number(token.slice(1)) : Number(token)
  if (!Number.isFinite(value)) return '--'
  return unit === 'F' ? `${Math.round(value * 9 / 5 + 32)}°F` : `${value}°C`
}

export function translateMetar(raw: string, unit: 'C' | 'F', decoded: { temp?: number | null; dewp?: number | null } = {}) {
  const tokens = raw.trim().toUpperCase().replace(/=$/, '').split(/\s+/)
  const rmk = tokens.indexOf('RMK')
  const core = rmk >= 0 ? tokens.slice(0, rmk) : tokens
  const items: TranslationItem[] = []
  const windToken = core.find((token) => wind(token))
  const visibilityToken = core.find((token) => visibility(token))
  const cloudTokens = core.map((token) => ({ token, value: cloud(token) })).filter((item): item is { token: string; value: string } => Boolean(item.value))
  const weatherTokens = core.map((token) => ({ token, value: weather(token) })).filter((item): item is { token: string; value: string } => Boolean(item.value))
  const temperatureToken = core.find((token) => /^(M?\d{2}|\/\/)\/(M?\d{2}|\/\/)?$/.test(token))
  const preciseTemperatureToken = rmk >= 0 ? tokens.slice(rmk + 1).find((token) => /^T[01]\d{3}[01]\d{3}$/.test(token)) : undefined
  const pressure = core.find((token) => /^(Q\d{4}|A\d{4})$/.test(token))
  if (windToken) items.push({ label: '风', raw: windToken, value: wind(windToken)! })
  if (visibilityToken) items.push({ label: '能见度', raw: visibilityToken, value: visibility(visibilityToken)! })
  if (weatherTokens.length) items.push({ label: '天气', raw: weatherTokens.map((item) => item.token).join(' '), value: weatherTokens.map((item) => item.value).join('，') })
  if (cloudTokens.length) items.push({ label: '云', raw: cloudTokens.map((item) => item.token).join(' '), value: cloudTokens.map((item) => item.value).join('；') })
  const { tempC, dewpointC } = parseMetarTemperature(raw, decoded)
  if (temperatureToken || preciseTemperatureToken || tempC !== null || dewpointC !== null) {
    items.push({ label: '温度', raw: preciseTemperatureToken || temperatureToken || 'AviationWeather', value: `气温 ${formatMetarTemperature(tempC, unit)}，露点 ${formatMetarTemperature(dewpointC, unit)}` })
  }
  if (pressure) items.push({ label: '气压', raw: pressure, value: pressure.startsWith('Q') ? `QNH ${Number(pressure.slice(1))} hPa` : `高度表 ${pressure.slice(1, 3)}.${pressure.slice(3)} inHg` })
  return { reportType: tokens.includes('SPECI') ? '特殊观测 SPECI' : '例行观测 METAR', items, remarks: rmk >= 0 ? tokens.slice(rmk + 1).join(' ') : null }
}

function formatTafTime(dayHour: string, issueTimeUtc: string | null, timezone: string) {
  const match = dayHour.match(/^(\d{2})(\d{2})(\d{2})?$/)
  if (!match || !issueTimeUtc) return '时间未知'
  const issue = new Date(issueTimeUtc)
  const candidates = [-1, 0, 1].map((monthOffset) => Date.UTC(issue.getUTCFullYear(), issue.getUTCMonth() + monthOffset, Number(match[1]), Number(match[2]), Number(match[3] || 0)))
  const timestamp = candidates.reduce((best, value) => Math.abs(value - issue.getTime()) < Math.abs(best - issue.getTime()) ? value : best)
  return localTime(new Date(timestamp).toISOString(), timezone)
}

function tafToken(token: string, issueTimeUtc: string | null, timezone: string, unit: 'C' | 'F') {
  const extreme = token.match(/^(TX|TN)(M?\d{2})\/(\d{4})Z$/)
  if (extreme) return `${extreme[1] === 'TX' ? '最高' : '最低'} ${temperature(extreme[2], unit)}（${formatTafTime(extreme[3], issueTimeUtc, timezone)}）`
  return wind(token) ?? visibility(token) ?? cloud(token) ?? weather(token) ?? (token === 'NSW' ? '无显著天气' : null)
}

export function translateTaf(raw: string, issueTimeUtc: string | null, validFromUtc: string | null, validToUtc: string | null, timezone: string, unit: 'C' | 'F'): TafTranslation {
  const tokens = raw.trim().toUpperCase().split(/\s+/)
  let start = tokens[0] === 'TAF' ? 1 : 0
  const reportType = ['AMD', 'COR', 'CNL'].includes(tokens[start]) ? `${tokens[start++]} ${tokens[start - 1] === 'CNL' ? '取消报' : '修订/更正报'}` : '常规报 TAF'
  if (/^[A-Z]{4}$/.test(tokens[start] || '')) start += 1
  if (/^\d{6}Z$/.test(tokens[start] || '')) start += 1
  const valid = /^\d{4}\/\d{4}$/.test(tokens[start] || '') ? tokens[start++] : null
  const groups: Array<{ label: string; period: string | null; tokens: string[] }> = [{ label: '基础', period: valid, tokens: [] }]
  let group = groups[0]
  for (let index = start; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (/^FM\d{6}$/.test(token) || token === 'TEMPO' || token === 'BECMG' || /^PROB(?:30|40)$/.test(token)) {
      const label = token.startsWith('FM') ? '转为' : token === 'TEMPO' ? '短时' : token === 'BECMG' ? '逐渐' : `${token.slice(4)}% 概率`
      const period = /^\d{4}\/\d{4}$/.test(tokens[index + 1] || '') ? tokens[++index] : token.startsWith('FM') ? `${token.slice(2, 6)}/${token.slice(2, 6)}` : null
      group = { label, period, tokens: [] }
      groups.push(group)
      continue
    }
    group.tokens.push(token)
  }
  const periodLabel = (period: string | null) => period ? `${formatTafTime(`${period.slice(0, 2)}${period.slice(2, 4)}`, issueTimeUtc, timezone)} → ${formatTafTime(`${period.slice(5, 7)}${period.slice(7, 9)}`, issueTimeUtc, timezone)}` : '当前时段'
  return {
    reportType,
    issuedLabel: localTime(issueTimeUtc, timezone),
    validLabel: validFromUtc && validToUtc ? `${localTime(validFromUtc, timezone)} → ${localTime(validToUtc, timezone)}` : periodLabel(valid),
    groups: groups.map((entry) => ({ label: entry.label, timeLabel: periodLabel(entry.period), summary: entry.tokens.map((token) => tafToken(token, issueTimeUtc, timezone, unit)).filter((item): item is string => Boolean(item)).join('；') || '该时段没有可翻译的常用字段，请查看原始 TAF' })),
  }
}
