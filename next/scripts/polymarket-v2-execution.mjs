import { AssetType, Chain, ClobClient, OrderType, Side, SignatureTypeV2 } from '@polymarket/clob-client-v2'
import { createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { polygon } from 'viem/chains'

const CLOB_HOST = 'https://clob.polymarket.com'

/**
 * @typedef {{
 *   getClobMarketInfo: (conditionId: string) => Promise<unknown>,
 *   getVersion: () => Promise<unknown>,
 *   createAndPostMarketOrder: (...args: any[]) => Promise<any>,
 *   createMarketOrder?: (...args: any[]) => Promise<any>,
 *   postOrder?: (...args: any[]) => Promise<any>,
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

function userWsCredentials(credentials) {
  const apiKey = credentials?.key?.trim()
  const secret = credentials?.secret?.trim()
  const passphrase = credentials?.passphrase?.trim()
  if (!apiKey || !secret || !passphrase) throw new Error('CLOB v2 returned incomplete L2 API credentials')
  return { apiKey, secret, passphrase }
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
  error.entryStage = 'response'
  const status = Number(response?.status)
  if (Number.isFinite(status)) error.status = status
  return error
}

/**
 * L2 credentials are durable account credentials, not per-order state.  Most
 * production wallets already have one, so derive it first.  The v2 SDK's
 * createOrDeriveApiKey() tries creation first and does not fall back when the
 * create endpoint itself rejects (for example, for an existing key).
 */
export async function deriveOrCreateV2Credentials(client) {
  try {
    return await client.deriveApiKey()
  } catch (deriveError) {
    try {
      return await client.createApiKey()
    } catch (createError) {
      const deriveMessage = deriveError instanceof Error ? deriveError.message : String(deriveError)
      const createMessage = createError instanceof Error ? createError.message : String(createError)
      throw new Error(`CLOB v2 L2 credential provisioning failed (derive: ${deriveMessage}; create: ${createMessage})`)
    }
  }
}

/**
 * Resolve credentials for the authenticated CLOB User WS during worker start-up.
 * @param {{ environment?: NodeJS.ProcessEnv, createUnauthenticatedClient?: (environment?: NodeJS.ProcessEnv) => Promise<any> }} [options]
 */
export async function resolveV2UserWsCredentials({ environment = process.env, createUnauthenticatedClient } = {}) {
  const configured = configuredCredentials(environment)
  if (configured) return userWsCredentials(configured)
  if (typeof createUnauthenticatedClient !== 'function') {
    const options = createV2ClientOptions(environment)
    createUnauthenticatedClient = () => new ClobClient(options)
  }
  return userWsCredentials(await deriveOrCreateV2Credentials(await createUnauthenticatedClient(environment)))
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

function normalizeV2ExecutionResponse(response, fields = {}) {
  if (response?.success === false) throw responseError(response)
  if (!response || response.success !== true || typeof response.orderID !== 'string' || !response.orderID) throw new Error('unknown_execution_response')
  return { orderId: response.orderID, status: response.status ?? null, executionAdapter: 'clob-client-v2', ...fields, raw: response }
}

/**
 * @param {ReturnType<typeof createPriceCappedV2Execution>} execution
 * @param {{ tokenId: string, deadlineMs: number, conditionId: string, signingVersion?: 2 | 3,
 *   amount: number, maxSpend: number, maxPrice: number, gtd: { price: number, shares: number, expiresAt: number } }} input
 */
export async function submitWeatherEntryPair(execution, { tokenId, deadlineMs, conditionId, signingVersion, amount, maxSpend, maxPrice, gtd }) {
  if (!Number.isFinite(deadlineMs) || typeof conditionId !== 'string' || !conditionId) {
    throw Object.assign(new Error('weather_entry_pair_requires_guard'), { name: 'OrderNotSentError' })
  }
  async function outcome(submit) {
    try {
      const { orderId, status } = await submit()
      return { orderId, status }
    } catch (error) {
      const code = error?.data?.code ?? error?.code
      return {
        error: ['OrderNotSentError', 'RequestRejectedError'].includes(error?.name) ? 'rejected' : 'unknown',
        signingVersion, stage: error?.entryStage,
        httpStatus: Number.isInteger(error?.status) ? error.status : undefined,
        errorCode: typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : undefined,
      }
    }
  }
  const [fak, limit] = await Promise.all([
    outcome(() => execution.placeBuy({ tokenId, amount, maxSpend, maxPrice, deadlineMs, conditionId, signingVersion })),
    outcome(() => execution.placeLimit({ signingVersion, tokenId, side: 'BUY', price: gtd.price, size: gtd.shares,
      // The venue expires GTD one minute before the submitted timestamp.
      expiration: gtd.expiresAt + 60, postOnly: true, deadlineMs, conditionId })),
  ])
  return { fak, gtd: limit }
}

/** @returns {Promise<V2ExecutionClient>} */
function createV2ClientOptions(environment = process.env) {
  const rpcUrl = environment.POLYGON_RPC_URL?.trim()
  const account = privateKeyToAccount(requireEnv('POLYMARKET_PRIVATE_KEY', environment))
  const signer = createWalletClient({
    account,
    chain: polygon,
    transport: http(rpcUrl || undefined),
  })
  return {
    host: environment.POLYMARKET_HOST?.trim() || CLOB_HOST,
    chain: Chain.POLYGON,
    signer,
    funderAddress: environment.POLYMARKET_FUNDER_ADDRESS?.trim() || requireEnv('POLYMARKET_WALLET_ADDRESS', environment),
    signatureType: signatureTypeFromEnv(environment.POLYMARKET_SIGNATURE_TYPE),
    throwOnError: true,
    retryOnError: false,
  }
}

async function createV2Client(environment = process.env) {
  const options = createV2ClientOptions(environment)
  const credentials = configuredCredentials(environment)
  if (credentials) return new ClobClient({ ...options, creds: credentials })

  // Credential provisioning is performed during warm-up, never in the
  // threshold-crossing path. The credentials stay in this daemon only.
  const unauthenticated = new ClobClient(options)
  const creds = await deriveOrCreateV2Credentials(unauthenticated)
  return new ClobClient({ ...options, creds })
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
  const warmedConditions = new Map()
  let clientPromise = null
  let userWsCredentialsPromise = null

  const getClient = () => {
    if (!clientPromise) {
      clientPromise = Promise.resolve(createClient(environment)).catch((error) => {
        clientPromise = null
        throw error
      })
    }
    return clientPromise
  }
  const getUserWsCredentials = () => {
    if (!userWsCredentialsPromise) {
      userWsCredentialsPromise = resolveV2UserWsCredentials({ environment }).catch((error) => {
        userWsCredentialsPromise = null
        throw error
      })
    }
    return userWsCredentialsPromise
  }

  return {
    /** Resolve User-WS auth before a market session; it never reads a book or submits an order. */
    userWsCredentials: () => getUserWsCredentials(),
    /** Authenticate/provision L2 credentials without reading a market or placing an order. */
    async ensureCredentials() {
      await getClient()
      return { executionAdapter: 'clob-client-v2', credentialsReady: true }
    },

    async warm({ conditionId }) {
      if (!conditionId || typeof conditionId !== 'string') throw new Error('conditionId is required')
      const client = await getClient()
      const [, version] = await Promise.all([
        client.getClobMarketInfo(conditionId),
        client.getVersion(),
      ])
      warmedConditions.set(conditionId, version)
      return { executionAdapter: 'clob-client-v2', conditionId, warmed: true }
    },

    /** @param {{ tokenId: string, amount: number, maxSpend: number, maxPrice: number, deadlineMs?: number, conditionId?: string, signingVersion?: 2 | 3 }} input */
    async placeBuy({ tokenId, amount, maxSpend, maxPrice, deadlineMs, conditionId, signingVersion }) {
      if (!tokenId || typeof tokenId !== 'string') throw new Error('tokenId is required')
      for (const [name, value] of Object.entries({ amount, maxSpend, maxPrice })) {
        if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be positive`)
      }
      if (maxSpend < amount) throw new Error('maxSpend must be greater than or equal to amount')
      if (maxPrice >= 1) throw new Error('maxPrice must be between 0 and 1')

      const client = await getClient()
      if (deadlineMs !== undefined) {
        if (!Number.isFinite(deadlineMs) || Date.now() >= deadlineMs) throw new Error('hold BUY blocked: market window ended')
        if (!conditionId || !warmedConditions.has(conditionId)) throw new Error('hold BUY blocked: execution daemon has not warmed this market')
      }
      const request = {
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
      }
      let response
      if (deadlineMs !== undefined) {
        if (!client.createMarketOrder || !client.postOrder) throw new Error('guarded hold BUY requires V2 signing and posting methods')
        let signed
        try { signed = await client.createMarketOrder(request, { version: signingVersion ?? warmedConditions.get(conditionId) }) }
        catch (error) { throw Object.assign(error instanceof Error ? error : new Error('signing_failed'), { entryStage: 'sign' }) }
        if (Date.now() >= deadlineMs) throw new Error('hold BUY blocked: market window ended during signing')
        // One POST only: do not use the SDK convenience method's implicit
        // version-update retry for a market whose one-entry claim is consumed.
        try { response = await client.postOrder(signed, OrderType.FAK, false, false) }
        catch (error) { throw Object.assign(error instanceof Error ? error : new Error('post_failed'), { entryStage: 'post' }) }
      } else response = await client.createAndPostMarketOrder(request, signingVersion ? { version: signingVersion } : undefined, OrderType.FAK)
      return normalizeV2OrderResponse(response, { amount, maxSpend, maxPrice })
    },

    /** @param {{ tokenId: string, shares: number, minPrice: number, orderType?: string, singlePost?: boolean, signingVersion?: 2 | 3 }} input */
    async placeSell({ tokenId, shares, minPrice, orderType = OrderType.FAK, singlePost = false, signingVersion = undefined }) {
      if (!tokenId || typeof tokenId !== 'string') throw new Error('tokenId is required')
      if (!Number.isFinite(shares) || shares <= 0) throw new Error('shares must be positive')
      if (!Number.isFinite(minPrice) || minPrice <= 0 || minPrice >= 1) throw new Error('minPrice must be between 0 and 1')
      const client = await getClient()
      // Supplying a signed price avoids an order-book lookup in the hot path
      // and guarantees this FAK never matches below the configured floor.
      const request = { tokenID: tokenId, side: Side.SELL, price: minPrice, amount: shares, orderType }
      let response
      if (singlePost) {
        // A durable stop attempt must produce at most one POST, without SDK retry.
        let signed
        try { signed = await client.createMarketOrder(request, signingVersion ? { version: signingVersion } : undefined) }
        catch (error) { throw Object.assign(error instanceof Error ? error : new Error('signing_failed'), { name: 'OrderNotSentError' }) }
        try { response = await client.postOrder(signed, orderType, false, false) }
        catch (error) {
          if (error?.name === 'ApiError' && [400,401,403,404,422,429].includes(error.status)) error.name = 'RequestRejectedError'
          throw error
        }
      } else response = await client.createAndPostMarketOrder(request, signingVersion ? { version: signingVersion } : undefined, orderType)
      return normalizeV2ExecutionResponse(response, { requestedShares: shares, minPrice })
    },

    /** @param {{ tokenId: string, side: string, price: number, size: number, expiration: number, postOnly?: boolean, deadlineMs?: number, conditionId?: string, signingVersion?: 2 | 3 }} input */
    async placeLimit({ tokenId, side, price, size, expiration, postOnly = false, deadlineMs, conditionId, signingVersion = undefined }) {
      if (!tokenId || typeof tokenId !== 'string') throw new Error('tokenId is required')
      if (!Number.isFinite(price) || price <= 0 || price >= 1) throw new Error('price must be between 0 and 1')
      if (!Number.isFinite(size) || size <= 0) throw new Error('size must be positive')
      if (!Number.isInteger(expiration) || expiration <= Math.floor(Date.now() / 1000) + 180) throw new Error('expiration must be at least 3 minutes in the future')
      const client = await getClient()
      const request = { tokenID: tokenId, side: side === 'SELL' ? Side.SELL : Side.BUY, price, size, expiration }
      let response
      if (deadlineMs === undefined) response = await client.createAndPostOrder(request, signingVersion ? { version: signingVersion } : undefined, OrderType.GTD, postOnly)
      else {
        let signed
        try {
          if (Date.now() >= deadlineMs || !warmedConditions.has(conditionId)) throw new Error('GTD submission window expired or market not warmed')
          signed = await client.createOrder(request, { version: signingVersion ?? warmedConditions.get(conditionId) })
          if (Date.now() >= deadlineMs) throw new Error('GTD submission window ended during signing')
        } catch (error) {
          throw Object.assign(error instanceof Error ? error : new Error('gtd_signing_failed'), { name: 'OrderNotSentError', entryStage: 'sign' })
        }
        try { response = await client.postOrder(signed, OrderType.GTD, postOnly, false) }
        catch (error) {
          if (error?.name === 'ApiError' && [400,401,403,404,422,429].includes(error.status)) error.name = 'RequestRejectedError'
          throw Object.assign(error instanceof Error ? error : new Error('post_failed'), { entryStage: 'post' })
        }
      }
      return normalizeV2ExecutionResponse(response, { requestedShares: size, signedPrice: price })
    },

    async getTokenBalance(tokenId, signingVersion) {
      if (!tokenId || typeof tokenId !== 'string') throw new Error('tokenId required')
      const result = await (await getClient()).getBalanceAllowance({ asset_type: signingVersion === 3 ? 'CONDITIONAL-V2' : AssetType.CONDITIONAL, token_id: tokenId })
      const balance = Number(result.balance)
      if (!Number.isFinite(balance) || balance < 0) throw new Error('invalid_conditional_balance')
      return { shares: balance / 1_000_000 }
    },
    async getOrder(orderId) { return (await getClient()).getOrder(orderId) },
    /** @param {string} tokenId */
    async getOpenOrders(tokenId) {
      if (!/^\d+$/.test(tokenId)) throw new Error('invalid_open_orders_token')
      // Use the same token-to-market endpoint as the CLOB SDK. It also
      // resolves closed markets, where an order book may no longer exist.
      const response = await fetch(`${CLOB_HOST}/markets-by-token/${tokenId}`, { signal: AbortSignal.timeout(2_000) })
      if (!response.ok) throw Object.assign(new Error('open_orders_market_http_error'), { status: response.status })
      const market = await response.json()
      if (typeof market?.condition_id !== 'string' || !/^0x[0-9a-f]{64}$/i.test(market.condition_id) ||
          (market.primary_token_id !== tokenId && market.secondary_token_id !== tokenId)) {
        throw new Error('invalid_open_orders_market')
      }
      return (await getClient()).getOpenOrders({ market: market.condition_id, asset_id: tokenId })
    },
    async getTrades(tokenId) { return (await getClient()).getTrades({ asset_id: tokenId }) },
    async cancelOrder(orderId) { return (await getClient()).cancelOrder({ orderID: orderId }) },
    async cancelTokenOrders(tokenId) { return (await getClient()).cancelMarketOrders({ asset_id: tokenId }) },
  }
}
