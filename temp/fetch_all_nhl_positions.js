// 套利账号发现脚本，利用polymarket官方API来分析几号套利指数
const fs = require('fs')
const path = require('path')

const POSITIONS_PAGE_SIZE = 500
// 对于/positions接口，10000是没问题的，而对于/closed-positionss接口，是100000
const MAX_POSITIONS_LIMIT = 10000

const USER_ADDRESS = '0x5B6e9bce6D8a533017E7f16987C9854C5dA955B9'

async function fetchAllActivePositions(userAddress) {
  if (!userAddress.startsWith('0x') || userAddress.length !== 42) {
    console.log('❌ 无效的用户地址格式')
    return null
  }

  const limit = POSITIONS_PAGE_SIZE
  const url = 'https://data-api.polymarket.com/positions'
  const allPositions = []
  let offset = 0

  console.log('='.repeat(80))
  console.log('📡 获取用户全量活跃仓位信息')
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

async function fetchAllClosedPositions(userAddress) {
  if (!userAddress.startsWith('0x') || userAddress.length !== 42) {
    console.log('❌ 无效的用户地址格式')
    return null
  }

  const limit = POSITIONS_PAGE_SIZE
  const url = 'https://data-api.polymarket.com/closed-positions'
  const allPositions = []
  let offset = 0

  console.log('='.repeat(80))
  console.log('📡 获取用户全量已关闭仓位信息')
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

      if (positions.length === 0) {
        console.log(`✅ 数据获取完成，共获取 ${allPositions.length} 个已关闭仓位`)
        break
      }

      offset += positions.length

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

function filterEndedNbaPositions(activePositions, closedPositions) {
  const activeNbaEnded = []
  for (const position of activePositions) {
    const slug = position.slug || ''
    const currentValue = position.currentValue || 0
    if (slug.startsWith('nhl-') && slug.split('-').length >= 5 && currentValue === 0) {
      activeNbaEnded.push(position)
    }
  }

  const closedNba = filterNbaPositions(closedPositions)
  const allEndedPositions = [...closedNba, ...activeNbaEnded]

  return allEndedPositions
}

function analyzeAllEndedNbaPositions(endedPositions) {
  if (!endedPositions || endedPositions.length === 0) {
    return {
      total_positions: 0,
      total_pnl: 0,
      winning_positions: 0,
      losing_positions: 0,
      win_rate: 0,
      total_investment: 0,
      total_size: 0,
    }
  }

  const totalPositions = endedPositions.length
  let totalPnl = 0
  let winningPositions = 0
  let losingPositions = 0
  let totalInvestment = 0
  let totalSize = 0

  for (const position of endedPositions) {
    let pnl = 0
    let investment = 0
    let size = 0

    if ('initialValue' in position) {
      pnl = position.cashPnl || 0
      investment = position.initialValue || 0
      size = position.size || 0
    } else {
      pnl = position.realizedPnl || 0
      investment = position.totalBought || 0
      size = position.size || position.totalBought || 0
    }

    totalPnl += pnl

    if (pnl > 0) {
      winningPositions++
    } else if (pnl < 0) {
      losingPositions++
    }

    totalInvestment += investment
    totalSize += size
  }

  const totalTradedPositions = winningPositions + losingPositions
  const winRate = totalTradedPositions > 0 ? (winningPositions / totalTradedPositions) * 100 : 0

  console.log('调试信息:')
  console.log(`  总仓位数: ${totalPositions}`)
  console.log(`  盈利仓位: ${winningPositions}`)
  console.log(`  亏损仓位: ${losingPositions}`)
  console.log(`  总盈亏: ${totalPnl.toFixed(2)} USDC`)

  let activePnl = 0
  let closedPnl = 0
  let activeCount = 0
  let closedCount = 0

  for (const position of endedPositions) {
    if ('initialValue' in position) {
      activePnl += position.cashPnl || 0
      activeCount++
    } else {
      closedPnl += position.realizedPnl || 0
      closedCount++
    }
  }

  console.log(`  活跃仓位(${activeCount}个)总盈亏: ${activePnl.toFixed(2)} USDC`)
  console.log(`  已关闭仓位(${closedCount}个)总盈亏: ${closedPnl.toFixed(2)} USDC`)
  console.log(`  验证总和: ${(activePnl + closedPnl).toFixed(2)} USDC`)

  return {
    total_positions: totalPositions,
    total_pnl: totalPnl,
    winning_positions: winningPositions,
    losing_positions: losingPositions,
    win_rate: winRate,
    total_investment: totalInvestment,
    total_size: totalSize,
  }
}

function saveAllEndedNbaPositionsToTxt(endedPositions, userAddress, analysis) {
  const shortAddress = `${userAddress.substring(0, 10)}...${userAddress.substring(userAddress.length - 10)}`
  const filename = `all_ended_nba_positions_${shortAddress}.txt`

  try {
    let content = ''
    const now = new Date()
    const formattedTime = now.toISOString().replace('T', ' ').split('.')[0]

    content += '🏀 用户所有结束的NBA仓位总统计报告\n'
    content += '='.repeat(80) + '\n\n'
    content += `👤 用户地址: ${userAddress}\n`
    content += `📅 生成时间: ${formattedTime}\n\n`

    content += '📈 所有结束的NBA仓位统计:\n'
    content += '-'.repeat(50) + '\n'
    content += `总仓位数: ${analysis.total_positions}\n`
    content += `盈利仓位: ${analysis.winning_positions}\n`
    content += `亏损仓位: ${analysis.losing_positions}\n`
    content += `胜率: ${analysis.win_rate.toFixed(1)}%\n`
    content += `总盈亏: ${analysis.total_pnl.toFixed(2)} USDC\n`
    content += `总投资额: ${analysis.total_investment.toFixed(2)} USDC\n`
    content += `总代币数: ${Math.floor(analysis.total_size)}\n\n`

    if (endedPositions && endedPositions.length > 0) {
      content += '📋 所有结束的NBA仓位详情:\n'
      content += '-'.repeat(140) + '\n'
      content += `${'序号'.padEnd(4)} ${'比赛'.padEnd(30)} ${'方向'.padEnd(8)} ${'盈亏(USDC)'.padEnd(
        12
      )} ${'投资额'.padEnd(12)} ${'代币数'.padEnd(10)} ${'仓位类型'.padEnd(10)} ${'结束时间'.padEnd(20)}\n`
      content += '-'.repeat(140) + '\n'

      for (let i = 0; i < endedPositions.length; i++) {
        const position = endedPositions[i]
        const title = (position.title || 'Unknown').substring(0, 30)
        const outcome = position.outcome || 'Unknown'
        const direction = outcome

        let pnl, investment, size, positionType, endDate

        if ('initialValue' in position) {
          pnl = position.cashPnl || 0
          investment = position.initialValue || 0
          size = position.size || 0
          positionType = '已结束'
          endDate = 'N/A'
        } else {
          pnl = position.realizedPnl || 0
          investment = position.totalBought || 0
          size = position.totalBought || 0
          positionType = '已关闭'
          endDate = position.endDate || 'Unknown'
        }

        if (endDate !== 'Unknown' && endDate !== 'N/A') {
          try {
            endDate = endDate.replace('T', ' ').split('.')[0]
          } catch (e) {}
        }

        const pnlIndicator = pnl > 0 ? '🟢' : pnl < 0 ? '🔴' : '⚪'
        content += `${String(i + 1).padEnd(4)} ${title.padEnd(30)} ${direction.padEnd(8)} ${pnlIndicator} ${String(
          pnl.toFixed(2)
        ).padStart(8)} ${String(investment.toFixed(2)).padStart(10)} ${String(Math.floor(size)).padStart(
          8
        )} ${positionType.padEnd(10)} ${String(endDate).padEnd(20)}\n`
      }
    } else {
      content += '❌ 无结束的NBA仓位数据\n'
    }

    content += '\n' + '='.repeat(80) + '\n'
    content += '📝 数据来源: Polymarket Data API - /positions 和 /closed-positions\n'
    content += '💡 说明: 包含活跃仓位中currentValue为0的已结束比赛和已关闭仓位中的NBA投注\n'

    fs.writeFileSync(filename, content, 'utf8')
    console.log(`📄 所有结束的NBA仓位数据已保存到 ${filename}`)
  } catch (error) {
    console.log(`❌ 保存文件失败: ${error.message}`)
  }
}

async function main() {
  console.log('🚀 开始获取用户所有结束的NBA仓位信息')
  console.log(`🎯 目标用户: ${USER_ADDRESS}`)

  console.log('\n' + '='.repeat(80))
  console.log('📊 获取活跃仓位数据')
  console.log('='.repeat(80))
  const activePositions = await fetchAllActivePositions(USER_ADDRESS)

  console.log('\n' + '='.repeat(80))
  console.log('📊 获取已关闭仓位数据')
  console.log('='.repeat(80))
  const closedPositions = await fetchAllClosedPositions(USER_ADDRESS)

  if (!activePositions && !closedPositions) {
    console.log('❌ 获取仓位数据失败')
    return
  }

  console.log('\n' + '='.repeat(80))
  console.log('🏀 过滤所有结束的NBA仓位')
  console.log('='.repeat(80))

  const allEndedNbaPositions = filterEndedNbaPositions(activePositions || [], closedPositions || [])

  console.log(`✅ 过滤完成，共找到 ${allEndedNbaPositions.length} 个结束的NBA仓位`)

  if (allEndedNbaPositions && allEndedNbaPositions.length > 0) {
    const analysis = analyzeAllEndedNbaPositions(allEndedNbaPositions)

    console.log('\n' + '='.repeat(80))
    console.log('📈 所有结束的NBA仓位统计')
    console.log('='.repeat(80))
    console.log(`👤 用户地址: ${USER_ADDRESS}`)
    console.log(`📊 总仓位数: ${analysis.total_positions}`)
    console.log(`💰 盈利仓位: ${analysis.winning_positions}`)
    console.log(`📉 亏损仓位: ${analysis.losing_positions}`)
    console.log(`🎯 胜率: ${analysis.win_rate.toFixed(1)}%`)
    console.log(`💵 总盈亏: ${analysis.total_pnl.toFixed(2)} USDC`)
    console.log(`💳 总投资额: ${analysis.total_investment.toFixed(2)} USDC`)
    console.log(`🪙 总代币数: ${Math.floor(analysis.total_size)}`)

    console.log('\n📋 所有结束的NBA仓位详情（前20条）:')
    console.log('-'.repeat(140))
    console.log(
      `${'序号'.padEnd(4)} ${'比赛'.padEnd(30)} ${'方向'.padEnd(8)} ${'盈亏(USDC)'.padEnd(12)} ${'投资额'.padEnd(
        12
      )} ${'代币数'.padEnd(10)} ${'仓位类型'.padEnd(10)} ${'结束时间'.padEnd(20)}`
    )
    console.log('-'.repeat(140))

    for (let i = 0; i < Math.min(20, allEndedNbaPositions.length); i++) {
      const position = allEndedNbaPositions[i]
      const title = (position.title || 'Unknown').substring(0, 30)
      const outcomeIndex = position.outcomeIndex !== undefined ? position.outcomeIndex : -1
      const outcome = position.outcome || 'Unknown'
      let direction = '未知'
      if (outcomeIndex === 1) {
        direction = `买入${outcome}`
      } else if (outcomeIndex === 0) {
        direction = `卖出${outcome}`
      }

      let pnl, investment, size, positionType, endDate

      if ('realizedPnl' in position) {
        pnl = position.realizedPnl || 0
        investment = position.totalBought || 0
        size = position.totalBought || 0
        positionType = '已关闭'
        endDate = position.endDate || 'Unknown'
      } else {
        pnl = position.cashPnl || 0
        investment = position.initialValue || 0
        size = position.size || 0
        positionType = '已结束'
        endDate = 'N/A'
      }

      if (endDate !== 'Unknown' && endDate !== 'N/A') {
        try {
          endDate = endDate.replace('T', ' ').split('.')[0]
        } catch (e) {}
      }

      const pnlColor = pnl > 0 ? '🟢' : pnl < 0 ? '🔴' : '⚪'
      console.log(
        `${String(i + 1).padEnd(4)} ${title.padEnd(30)} ${direction.padEnd(8)} ${pnlColor} ${String(
          pnl.toFixed(2)
        ).padStart(8)} ${String(investment.toFixed(2)).padStart(10)} ${String(Math.floor(size)).padStart(
          8
        )} ${positionType.padEnd(10)} ${String(endDate).padEnd(20)}`
      )
    }

    if (allEndedNbaPositions.length > 20) {
      console.log(`... 还有 ${allEndedNbaPositions.length - 20} 条记录，请查看完整报告文件`)
    }

    saveAllEndedNbaPositionsToTxt(allEndedNbaPositions, USER_ADDRESS, analysis)

    console.log('\n✅ 所有结束的NBA仓位分析完成！')
  } else {
    console.log('❌ 未找到任何结束的NBA仓位数据')
  }
}

main().catch((error) => {
  console.error('❌ 程序执行出错:', error)
  process.exit(1)
})
