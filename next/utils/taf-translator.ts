export type TafTranslationGroup = {
  key: string
  label: string
  timeLabel: string
  summary: string
}

export type TafTranslation = {
  reportType: string
  issuedLabel: string
  validLabel: string
  groups: TafTranslationGroup[]
}

const WEATHER_CODES: Record<string, string> = {
  DZ: '毛毛雨',
  RA: '雨',
  SN: '雪',
  SG: '米雪',
  IC: '冰晶',
  PL: '冰粒',
  GR: '冰雹',
  GS: '小冰雹',
  UP: '未知降水',
  BR: '轻雾',
  FG: '雾',
  FU: '烟',
  VA: '火山灰',
  DU: '浮尘',
  SA: '沙',
  HZ: '霾',
  PY: '水沫',
  PO: '尘卷风',
  SQ: '飑',
  FC: '漏斗云或龙卷',
  SS: '沙暴',
  DS: '尘暴',
}

const CLOUD_COVER: Record<string, string> = {
  FEW: '少云',
  SCT: '疏云',
  BKN: '多云',
  OVC: '阴天',
}

const DIRECTIONS = ['北', '北东北', '东北', '东东北', '东', '东东南', '东南', '南东南', '南', '南西南', '西南', '西西南', '西', '西西北', '西北', '北西北']

function parseTimestamp(value: string | null | undefined) {
  if (!value) return null
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? timestamp : null
}

function resolveUtcTime(anchorMs: number, day: number, hour: number, minute = 0) {
  const anchor = new Date(anchorMs)
  const candidates = [-1, 0, 1].map((monthOffset) =>
    Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + monthOffset, day, hour, minute),
  )
  return candidates.reduce((best, candidate) =>
    Math.abs(candidate - anchorMs) < Math.abs(best - anchorMs) ? candidate : best,
  )
}

function parseDayHour(value: string, anchorMs: number) {
  const match = value.match(/^(\d{2})(\d{2})(?:(\d{2}))?$/)
  if (!match) return null
  return resolveUtcTime(anchorMs, Number(match[1]), Number(match[2]), Number(match[3] ?? 0))
}

function formatLocalTime(timestamp: number | null, timeZone: string) {
  if (timestamp == null) return '时间未知'
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone,
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(timestamp))
}

function formatPeriod(value: string, anchorMs: number, timeZone: string) {
  const match = value.match(/^(\d{4})\/(\d{4})$/)
  if (!match) return '时段未知'
  const start = parseDayHour(match[1], anchorMs)
  let end = parseDayHour(match[2], start ?? anchorMs)
  if (start != null && end != null && end <= start) {
    const endDate = new Date(end)
    end = Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth() + 1, endDate.getUTCDate(), endDate.getUTCHours())
  }
  return `${formatLocalTime(start, timeZone)} → ${formatLocalTime(end, timeZone)}`
}

function directionLabel(degrees: number) {
  const normalized = ((degrees % 360) + 360) % 360
  return DIRECTIONS[Math.round(normalized / 22.5) % 16]
}

function fractionToNumber(value: string) {
  if (value.includes('/')) {
    const [numerator, denominator] = value.split('/').map(Number)
    return denominator ? numerator / denominator : null
  }
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function translateWind(token: string) {
  const match = token.match(/^(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?(KT|MPS|KMH)$/)
  if (!match) return null
  const [, direction, speedRaw, gustRaw, unit] = match
  const speed = Number(speedRaw)
  const unitLabel = unit === 'KT' ? '节' : unit === 'MPS' ? '米/秒' : '公里/时'
  if (direction === '000' && speed === 0) return '静风'
  const directionText = direction === 'VRB' ? '风向不定' : `${directionLabel(Number(direction))}风 ${Number(direction)}°`
  return `${directionText} ${speed} ${unitLabel}${gustRaw ? `，阵风 ${Number(gustRaw)} ${unitLabel}` : ''}`
}

function translateVisibility(token: string) {
  if (token === '9999') return '能见度 10 公里以上'
  const metric = token.match(/^(\d{4})$/)
  if (metric) return `能见度 ${Number(metric[1]) >= 1000 ? `${Number(metric[1]) / 1000} 公里` : `${Number(metric[1])} 米`}`

  const statute = token.match(/^(P|M)?(?:(\d+)\s*)?(\d+\/\d+|\d+)?SM$/)
  if (!statute) return null
  const whole = statute[2] ? Number(statute[2]) : 0
  const fraction = statute[3] ? fractionToNumber(statute[3]) : 0
  const miles = whole + (fraction ?? 0)
  const qualifier = statute[1] === 'P' ? '大于 ' : statute[1] === 'M' ? '小于 ' : ''
  return `能见度 ${qualifier}${miles} 英里`
}

function translateCloud(token: string) {
  if (['SKC', 'CLR', 'NSC', 'NCD'].includes(token)) return '无显著云'
  const vertical = token.match(/^VV(\d{3}|\/\/\/)$/)
  if (vertical) return vertical[1] === '///' ? '垂直能见度不明' : `垂直能见度 ${Number(vertical[1]) * 100} 英尺`
  const match = token.match(/^(FEW|SCT|BKN|OVC)(\d{3}|\/\/\/)(CB|TCU)?$/)
  if (!match) return null
  const height = match[2] === '///' ? '云底不明' : `云底 ${Number(match[2]) * 100} 英尺`
  const cloudType = match[3] === 'CB' ? '，积雨云' : match[3] === 'TCU' ? '，浓积云' : ''
  return `${CLOUD_COVER[match[1]]}，${height}${cloudType}`
}

function translateWeather(token: string) {
  const match = token.match(/^([+-])?(VC)?(MI|PR|BC|DR|BL|SH|TS|FZ)?([A-Z]{2,6})$/)
  if (!match) return null
  const [, intensity, vicinity, descriptor, phenomenaRaw] = match
  const phenomena = phenomenaRaw.match(/.{2}/g)?.map((code) => WEATHER_CODES[code]).filter(Boolean) ?? []
  if (!phenomena.length) return null
  const descriptorLabel: Record<string, string> = {
    MI: '浅',
    PR: '部分',
    BC: '散片',
    DR: '低吹',
    BL: '高吹',
    SH: '阵性',
    TS: '雷暴伴',
    FZ: '冻',
  }
  const intensityLabel = intensity === '+' ? '强' : intensity === '-' ? '轻' : ''
  return `${vicinity ? '机场附近' : ''}${intensityLabel}${descriptor ? descriptorLabel[descriptor] ?? '' : ''}${phenomena.join('、')}`
}

function translateTemperature(token: string, anchorMs: number, timeZone: string, temperatureUnit: 'C' | 'F') {
  const match = token.match(/^(TX|TN)(M?\d{2})\/(\d{4})Z$/)
  if (!match) return null
  const temperatureC = match[2].startsWith('M') ? -Number(match[2].slice(1)) : Number(match[2])
  const temperature = temperatureUnit === 'F' ? Math.round(temperatureC * 9 / 5 + 32) : temperatureC
  const timestamp = parseDayHour(match[3], anchorMs)
  return `${match[1] === 'TX' ? '最高' : '最低'} ${temperature}°${temperatureUnit}（${formatLocalTime(timestamp, timeZone)}）`
}

function translateToken(token: string, anchorMs: number, timeZone: string, temperatureUnit: 'C' | 'F') {
  if (token === 'CAVOK') return '能见度良好，无显著云和天气'
  if (token === 'NSW') return '无显著天气'
  if (token === 'NOSIG') return '无显著变化'
  return translateWind(token)
    ?? translateVisibility(token)
    ?? translateCloud(token)
    ?? translateTemperature(token, anchorMs, timeZone, temperatureUnit)
    ?? translateWeather(token)
}

type RawGroup = {
  key: string
  label: string
  period: string | null
  fromTime: string | null
  tokens: string[]
}

function splitGroups(tokens: string[]) {
  const groups: RawGroup[] = [{ key: 'base', label: '基础', period: null, fromTime: null, tokens: [] }]
  let current = groups[0]

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    const from = token.match(/^FM(\d{6})$/)
    if (from) {
      current = { key: `fm-${index}`, label: '转为', period: null, fromTime: from[1], tokens: [] }
      groups.push(current)
      continue
    }
    if (token === 'TEMPO' || token === 'BECMG' || /^PROB(?:30|40)$/.test(token)) {
      let label = token === 'TEMPO' ? '短时' : token === 'BECMG' ? '逐渐' : `${token.slice(4)}% 概率`
      if (/^PROB/.test(token) && tokens[index + 1] === 'TEMPO') {
        label += '短时'
        index += 1
      }
      const period = /^\d{4}\/\d{4}$/.test(tokens[index + 1] ?? '') ? tokens[++index] : null
      current = { key: `${token.toLowerCase()}-${index}`, label, period, fromTime: null, tokens: [] }
      groups.push(current)
      continue
    }
    current.tokens.push(token)
  }
  return groups
}

export function translateTaf(
  rawTaf: string,
  issueTimeUtc: string | null,
  timeZone: string,
  temperatureUnit: 'C' | 'F' = 'C',
): TafTranslation {
  const normalized = rawTaf.trim().toUpperCase().replace(/\s+/g, ' ')
  const tokens = normalized.split(' ')
  let cursor = 0
  if (tokens[cursor] === 'TAF') cursor += 1

  let reportType = '常规报'
  if (['AMD', 'COR', 'CNL'].includes(tokens[cursor])) {
    reportType = tokens[cursor] === 'AMD' ? '修订报 AMD' : tokens[cursor] === 'COR' ? '更正报 COR' : '取消报 CNL'
    cursor += 1
  }
  if (/^[A-Z]{4}$/.test(tokens[cursor] ?? '')) cursor += 1

  const issueToken = /^\d{6}Z$/.test(tokens[cursor] ?? '') ? tokens[cursor++] : null
  const fallbackIssueMs = parseTimestamp(issueTimeUtc) ?? Date.now()
  const issueMs = issueToken ? parseDayHour(issueToken.slice(0, 6), fallbackIssueMs) : fallbackIssueMs
  const validToken = /^\d{4}\/\d{4}$/.test(tokens[cursor] ?? '') ? tokens[cursor++] : null
  const rawGroups = splitGroups(tokens.slice(cursor))

  return {
    reportType,
    issuedLabel: formatLocalTime(issueMs, timeZone),
    validLabel: validToken ? formatPeriod(validToken, issueMs ?? fallbackIssueMs, timeZone) : '有效期未知',
    groups: rawGroups
      .map((group) => {
        const translated = group.tokens
          .map((token) => translateToken(token, issueMs ?? fallbackIssueMs, timeZone, temperatureUnit))
          .filter((item): item is string => Boolean(item))
        const timeLabel = group.period
          ? formatPeriod(group.period, issueMs ?? fallbackIssueMs, timeZone)
          : group.fromTime
            ? `${formatLocalTime(parseDayHour(group.fromTime, issueMs ?? fallbackIssueMs), timeZone)} 起`
            : validToken
              ? formatPeriod(validToken, issueMs ?? fallbackIssueMs, timeZone)
              : '当前时段'
        return {
          key: group.key,
          label: group.label,
          timeLabel,
          summary: translated.join('；') || '该时段没有可翻译的常用字段，请查看原始 TAF',
        }
      })
      .filter((group) => group.summary),
  }
}
