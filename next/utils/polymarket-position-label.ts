export type PolymarketPositionLabel = {
  city: string | null
  temperatureBucket: string | null
  dateLabel: string | null
  isTemperatureMarket: boolean
}

function normalizeTemperatureBucket(value: string) {
  return value
    .trim()
    .replace(/(\d)\s*°?\s*([CF])\b/gi, (_, number: string, unit: string) => `${number}°${unit.toUpperCase()}`)
}

/**
 * Turns a Polymarket weather question into the three labels used by the
 * positions overview, while leaving unrelated markets on the fallback path.
 */
export function parsePolymarketPositionLabel(title: string): PolymarketPositionLabel {
  const normalized = title.trim().replace(/\?$/, '')
  const match = normalized.match(
    /^Will the (?:highest|lowest) temperature in (.+?) be (.+?)(?:\s+on\s+([A-Za-z]+\s+\d{1,2}(?:,\s*\d{4})?))?$/i,
  )

  if (!match) {
    return { city: null, temperatureBucket: null, dateLabel: null, isTemperatureMarket: false }
  }

  return {
    city: match[1].trim(),
    temperatureBucket: normalizeTemperatureBucket(match[2]),
    dateLabel: match[3]?.trim() ?? null,
    isTemperatureMarket: true,
  }
}
