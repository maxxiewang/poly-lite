import {
  createWeatherShadowPolymarketClient,
  getPolymarketConfigStatus,
} from '@/services/polymarket/polymarket-secure-client'

async function main() {
  console.log('[POLYMARKET] config', getPolymarketConfigStatus())

  const client = await createWeatherShadowPolymarketClient()
  console.log('[POLYMARKET] secure client ok', {
    wallet: process.env.POLYMARKET_WALLET_ADDRESS,
  })

  if (process.argv.includes('--setup-approvals')) {
    console.log('[POLYMARKET] setupTradingApprovals started')
    await client.setupTradingApprovals()
    console.log('[POLYMARKET] setupTradingApprovals ok')
  }
}

main().catch((error) => {
  console.error('[POLYMARKET] check failed', error)
  process.exit(1)
})
