// Gamma is authoritative for the protocol, even when both ID lists are present.
/** @returns {{ ids: string[], signingVersion: 2 | 3 }} */
export function marketTradingAssets(market) {
  if (market?.version !== 'v1' && market?.version !== 'v2') throw new Error('unsupported_market_version')
  const raw = market.version === 'v2' ? market.positionIds : market.clobTokenIds
  const ids = typeof raw === 'string' ? JSON.parse(raw) : raw
  if (!Array.isArray(ids) || !ids.length || !ids.every(id => typeof id === 'string' && /^\d+$/.test(id)) ||
      new Set(ids).size !== ids.length) throw new Error('invalid_market_asset_ids')
  return { ids, signingVersion: market.version === 'v2' ? 3 : 2 }
}

// Token-only callers include manual orders and stop cohorts persisted before V2.
export function createSigningVersionLookup(request = fetch) {
  const versions = new Map()
  return async function signingVersionFor(token, conditionId) {
    const cached = versions.get(token)
    if (cached) {
      if (conditionId && conditionId !== cached.conditionId) throw new Error('market_identity_mismatch')
      return cached.signingVersion
    }
    if (!/^\d+$/.test(token)) throw new Error('invalid_market_asset_id')
    if (!conditionId) {
      const response = await request('https://clob.polymarket.com/markets-by-token/' + token, { signal: AbortSignal.timeout(2000) })
      if (!response.ok) throw new Error('market_by_token_http_' + response.status)
      conditionId = (await response.json()).condition_id
    }
    if (!/^0x[0-9a-f]{64}$/i.test(conditionId)) throw new Error('invalid_market_condition')
    const response = await request('https://gamma-api.polymarket.com/markets?condition_ids=' + conditionId, { signal: AbortSignal.timeout(3000) })
    if (!response.ok) throw new Error('market_protocol_http_' + response.status)
    const markets = await response.json()
    if (!Array.isArray(markets) || markets.length !== 1 || markets[0]?.conditionId !== conditionId) throw new Error('market_identity_mismatch')
    const { ids, signingVersion } = marketTradingAssets(markets[0])
    if (!ids.includes(token)) throw new Error('market_asset_mismatch')
    if (versions.size >= 4096) versions.clear()
    for (const id of ids) versions.set(id, { conditionId, signingVersion })
    return signingVersion
  }
}
