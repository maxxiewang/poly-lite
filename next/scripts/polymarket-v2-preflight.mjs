import { createPriceCappedV2Execution } from './polymarket-v2-execution.mjs'

function conditionIdFromArgs(args) {
  const index = args.indexOf('--condition-id')
  const value = index >= 0 ? args[index + 1]?.trim() : null
  if (!value) throw new Error('Usage: npm run polymarket:v2-preflight -- --condition-id <condition-id>')
  return value
}

async function main() {
  const conditionId = conditionIdFromArgs(process.argv.slice(2))
  // This intentionally performs no createOrder/createAndPost call. It only
  // validates v2 client construction and warms public market metadata.
  const result = await createPriceCappedV2Execution().warm({ conditionId })
  console.log(JSON.stringify({ source: 'polymarket-v2-preflight', ...result }))
}

void main().catch((error) => {
  console.error('[POLYMARKET-V2] preflight failed', error instanceof Error ? error.message : String(error))
  process.exit(1)
})
