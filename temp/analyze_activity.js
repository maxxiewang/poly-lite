const fs = require('fs')
const path = require('path')

const API_BASE = 'https://data-api.polymarket.com'
const USER_WALLET = '0x507e52ef684ca2dd91f90a9d26d149dd3288beae'
const EVENT_ID = '130421'
const PAGE_SIZE = 10000

async function fetchTrades(user, eventId) {
  const allTrades = []
  let offset = 0

  while (true) {
    const url = `${API_BASE}/activity?limit=${PAGE_SIZE}&offset=${offset}&takerOnly=false&eventId=${eventId}&user=${user}`
    const response = await fetch(url)
    const data = await response.json()

    if (!Array.isArray(data) || data.length === 0) {
      break
    }

    allTrades.push(...data)
    console.log(`已获取 ${data.length} 条交易记录 (offset: ${offset})`)

    if (data.length < PAGE_SIZE) {
      break
    }

    offset += PAGE_SIZE
  }

  console.log(`总共获取 ${allTrades.length} 条交易记录`)
  return allTrades
}

function saveApiResponse(data, filename) {
  const apiResponsesDir = path.join(__dirname, '..', 'api_responses')
  if (!fs.existsSync(apiResponsesDir)) {
    fs.mkdirSync(apiResponsesDir, { recursive: true })
  }
  const filepath = path.join(apiResponsesDir, filename)
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2))
  console.log(`数据已保存到: ${filepath}`)
}

async function main() {
  try {
    console.log(`正在获取用户 ${USER_WALLET} 在事件 ${EVENT_ID} 的交易数据...`)

    const trades = await fetchTrades(USER_WALLET, EVENT_ID)

    const filename = `activity_user_${USER_WALLET.slice(0, 8)}_event_${EVENT_ID}_${Date.now()}.json`
    saveApiResponse(trades, filename)
  } catch (error) {
    console.error('获取失败:', error.message)
  }
}

main()
