/**
 * Bark 推送服务
 * 用于发送 AI 分析推荐信号
 */

const BARK_SERVER = process.env.BARK_SERVER || 'https://api.day.app'
const BARK_KEY = process.env.BARK_KEY || ''

interface BarkMessage {
  title: string
  body: string
  group?: string
  sound?: string
  icon?: string
  url?: string
}

/**
 * 发送 Bark 推送
 */
export async function sendBarkNotification(message: BarkMessage): Promise<boolean> {
  try {
    const { title, body, group, sound, url } = message
    // URL 编码
    const encodedTitle = encodeURIComponent(title)
    const encodedBody = encodeURIComponent(body)
    // 构建 URL
    if (!BARK_KEY) {
      console.warn('[Bark] 未配置 BARK_KEY，跳过推送')
      return false
    }
    let barkUrl = `${BARK_SERVER}/${BARK_KEY}/${encodedTitle}/${encodedBody}`
    // 添加可选参数
    const params: string[] = []
    if (group) params.push(`group=${encodeURIComponent(group)}`)
    if (sound) params.push(`sound=${encodeURIComponent(sound)}`)
    if (url) params.push(`url=${encodeURIComponent(url)}`)
    if (params.length > 0) {
      barkUrl += '?' + params.join('&')
    }
    console.log(`[Bark] 发送推送: ${title}`)
    const res = await fetch(barkUrl)
    if (res.ok) {
      console.log(`[Bark] 推送成功`)
      return true
    } else {
      console.error(`[Bark] 推送失败: HTTP ${res.status}`)
      return false
    }
  } catch (error: any) {
    console.error(`[Bark] 推送异常: ${error?.message}`)
    return false
  }
}

/**
 * 发送 AI 分析推荐信号
 */
export async function sendAIRecommendation(params: {
  eventId: string
  title: string
  direction: string
  confidence: number
  marketType?: string
  summary?: string
}): Promise<boolean> {
  const { eventId, title, direction, confidence, marketType, summary } = params
  // 构建推送内容
  const pushTitle = `🎯 AI推荐: ${direction}`
  const lines = [
    `📌 ${title.substring(0, 40)}`,
    `📊 方向: ${direction}`,
    `💪 置信度: ${confidence}%`,
  ]
  if (marketType) lines.push(`🏷️ 类型: ${marketType}`)
  if (summary) lines.push(`📝 ${summary.substring(0, 60)}`)
  const pushBody = lines.join('\n')
  return sendBarkNotification({
    title: pushTitle,
    body: pushBody,
    group: 'AI推荐',
    sound: 'minuet'
  })
}
