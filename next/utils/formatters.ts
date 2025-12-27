/**
 * UTC 时间转北京时间字符串（服务端接口层使用）
 * 输入: "2025-12-11 00:00:00" 或 "2025-12-11T00:00:00" 或 "2025-12-11T00:00:00Z" (UTC)
 * 输出: "2025-12-11 08:00:00" (北京时间)
 */
export function utcToBeijing(utcStr: string | null): string {
  if (!utcStr) return ''
  try {
    // 统一格式：去掉已有的 Z，替换空格为 T，再加 Z
    const normalized = utcStr.replace(' ', 'T').replace(/Z$/, '') + 'Z'
    const utcDate = new Date(normalized)
    if (isNaN(utcDate.getTime())) return utcStr
    const beijing = new Date(utcDate.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
    const y = beijing.getFullYear()
    const m = String(beijing.getMonth() + 1).padStart(2, '0')
    const d = String(beijing.getDate()).padStart(2, '0')
    const h = String(beijing.getHours()).padStart(2, '0')
    const min = String(beijing.getMinutes()).padStart(2, '0')
    const s = String(beijing.getSeconds()).padStart(2, '0')
    return `${y}-${m}-${d} ${h}:${min}:${s}`
  } catch {
    return utcStr
  }
}

/**
 * 格式化日期时间显示（接口已返回北京时间，直接解析格式化）
 * 输出: "MM-DD HH:mm"
 */
export function formatEndDate(enddate: string | null): string {
  if (!enddate) return '未知'
  try {
    const t = new Date(enddate.replace(' ', 'T'))
    if (isNaN(t.getTime())) return enddate
    const month = String(t.getMonth() + 1).padStart(2, '0')
    const day = String(t.getDate()).padStart(2, '0')
    const hour = String(t.getHours()).padStart(2, '0')
    const minute = String(t.getMinutes()).padStart(2, '0')
    return `${month}-${day} ${hour}:${minute}`
  } catch {
    return enddate || ''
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
 * 格式化金额为 K/M 缩写形式
 * 小于 10K：显示完整数字
 * 10K-999K：显示为 12.3K
 * 1M-999M：显示为 1.2M
 * 1B+：显示为 1.2B
 */
export function formatAmountCompact(amount: number): string {
  const absAmount = Math.abs(amount)
  if (absAmount >= 1000000000) {
    return `${(amount / 1000000000).toFixed(1)}B`
  } else if (absAmount >= 1000000) {
    return `${(amount / 1000000).toFixed(1)}M`
  } else if (absAmount >= 10000) {
    return `${(amount / 1000).toFixed(1)}K`
  } else {
    return `${Math.round(amount)}`
  }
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
