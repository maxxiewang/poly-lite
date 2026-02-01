/**
 * 解析持仓方向
 * 参考 Frontend EventDetailView.vue 的 getDirection 逻辑
 * 返回原始球队名，用于颜色判断
 */

export function getDirection(question: string, eventTitle: string): string {
  if (!question) return 'N/A'

  const lowerQ = question.toLowerCase()

  // 平局检测（包含 YES/NO）- 优先处理
  if (lowerQ.includes('draw') || lowerQ.includes('平局') || lowerQ.includes('tie')) {
    if (lowerQ.includes('- yes') || lowerQ.endsWith('yes')) {
      return 'Draw - Yes'
    } else if (lowerQ.includes('- no') || lowerQ.endsWith('no')) {
      return 'Draw - No'
    }
    return 'Draw'
  }

  // Over/Under 检测（保留完整信息，如 "Over 2.5"）
  const overUnderMatch = lowerQ.match(/\b(over|under)\s*([\d.]+)?/i)
  if (overUnderMatch) {
    const keyword = overUnderMatch[1].charAt(0).toUpperCase() + overUnderMatch[1].slice(1).toLowerCase()
    const value = overUnderMatch[2] || ''
    return value ? `${keyword} ${value}` : keyword
  }

  // 智能识别球队对战（根据比赛标题的 vs 或 vs.）
  if (eventTitle.toLowerCase().includes(' vs')) {
    const extracted = extractTeamsFromTitle(eventTitle)
    if (extracted.length >= 2) {
      const team1 = extracted[0]
      const team2 = extracted[1]
      const suffix = extracted[2] || '' // 如 "Game 2 Winner"

      // 处理电竞/网球格式："Match Winner - TeamName"
      if (lowerQ.includes('match winner')) {
        const matchWinnerTeam = question.replace(/match winner\s*-\s*/i, '').trim()
        if (matchWinnerTeam.toLowerCase() === team1.toLowerCase()) return suffix ? `${team1} - ${suffix}` : team1
        if (matchWinnerTeam.toLowerCase() === team2.toLowerCase()) return suffix ? `${team2} - ${suffix}` : team2
        // 模糊匹配：question 是选手姓氏（如 "Sinner" 匹配 "Jannik Sinner"）
        if (fuzzyMatchTeam(matchWinnerTeam, team1)) return suffix ? `${team1} - ${suffix}` : team1
        if (fuzzyMatchTeam(matchWinnerTeam, team2)) return suffix ? `${team2} - ${suffix}` : team2
      }

      // 处理 "Team A vs. Team B - Team X" 或 "Team A vs. Team B - Team X - Yes/No" 格式
      if (question.includes(' - ')) {
        const parts = question.split(' - ')
        const selectedPart = parts[parts.length - 1].trim()

        // 处理 "Team A vs. Team B - Team X - Yes/No" 格式
        if ((selectedPart.toLowerCase() === 'yes' || selectedPart.toLowerCase() === 'no') && parts.length >= 3) {
          const teamPart = parts[parts.length - 2].trim()
          if (teamPart.toLowerCase() === team1.toLowerCase()) return suffix ? `${team1} - ${suffix} - ${selectedPart}` : `${team1} - ${selectedPart}`
          if (teamPart.toLowerCase() === team2.toLowerCase()) return suffix ? `${team2} - ${suffix} - ${selectedPart}` : `${team2} - ${selectedPart}`
        }

        // 处理 "Team A vs. Team B - Team X" 格式
        if (selectedPart.toLowerCase() === team1.toLowerCase()) return suffix ? `${team1} - ${suffix}` : team1
        if (selectedPart.toLowerCase() === team2.toLowerCase()) return suffix ? `${team2} - ${suffix}` : team2

        // 处理 "Team A vs. Team B - Yes/No" 格式（没有球队名）
        if (selectedPart.toLowerCase() === 'yes' || selectedPart.toLowerCase() === 'no') {
          if (parts[0].includes(team1)) return suffix ? `${team1} - ${suffix} - ${selectedPart}` : `${team1} - ${selectedPart}`
          if (parts[0].includes(team2)) return suffix ? `${team2} - ${suffix} - ${selectedPart}` : `${team2} - ${selectedPart}`
          return selectedPart.toUpperCase()
        }

        return selectedPart
      }

      // 直接匹配球队名
      if (question.trim().toLowerCase() === team1.toLowerCase()) return suffix ? `${team1} - ${suffix}` : team1
      if (question.trim().toLowerCase() === team2.toLowerCase()) return suffix ? `${team2} - ${suffix}` : team2
      // 模糊匹配：question 是选手姓氏（如 "Sinner" 匹配 "Jannik Sinner"）
      if (fuzzyMatchTeam(question.trim(), team1)) return suffix ? `${team1} - ${suffix}` : team1
      if (fuzzyMatchTeam(question.trim(), team2)) return suffix ? `${team2} - ${suffix}` : team2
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
    const extracted = extractTeamsFromTitle(eventTitle)
    if (extracted.length >= 2) {
      const team1 = extracted[0]
      const team2 = extracted[1]
      const suffix = extracted[2] || ''

      if (question.includes(' - ')) {
        const parts = question.split(' - ')
        const selectedTeam = parts[parts.length - 1].trim()
        if (selectedTeam.toLowerCase() === team1.toLowerCase()) return suffix ? `${team1} - ${suffix}` : team1
        if (selectedTeam.toLowerCase() === team2.toLowerCase()) return suffix ? `${team2} - ${suffix}` : team2
      }

      if (question.endsWith(team2)) return suffix ? `${team2} - ${suffix}` : team2
      if (question.endsWith(team1)) return suffix ? `${team1} - ${suffix}` : team1

      if (question.includes(team2)) return suffix ? `${team2} - ${suffix}` : team2
      if (question.includes(team1)) return suffix ? `${team1} - ${suffix}` : team1
    }
  }

  return 'N/A'
}

/**
 * 模糊匹配：判断 question 是否是 teamName 的一部分（如姓氏匹配全名）
 */
function fuzzyMatchTeam(question: string, teamName: string): boolean {
  const lowerQ = question.toLowerCase()
  const lowerTeam = teamName.toLowerCase()
  // 精确匹配
  if (lowerQ === lowerTeam) return true
  // question 是 teamName 的后缀（姓氏匹配，如 "sinner" 在 "jannik sinner" 末尾）
  if (lowerTeam.endsWith(' ' + lowerQ)) return true
  // question 包含在 teamName 中（作为独立单词）
  const teamWords = lowerTeam.split(/\s+/)
  if (teamWords.includes(lowerQ)) return true
  return false
}

/**
 * 从比赛标题中提取球队名称和后缀
 * 支持传统体育和电竞格式
 * 返回 [team1, team2, suffix?]
 */
function extractTeamsFromTitle(eventTitle: string): string[] {
  const teams = eventTitle.split(/\s+vs\.?\s+/i)
  if (teams.length !== 2) return teams

  let team1 = teams[0].trim()
  let team2 = teams[1].trim()
  let suffix = ''

  // 移除赛事前缀（如 "LoL: "、"Mubadala Abu Dhabi Open: "）
  // 匹配 "任意字符: " 格式的前缀
  team1 = team1.replace(/^.+?:\s*/, '')
  team2 = team2.replace(/^.+?:\s*/, '')

  // 移除后缀（如 "(BO5)"）
  team1 = team1.replace(/\s*\([^)]*\)\s*$/, '')
  team2 = team2.replace(/\s*\([^)]*\)\s*$/, '')

  // 处理电竞格式后缀（如 "DRX - Game 2 Winner"）
  // 检测 team2 中是否有 " - " 分隔的后缀
  const dashMatch = team2.match(/^(.+?)\s+-\s+(.+)$/)
  if (dashMatch) {
    team2 = dashMatch[1].trim()
    suffix = dashMatch[2].trim()
  }

  return suffix ? [team1, team2, suffix] : [team1, team2]
}

/**
 * 缩写球队名
 * 将长球队名缩写为更短的版本，确保在一行显示
 */
function abbreviateTeamName(teamName: string): string {
  if (!teamName) return teamName

  const maxLength = 15

  if (teamName.length <= maxLength) return teamName

  // 如果包含 "FC"，保留 FC
  if (teamName.includes(' FC')) {
    const withoutFC = teamName.replace(' FC', '')
    if (withoutFC.length <= maxLength - 3) {
      return `${withoutFC.substring(0, maxLength - 3)} FC`
    }
  }

  // 尝试取每个单词的首字母（最多3个单词）
  const words = teamName.split(/\s+/)
  if (words.length >= 3) {
    const abbreviation = words.slice(0, 3).map(word => word.charAt(0).toUpperCase()).join('')
    if (abbreviation.length <= maxLength) return abbreviation
  }

  // 否则截断到最大长度
  return teamName.substring(0, maxLength)
}

/**
 * 获取持仓方向的显示文本（缩写版本）
 * 用于UI显示，返回缩写后的球队名
 */
export function getDirectionDisplay(question: string, eventTitle: string): string {
  const direction = getDirection(question, eventTitle)

  // 平局不需要缩写
  if (direction === 'Draw' || direction === 'Draw - Yes' || direction === 'Draw - No') {
    return direction
  }

  // YES/NO 不需要缩写
  if (direction === 'YES' || direction === 'NO' || direction === 'N/A') {
    return direction
  }

  // 球队对战：缩写球队名
  if (direction.includes(' - ')) {
    const parts = direction.split(' - ')
    const teamName = parts[0].trim()
    const yesNo = parts[1].trim()
    return `${abbreviateTeamName(teamName)} - ${yesNo}`
  }

  // 纯球队名
  return abbreviateTeamName(direction)
}

/**
 * 获取方向的颜色类型
 * 针对球队对战，区分上盘/下盘 + YES/NO 的四种情况
 */
export function getDirectionType(question: string, eventTitle: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'purple' | 'purple-light' {
  const direction = getDirection(question, eventTitle)

  if (direction === 'YES') return 'success'
  if (direction === 'NO') return 'danger'
  if (direction === 'N/A') return 'info'
  if (direction === 'Draw' || direction === 'Draw - Yes' || direction === 'Draw - No') return 'neutral'
  if (direction.startsWith('Over')) return 'purple'
  if (direction.startsWith('Under')) return 'purple-light'

  // 球队对战：使用精确匹配判断颜色
  if (eventTitle.toLowerCase().includes(' vs')) {
    const extracted = extractTeamsFromTitle(eventTitle)
    if (extracted.length >= 2) {
      const team1 = extracted[0]
      const team2 = extracted[1]
      const lowerDirection = direction.toLowerCase()

      const teamMatch = determineTeamMatch(direction, team1, team2)

      if (teamMatch === 'team1') {
        if (lowerDirection.includes('yes')) return 'success'
        if (lowerDirection.includes('no')) return 'danger'
        return 'success'
      }

      if (teamMatch === 'team2') {
        if (lowerDirection.includes('yes')) return 'warning'
        if (lowerDirection.includes('no')) return 'info'
        return 'warning'
      }
    }
  }

  return 'info'
}

/**
 * 精确判断方向属于哪个球队
 * 返回 'team1'、'team2' 或 null
 */
function determineTeamMatch(direction: string, team1: string, team2: string): 'team1' | 'team2' | null {
  const lowerDirection = direction.toLowerCase()
  const lowerTeam1 = team1.toLowerCase()
  const lowerTeam2 = team2.toLowerCase()
  // 完全匹配
  if (lowerDirection === lowerTeam1) return 'team1'
  if (lowerDirection === lowerTeam2) return 'team2'
  // 处理 "TeamName - Yes/No" 格式
  if (lowerDirection.includes(' - ')) {
    const parts = lowerDirection.split(' - ')
    const teamPart = parts[0].trim()
    if (teamPart === lowerTeam1) return 'team1'
    if (teamPart === lowerTeam2) return 'team2'
    // 模糊匹配
    if (fuzzyMatchTeam(teamPart, team1)) return 'team1'
    if (fuzzyMatchTeam(teamPart, team2)) return 'team2'
  }
  // 精确包含匹配（避免部分匹配）
  if (lowerDirection === lowerTeam1 + ' - yes' || lowerDirection === lowerTeam1 + ' - no') return 'team1'
  if (lowerDirection === lowerTeam2 + ' - yes' || lowerDirection === lowerTeam2 + ' - no') return 'team2'
  // 模糊匹配
  if (fuzzyMatchTeam(direction, team1)) return 'team1'
  if (fuzzyMatchTeam(direction, team2)) return 'team2'
  return null
}

/**
 * 获取 Tailwind CSS 样式类
 */
export function getDirectionBadgeClass(type: 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'purple' | 'purple-light'): string {
  const baseClass = 'inline-flex items-center justify-center px-3 py-1 rounded-full text-xs font-bold'

  switch (type) {
    case 'success':
      return `${baseClass} bg-green-600 text-white`  // 主队 YES - 深绿
    case 'warning':
      return `${baseClass} bg-red-600 text-white`  // 客队 YES - 深红
    case 'danger':
      return `${baseClass} bg-red-100 text-red-700 border border-red-300`  // 主队 NO - 浅红
    case 'neutral':
      return `${baseClass} bg-gray-100 text-gray-700 border border-gray-300`  // 平局 - 中性灰
    case 'purple':
      return `${baseClass} bg-purple-600 text-white`  // Over - 深紫
    case 'purple-light':
      return `${baseClass} bg-purple-100 text-purple-700 border border-purple-300`  // Under - 浅紫
    case 'info':
    default:
      return `${baseClass} bg-green-100 text-green-700 border border-green-300`  // 客队 NO - 浅绿
  }
}
