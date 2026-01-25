const fs = require('fs')

const POSITIONS_PAGE_SIZE = 500
const MAX_POSITIONS_LIMIT = 10000

const USER_ADDRESS = '0x5B6e9bce6D8a533017E7f16987C9854C5dA955B9'

async function fetchAllPositions(userAddress) {
  if (!userAddress.startsWith('0x') || userAddress.length !== 42) {
    console.log('❌ 无效的用户地址格式')
    return null
  }

  const limit = POSITIONS_PAGE_SIZE
  const url = 'https://data-api.polymarket.com/positions'
  const allPositions = []
  let offset = 0

  console.log('='.repeat(80))
  console.log('📡 获取用户活跃仓位信息')
  console.log(`🔗 API端点: ${url}`)
  console.log(`👤 用户地址: ${userAddress}`)
  console.log(`📊 分页策略: 每页${limit}条，自动分页获取`)
  console.log('='.repeat(80))

  while (true) {
    const params = {
      user: userAddress,
      limit: limit,
      offset: offset,
    }

    try {
      const queryString = new URLSearchParams(params).toString()
      const fullUrl = `${url}?${queryString}`
      const response = await fetch(fullUrl, { signal: AbortSignal.timeout(30000) })
      const data = await response.json()

      let positions = []
      if (Array.isArray(data)) {
        positions = data
      } else if (typeof data === 'object' && data !== null) {
        positions = data.positions || []
      }

      if (!positions || positions.length === 0) {
        console.log('📭 没有更多数据，停止获取')
        break
      }

      allPositions.push(...positions)
      const currentPage = Math.floor(offset / limit) + 1
      console.log(`📥 第${currentPage}页: 获取${positions.length}个仓位`)

      if (positions.length === 0 || positions.length < limit) {
        console.log(`✅ 数据获取完成，共获取 ${allPositions.length} 个活跃仓位`)
        break
      }

      offset += limit

      if (allPositions.length >= MAX_POSITIONS_LIMIT) {
        console.log(`⚠️  已达到安全限制（${MAX_POSITIONS_LIMIT}个仓位），停止获取更多数据`)
        break
      }
    } catch (error) {
      console.log('❌ 请求失败:', error.message)
      return null
    }
  }

  return allPositions
}

function filterNbaPositions(positionsData) {
  const nbaPositions = []

  for (const position of positionsData) {
    const slug = position.slug || ''
    if (slug.startsWith('nhl-') && slug.split('-').length >= 5) {
      nbaPositions.push(position)
    }
  }

  return nbaPositions
}

function filterEndedNbaPositions(positions) {
  const endedPositions = []
  for (const position of positions) {
    const slug = position.slug || ''
    const currentValue = position.currentValue || 0
    if (slug.startsWith('nhl-') && slug.split('-').length >= 5 && currentValue === 0) {
      endedPositions.push(position)
    }
  }

  return endedPositions
}

function analyzePositions(positions) {
  if (!positions || positions.length === 0) {
    return {
      total_positions: 0,
      total_pnl: 0,
      total_investment: 0,
      total_current_value: 0,
      winning_positions: 0,
      losing_positions: 0,
      neutral_positions: 0,
    }
  }

  const totalPositions = positions.length
  let totalPnl = 0
  let totalInvestment = 0
  let totalCurrentValue = 0
  let winningPositions = 0
  let losingPositions = 0
  let neutralPositions = 0

  for (const position of positions) {
    const pnl = position.cashPnl || 0
    const investment = position.initialValue || 0
    const currentValue = position.currentValue || 0

    totalPnl += pnl
    totalInvestment += investment
    totalCurrentValue += currentValue

    if (pnl > 0) {
      winningPositions++
    } else if (pnl < 0) {
      losingPositions++
    } else {
      neutralPositions++
    }
  }

  const winRate = totalPositions > 0 ? (winningPositions / totalPositions) * 100 : 0

  return {
    total_positions: totalPositions,
    total_pnl: totalPnl,
    total_investment: totalInvestment,
    total_current_value: totalCurrentValue,
    winning_positions: winningPositions,
    losing_positions: losingPositions,
    neutral_positions: neutralPositions,
    win_rate: winRate,
  }
}

function savePositionsToTxt(positions, userAddress, analysis, filename) {
  try {
    let content = ''
    const now = new Date()
    const formattedTime = now.toISOString().replace('T', ' ').split('.')[0]

    content += '🏀 用户活跃仓位统计报告\n'
    content += '='.repeat(80) + '\n\n'
    content += `👤 用户地址: ${userAddress}\n`
    content += `📅 生成时间: ${formattedTime}\n\n`

    content += '📈 仓位统计:\n'
    content += '-'.repeat(50) + '\n'
    content += `总仓位数: ${analysis.total_positions}\n`
    content += `盈利仓位: ${analysis.winning_positions}\n`
    content += `亏损仓位: ${analysis.losing_positions}\n`
    content += `持平仓位: ${analysis.neutral_positions}\n`
    content += `胜率: ${analysis.win_rate.toFixed(1)}%\n`
    content += `总盈亏: ${analysis.total_pnl.toFixed(2)} USDC\n`
    content += `总投资额: ${analysis.total_investment.toFixed(2)} USDC\n`
    content += `当前价值: ${analysis.total_current_value.toFixed(2)} USDC\n\n`

    if (positions && positions.length > 0) {
      content += '📋 仓位详情:\n'
      content += '-'.repeat(140) + '\n'
      content += `${'序号'.padEnd(4)} ${'比赛'.padEnd(30)} ${'结果'.padEnd(12)} ${'盈亏(USDC)'.padEnd(
        12
      )} ${'投资额'.padEnd(12)} ${'当前价值'.padEnd(12)} ${'代币数'.padEnd(10)} ${'结束日期'.padEnd(12)}\n`
      content += '-'.repeat(140) + '\n'

      for (let i = 0; i < positions.length; i++) {
        const position = positions[i]
        const title = (position.title || 'Unknown').substring(0, 30)
        const outcome = position.outcome || 'Unknown'
        const pnl = position.cashPnl || 0
        const investment = position.initialValue || 0
        const currentValue = position.currentValue || 0
        const size = position.size || 0
        const endDate = position.endDate || 'N/A'

        const formattedEndDate = endDate !== 'N/A' ? endDate : 'N/A'
        const pnlIndicator = pnl > 0 ? '🟢' : pnl < 0 ? '🔴' : '⚪'
        content += `${String(i + 1).padEnd(4)} ${title.padEnd(30)} ${outcome.padEnd(12)} ${pnlIndicator} ${String(
          pnl.toFixed(2)
        ).padStart(8)} ${String(investment.toFixed(2)).padStart(10)} ${String(
          currentValue.toFixed(2)
        ).padStart(10)} ${String(Math.floor(size)).padStart(8)} ${String(formattedEndDate).padEnd(12)}\n`
      }
    } else {
      content += '❌ 无仓位数据\n'
    }

    content += '\n' + '='.repeat(80) + '\n'
    content += '📝 数据来源: Polymarket Data API - /positions\n'

    fs.writeFileSync(filename, content, 'utf8')
    console.log(`📄 仓位数据已保存到 ${filename}`)
  } catch (error) {
    console.log(`❌ 保存文件失败: ${error.message}`)
  }
}

async function main() {
  console.log('🚀 开始获取用户活跃仓位信息')
  console.log(`🎯 目标用户: ${USER_ADDRESS}`)

  console.log('\n' + '='.repeat(80))
  console.log('📊 获取活跃仓位数据')
  console.log('='.repeat(80))
  const positions = await fetchAllPositions(USER_ADDRESS)

  if (!positions) {
    console.log('❌ 获取仓位数据失败')
    return
  }

  console.log('\n' + '='.repeat(80))
  console.log('🏀 过滤NHL仓位')
  console.log('='.repeat(80))

  const nbaPositions = filterNbaPositions(positions)
  console.log(`✅ 过滤完成，共找到 ${nbaPositions.length} 个NHL仓位`)

  console.log('\n' + '='.repeat(80))
  console.log('🏀 过滤已结束的NHL仓位')
  console.log('='.repeat(80))

  const endedNbaPositions = filterEndedNbaPositions(positions)
  console.log(`✅ 过滤完成，共找到 ${endedNbaPositions.length} 个已结束的NHL仓位`)

  if (nbaPositions && nbaPositions.length > 0) {
    const analysis = analyzePositions(nbaPositions)

    console.log('\n' + '='.repeat(80))
    console.log('📈 NHL仓位统计')
    console.log('='.repeat(80))
    console.log(`👤 用户地址: ${USER_ADDRESS}`)
    console.log(`📊 总仓位数: ${analysis.total_positions}`)
    console.log(`💰 盈利仓位: ${analysis.winning_positions}`)
    console.log(`📉 亏损仓位: ${analysis.losing_positions}`)
    console.log(`⚪ 持平仓位: ${analysis.neutral_positions}`)
    console.log(`🎯 胜率: ${analysis.win_rate.toFixed(1)}%`)
    console.log(`💵 总盈亏: ${analysis.total_pnl.toFixed(2)} USDC`)
    console.log(`💳 总投资额: ${analysis.total_investment.toFixed(2)} USDC`)
    console.log(`💰 当前价值: ${analysis.total_current_value.toFixed(2)} USDC`)

    console.log('\n📋 NHL仓位详情（前20条）:')
    console.log('-'.repeat(140))
    console.log(
      `${'序号'.padEnd(4)} ${'比赛'.padEnd(30)} ${'结果'.padEnd(12)} ${'盈亏(USDC)'.padEnd(12)} ${'投资额'.padEnd(
        12
      )} ${'当前价值'.padEnd(12)} ${'代币数'.padEnd(10)} ${'结束日期'.padEnd(12)}`
    )
    console.log('-'.repeat(140))

    for (let i = 0; i < Math.min(20, nbaPositions.length); i++) {
      const position = nbaPositions[i]
      const title = (position.title || 'Unknown').substring(0, 30)
      const outcome = position.outcome || 'Unknown'
      const pnl = position.cashPnl || 0
      const investment = position.initialValue || 0
      const currentValue = position.currentValue || 0
      const size = position.size || 0
      const endDate = position.endDate || 'N/A'

      const pnlColor = pnl > 0 ? '🟢' : pnl < 0 ? '🔴' : '⚪'
      console.log(
        `${String(i + 1).padEnd(4)} ${title.padEnd(30)} ${outcome.padEnd(12)} ${pnlColor} ${String(
          pnl.toFixed(2)
        ).padStart(8)} ${String(investment.toFixed(2)).padStart(10)} ${String(
          currentValue.toFixed(2)
        ).padStart(10)} ${String(Math.floor(size)).padStart(8)} ${String(endDate).padEnd(12)}`
      )
    }

    if (nbaPositions.length > 20) {
      console.log(`... 还有 ${nbaPositions.length - 20} 条记录，请查看完整报告文件`)
    }

    const shortAddress = `${USER_ADDRESS.substring(0, 10)}...${USER_ADDRESS.substring(USER_ADDRESS.length - 10)}`
    savePositionsToTxt(nbaPositions, USER_ADDRESS, analysis, `nba_positions_${shortAddress}.txt`)

    if (endedNbaPositions.length > 0) {
      const endedAnalysis = analyzePositions(endedNbaPositions)

      console.log('\n' + '='.repeat(80))
      console.log('📈 已结束的NHL仓位统计')
      console.log('='.repeat(80))
      console.log(`📊 总仓位数: ${endedAnalysis.total_positions}`)
      console.log(`💰 盈利仓位: ${endedAnalysis.winning_positions}`)
      console.log(`📉 亏损仓位: ${endedAnalysis.losing_positions}`)
      console.log(`⚪ 持平仓位: ${endedAnalysis.neutral_positions}`)
      console.log(`🎯 胜率: ${endedAnalysis.win_rate.toFixed(1)}%`)
      console.log(`💵 总盈亏: ${endedAnalysis.total_pnl.toFixed(2)} USDC`)
      console.log(`💳 总投资额: ${endedAnalysis.total_investment.toFixed(2)} USDC`)
      console.log(`💰 当前价值: ${endedAnalysis.total_current_value.toFixed(2)} USDC`)

      savePositionsToTxt(
        endedNbaPositions,
        USER_ADDRESS,
        endedAnalysis,
        `ended_nba_positions_${shortAddress}.txt`
      )
    }

    console.log('\n✅ NHL仓位分析完成！')
  } else {
    console.log('❌ 未找到任何NHL仓位数据')
  }
}

main().catch((error) => {
  console.error('❌ 程序执行出错:', error)
  process.exit(1)
})
