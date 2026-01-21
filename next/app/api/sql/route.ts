/**
 * SQL 查询 API
 * POST /api/sql - 执行只读 SQL 查询
 */
import { NextRequest, NextResponse } from 'next/server'
import getDatabase from '@/database/db'

const MAX_ROWS = 500 // 最大返回行数

export async function POST(request: NextRequest) {
  try {
    const { sql } = await request.json()
    if (!sql || typeof sql !== 'string') {
      return NextResponse.json({ error: 'SQL 语句不能为空' }, { status: 400 })
    }
    // 只允许只读语句（SELECT, PRAGMA, EXPLAIN）
    const trimmedSql = sql.trim().toUpperCase()
    const allowedPrefixes = ['SELECT', 'PRAGMA', 'EXPLAIN']
    const isAllowed = allowedPrefixes.some(prefix => trimmedSql.startsWith(prefix))
    if (!isAllowed) {
      return NextResponse.json({ error: '只允许只读查询（SELECT, PRAGMA, EXPLAIN）' }, { status: 400 })
    }
    const db = getDatabase()
    const startTime = Date.now()
    const stmt = db.prepare(sql)
    const rows = stmt.all() as Record<string, unknown>[]
    const duration = Date.now() - startTime
    // 获取列名
    const columns = rows.length > 0 ? Object.keys(rows[0]) : []
    // 截断数据
    const truncated = rows.length > MAX_ROWS
    const data = truncated ? rows.slice(0, MAX_ROWS) : rows
    return NextResponse.json({
      success: true,
      columns,
      data,
      total: rows.length,
      truncated,
      duration,
    })
  } catch (error: any) {
    console.error('[SQL] 查询失败:', error)
    return NextResponse.json({
      error: error?.message || '查询失败',
    }, { status: 400 })
  }
}
