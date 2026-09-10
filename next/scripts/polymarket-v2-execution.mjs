import { Chain, ClobClient, OrderType, Side, SignatureTypeV2 } from '@polymarket/clob-client-v2'
import { createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { polygon } from 'viem/chains'

const CLOB_HOST = 'https://clob.polymarket.com'

/**
 * @typedef {{
 *   getClobMarketInfo: (conditionId: string) => Promise<unknown>,
 *   getVersion: () => Promise<unknown>,
 *   createAndPostMarketOrder: (...args: any[]) => Promise<any>,
 * }} V2ExecutionClient
 */

function requireEnv(name, environment) {
  const value = environment[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

function configuredCredentials(environment) {
  const key = environment.POLYMARKET_API_KEY?.trim()
  const secret = environment.POLYMARKET_API_SECRET?.trim()
  const passphrase = environment.POLYMARKET_API_PASSPHRASE?.trim()
  if (!key && !secret && !passphrase) return null
  if (!key || !secret || !passphrase) throw new Error('POLYMARKET_API_KEY, POLYMARKET_API_SECRET, and POLYMARKET_API_PASSPHRASE must be configured together')
  return { key, secret, passphrase }
}

export function signatureTypeFromEnv(value) {
  const name = value?.trim().toUpperCase() || 'POLY_PROXY'
  const signatureType = SignatureTypeV2[name]
  if (typeof signatureType !== 'number') throw new Error('POLYMARKET_SIGNATURE_TYPE must be EOA, POLY_PROXY, POLY_GNOSIS_SAFE, or POLY_1271')
  return signatureType
}

function responseError(response) {
  const message = typeof response?.errorMsg === 'string' && response.errorMsg.trim()
    ? response.errorMsg
    : 'Polymarket CLOB v2 rejected the order'
  const error = new Error(message)
  error.name = 'RequestRejectedError'
  const status = Number(response?.status)
  if (Number.isFinite(status)) error.status = status
  return error
}

/**
 * Normalise the low-level v2 response into the shape consumed by the existing
 * durable audit ledgers.  A false response is never treated as an acceptance.
 */
export function normalizeV2OrderResponse(response, request) {
  if (!response || response.success !== true || typeof response.orderID !== 'string' || !response.orderID) throw responseError(response)
  return {
    orderId: response.orderID,
    status: response.status ?? null,
    executionAdapter: 'clob-client-v2',
    requestedAmountUsd: request.amount,
    maxSpendUsd: request.maxSpend,
    signedPrice: request.maxPrice,
    raw: response,
  }
}

/** @returns {Promise<V2ExecutionClient>} */
async function createV2Client(environment = process.env) {
  const rpcUrl = environment.POLYGON_RPC_URL?.trim()
  const account = privateKeyToAccount(requireEnv('POLYMARKET_PRIVATE_KEY', environment))
  const signer = createWalletClient({
    account,
    chain: polygon,
    transport: http(rpcUrl || undefined),
  })
  const options = {
    host: environment.POLYMARKET_HOST?.trim() || CLOB_HOST,
    chain: Chain.POLYGON,
    signer,
    funderAddress: environment.POLYMARKET_FUNDER_ADDRESS?.trim() || requireEnv('POLYMARKET_WALLET_ADDRESS', environment),
    signatureType: signatureTypeFromEnv(environment.POLYMARKET_SIGNATURE_TYPE),
    throwOnError: true,
  }
  const credentials = configuredCredentials(environment)
  if (credentials) return new ClobClient({ ...options, creds: credentials })

  // Key derivation is intentionally performed during warm-up, never in the
  // threshold-crossing path. The derived credentials stay in this daemon only.
  const unauthenticated = new ClobClient(options)
  const derived = await unauthenticated.createOrDeriveApiKey()
  return new ClobClient({ ...options, creds: derived })
}

/**
 * Dedicated execution adapter for threshold BUY FAKs. The service calls warm
 * as soon as Gamma has discovered a market, so tick size, neg-risk, fee data
 * and CLOB version are cached before a price crossing can occur.
 */
/**
 * @param {{ environment?: NodeJS.ProcessEnv, createClient?: (environment?: NodeJS.ProcessEnv) => Promise<V2ExecutionClient> }} options
 */
export function createPriceCappedV2Execution({ environment = process.env, createClient = createV2Client } = {}) {
  let clientPromise = null

  const getClient = () => {
    if (!clientPromise) {
      clientPromise = Promise.resolve(createClient(environment)).catch((error) => {
        clientPromise = null
        throw error
      })
    }
    return clientPromise
  }

  return {
    async warm({ conditionId }) {
      if (!conditionId || typeof conditionId !== 'string') throw new Error('conditionId is required')
      const client = await getClient()
      await Promise.all([
        client.getClobMarketInfo(conditionId),
        client.getVersion(),
      ])
      return { executionAdapter: 'clob-client-v2', conditionId, warmed: true }
    },

    async placeBuy({ tokenId, amount, maxSpend, maxPrice }) {
      if (!tokenId || typeof tokenId !== 'string') throw new Error('tokenId is required')
      for (const [name, value] of Object.entries({ amount, maxSpend, maxPrice })) {
        if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be positive`)
      }
      if (maxSpend < amount) throw new Error('maxSpend must be greater than or equal to amount')
      if (maxPrice >= 1) throw new Error('maxPrice must be between 0 and 1')

      const client = await getClient()
      const response = await client.createAndPostMarketOrder({
        tokenID: tokenId,
        side: Side.BUY,
        // This is the signed CLOB cap. Supplying it prevents v2 from reading
        // the order book to infer a market price at signal time.
        price: maxPrice,
        amount,
        // Keep the existing all-in cap semantics: v2 reduces signed notional
        // when amount plus calculated fees would exceed this budget.
        userUSDCBalance: maxSpend,
        orderType: OrderType.FAK,
      }, undefined, OrderType.FAK)
      return normalizeV2OrderResponse(response, { amount, maxSpend, maxPrice })
    },
  }
}
