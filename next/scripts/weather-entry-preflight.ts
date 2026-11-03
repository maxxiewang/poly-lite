import { accessSync, constants, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { getDatabasePath } from '../database/db'
import { readWeatherEntryConfig } from '../weather-entry/config'

const filename = getDatabasePath()
const { invalid } = readWeatherEntryConfig()
if (invalid.length) {
  console.error('❌ 天气扫尾盘配置缺失或无效：' + invalid.join('、'))
  process.exit(1)
}

try {
  const legacy = process.env.WEATHER_ENTRY_STATE_PATH
  if (legacy && resolve(legacy) !== filename && statSync(legacy, { throwIfNoEntry: false })?.size) {
    console.error('❌ 检测到旧扫尾盘账本，请先迁移已有记录，避免重复下单或重置累计预算。')
    process.exit(1)
  }
  if (!statSync(filename).isFile()) throw new Error('project database missing')
  const directory = dirname(filename)
  if (!statSync(directory).isDirectory()) throw new Error('invalid directory')
  accessSync(directory, constants.R_OK | constants.W_OK | constants.X_OK)
  for (const path of [filename, filename + '-wal', filename + '-shm']) {
    const stat = statSync(path, { throwIfNoEntry: false })
    if (!stat) continue
    if (!stat.isFile()) throw new Error('invalid ledger file')
    accessSync(path, constants.R_OK | constants.W_OK)
  }
} catch {
  console.error('❌ 项目 SQLite 不可用。请检查现有 DB_PATH（或默认 poly_data.db）及文件、目录权限。')
  process.exit(1)
}

// The deployment script uses stdout to give Web and worker the same path.
console.log(filename)
