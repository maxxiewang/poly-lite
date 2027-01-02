/** Only transient request failures delay the next attempt; strategy rejections never do. */
export function requestBackoffUntil(event: string, fields: Record<string, unknown>, now: number): number | undefined {
  if (event !== 'execution_skipped' || fields.retryablePreSubmit !== true ||
      !['history_refresh', 'gamma_read', 'final_book_read', 'execution_warm'].includes(String(fields.stage))) return
  const retryAfter = typeof fields.retryNotBefore === 'number' && Number.isFinite(fields.retryNotBefore)
    ? fields.retryNotBefore : now
  return Math.max(now + 1_000, retryAfter)
}
