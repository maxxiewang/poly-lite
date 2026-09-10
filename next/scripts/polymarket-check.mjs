import { createPriceCappedV2Execution } from './polymarket-v2-execution.mjs'

function configStatus() {
  const names = [
    'POLYMARKET_PRIVATE_KEY',
    'POLYMARKET_WALLET_ADDRESS',
    'POLYMARKET_FUNDER_ADDRESS',
    'POLYMARKET_SIGNATURE_TYPE',
    'POLYMARKET_API_KEY',
    'POLYMARKET_API_SECRET',
    'POLYMARKET_API_PASSPHRASE',
    'POLYGON_RPC_URL',
  ]

  return Object.fromEntries(names.map((name) => [name, Boolean(process.env[name]?.trim())]))
}

async function main() {
  console.log('[POLYMARKET] config', configStatus())
  const result = await createPriceCappedV2Execution().ensureCredentials()
  console.log('[POLYMARKET] v2 credential check ok', result)
}

main().catch((error) => {
  console.error('[POLYMARKET] check failed', error)
  process.exit(1)
})
