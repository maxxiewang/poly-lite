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

// POST: 扫描排行榜用户并采集（48小时缓存）
export async function POST(request: Request) {
  const { category, limit = 1000 } = await request.json()
  if (!category) {
    return NextResponse.json({ error: '缺少 category 参数' }, { status: 400 })
  }
  const db = getDatabase()
  // 获取最新快照的 TOP N 用户
  const latestSnapshot = db.prepare(`
    SELECT snapshot_at FROM leaderboard_snapshots 
    WHERE category = ? ORDER BY snapshot_at DESC LIMIT 1
  `).get(category) as { snapshot_at: string } | undefined
  if (!latestSnapshot) {
    return NextResponse.json({ error: `${category} 暂无排行榜数据，请先执行采集` }, { status: 400 })
  }
  const traders = db.prepare(`
    SELECT trader_id, trader_name, rank, overall_gain
    FROM leaderboard_snapshots
    WHERE category = ? AND snapshot_at = ?
    ORDER BY overall_gain DESC
    LIMIT ?
  `).all(category, latestSnapshot.snapshot_at, limit) as {
    trader_id: string
    trader_name: string
    rank: number
    overall_gain: number
  }[]
  console.log(`[Scan] ${category} TOP${limit}: ${traders.length} 个用户`)
  const results: ScanResult[] = []
  let successCount = 0
  let skipCount = 0
  let errorCount = 0
  for (let i = 0; i < traders.length; i++) {
    const trader = traders[i]
    const progress = `[${i + 1}/${traders.length}]`
    try {
      const cache = isProfileCacheValid(trader.trader_id)
      if (cache.valid) {
        results.push({ trader_id: trader.trader_id, trader_name: trader.trader_name, status: 'skipped', message: `缓存命中` })
        skipCount++
        continue
      }
      const result = await collectAndCalculateSmartScore(trader.trader_id, {
        traderName: trader.trader_name,
        rank: trader.rank,
        tag: category
      })
      if (result.status === 'success') {
        results.push({
          trader_id: trader.trader_id,
          trader_name: trader.trader_name,
          status: 'success',
          message: `${result.top_market}: ${result.smart_level}`,
          smart_score: result.smart_score,
          smart_level: result.smart_level
        })
        successCount++
        console.log(`${progress} [OK] ${trader.trader_name || trader.trader_id.slice(0, 8)} ${result.top_market}(${result.smart_score})`)
      } else if (result.status === 'skipped') {
        results.push({ trader_id: trader.trader_id, trader_name: trader.trader_name, status: 'skipped', message: result.message || '' })
        skipCount++
      } else {
        results.push({ trader_id: trader.trader_id, trader_name: trader.trader_name, status: 'error', message: result.message || '' })
        errorCount++
        console.log(`${progress} [SKIP] ${trader.trader_name || trader.trader_id.slice(0, 8)} ${result.message}`)
      }
    } catch (error) {
      console.log(`${progress} [ERR] ${trader.trader_id.slice(0, 8)} ${(error as Error).message}`)
      results.push({ trader_id: trader.trader_id, trader_name: trader.trader_name, status: 'error', message: String(error) })
      errorCount++
    }
    // 避免请求过快
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  console.log(`[Scan] 完成: 成功=${successCount} 跳过=${skipCount} 失败=${errorCount}`)
  return NextResponse.json({
    category,
    total: traders.length,
    success: successCount,
    skipped: skipCount,
    error: errorCount,
    results
  })
}
