import { NextResponse } from 'next/server'
import { getDatabase } from '@/database/db'
import { collectAndCalculateSmartScore, isProfileCacheValid } from '@/services/user-collector'

interface ScanResult {
  trader_id: string
  trader_name: string
  status: 'success' | 'skipped' | 'error'
  message: string
  smart_score?: number
  smart_level?: string
}

// POST: 扫描官方排行榜用户并采集画像（48小时缓存）
export async function POST(request: Request) {
  const { timePeriod, limit = 1000 } = await request.json()
  if (!timePeriod) {
    return NextResponse.json({ error: '缺少 timePeriod 参数' }, { status: 400 })
  }
  const db = getDatabase()
  // 获取排行榜用户
  const traders = db.prepare(`
    SELECT proxy_wallet, user_name, rank, pnl
    FROM official_leaderboard
    WHERE time_period = ?
    ORDER BY rank ASC
    LIMIT ?
  `).all(timePeriod, limit) as {
    proxy_wallet: string
    user_name: string
    rank: number
    pnl: number
  }[]
  if (traders.length === 0) {
    return NextResponse.json({ error: `${timePeriod} 暂无排行榜数据，请先执行采集` }, { status: 400 })
  }
  console.log(`[Official Scan] 开始扫描 ${timePeriod} TOP${limit}，共 ${traders.length} 个用户`)
  const results: ScanResult[] = []
  let successCount = 0
  let skipCount = 0
  let errorCount = 0
  for (const trader of traders) {
    try {
      // 检查缓存（48小时内有效）
      const cache = isProfileCacheValid(trader.proxy_wallet)
      if (cache.valid) {
        const hoursAgo = 48 - cache.remainingHours
        results.push({ trader_id: trader.proxy_wallet, trader_name: trader.user_name, status: 'skipped', message: `缓存命中 (${hoursAgo}h前更新)` })
        skipCount++
        continue
      }
      console.log(`[Official Scan] ${trader.rank}. ${trader.user_name || trader.proxy_wallet.slice(0, 8)}`)
      // 采集并计算 Smart Score
      const result = await collectAndCalculateSmartScore(trader.proxy_wallet, {
        traderName: trader.user_name,
        rank: trader.rank,
        tag: 'sports'
      })
      if (result.status === 'success') {
        results.push({
          trader_id: trader.proxy_wallet,
          trader_name: trader.user_name,
          status: 'success',
          message: `${result.top_market}: ${result.smart_level}`,
          smart_score: result.smart_score,
          smart_level: result.smart_level
        })
        successCount++
      } else if (result.status === 'skipped') {
        results.push({ trader_id: trader.proxy_wallet, trader_name: trader.user_name, status: 'skipped', message: result.message || '' })
        skipCount++
      } else {
        results.push({ trader_id: trader.proxy_wallet, trader_name: trader.user_name, status: 'error', message: result.message || '' })
        errorCount++
      }
    } catch (error) {
      console.error(`[Official Scan] 采集 ${trader.proxy_wallet} 失败:`, error)
      results.push({ trader_id: trader.proxy_wallet, trader_name: trader.user_name, status: 'error', message: String(error) })
      errorCount++
    }
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  console.log(`[Official Scan] 完成: 成功 ${successCount}, 跳过 ${skipCount}, 失败 ${errorCount}`)
  return NextResponse.json({
    timePeriod,
    total: traders.length,
    success: successCount,
    skipped: skipCount,
    error: errorCount,
    results
  })
}
