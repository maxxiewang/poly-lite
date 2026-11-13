/** Log only classified metadata, never messages, URLs, response bodies or credentials. */
export function stopErrorDetails(error: unknown) {
  const e = error as { name?: unknown; code?: unknown; status?: unknown; message?: unknown; cause?: unknown } | null
  const cause = e?.cause as { code?: unknown } | null
  const name = typeof e?.name === 'string' && ['Error','TypeError','SyntaxError','TimeoutError','AbortError','SqliteError','ApiError','RequestRejectedError','OrderNotSentError'].includes(e.name) ? e.name : 'Error'
  const code = [e?.code,cause?.code].find(v => typeof v === 'string' && /^(?:SQLITE_[A-Z_]+|UND_ERR_[A-Z_]+|E(?:CONNRESET|CONNREFUSED|TIMEDOUT|NOTFOUND|AI_AGAIN|PIPE|ACCES)|ERR_TLS_[A-Z_]+|CERT_[A-Z_]+|UNABLE_TO_[A-Z_]+|DEPTH_ZERO_SELF_SIGNED_CERT)$/.test(v)) as string | undefined
  const status = typeof e?.status === 'number' && Number.isInteger(e.status) && e.status >= 100 && e.status <= 599 ? e.status : undefined
  const message = typeof e?.message === 'string' ? e.message : ''
  const reason = /^(?:market_identity_missing|market_identity_mismatch|positions_snapshot_may_be_truncated|positions_invalid_payload|positions_invalid_row|positions_invalid_pagination|positions_changed_during_pagination|positions_page_limit_exceeded|invalid_book|stale_book|invalid_bid|invalid_market_precision|http_\d{3})$/.test(message)
    ? message : name === 'TimeoutError' || name === 'AbortError' ? 'request_timeout'
      : name === 'SyntaxError' ? 'invalid_json' : code?.startsWith('SQLITE_') ? 'storage_error'
        : code || (name === 'TypeError' && message === 'fetch failed' ? 'network_error' : 'request_failed')
  return { reason,errorName:name,...(code && { errorCode:code }),...(status && { httpStatus:status }) }
}
