const fs = require('fs')
const path = require('path')

const POSITIONS_PAGE_SIZE = 500
const MAX_POSITIONS_LIMIT = 10000
const FILTER_ZERO_VALUE = true

const USER_ADDRESS = '0x30a4ae43ce2a8c55fc911b6615fb429a52898441'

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

async function main() {
  console.log('🚀 开始获取用户活跃仓位信息')
  console.log(`🎯 目标用户: ${USER_ADDRESS}`)

  console.log('\n' + '='.repeat(80))
  console.log('📊 获取活跃仓位数据')
  console.log('='.repeat(80))

  const activePositions = await fetchAllActivePositions(USER_ADDRESS)

  if (!activePositions) {
    console.log('❌ 获取仓位数据失败')
    return
  }

  let positionsToCount = activePositions
  let filterMessage = ''

  if (FILTER_ZERO_VALUE) {
    positionsToCount = activePositions.filter((position) => position.currentValue !== 0)
    filterMessage = `（过滤了 ${activePositions.length - positionsToCount.length} 个currentValue为0的仓位）`
  }

  console.log('\n' + '='.repeat(80))
  console.log('📊 活跃仓位统计结果')
  console.log('='.repeat(80))
  console.log(`👤 用户地址: ${USER_ADDRESS}`)
  console.log(`📊 原始活跃仓位: ${activePositions.length} 个`)
  console.log(`✅ 有效活跃仓位: ${positionsToCount.length} 个${filterMessage}`)
  console.log('='.repeat(80))
}

main().catch((error) => {
  console.error('❌ 程序执行出错:', error)
  process.exit(1)
})
