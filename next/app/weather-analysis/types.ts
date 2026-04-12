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

export interface BeijingNwpAnalysisResponse {
  success: boolean
  data?: {
    cityKey: 'beijing'
    cityName: 'Beijing'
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
    geovisChinaSource: {
      label: string
      location: string
      daily: {
        date: string
        temperature_2m_max: number | null
        peak_time: string | null
        current_to_peak_delta_c: number | null
      } | null
      current: {
        time: string | null
        weather: string | null
        temperature_2m: number | null
        dew_point_2m: number | null
        wind_speed_10m: number | null
        wind_direction_10m: number | null
        cloud_cover: number | null
        precipitation_1h: number | null
        pressure_hpa: number | null
        visibility_m: number | null
        radiation_wm2: number | null
      } | null
      nextHours: Array<{
        time: string
        weather: string | null
        temperature_2m: number | null
        dew_point_2m: number | null
        wind_speed_10m: number | null
        wind_direction_10m: number | null
        cloud_cover: number | null
        precipitation_1h: number | null
        pressure_hpa: number | null
        visibility_m: number | null
      }>
    } | null
  }
  error?: string
  detail?: string
}

export interface BeijingLlmAnalyzeResponse {
  success: boolean
  data?: {
    analysis: {
      analysis_allowed: boolean
      blocking_reason: string
      action?: 'NO_LOW' | 'NO_HIGH' | 'SKIP'
      chain_assessment: {
        summary: string
        confidence: 'low' | 'medium' | 'high'
        model_trust: 'low' | 'medium' | 'high'
        time_window_status: 'optimal' | 'degraded' | 'expired' | 'pre_window'
        anchor_station: string
      }
      supporting_evidence: string[]
      disruptive_evidence: string[]
      trading_bias: 'bullish' | 'cautious bullish' | 'neutral' | 'cautious bearish' | 'bearish'
      key_invalidation: string[]
      reasoning_notes: string[]
    }
    analyzedAt: string
    modelName: string
    durationMs: number
    input: Record<string, unknown>
  }
  error?: string
  detail?: string
}

export interface MoscowNwpAnalysisResponse {
  success: boolean
  data?: {
    cityKey: 'moscow'
    cityName: 'Moscow'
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

export interface WarsawNwpAnalysisResponse {
  success: boolean
  data?: {
    cityKey: 'warsaw'
    cityName: 'Warsaw'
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

export interface ParisNwpAnalysisResponse {
  success: boolean
  data?: {
    cityKey: 'paris'
    cityName: 'Paris'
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

export interface MexicoCityNwpAnalysisResponse {
  success: boolean
  data?: {
    cityKey: 'mexico_city'
    cityName: 'Mexico City'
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
