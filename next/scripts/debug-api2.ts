/**
 * 调试 API 返回的数据 - 详细版
 */

import { fetchMetarData } from '@/services/weather-analysis'

async function main() {
  console.log('=== 调试 fetchMetarData ===\n')
  console.log('当前时间:', new Date().toISOString())
  console.log('当前时间(本地):', new Date().toString())
  console.log('')

  const result = await fetchMetarData('ZBAA', ['ZBTK', 'ZBSJ', 'ZBTJ'])
  if (result) {
    console.log('records:')
    result.records.forEach((r, i) => {
      console.log(`  [${i}] time: ${r.time.toISOString()}, temp: ${r.tempC}, source: ${r.source}`)
    })
    console.log('')
    console.log('history:')
    result.history.forEach((h, i) => {
      console.log(`  [${i}] time: ${h.time.toISOString()}, temp: ${h.temp}`)
    })
    console.log('')
    console.log('fallbackUsed:', result.fallbackUsed)
    console.log('fallbackSource:', result.fallbackSource)
    console.log('fallbackTemp:', result.fallbackTemp)
    console.log('fallbackTime:', result.fallbackTime?.toISOString())
  } else {
    console.log('获取失败')
  }
}

main().catch(console.error)
