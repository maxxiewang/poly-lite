/**
 * Tennis Time Corrector Service
 * 使用 ESPN API 校正 Polymarket 网球比赛的时间
 * 流程: 解析选手名 → 调用 ESPN API → 匹配比赛 → 返回校正时间
 */

// ESPN 比赛数据结构
interface ESPNMatch {
  id: string
  player1: string
  player2: string
  date: string           // UTC ISO 格式
  status: string
  event: string
  venue?: string
  court?: string
}

// Polymarket 比赛数据
interface PolymarketMatch {
  eventId: string
  title: string
  polymarketTime: string | null  // Polymarket 返回的时间
  correctedTime?: string         // ESPN 校正后的时间
  players?: string[]             // 解析出的选手名
  matched?: boolean              // 是否匹配成功
}

// 校正结果
export interface CorrectionResult {
  eventId: string
  title: string
  polymarketTime: string | null
  espnTime: string | null
  timeDiffMinutes: number | null
  matched: boolean
  espnMatch?: ESPNMatch
}

/**
 * 从比赛标题中提取选手名
 * 支持格式:
 * - "Australian Open Women's: Xinyu Wang vs Jelena Ostapenko"
 * - "ATP: Player A vs Player B"
 */
function extractPlayers(title: string): string[] {
  // 移除赛事前缀 (Australian Open Women's: 等)
  const vsMatch = title.match(/:\s*(.+?)\s+vs\s+(.+?)$/i)
  if (vsMatch) {
    return [vsMatch[1].trim(), vsMatch[2].trim()]
  }

  // 直接匹配 vs
  const directMatch = title.match(/(.+?)\s+vs\s+(.+)/i)
  if (directMatch) {
    return [directMatch[1].trim(), directMatch[2].trim()]
  }

  return []
}

/**
 * 从选手全名中提取姓氏（用于模糊匹配）
 * "Xinyu Wang" -> "Wang"
 * "Jelena Ostapenko" -> "Ostapenko"
 */
function extractLastName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/)
  return parts[parts.length - 1]
}

/**
 * 检查两个选手名是否匹配（模糊匹配）
 */
function playersMatch(poly: string[], espn: string[]): boolean {
  if (poly.length !== 2 || espn.length !== 2) return false

  const polyLastNames = poly.map(p => extractLastName(p).toLowerCase())
  const espnLastNames = espn.map(p => extractLastName(p).toLowerCase())

  // 两个姓氏都能匹配上（顺序可以不同）
  const match1 = polyLastNames.every(name =>
    espnLastNames.some(eName => eName.includes(name) || name.includes(eName))
  )
  const match2 = espnLastNames.every(name =>
    polyLastNames.some(pName => pName.includes(name) || name.includes(pName))
  )

  return match1 && match2
}

/**
 * 从 ESPN API 获取网球比赛
 */
async function fetchESPNMatches(tour: 'atp' | 'wta', date: string): Promise<ESPNMatch[]> {
  const url = `https://site.api.espn.com/apis/site/v2/sports/tennis/${tour}/scoreboard?dates=${date}`

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      'Accept': 'application/json',
    },
  })

  if (!response.ok) {
    console.error(`[ESPN] HTTP ${response.status}`)
    return []
  }

  const data = await response.json()
  const matches: ESPNMatch[] = []
  const events = data.events || []

  for (const event of events) {
    const eventName = event.name || event.shortName || 'Unknown'
    const groupings = event.groupings || []

    for (const grouping of groupings) {
      const competitions = grouping.competitions || []

      for (const comp of competitions) {
        const competitors = comp.competitors || []
        const player1 = competitors[0]?.athlete?.displayName || competitors[0]?.team?.displayName || ''
        const player2 = competitors[1]?.athlete?.displayName || competitors[1]?.team?.displayName || ''

        if (player1 && player2) {
          matches.push({
            id: comp.id,
            player1,
            player2,
            date: comp.date || comp.startDate || '',
            status: comp.status?.type?.description || 'Unknown',
            event: eventName,
            venue: comp.venue?.fullName,
            court: comp.venue?.court,
          })
        }
      }
    }
  }

  return matches
}

/**
 * 判断比赛是 ATP 还是 WTA
 */
function detectTour(title: string): 'atp' | 'wta' {
  const lowerTitle = title.toLowerCase()
  if (lowerTitle.includes("women's") || lowerTitle.includes('wta')) {
    return 'wta'
  }
  return 'atp'
}

/**
 * 将日期转换为 ESPN 格式 (YYYYMMDD)
 */
function toESPNDate(isoDate: string): string {
  // 输入: "2026-01-22T00:00:00Z" 或 "2026-01-22"
  const date = new Date(isoDate)
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}${month}${day}`
}

/**
 * 计算时间差（分钟）
 */
function calcTimeDiff(time1: string | null, time2: string | null): number | null {
  if (!time1 || !time2) return null
  const d1 = new Date(time1)
  const d2 = new Date(time2)
  if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return null
  return Math.round((d2.getTime() - d1.getTime()) / 60000)
}

/**
 * 校正单场比赛的时间
 */
export async function correctMatchTime(
  eventId: string,
  title: string,
  polymarketTime: string | null,
  eventDate: string
): Promise<CorrectionResult> {
  const result: CorrectionResult = {
    eventId,
    title,
    polymarketTime,
    espnTime: null,
    timeDiffMinutes: null,
    matched: false,
  }

  // 1. 解析选手名
  const players = extractPlayers(title)
  if (players.length !== 2) {
    console.log(`[Corrector] 无法解析选手名: ${title}`)
    return result
  }

  // 2. 判断 ATP/WTA
  const tour = detectTour(title)

  // 3. 获取 ESPN 比赛列表（当天和前后一天）
  const dateStr = toESPNDate(eventDate)
  const espnMatches = await fetchESPNMatches(tour, dateStr)

  // 4. 匹配选手
  for (const espnMatch of espnMatches) {
    const espnPlayers = [espnMatch.player1, espnMatch.player2]
    if (playersMatch(players, espnPlayers)) {
      result.matched = true
      result.espnTime = espnMatch.date
      result.espnMatch = espnMatch
      result.timeDiffMinutes = calcTimeDiff(polymarketTime, espnMatch.date)
      break
    }
  }

  return result
}

/**
 * 批量校正比赛时间（每次直接调用 ESPN API）
 */
export async function batchCorrectMatchTimes(
  matches: Array<{
    eventId: string
    title: string
    polymarketTime: string | null
    eventDate: string
  }>
): Promise<CorrectionResult[]> {
  const results: CorrectionResult[] = []
  // 按日期和 tour 分组，减少 API 调用（内存缓存，同批次复用）
  const dateCache = new Map<string, ESPNMatch[]>()

  for (const match of matches) {
    const tour = detectTour(match.title)
    const dateStr = toESPNDate(match.eventDate)
    const cacheKey = `${tour}-${dateStr}`

    if (!dateCache.has(cacheKey)) {
      console.log(`[ESPN] 获取 ${tour.toUpperCase()} ${dateStr}...`)
      const espnMatches = await fetchESPNMatches(tour, dateStr)
      dateCache.set(cacheKey, espnMatches)
      console.log(`[ESPN] 获取到 ${espnMatches.length} 场比赛`)
    }

    const espnMatches = dateCache.get(cacheKey) || []
    const players = extractPlayers(match.title)

    const result: CorrectionResult = {
      eventId: match.eventId,
      title: match.title,
      polymarketTime: match.polymarketTime,
      espnTime: null,
      timeDiffMinutes: null,
      matched: false,
    }

    if (players.length === 2) {
      for (const espnMatch of espnMatches) {
        const espnPlayers = [espnMatch.player1, espnMatch.player2]
        if (playersMatch(players, espnPlayers)) {
          result.matched = true
          result.espnTime = espnMatch.date
          result.espnMatch = espnMatch
          result.timeDiffMinutes = calcTimeDiff(match.polymarketTime, espnMatch.date)
          break
        }
      }
    }
    results.push(result)
  }
  return results
}

// 导出工具函数
export { extractPlayers, extractLastName, playersMatch, fetchESPNMatches, detectTour, toESPNDate }
