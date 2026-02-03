/**
 * 测试 Polymarket user-stats API
 * 接口: https://data-api.polymarket.com/v1/user-stats
 */

const fs = require('fs')
const path = require('path')

const API_URL = 'https://data-api.polymarket.com/v1/user-stats?proxyAddress=0x85ced5e4549c69c2629e3ab6445715509cdad5f9'
const SAVE_DIR = path.join(__dirname, '..', 'api_responses')

async function testUserStatsAPI() {
  console.log('开始测试 Polymarket user-stats API...')
  console.log(`请求地址: ${API_URL}`)
  console.log('')

  try {
    const response = await fetch(API_URL)
    console.log(`响应状态: ${response.status} ${response.statusText}`)
    console.log('')

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`)
    }

    const data = await response.json()

    // 打印返回数据结构
    console.log('=== API 返回数据 ===')
    console.log(JSON.stringify(data, null, 2))
    console.log('')

    // 分析数据结构
    console.log('=== 数据结构分析 ===')
    if (typeof data === 'object' && data !== null) {
      console.log(`数据类型: ${Array.isArray(data) ? 'Array' : 'Object'}`)
      if (Array.isArray(data)) {
        console.log(`数组长度: ${data.length}`)
        if (data.length > 0) {
          console.log('第一个元素结构:')
          console.log(JSON.stringify(data[0], null, 2))
        }
      } else {
        console.log('对象键值:')
        Object.keys(data).forEach((key) => {
          const value = data[key]
          const type = Array.isArray(value) ? `Array(${value.length})` : typeof value
          console.log(`  - ${key}: ${type}`)
        })
      }
    } else {
      console.log(`数据类型: ${typeof data}`)
      console.log(`数据值: ${data}`)
    }
    console.log('')

    // 保存原始JSON文件
    if (!fs.existsSync(SAVE_DIR)) {
      fs.mkdirSync(SAVE_DIR, { recursive: true })
      console.log(`创建目录: ${SAVE_DIR}`)
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    const savePath = path.join(SAVE_DIR, `user-stats-${timestamp}.json`)
    fs.writeFileSync(savePath, JSON.stringify(data, null, 2), 'utf-8')
    console.log(`原始响应已保存到: ${savePath}`)
  } catch (error) {
    console.error('请求失败:', error.message)
    process.exit(1)
  }
}

testUserStatsAPI()
