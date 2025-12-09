/**
 * 格式化日期时间 (UTC 转东八区)
 */
export function formatEndDate(enddate: string | null): string {
  if (!enddate) return '未知'

  try {
    // 解析 UTC 时间并转换为东八区
    const utcDate = new Date(enddate + 'Z')
    const localDate = new Date(utcDate.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))

    // 格式化为 MM-DD HH:mm
    const month = String(localDate.getMonth() + 1).padStart(2, '0')
    const day = String(localDate.getDate()).padStart(2, '0')
    const hour = String(localDate.getHours()).padStart(2, '0')
    const minute = String(localDate.getMinutes()).padStart(2, '0')

    return `${month}-${day} ${hour}:${minute}`
  } catch {
    return enddate
  }
}

/**
 * 格式化交易量
 */
export function formatVolume(volume: number): string {
  if (volume >= 1000000) {
    const m = (volume / 1000000).toFixed(1)
    return `$${m}m`
  } else if (volume >= 1000) {
    const k = (volume / 1000).toFixed(1)
    return `$${k}k`
  } else {
    return `$${volume}`
  }
}

/**
 * 格式化数字（不显示小数）
 */
export function formatNumber(num: number): string {
  return Math.round(num).toLocaleString('en-US')
}

/**
 * 格式化日期时间
 */
export function formatDateTime(datetime: string | null): string {
  if (!datetime) return ''

  try {
    const date = new Date(datetime)
    return date.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return datetime
  }
}

/**
 * 获取关键标签
 */
export function getKeyTags(tags: string): string[] {
  if (!tags) return []

  const tagList = tags.split(';').map((t) => t.trim())
  const filtered = tagList.filter(
    (tag) => !['Sports', 'Games', 'Basketball', 'Soccer', 'Hockey', 'Baseball', 'Football'].includes(tag)
  )

  const priority: Record<string, number> = {
    NBA: 1,
    NHL: 1,
    UFC: 1,
    CFB: 1,
    'UEF Qualifiers': 2,
    'Fifa Friendly': 2,
    Esports: 2,
    'Dota 2': 2,
    cs2: 2,
  }

  return filtered.sort((a, b) => (priority[a] || 99) - (priority[b] || 99)).slice(0, 2)
}

/**
 * 计算交易量进度条宽度
 */
export function getVolumeBarWidth(volume: number, maxVolume: number): number {
  if (maxVolume === 0) return 0
  return Math.min((volume / maxVolume) * 100, 100)
}
