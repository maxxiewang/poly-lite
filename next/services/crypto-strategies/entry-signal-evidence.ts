/** Optional JSON evidence; old tables and malformed legacy rows remain readable. */
export function entrySignalEvidence(raw: unknown): { signalOutcome: 'UP' | 'DOWN' | null; signalObservedAsk: number | null } {
  const missing = { signalOutcome: null, signalObservedAsk: null }
  if (typeof raw !== 'string') return missing
  try {
    const entry = JSON.parse(raw)
    if (!entry || typeof entry !== 'object' || (entry.signalOutcome !== 'UP' && entry.signalOutcome !== 'DOWN')) return missing
    return {
      signalOutcome: entry.signalOutcome,
      signalObservedAsk: typeof entry.signalObservedAsk === 'number' && Number.isFinite(entry.signalObservedAsk)
        && entry.signalObservedAsk > 0 && entry.signalObservedAsk < 1 ? entry.signalObservedAsk : null,
    }
  } catch { return missing }
}
