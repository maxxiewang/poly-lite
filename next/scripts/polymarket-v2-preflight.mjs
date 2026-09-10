import { createPriceCappedV2Execution } from './polymarket-v2-execution.mjs'

function preflightFromArgs(args) {
  if (args.includes('--credentials-only')) return { credentialsOnly: true }
  const index = args.indexOf('--condition-id')
  const value = index >= 0 ? args[index + 1]?.trim() : null
  if (!value) throw new Error('Usage: npm run polymarket:v2-preflight -- --credentials-only | --condition-id <condition-id>')
  return { conditionId: value, credentialsOnly: false }
}

async function main() {
  const input = preflightFromArgs(process.argv.slice(2))
  // This intentionally performs no createOrder/createAndPost call. With no
  // configured L2 credentials it may derive, or once create, the account's
  // CLOB API key before warming public market metadata.
  const execution = createPriceCappedV2Execution()
  const result = input.credentialsOnly
    ? await execution.ensureCredentials()
    : await execution.warm({ conditionId: input.conditionId })
  console.log(JSON.stringify({ source: 'polymarket-v2-preflight', ...result }))
}

void main().catch((error) => {
  console.error('[POLYMARKET-V2] preflight failed', error instanceof Error ? error.message : String(error))
  process.exit(1)
})
