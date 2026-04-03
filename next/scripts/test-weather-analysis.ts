/**
 * 详细测试 Weather 分析服务
 */

import { analyzeChengdu, analyzeBeijing } from '@/services/weather-analysis'

async function main() {
  console.log('=== 测试成都天气分析 ===\n')
  const chengduResult = await analyzeChengdu()
  if (chengduResult) {
    console.log('📍 站点:', chengduResult.stationId)
    console.log('🌡️  最新温度:', chengduResult.latestTemp, '°C')
    console.log('⏰ 最新时间:', chengduResult.latestTime.toLocaleString('zh-CN'))
    console.log('📊 今日最高:', chengduResult.actualMax, '°C')
    console.log('🎯 WU预言机:', chengduResult.wuMax, '°C')
    console.log('')
    console.log('🔒 铁底:', chengduResult.ironBottom, '°C (已成事实)')
    console.log('🔒 铁顶:', chengduResult.ironTop.toFixed(2), '°C (物理极限)')
    console.log('📈 预测最高:', chengduResult.predictedMax.toFixed(2), '°C')
    console.log('')
    console.log('💰 目标盘口: [' + chengduResult.bracketLow + '-' + chengduResult.bracketHigh + ']°C')
    console.log('📐 安全边际:', chengduResult.safetyMargin.toFixed(2), '°C')
    console.log('')
    console.log('🚦 风控等级:', chengduResult.riskLevel)
    console.log('📋 交易状态:', chengduResult.tradingStatus)
    console.log('⚠️  风控消息:', chengduResult.riskMessage)
    console.log('')
    console.log('🛰️ 哨兵状态:', chengduResult.sentinelMessage)
    console.log('☀️ 太阳高度角:', chengduResult.solarAltitude.toFixed(1), '°')
    if (chengduResult.ecmwfBaseline) {
      console.log('🌐 ECMWF基准:', chengduResult.ecmwfBaseline, '°C')
      console.log('📉 模型残差:', chengduResult.ecmwfBias >= 0 ? '+' : '', chengduResult.ecmwfBias.toFixed(2), '°C')
    }
    console.log('📡 数据陈旧:', chengduResult.dataStale ? '是' : '否', '(', chengduResult.dataAgeMinutes.toFixed(0), '分钟前)')
    console.log('🔄 备用数据:', chengduResult.fallbackUsed ? chengduResult.fallbackSource : '未使用')
  } else {
    console.log('❌ 成都分析失败')
  }

  console.log('\n' + '='.repeat(50))
  console.log('\n=== 测试北京天气分析 ===\n')
  const beijingResult = await analyzeBeijing()
  if (beijingResult) {
    console.log('📍 站点:', beijingResult.stationId)
    console.log('🌡️  最新温度:', beijingResult.latestTemp, '°C')
    console.log('⏰ 最新时间:', beijingResult.latestTime.toLocaleString('zh-CN'))
    console.log('📊 今日最高:', beijingResult.actualMax, '°C')
    console.log('🎯 WU预言机:', beijingResult.wuMax, '°C')
    console.log('')
    console.log('🔒 铁底:', beijingResult.ironBottom, '°C (已成事实)')
    console.log('🔒 铁顶:', beijingResult.ironTop.toFixed(2), '°C (物理极限)')
    console.log('📈 预测最高:', beijingResult.predictedMax.toFixed(2), '°C')
    console.log('')
    console.log('💰 目标盘口: [' + beijingResult.bracketLow + '-' + beijingResult.bracketHigh + ']°C')
    console.log('📐 安全边际:', beijingResult.safetyMargin.toFixed(2), '°C')
    console.log('')
    console.log('🚦 风控等级:', beijingResult.riskLevel)
    console.log('📋 交易状态:', beijingResult.tradingStatus)
    console.log('⚠️  风控消息:', beijingResult.riskMessage)
    console.log('')
    console.log('🛰️ 哨兵状态:', beijingResult.sentinelMessage)
    console.log('☀️ 太阳高度角:', beijingResult.solarAltitude.toFixed(1), '°')
    if (beijingResult.ecmwfBaseline) {
      console.log('🌐 ECMWF基准:', beijingResult.ecmwfBaseline, '°C')
      console.log('📉 模型残差:', beijingResult.ecmwfBias >= 0 ? '+' : '', beijingResult.ecmwfBias.toFixed(2), '°C')
    }
    console.log('📡 数据陈旧:', beijingResult.dataStale ? '是' : '否', '(', beijingResult.dataAgeMinutes.toFixed(0), '分钟前)')
    console.log('🔄 备用数据:', beijingResult.fallbackUsed ? beijingResult.fallbackSource : '未使用')
  } else {
    console.log('❌ 北京分析失败')
  }
}

main().catch(console.error)
