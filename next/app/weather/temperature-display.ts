export type TemperatureUnit = 'C' | 'F'

export function temperatureInUnit(celsius: number, unit: TemperatureUnit) {
  return unit === 'F' ? celsius * 9 / 5 + 32 : celsius
}

export function formatTemperature(celsius: number | null | undefined, unit: TemperatureUnit) {
  return celsius == null ? '—' : `${temperatureInUnit(celsius, unit).toFixed(1)}°${unit}`
}

type TemperatureBand = { lower: number; upper: number; label: string }

function marketBand(label: string, unit: TemperatureUnit): TemperatureBand | null {
  const match = label.trim().replaceAll('−', '-').match(/^(-?\d+)(?:\s*(?:°\s*([CF])\s*)?[-–—]\s*(-?\d+))?\s*°\s*([CF])(?:\s+or\s+(below|lower|higher|above))?$/i)
  if (!match) return null
  const [, first, firstUnit, last, lastUnit, direction] = match
  if (lastUnit.toUpperCase() !== unit || (firstUnit && firstUnit.toUpperCase() !== unit)) return null
  const low = Number(first)
  const high = Number(last ?? first)
  if (high < low || (last && direction)) return null
  if (/below|lower/i.test(direction ?? '')) return { lower: -Infinity, upper: high + 0.5, label: `≤${high}°${unit}` }
  if (/higher|above/i.test(direction ?? '')) return { lower: low - 0.5, upper: Infinity, label: `≥${low}°${unit}` }
  return { lower: low - 0.5, upper: high + 0.5, label: low === high ? `${low}°${unit}` : `${low}–${high}°${unit}` }
}

/** Use the actual mutually exclusive market bands where the complete set is available. */
export function marketTemperatureAxis(values: readonly number[], marketLabels: readonly string[], unit: TemperatureUnit) {
  const referenceWidth = unit === 'F' ? 2 : 1
  const parsed = marketLabels.map((label) => marketBand(label, unit))
  const bands = parsed.filter((band): band is TemperatureBand => band !== null).sort((a, b) => a.lower - b.lower)
  const actual = bands.length > 1 && bands.length === parsed.length && bands[0].lower === -Infinity && bands.at(-1)?.upper === Infinity &&
    bands.every((band, index) => index === 0 || band.lower === bands[index - 1].upper)

  // The input is in display degrees, with padding for the curve and peak labels.
  const dataMin = Math.min(...values) - 1
  const dataMax = Math.max(...values) + 1
  let minimum = Math.floor(dataMin + 0.5) - 0.5
  let maximum = Math.ceil(dataMax + 0.5) - 0.5

  if (actual) {
    const visible = bands.filter((band) => band.upper > minimum && band.lower < maximum)
    const first = visible[0]
    const last = visible[visible.length - 1]
    if (Number.isFinite(first.lower) && Number.isFinite(first.upper)) minimum = first.lower
    if (Number.isFinite(last.lower) && Number.isFinite(last.upper)) maximum = last.upper
    return { minimum, maximum, actual, referenceWidth, bands: visible.map((band) => ({ ...band, lower: Math.max(band.lower, minimum), upper: Math.min(band.upper, maximum) })) }
  }

  // A known two-degree range also identifies the alignment (even or odd start).
  const anchor = bands.find((band) => band.upper - band.lower === referenceWidth)?.lower ?? -0.5
  minimum = anchor + referenceWidth * Math.floor((minimum - anchor) / referenceWidth)
  maximum = anchor + referenceWidth * Math.ceil((maximum - anchor) / referenceWidth)
  return { minimum, maximum, actual, referenceWidth, bands: Array.from({ length: (maximum - minimum) / referenceWidth }, (_, index) => {
    const lower = minimum + index * referenceWidth
    const upper = lower + referenceWidth
    const label = referenceWidth === 1 ? `${lower + 0.5}°${unit}` : `${lower + 0.5}–${upper - 0.5}°${unit}`
    return { lower, upper, label }
  }) }
}
