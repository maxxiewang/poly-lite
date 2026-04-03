/**
 * 调试 API 返回的数据
 */

import { analyzeBeijing } from '@/services/weather-analysis'

async function main() {
  console.log('=== 调试北京天气分析 ===\n')
  console.log('当前时间:', new Date().toISOString())
  console.log('当前时间(本地):', new Date().toString())
  console.log('')

  const result = await analyzeBeijing()
  if (result) {
    console.log('分析结果:')
    console.log('  stationId:', result.stationId)
    console.log('  latestTemp:', result.latestTemp)
    console.log('  latestTime:', result.latestTime.toISOString())
    console.log('  latestTime(本地):', result.latestTime.toString())
    console.log('  actualMax:', result.actualMax)
    console.log('  wuMax:', result.wuMax)
    console.log('  ecmwfBaseline:', result.ecmwfBaseline)
    console.log('  ecmwfBias:', result.ecmwfBias)
    console.log('  ironBottom:', result.ironBottom)
    console.log('  ironTop:', result.ironTop)
    console.log('  predictedMax:', result.predictedMax)
    console.log('  riskLevel:', result.riskLevel)
    console.log('  tradingStatus:', result.tradingStatus)
    console.log('  dataStale:', result.dataStale)
    console.log('  dataAgeMinutes:', result.dataAgeMinutes)
    console.log('  fallbackUsed:', result.fallbackUsed)
    console.log('  fallbackSource:', result.fallbackSource)
  } else {
    console.log('分析失败')
  }
}

main().catch(console.error)
