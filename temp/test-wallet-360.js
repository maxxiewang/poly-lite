/**
 * Wallet 360 API 测试脚本
 * agent_id: 581
 * 全方位钱包画像分析
 */

const fs = require('fs')
const path = require('path')

// API 配置
const BASE_URL = 'https://narrative.agent.heisenberg.so'
const API_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0b2tlbl90eXBlIjoiYWNjZXNzIiwiZXhwIjoxNzc5NDE5OTc4LCJpYXQiOjE3NzQyMzU5NzgsImp0aSI6IjZlNTg0YmU2MDMwYzQzZTI4ZGI3NTdmNTNmNTNjMTU2IiwidXNlcl9pZCI6NzMyLCJzY29wZSI6ImxhdW5jaHBhZDphZ2VudC1yZWFkLHJldHJpZXZlcjplY2hvLWdlbmVyYXRpb24scmV0cmlldmVyOmZlYXR1cmUtZXh0cmFjdGlvbix1c2VyOnJlYWQscmV0cmlldmVyOmFnZW50LW9wdGlvbi1yZXRyaWV2YWwsbGF1bmNocGFkOmFnZW50LWNyZWF0aW9uLGxhdW5jaHBhZDphZ2VudC11cGRhdGUsdXNlcjp3cml0ZSxyZXRyaWV2ZXI6c2VtYW50aWMtcmV0cmlldmFsLGxhdW5jaHBhZDplY2hvLXN0eWxlLWNyZWF0aW9uIiwidG9rZW5fbmFtZSI6ImJhc2VfbG9naW4ifQ.iSaZ_4_XKn1Pi8z8nH83vqS03tXgkeHrk1zzjT-vQZM'

// 目标钱包
const TARGET_WALLET = '0xfabcdf504086e8f24ac1bc01d0783bbab9302134'

// 请求体
const requestBody = {
  agent_id: 581,
  params: {
    proxy_wallet: TARGET_WALLET,
    window_days: '15',
  },
  pagination: { limit: 100, offset: 0 },
  formatter_config: { format_type: 'raw' },
}

async function fetchWallet360() {
  console.log(`正在调用 Wallet 360 API 分析钱包: ${TARGET_WALLET}`)
  console.log('请求参数:', JSON.stringify(requestBody, null, 2))
  console.log('')

  try {
    const response = await fetch(`${BASE_URL}/api/v2/semantic/retrieve/parameterized`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify(requestBody),
    })

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`)
    }

    const data = await response.json()

    // 保存原始响应
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    const outputDir = path.join(__dirname, '..', 'api_responses')
    const outputFile = path.join(outputDir, `wallet360-${TARGET_WALLET.slice(0, 10)}-${timestamp}.json`)

    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true })
    }

    fs.writeFileSync(outputFile, JSON.stringify(data, null, 2))
    console.log(`✅ 数据已保存到: ${outputFile}`)
    console.log('')

    // 解析并展示数据
    parseAndDisplay(data)

    return data
  } catch (error) {
    console.error('❌ 请求失败:', error.message)
    throw error
  }
}

function parseAndDisplay(data) {
  console.log('=== Wallet 360 全方位画像分析 ===\n')

  if (!data) {
    console.log('返回数据为空')
    return
  }

  // 检查数据结构
  console.log('原始数据结构:')
  console.log(JSON.stringify(data, null, 2).substring(0, 2000))
  console.log('\n... (如果数据被截断，请查看保存的文件)')
}

// 执行
fetchWallet360().catch(console.error)
