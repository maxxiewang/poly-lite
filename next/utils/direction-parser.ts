/**
 * 解析持仓方向
 * 参考 Frontend EventDetailView.vue 的 getDirection 逻辑
 */

export function getDirection(question: string, eventTitle: string): string {
  if (!question) return 'N/A'

  const lowerQ = question.toLowerCase()

  // 智能识别球队对战（根据比赛标题的 vs 或 vs.）
  if (eventTitle.toLowerCase().includes(' vs')) {
    // 处理 "Team A vs. Team B - Team X" 或 "Team A vs. Team B - No" 格式
    if (question.includes(' - ')) {
      const parts = question.split(' - ')
      const selectedPart = parts[parts.length - 1].trim()
      // 提取球队名
      const teams = eventTitle.split(/\s+vs\.?\s+/i)
      if (teams.length === 2) {
        const team1 = teams[0].trim()
        const team2 = teams[1].trim()
        // 如果选中的是球队名，直接返回球队名
        if (selectedPart.toLowerCase() === team1.toLowerCase()) return team1
        if (selectedPart.toLowerCase() === team2.toLowerCase()) return team2
        // 如果是 Yes/No，返回 "球队名 - Yes/No" 格式
        if (selectedPart.toLowerCase() === 'yes' || selectedPart.toLowerCase() === 'no') {
          // 找到 question 中的球队名
          if (parts[0].includes(team1)) return `${team1} - ${selectedPart}`
          if (parts[0].includes(team2)) return `${team2} - ${selectedPart}`
          return selectedPart.toUpperCase()
        }
      }
      return selectedPart
    }
  }

  // 非球队对战的 YES/NO 类型
  if (lowerQ.includes('- yes') || lowerQ.endsWith('yes')) {
    return 'YES'
  } else if (lowerQ.includes('- no') || lowerQ.endsWith('no')) {
    return 'NO'
  }

  // 球队对战的其他情况
  if (eventTitle.toLowerCase().includes(' vs')) {
    // 提取球队名称（支持 "vs" 和 "vs."）
    const teams = eventTitle.split(/\s+vs\.?\s+/i)
    if (teams.length === 2) {
      const team1 = teams[0].trim()
      const team2 = teams[1].trim()

      // 直接判断question是否等于某个球队（忽略大小写）
      if (question.trim().toLowerCase() === team1.toLowerCase()) {
        return team1
      } else if (question.trim().toLowerCase() === team2.toLowerCase()) {
        return team2
      }

      // 处理 "Team A vs. Team B - Team X" 格式
      // 提取 " - " 后面的球队名称
      if (question.includes(' - ')) {
        const parts = question.split(' - ')
        const selectedTeam = parts[parts.length - 1].trim()

        // 检查选中的是哪个球队
        if (selectedTeam.toLowerCase() === team1.toLowerCase()) {
          return team1
        } else if (selectedTeam.toLowerCase() === team2.toLowerCase()) {
          return team2
        }
      }

      // 如果question以球队名结尾（优先检查team2，因为它通常在后面）
      if (question.endsWith(team2)) {
        return team2
      } else if (question.endsWith(team1)) {
        return team1
      }

      // 最后才检查包含关系（优先检查team2）
      if (question.includes(team2)) {
        return team2
      } else if (question.includes(team1)) {
        return team1
      }
    }
  }

  return 'N/A'
}

/**
 * 获取方向的颜色类型
 */
export function getDirectionType(question: string, eventTitle: string): 'success' | 'warning' | 'danger' | 'info' {
  const direction = getDirection(question, eventTitle)

  if (direction === 'YES') return 'success'
  if (direction === 'NO') return 'danger'
  if (direction === 'N/A') return 'info'

  // 球队对战：根据标题中的顺序区分颜色
  if (eventTitle.toLowerCase().includes(' vs')) {
    const teams = eventTitle.split(/\s+vs\.?\s+/i)
    if (teams.length === 2) {
      const team1 = teams[0].trim()
      const team2 = teams[1].trim()

      // 第一个球队用success（绿色），第二个球队用warning（橙色）
      if (direction === team1) return 'success'
      if (direction === team2) return 'warning'
    }
  }

  return 'info'
}

/**
 * 获取 Tailwind CSS 样式类
 */
export function getDirectionBadgeClass(type: 'success' | 'warning' | 'danger' | 'info'): string {
  const baseClass = 'inline-flex items-center justify-center px-3 py-1 rounded-full text-xs font-bold'

  switch (type) {
    case 'success':
      return `${baseClass} bg-green-600 text-white`  // YES / Team1
    case 'warning':
      return `${baseClass} bg-yellow-600 text-white`  // Team2
    case 'danger':
      return `${baseClass} bg-red-600 text-white`  // NO
    case 'info':
    default:
      return `${baseClass} bg-blue-600 text-white`  // N/A
  }
}
