export interface MadridNwpAnalysisResponse {
  success: boolean
  data?: {
    cityKey: 'madrid'
    cityName: 'Madrid'
    timezone: string
    generatedAt: string
    localDate: string
    thesis: string
    marketView: {
      high_temp_range_low_c: number | null
      high_temp_range_high_c: number | null
      high_temp_spread_c: number | null
    }
    metarRows: Array<{
      observed_at_utc: string
      observed_at_local: string
      temp_c: number | null
      raw_text: string
    }>
    models: Array<{
      modelKey: string
      modelLabel: string
      sourceApi: string
      docsUrl: string
      updateFrequencyHours: number
      current: {
        time: string | null
        temperature_2m: number | null
      }
      daily: {
        date: string
        temperature_2m_max: number | null
        temperature_2m_min: number | null
        diurnal_range_c: number | null
      } | null
      hourly: Array<{
        time: string
        temperature_2m: number | null
      }>
      nextHours: Array<{
        time: string
        temperature_2m: number | null
      }>
      intradayPeak: {
        peak_temp_c: number | null
        peak_time: string | null
        current_to_peak_delta_c: number | null
      }
      freshness: {
        latest_valid_time: string | null
        latest_valid_age_hours: number | null
        expected_update_interval_hours: number
        status: 'fresh' | 'aging' | 'stale' | 'unknown'
        note: string
      }
    }>
  }
  error?: string
  detail?: string
}

export interface BuenosAiresNwpAnalysisResponse {
  success: boolean
  data?: {
    cityKey: 'buenos_aires'
    cityName: 'Buenos Aires'
    timezone: string
    generatedAt: string
    localDate: string
    thesis: string
    marketView: {
      high_temp_range_low_c: number | null
      high_temp_range_high_c: number | null
      high_temp_spread_c: number | null
    }
    metarRows: Array<{
      observed_at_utc: string
      observed_at_local: string
      temp_c: number | null
      raw_text: string
    }>
    models: Array<{
      modelKey: string
      modelLabel: string
      sourceApi: string
      docsUrl: string
      updateFrequencyHours: number
      current: {
        time: string | null
        temperature_2m: number | null
      }
      daily: {
        date: string
        temperature_2m_max: number | null
        temperature_2m_min: number | null
        diurnal_range_c: number | null
      } | null
      hourly: Array<{
        time: string
        temperature_2m: number | null
      }>
      nextHours: Array<{
        time: string
        temperature_2m: number | null
      }>
      intradayPeak: {
        peak_temp_c: number | null
        peak_time: string | null
        current_to_peak_delta_c: number | null
      }
      freshness: {
        latest_valid_time: string | null
        latest_valid_age_hours: number | null
        expected_update_interval_hours: number
        status: 'fresh' | 'aging' | 'stale' | 'unknown'
        note: string
      }
    }>
  }
  error?: string
  detail?: string
}

export interface TorontoNwpAnalysisResponse {
  success: boolean
  data?: {
    cityKey: 'toronto'
    cityName: 'Toronto'
    timezone: string
    generatedAt: string
    localDate: string
    thesis: string
    marketView: {
      high_temp_range_low_c: number | null
      high_temp_range_high_c: number | null
      high_temp_spread_c: number | null
    }
    metarRows: Array<{
      observed_at_utc: string
      observed_at_local: string
      temp_c: number | null
      raw_text: string
    }>
    models: Array<{
      modelKey: string
      modelLabel: string
      sourceApi: string
      docsUrl: string
      updateFrequencyHours: number
      current: {
        time: string | null
        temperature_2m: number | null
      }
      daily: {
        date: string
        temperature_2m_max: number | null
        temperature_2m_min: number | null
        diurnal_range_c: number | null
      } | null
      hourly: Array<{
        time: string
        temperature_2m: number | null
      }>
      nextHours: Array<{
        time: string
        temperature_2m: number | null
      }>
      intradayPeak: {
        peak_temp_c: number | null
        peak_time: string | null
        current_to_peak_delta_c: number | null
      }
      freshness: {
        latest_valid_time: string | null
        latest_valid_age_hours: number | null
        expected_update_interval_hours: number
        status: 'fresh' | 'aging' | 'stale' | 'unknown'
        note: string
      }
    }>
  }
  error?: string
  detail?: string
}
