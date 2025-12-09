import path from 'path'
import Database from 'better-sqlite3'
import { getTraderPersona } from '../utils/sports-trader-analyzer'

const DB_PATH = path.join(process.cwd(), '..', 'poly_data.db')

type ProfileRow = {
  trader_id: string
  market: string
  smart_score: number | null
  smart_level?: string | null
  smart_label?: string | null
}

function mapPersona(score: number) {
  const persona = getTraderPersona(score)
  return {
    level: persona.level,
    label: persona.label,
  }
}

function main() {
  console.log('🔄 开始刷新 user_sports_profiles 的 Smart Level ...')
  console.log('📁 数据库路径:', DB_PATH)

  const db = new Database(DB_PATH)
  db.pragma('journal_mode = WAL')

  const rows = db
    .prepare(
      `SELECT trader_id, market, smart_score, smart_level, smart_label FROM user_sports_profiles`
    )
    .all() as ProfileRow[]

  const now = new Date().toISOString()
  const updateStmt = db.prepare(
    `UPDATE user_sports_profiles
     SET smart_level = ?, smart_label = ?, last_updated_at = ?
     WHERE trader_id = ? AND market = ?`
  )

  let updated = 0
  let skipped = 0
  let missing = 0

  const updateTransaction = db.transaction(() => {
    for (const row of rows) {
      if (row.smart_score === null || row.smart_score === undefined) {
        missing += 1
        continue
      }

      const { level, label } = mapPersona(row.smart_score)
      if (row.smart_level === level && row.smart_label === label) {
        skipped += 1
        continue
      }

      updateStmt.run(level, label, now, row.trader_id, row.market)
      updated += 1
    }
  })

  updateTransaction()
  db.close()

  console.log('✅ 刷新完成!')
  console.log(`   总记录:   ${rows.length}`)
  console.log(`   已更新:   ${updated}`)
  console.log(`   无变化:   ${skipped}`)
  console.log(`   缺少分数: ${missing}`)
}

main()
