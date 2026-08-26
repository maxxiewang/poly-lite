import { parseTemperatureBucket } from '@/services/metar-trader/metar-temperature-state'

export type FuseMarketQuoteSnapshot = {
  bestBid: number | null
  bestAsk: number | null
  updatedAt: number | null
  connected: boolean
}

export type FuseMarketLadderLine = {
  label: string
  yesAssetId: string
  noAssetId: string
  yes: FuseMarketQuoteSnapshot
  no: FuseMarketQuoteSnapshot
}

export type FuseMarketLadderSnapshot = {
  capturedAt: string
  lines: FuseMarketLadderLine[]
}

export type FuseMarketWindowSnapshot = {
  capturedAt: string
  centerNoAssetId: string
  centerLabel: string | null
  requestedLowerCount: number
  requestedUpperCount: number
  lines: Array<FuseMarketLadderLine & { relativeOffset: number }>
}

type MarketLine = { label: string; yesAssetId: string; noAssetId: string }
type MarketQuote = Partial<FuseMarketQuoteSnapshot> | null | undefined

const emptyQuote = (): FuseMarketQuoteSnapshot => ({
  bestBid: null,
  bestAsk: null,
  updatedAt: null,
  connected: false,
})

function normalizeQuote(quote: MarketQuote): FuseMarketQuoteSnapshot {
  if (!quote) return emptyQuote()
  return {
    bestBid: quote.bestBid != null && Number.isFinite(quote.bestBid) ? quote.bestBid : null,
    bestAsk: quote.bestAsk != null && Number.isFinite(quote.bestAsk) ? quote.bestAsk : null,
    updatedAt: quote.updatedAt != null && Number.isFinite(quote.updatedAt) ? quote.updatedAt : null,
    connected: Boolean(quote.connected),
  }
}

/** Capture every event line from the same in-memory feed read. */
export function captureFuseMarketLadder(
  lines: ReadonlyArray<MarketLine>,
  getQuote: (assetId: string) => MarketQuote,
  capturedAt = new Date().toISOString(),
): FuseMarketLadderSnapshot {
  return {
    capturedAt,
    lines: lines.map((line) => ({
      label: line.label,
      yesAssetId: line.yesAssetId,
      noAssetId: line.noAssetId,
      yes: normalizeQuote(getQuote(line.yesAssetId)),
      no: normalizeQuote(getQuote(line.noAssetId)),
    })),
  }
}

/**
 * Select two colder buckets, the held bucket, and three warmer buckets.
 * Sorting uses parsed bucket boundaries rather than Gamma/API array order.
 */
export function selectFuseMarketWindow(
  ladder: FuseMarketLadderSnapshot | null | undefined,
  centerNoAssetId: string,
  lowerCount = 2,
  upperCount = 3,
): FuseMarketWindowSnapshot | null {
  if (!ladder?.lines.length || !centerNoAssetId) return null
  const centerLine = ladder.lines.find((line) => line.noAssetId === centerNoAssetId)
  if (!centerLine) return null
  const centerBucket = parseTemperatureBucket(centerLine.label)
  if (!centerBucket) {
    return {
      capturedAt: ladder.capturedAt,
      centerNoAssetId,
      centerLabel: centerLine.label,
      requestedLowerCount: lowerCount,
      requestedUpperCount: upperCount,
      lines: [{ ...centerLine, relativeOffset: 0 }],
    }
  }

  const ordered = ladder.lines
    .map((line) => ({ line, bucket: parseTemperatureBucket(line.label) }))
    .filter((item): item is { line: FuseMarketLadderLine; bucket: NonNullable<ReturnType<typeof parseTemperatureBucket>> } => (
      item.bucket != null && item.bucket.unit === centerBucket.unit
    ))
    .sort((left, right) => (
      left.bucket.lowerInclusive - right.bucket.lowerInclusive
      || left.bucket.upperExclusive - right.bucket.upperExclusive
      || left.line.label.localeCompare(right.line.label)
    ))
  const centerIndex = ordered.findIndex((item) => item.line.noAssetId === centerNoAssetId)
  if (centerIndex < 0) return null
  const start = Math.max(0, centerIndex - Math.max(0, lowerCount))
  const end = Math.min(ordered.length, centerIndex + Math.max(0, upperCount) + 1)
  return {
    capturedAt: ladder.capturedAt,
    centerNoAssetId,
    centerLabel: centerLine.label,
    requestedLowerCount: lowerCount,
    requestedUpperCount: upperCount,
    lines: ordered.slice(start, end).map((item, index) => ({
      ...item.line,
      relativeOffset: start + index - centerIndex,
    })),
  }
}
