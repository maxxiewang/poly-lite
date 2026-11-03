import { accessSync, constants, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { readWeatherEntryConfig } from '../weather-entry/config'

const { filename, invalid } = readWeatherEntryConfig()
if (!filename || invalid.length) {
  console.error('❌ 天气扫尾盘配置缺失或无效：' + invalid.join('、'))
  process.exit(1)
}

try {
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
  console.error('❌ 天气扫尾盘账本路径不可用。请确认父目录已建立，且部署用户能读写账本、WAL 和 SHM 文件。')
  process.exit(1)
}

// The deployment script uses stdout to give Web and worker the same path.
console.log(filename)
