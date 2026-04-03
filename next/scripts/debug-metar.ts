/**
 * 调试 METAR API
 */

import axios from 'axios'

async function testMetarApi() {
  const stationId = 'ZUUU'
  const defensiveStations = ['ZUMX', 'ZUCK', 'ZUTF']
  const queryIds = [...defensiveStations, stationId].join(',')
  const url = 'https://aviationweather.gov/api/data/metar'
  const params = { ids: queryIds, format: 'json', hours: 24 }

  console.log('请求 URL:', url)
  console.log('请求参数:', params)

  try {
    const response = await axios.get(url, {
      params,
      timeout: 10000,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.0.36',
      },
    })

    console.log('\n响应状态:', response.status)
    console.log('数据条数:', response.data?.length || 0)
    console.log('\n原始数据 (前3条):')
    console.log(JSON.stringify(response.data?.slice(0, 3), null, 2))
  } catch (error) {
    console.error('请求失败:', error)
  }
}

testMetarApi()
