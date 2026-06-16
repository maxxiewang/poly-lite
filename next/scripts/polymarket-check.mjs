import { createSecureClient, relayerApiKey } from '@polymarket/client'
import { privateKey } from '@polymarket/client/viem'

function requireEnv(name) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

function configStatus() {
  const names = [
    'POLYMARKET_PRIVATE_KEY',
    'POLYMARKET_WALLET_ADDRESS',
    'RELAYER_API_KEY',
    'RELAYER_API_KEY_ADDRESS',
  ]

  return Object.fromEntries(names.map((name) => [name, Boolean(process.env[name]?.trim())]))
}

async function createClient() {
  return createSecureClient({
    wallet: requireEnv('POLYMARKET_WALLET_ADDRESS'),
    signer: privateKey(requireEnv('POLYMARKET_PRIVATE_KEY')),
    apiKey: relayerApiKey({
      key: requireEnv('RELAYER_API_KEY'),
      address: requireEnv('RELAYER_API_KEY_ADDRESS'),
    }),
  })
}

async function main() {
  console.log('[POLYMARKET] config', configStatus())

  const client = await createClient()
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
