export type MadisCurveRow = {
  station: string
  observedAtUtc: string
  observedAtLocal: string
  receivedAtUtc: string
  receivedAtLocal: string
  firstSeenAtUtc: string
  firstSeenAtLocal: string
  updatedAtUtc: string
  tempC: number
  wholeDegree: boolean
  quality: 'C' | 'S' | 'V'
}

export type MadisCurveResponse = {
  cityId: number
  station: string
  date: string
  rows: MadisCurveRow[]
  checkedAtUtc: string | null
  lastSuccessAtUtc: string | null
  collectorError: string | null
  stale: boolean
}
