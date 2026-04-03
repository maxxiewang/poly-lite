/**
 * 调试时间转换
 */

import axios from 'axios'

async function testTimeConversion() {
  const url = 'https://aviationweather.gov/api/data/metar'
  const params = { ids: 'ZUUU', format: 'json', hours: 24 }

  const response = await axios.get(url, { params })
  const data = response.data[0]

  console.log('原始 obsTime:', data.obsTime)
  console.log('原始 reportTime:', data.reportTime)

  // 转换方式1: 直接作为秒时间戳
  const date1 = new Date(data.obsTime * 1000)
  console.log('\n转换方式1 (秒时间戳):', date1.toISOString())
  console.log('本地时间:', date1.toLocaleString('zh-CN'))

  // 当前时间
  const now = new Date()
  console.log('\n当前服务器时间:', now.toISOString())
  console.log('当前本地时间:', now.toLocaleString('zh-CN'))

  // 计算差值
  const diffMinutes = (now.getTime() - date1.getTime()) / (1000 * 60)
  console.log('\n时间差 (分钟):', diffMinutes)
}

testTimeConversion()
