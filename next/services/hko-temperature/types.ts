export type HkoTemperatureReading = {
  sourceReadingAtHkt: string
  sourceReadingAtIso: string
  temperature: number | null
  maxTemperature: number | null
  minTemperature: number | null
  rawHkoRow: string
}

export type HkoTemperaturePollResult = {
  requestedAt: string
  respondedAt: string
  latencyMs: number
  httpStatus: number
  sourceReadingHeader: string
  reading: HkoTemperatureReading
}

export type HkoTemperaturePollStatus = {
  activeWindowKey: string | null
  activeWindowLabel: string | null
  activeWindowCompleted: boolean
  activeWindowDisabled: boolean
  lastPollAt: string | null
  lastSourceReadingAt: string | null
  lastError: string | null
  requestCount: number
}
