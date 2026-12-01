const formatters = new Map<string, Intl.DateTimeFormat>()

export function localForecastTime(value: string, timezone: string) {
  const instant = new Date(value)
  if (Number.isNaN(instant.getTime())) return null
  let formatter = formatters.get(timezone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    formatters.set(timezone, formatter)
  }
  const parts = formatter.formatToParts(instant)
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}`
}

/** City-local label of the next forecast hour, including offset changes and day rollover. */
export function nextForecastHour(capturedAtUtc: string, capturedAtLocal: string, timezone: string) {
  const minutesToHour = 60 - Number(capturedAtLocal.slice(14, 16))
  const instant = Date.parse(capturedAtUtc) + minutesToHour * 60_000
  return Number.isFinite(instant) ? localForecastTime(new Date(instant).toISOString(), timezone) : null
}
