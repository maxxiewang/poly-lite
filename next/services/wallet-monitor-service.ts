import axios from 'axios'
import getDatabase, { checkpoint } from '@/database/db'
import { walletMonitorRepository } from '@/database/repositories/wallet-monitor-repository'

interface Trade {
  proxyWallet: string
  side: 'BUY' | 'SELL'
  size: number
  price: number
  timestamp: number
  title: string
  outcome: string
  transactionHash: string
  pseudonym?: string
}

const BARK_SERVER = process.env.BARK_SERVER || 'https://api.day.app'
const BARK_KEY = process.env.BARK_KEY

// 内存去重：最近 5 分钟内已推送的 txHash
const pushedCache = new Map<string, number>()

function cleanCache() {
  const now = Date.now()
  Array.from(pushedCache.entries()).forEach(([key, time]) => {
    if (now - time > 5 * 60 * 1000) {
      pushedCache.delete(key)
    }
  })
}

async function fetchTrades(address: string): Promise<Trade[]> {
  const url = 'https://data-api.polymarket.com/trades'
  const res = await axios.get(url, {
    params: {
      limit: 100,
      takerOnly: 'true',
      user: address.toLowerCase(),
    },
    timeout: 15000,
    headers: { Accept: 'application/json' },
  })
  return res.data || []
}

async function pushWalletTradesToBark(
  pseudonym: string,
  address: string,
  trades: Trade[]
): Promise<boolean> {
  if (!BARK_KEY) {
    console.warn('[WalletMonitor] BARK_KEY 未配置，跳过推送')
    return false
  }
  const shortAddr = address.slice(0, 6) + '...' + address.slice(-4)
  const name = pseudonym || shortAddr
  const title = `🟣 ${name} | ${trades.length}笔新交易`

  const lines = trades.map((t) => {
    const emoji = t.side === 'BUY' ? '🟢' : '🔴'
    const size = Number(t.size).toFixed(2)
    const price = Math.round(Number(t.price) * 100)
    const titleShort = t.title.length > 22 ? t.title.slice(0, 22) + '…' : t.title
    return `${emoji} ${t.side} ${titleShort} | $${size} @ ${price}¢`
  })

  const body = lines.join('\n')
  try {
    const url = `${BARK_SERVER}/${BARK_KEY}/${encodeURIComponent(title)}/${encodeURIComponent(body)}`
    const res = await axios.get(url, {
      params: { group: 'wallet-monitor', sound: 'minuet' },
      timeout: 10000,
    })
    return res.data?.code === 200
  } catch (err) {
    console.error('[WalletMonitor] Bark 推送失败:', err)
    return false
  }
}

export async function runWalletMonitor(): Promise<{
  checked: number
  active: number
  newTrades: number
  pushedAddresses: number
  errors: number
}> {
  walletMonitorRepository.ensureTables()
  cleanCache()

  const db = getDatabase()
  const addresses = db
    .prepare("SELECT address, label FROM smart_money_addresses WHERE is_active = 1")
    .all() as Array<{ address: string; label: string | null }>

  const nowTs = Math.floor(Date.now() / 1000)
  let newTrades = 0
  let pushedAddresses = 0
  let errors = 0

  for (const row of addresses) {
    const address = row.address.toLowerCase()
    const displayName = row.label || address.slice(0, 6) + '...' + address.slice(-4)
    try {
      const trades = await fetchTrades(address)
      const state = walletMonitorRepository.getState(address)
      const lastCheckAt = state?.last_check_at || 0

      const freshTrades = trades.filter((t) => {
        const cacheKey = `${address}:${t.transactionHash}`
        return t.timestamp > lastCheckAt && !pushedCache.has(cacheKey)
      })

      console.log(`[WalletMonitor] ${displayName} | API返回 ${trades.length} 笔 | 新交易 ${freshTrades.length} 笔 (cutoff=${lastCheckAt})`)

      if (freshTrades.length > 0) {
        freshTrades.forEach((t) => {
          pushedCache.set(`${address}:${t.transactionHash}`, Date.now())
        })

        const pseudonym = freshTrades[0]?.pseudonym || row.label || undefined
        const pushed = await pushWalletTradesToBark(pseudonym || '', address, freshTrades)
        if (pushed) {
          pushedAddresses++
          console.log(`[WalletMonitor] ${displayName} | Bark 推送成功: ${freshTrades.length} 笔`)
        } else {
          console.log(`[WalletMonitor] ${displayName} | Bark 推送失败或跳过`)
        }
        newTrades += freshTrades.length
      }
    } catch (err: any) {
      errors++
      console.error(`[WalletMonitor] ${displayName} | 处理失败:`, err?.message || String(err))
    }
  }

  // 统一更新所有地址的 last_check_at 为本次运行时间
  for (const row of addresses) {
    walletMonitorRepository.updateLastCheckAt(row.address.toLowerCase(), nowTs)
  }

  checkpoint()

  console.log(`[WalletMonitor] 本轮完成 | 检查 ${addresses.length} 个地址 | 新交易 ${newTrades} 笔 | 推送 ${pushedAddresses} 个地址 | 错误 ${errors} 个`)

  return {
    checked: addresses.length,
    active: addresses.length,
    newTrades,
    pushedAddresses,
    errors,
  }
}
