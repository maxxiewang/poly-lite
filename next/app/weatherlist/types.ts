import type { ReactNode } from 'react'

export interface City {
  id: number
  dbId?: number
  nameEn: string
  nameCn: string
  country: string
  countryEn: string
  timezone: string
  utcOffset: string
  airportName?: string
  airportCode?: string
  /** Weather Underground / Weather.com airport location, formatted as "latitude,longitude". */
  geocode?: string
  latitude?: number
  longitude?: number
  grade?: 'A' | 'B' | 'C' | string | null
  tradingNotesLog?: string
  tradingLogs?: Array<{
    id: number
    note: string
    source: string
    createdAt: string
    updatedAt: string
  }>
}

export interface AnchorMetarRow {
  observed_at_local: string
  observed_at_utc: string
  temp_c?: number | null
  dewpoint_c?: number | null
  spread_c?: number | null
  wind_dir_deg?: number | null
  wind_speed_mps?: number | null
  wind_gust_mps?: number | null
  cloud_code?: number | null
  weather_text?: string | null
}

export interface AnchorMetarResponse {
  success: boolean
  cityKey?: string
  stationId?: string
  localDate?: string
  rows?: AnchorMetarRow[]
  error?: string
}

export interface ChengduWeatherResponse {
  success: boolean
  data?: {
    generatedAt: string
    marketContext: {
      stationId: string
      proxyFocus: string
      strategyNote: string
    }
    metar: {
      obsTime: string | null
      tempC: number | null
      dewpointC: number | null
      spreadC: number | null
      windDirDeg: number | null
      windSpeedMps: number | null
      cloudCode: number
      raw: string | null
    }
    model: {
      modelKey: string
      modelLabel: string
      provider: string
      modelReferenceTime: string | null
      modelTempNow: number | null
      modelDewpointNow: number | null
      modelWindSpeedNow: number | null
      modelWindDirNow: number | null
      modelCloudNow: number | null
      modelRadiationNow: number | null
      modelTempPlus1h: number | null
      modelTempPlus2h: number | null
      modelTempPlus3h: number | null
      modelTempTrend1h: number | null
      modelTempTrend2h: number | null
      modelCloudChange1h: number | null
      modelPeakTime: string | null
      timeToModelPeak: number | null
      remainingModelWarming: number | null
      peakTimingLabel: string
      modelObservationTempBias: number | null
      modelObservationCloudBias: number | null
      modelPeakWindowStart?: string | null
      modelPeakWindowEnd?: string | null
      modelConsensusScore?: number | null
      ensembleMembers?: Array<{
        modelKey: string
        modelLabel: string
        modelProvider: string
        modelReferenceTime: string | null
        modelPeakTime: string | null
        timeToModelPeak: number | null
        remainingModelWarming: number | null
        modelTempTrend1h: number | null
        modelTempTrend2h: number | null
      }>
    } | null
    geovis: Array<{
      key: string
      label: string
      tempC: number | null
      dewpointC: number | null
      spreadC: number | null
      windDirDeg: number | null
      windSpeedMps: number | null
      cloudCoverPct: number | null
      radiationWm2: number | null
      precip1hMm: number | null
    }>
    comparisons: Array<{
      proxy: string
      tempBiasC: number | null
      dewpointBiasC: number | null
      spreadBiasC: number | null
      windDirDiffDeg: number | null
      windSpeedBiasMps: number | null
      cloudCodeBias: number | null
    }>
    bestProxy: {
      proxy: string
      tempBiasC: number | null
      dewpointBiasC: number | null
      spreadBiasC: number | null
      windDirDiffDeg: number | null
      windSpeedBiasMps: number | null
      cloudCodeBias: number | null
    } | null
    modelObservationAlignment: {
      temp_model_minus_obs: number | null
      dewpoint_model_minus_obs: number | null
      wind_dir_model_vs_obs_diff: number | null
      wind_speed_model_minus_obs: number | null
      cloud_model_minus_obs: number | null
    } | null
    shortHorizonProjection: {
      anchor_station: string
      source_model: string
      current_obs_temp_c: number | null
      current_model_temp_c: number | null
      current_bias_c: number | null
      decay_weights: {
        plus1h: number
        plus2h: number
        plus3h: number
      }
      model_temp_plus1h_c: number | null
      model_temp_plus2h_c: number | null
      model_temp_plus3h_c: number | null
      predicted_temp_plus1h_c: number | null
      predicted_temp_plus2h_c: number | null
      predicted_temp_plus3h_c: number | null
      predicted_peak_temp_c: number | null
      predicted_additional_warming_3h_c: number | null
      projected_target_bucket_low: number | null
      projected_target_bucket_high: number | null
    } | null
    chainAnalysis: {
      cityType: string
      diagnosticLabel: string
      chainBias: 'supportive' | 'mixed' | 'disruptive'
      continuationScore: number
      exhaustionScore: number
      netEdgeScore: number
      windowStatus: 'pre_window' | 'optimal' | 'degraded' | 'expired'
      dataSufficiency: {
        anchorWindowCount: number
        proxyWindowCount: number
        urbanWindowCount: number
        enoughFor1h: boolean
        enoughFor2h: boolean
      }
      supportiveSignals: string[]
      disruptiveSignals: string[]
      keyMetrics: Record<string, number | string | boolean | null>
    }
    projection: {
      currentTempC: number | null
      currentMaxSoFarC: number | null
      projectedAdditionalWarmingLowC: number
      projectedAdditionalWarmingHighC: number
      projectedTargetTempLowC: number | null
      projectedTargetTempHighC: number | null
      currentSettlementBucket: number | null
      projectedTargetBucketLow: number | null
      projectedTargetBucketHigh: number | null
      directionLabel: 'watch-upside' | 'base-migration' | 'near-exhaustion'
      confidenceLabel: 'low' | 'medium' | 'high'
      thesis: string[]
      invalidations: string[]
    }
    chainGroups: Array<{
      groupKey: string
      groupLabel: string
      tempNow: number | null
      dewpointNow: number | null
      spreadNow: number | null
      tempTrend60m: number | null
      tempDeltaVsAnchor: number | null
      spreadDeltaVsAnchor: number | null
      cloudNow: number | null
      radiationNow: number | null
      sampleCount: number
    }>
  }
  collectionTask?: {
    city_key: string
    city_name: string
    collector_key: string
    enabled: number
    interval_minutes: number
    last_collected_at?: string | null
    last_status?: string | null
    last_error?: string | null
    updated_at?: string
  } | null
  error?: string
}

export interface BeijingWeatherResponse {
  success: boolean
  data?: {
    oracle: {
      cityKey: string
      cityName: string
      stationId: string
      stationName: string
      latestTime: string
      analysisContext: {
        local_time: string
        window_status: 'pre_window' | 'optimal' | 'degraded' | 'expired'
        analysis_mode: 'early_day' | 'daytime_heating' | 'late_day'
        degrade_after_hour: number
        stop_after_hour: number
        hours_to_model_peak: number | null
        model_peak_timing_label: string | null
        model_peak_window_start: string | null
        model_peak_window_end: string | null
        model_consensus_score: number | null
        note: string
        anchor_station: string
      }
      settlementContext: {
        current_high_c: number | null
        current_high_c_rounded: number | null
        next_whole_degree_target: number | null
        distance_to_next_whole_degree: number | null
        settlement_risk_window: 'pre_window' | 'optimal' | 'degraded' | 'expired'
      }
      facts: {
        stationState: {
          obs_time: string
          temp_now: number | null
          dewpoint_now: number | null
          spread_now: number | null
          warming_rate_1h: number | null
          warming_rate_2h: number | null
          warming_acceleration: number | null
          wind_dir_now: number | null
          wind_speed_now: number | null
          cloud_code_now: number | null
          current_max_so_far: number | null
          distance_above_morning_base: number | null
          weather_now: string | null
        }
        neighborStates: {
          coreNeighborState: {
            station_count: number
            station_ids: string[]
            temp_delta_mean_vs_city: number | null
          }
          primaryUpwindState: {
            station_count: number
            station_ids: string[]
            temp_delta_mean_vs_city: number | null
            temp_trend_60m_mean: number | null
          }
          mountainState: {
            station_count: number
            station_ids: string[]
            temp_delta_mean_vs_city: number | null
            spread_delta_mean_vs_city: number | null
            temp_trend_60m_mean: number | null
          }
        }
        modelState: {
          model_key: string
          model_label: string
          model_provider: string
          model_reference_time: string | null
          model_peak_time: string | null
          time_to_model_peak: number | null
          remaining_model_warming: number | null
          model_temp_trend_1h: number | null
          model_temp_trend_2h: number | null
          model_temp_plus1h: number | null
          model_temp_plus2h: number | null
          model_temp_plus3h: number | null
          model_temp_now: number | null
          model_dewpoint_now: number | null
          model_wind_speed_now: number | null
          model_wind_dir_now: number | null
          model_cloud_now: number | null
          model_radiation_now: number | null
          model_peak_window_start: string | null
          model_peak_window_end: string | null
          model_consensus_score: number | null
          peak_timing_label: string | null
          ensemble_members: Array<{
            model_key: string
            model_label: string
            model_provider: string
            model_reference_time: string | null
            model_peak_time: string | null
            time_to_model_peak: number | null
            remaining_model_warming: number | null
            model_temp_trend_1h: number | null
            model_temp_trend_2h: number | null
          }>
        } | null
        modelObservationAlignment: {
          temp_model_minus_obs: number | null
          dewpoint_model_minus_obs: number | null
          wind_dir_model_vs_obs_diff: number | null
          wind_speed_model_minus_obs: number | null
          cloud_model_minus_obs: number | null
        } | null
        shortHorizonProjection: {
          anchor_station: string
          source_model: string
          current_obs_temp_c: number | null
          current_model_temp_c: number | null
          current_bias_c: number | null
          decay_weights: {
            plus1h: number
            plus2h: number
            plus3h: number
          }
          model_temp_plus1h_c: number | null
          model_temp_plus2h_c: number | null
          model_temp_plus3h_c: number | null
          predicted_temp_plus1h_c: number | null
          predicted_temp_plus2h_c: number | null
          predicted_temp_plus3h_c: number | null
          predicted_peak_temp_c: number | null
          predicted_additional_warming_3h_c: number | null
          current_settlement_bucket_floor: number | null
          projected_target_bucket_low: number | null
          projected_target_bucket_high: number | null
        } | null
      }
      citySpecificAnalysis: {
        cityType: string
        diagnosticLabel: string
        chainBias: 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data'
        supportiveSignals: string[]
        disruptiveSignals: string[]
        keyMetrics: Record<string, number | string | boolean | null>
        summary: string
      }
      stationReadings: Array<{
        icao: string
        name: string
        role: string
        temp: number | null
        dewpoint: number | null
        windDir: number | null
        windSpd: number | null
        weather: string | null
        cloudCode: number | null
      }>
    }
    signalSummary: {
      weather_scores: {
        continuation_score: number
        exhaustion_score: number
        net_edge_score: number
        model_trust_score: number
      }
      peak_window_projection: {
        current_temp_c: number | null
        current_max_so_far_c: number | null
        projected_additional_warming_low_c: number
        projected_additional_warming_high_c: number
        projected_target_temp_low_c: number | null
        projected_target_temp_high_c: number | null
        projected_target_bucket_low: number | null
        projected_target_bucket_high: number | null
        current_settlement_bucket: number | null
        peak_anchor_time: string | null
        hours_to_peak_anchor: number | null
        peak_window_start: string | null
        peak_window_end: string | null
        peak_timing_label: string | null
        model_consensus_score: number | null
        ensemble_members: Array<{
          model_key: string
          model_label: string
          model_provider: string
          model_reference_time: string | null
          model_data_age_hours: number | null
          model_peak_time: string | null
          time_to_model_peak: number | null
          remaining_model_warming: number | null
          model_temp_trend_1h: number | null
          model_temp_trend_2h: number | null
        }>
      }
      short_horizon_projection: {
        anchor_station: string
        source_model: string
        current_obs_temp_c: number | null
        current_model_temp_c: number | null
        current_bias_c: number | null
        decay_weights: {
          plus1h: number
          plus2h: number
          plus3h: number
        }
        model_temp_plus1h_c: number | null
        model_temp_plus2h_c: number | null
        model_temp_plus3h_c: number | null
        predicted_temp_plus1h_c: number | null
        predicted_temp_plus2h_c: number | null
        predicted_temp_plus3h_c: number | null
        predicted_peak_temp_c: number | null
        predicted_additional_warming_3h_c: number | null
        current_settlement_bucket_floor: number | null
        projected_target_bucket_low: number | null
        projected_target_bucket_high: number | null
      } | null
      thesis: string[]
      invalidations: string[]
    }
    chainGroups: Array<{
      groupKey: string
      groupLabel: string
      stationCount: number
      stationIds: string[]
      tempMean: number | null
      dewpointMean: number | null
      spreadMean: number | null
      tempDeltaVsAnchor: number | null
      dewpointDeltaVsAnchor: number | null
      tempTrend60mMean: number | null
      cloudCodeMean: number | null
    }>
  }
  error?: string
}

export interface MunichWeatherResponse {
  success: boolean
  data?: {
    oracle: {
      cityKey: string
      cityName: string
      stationId: string
      latestTime: string
      analysisContext: {
        window_status: 'pre_window' | 'optimal' | 'degraded' | 'expired'
        note: string
        hours_to_model_peak: number | null
        model_peak_timing_label: string | null
        model_peak_window_start: string | null
        model_peak_window_end: string | null
      }
      dataSufficiency: {
        analysis_allowed: boolean
        foehn_analysis_allowed: boolean
        active_neighbor_count: number
        active_core_neighbor_count: number
        status_codes: string[]
      }
      facts: {
        stationState: {
          temp_now: number | null
          dewpoint_now: number | null
          spread_now: number | null
          current_max_so_far: number | null
          warming_rate_1h: number | null
          warming_rate_2h: number | null
          warming_acceleration: number | null
          spread_change_60m: number | null
          cloud_code_now: number | null
        }
        modelState: {
          model_label: string
          remaining_model_warming: number | null
          time_to_model_peak: number | null
          model_peak_time: string | null
          model_consensus_score?: number | null
        } | null
      }
      citySpecificAnalysis: {
        diagnosticLabel: string
        chainBias: 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data'
        supportiveSignals: string[]
        disruptiveSignals: string[]
      }
    }
    signalSummary: {
      weather_scores: {
        continuation_score: number
        exhaustion_score: number
        net_edge_score: number
        model_trust_score: number
      }
      peak_window_projection: {
        current_temp_c: number
        current_max_so_far_c: number
        projected_additional_warming_low_c: number
        projected_additional_warming_high_c: number
        projected_target_bucket_low: number
        projected_target_bucket_high: number
        hours_to_peak_anchor: number | null
        peak_anchor_time: string | null
        peak_window_start: string | null
        peak_window_end: string | null
        peak_timing_label: string | null
        model_consensus_score: number | null
        within_peak_window_3h?: boolean
        ensemble_members?: Array<{
          model_key: string
          model_label: string
          model_provider: string
          model_reference_time: string | null
          model_peak_time: string | null
          time_to_model_peak: number | null
          remaining_model_warming: number | null
          model_temp_trend_1h: number | null
          model_temp_trend_2h: number | null
        }>
      }
      thesis: string[]
      invalidations: string[]
    }
    chainGroups: Array<{
      groupKey: string
      groupLabel: string
      stationCount: number
      stationIds: string[]
      tempMean: number | null
      dewpointMean: number | null
      spreadMean: number | null
      tempDeltaVsAnchor: number | null
      dewpointDeltaVsAnchor: number | null
      spreadDeltaVsAnchor: number | null
      tempTrend60mMean: number | null
      cloudCodeMean: number | null
      windAlignmentMean: number | null
    }>
    diagnostics: {
      dwdStations: Record<string, { historyPoints: number }>
    }
  }
  error?: string
}

export interface MunichLlmAnalyzeResponse {
  success: boolean
  data?: {
    analysis: {
      analysis_allowed: boolean
      blocking_reason: string
      chain_assessment: {
        summary: string
        confidence: 'low' | 'medium' | 'high'
        model_trust: 'low' | 'medium' | 'high'
        time_window_status: 'optimal' | 'degraded' | 'expired' | 'pre_window'
        anchor_station: string
      }
      three_hour_chain: {
        status: 'supportive' | 'fragile' | 'neutral' | 'fading'
        summary: string
        expected_temp_path: string[]
        main_driver: string
        main_risk: string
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
    input: {
      latestTime?: string
    }
  }
  error?: string
  detail?: string
}

export interface MadridWeatherResponse {
  success: boolean
  data?: {
    oracle: {
      cityKey: string
      cityName: string
      stationId: string
      latestTime: string
      analysisContext: {
        local_time: string
        window_status: 'pre_window' | 'optimal' | 'degraded' | 'expired'
        analysis_mode: 'early_day' | 'daytime_heating' | 'late_day'
        note: string
        hours_to_model_peak: number | null
        model_peak_timing_label: string | null
        model_peak_window_start: string | null
        model_peak_window_end: string | null
        model_consensus_score: number | null
        anchor_station: string
      }
      dataSufficiency: {
        analysis_allowed: boolean
        active_neighbor_count: number
        active_core_neighbor_count: number
        active_mountain_count: number
        status_codes: string[]
        blocking_reasons: string[]
      }
      facts: {
        stationState: {
          temp_now: number | null
          spread_now: number | null
          current_max_so_far: number | null
          warming_rate_1h: number | null
          warming_rate_2h: number | null
          warming_acceleration: number | null
          cloud_code_now: number | null
          wx_now: string | null
        }
        neighborStates: {
          primaryUpwindState: {
            station_count: number
            station_ids: string[]
            temp_delta_mean_vs_city: number | null
            temp_trend_60m_mean: number | null
            spread_delta_mean_vs_city: number | null
          }
          secondaryUpwindState: {
            station_count: number
            station_ids: string[]
            temp_delta_mean_vs_city: number | null
            temp_trend_60m_mean: number | null
          }
          mountainState: {
            station_count: number
            station_ids: string[]
            temp_delta_mean_vs_city: number | null
            temp_trend_60m_mean: number | null
            spread_delta_mean_vs_city: number | null
            wx_codes_present: string[]
          }
        }
        modelState: {
          model_key: string
          model_label: string
          model_provider: string
          model_reference_time: string | null
          model_data_age_hours: number | null
          model_temp_now: number | null
          model_dewpoint_now: number | null
          model_wind_speed_now: number | null
          model_wind_dir_now: number | null
          model_cloud_now: number | null
          model_radiation_now: number | null
          model_temp_plus1h: number | null
          model_temp_plus2h: number | null
          model_temp_plus3h: number | null
          model_cloud_plus1h: number | null
          model_radiation_plus1h: number | null
          model_wind_dir_plus1h: number | null
          model_wind_speed_plus1h: number | null
          model_peak_time: string | null
          time_to_model_peak: number | null
          remaining_model_warming: number | null
          model_temp_trend_1h: number | null
          model_temp_trend_2h: number | null
          model_cloud_change_1h: number | null
          model_wind_shift_risk: number | null
          model_peak_window_start?: string | null
          model_peak_window_end?: string | null
          peak_timing_label?: string | null
          model_consensus_score?: number | null
          ensemble_members?: Array<{
            model_key: string
            model_label: string
            model_provider: string
            model_reference_time: string | null
            model_data_age_hours: number | null
            model_peak_time: string | null
            time_to_model_peak: number | null
            remaining_model_warming: number | null
            model_temp_trend_1h: number | null
            model_temp_trend_2h: number | null
          }>
        } | null
        modelObservationAlignment: {
          temp_model_minus_obs: number | null
          wind_dir_model_vs_obs_diff: number | null
          cloud_model_minus_obs: number | null
        } | null
      }
      citySpecificAnalysis: {
        diagnosticLabel: string
        chainBias: 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data'
      }
    }
    signalSummary: {
      weather_scores: {
        continuation_score: number
        exhaustion_score: number
        net_edge_score: number
        model_trust_score: number
      }
      peak_window_projection: {
        current_temp_c: number
        current_max_so_far_c: number
        projected_additional_warming_low_c: number
        projected_additional_warming_high_c: number
        projected_target_bucket_low: number
        projected_target_bucket_high: number
        current_settlement_bucket_floor: number
        peak_anchor_time: string | null
        hours_to_peak_anchor: number | null
        peak_window_start: string | null
        peak_window_end: string | null
        peak_timing_label: string | null
        model_consensus_score: number | null
        ensemble_members: Array<{
          model_key: string
          model_label: string
          model_provider: string
          model_reference_time: string | null
          model_data_age_hours: number | null
          model_peak_time: string | null
          time_to_model_peak: number | null
          remaining_model_warming: number | null
          model_temp_trend_1h: number | null
          model_temp_trend_2h: number | null
        }>
      }
    }
  }
  error?: string
}

export interface MadridLlmAnalyzeResponse {
  success: boolean
  data?: {
    analysis: {
      analysis_allowed: boolean
      blocking_reason: string
      chain_assessment: {
        summary: string
        confidence: 'low' | 'medium' | 'high'
        model_trust: 'low' | 'medium' | 'high'
        time_window_status: 'optimal' | 'degraded' | 'expired' | 'pre_window'
        anchor_station: string
      }
      three_hour_chain: {
        status: 'supportive' | 'fragile' | 'neutral' | 'fading'
        summary: string
        expected_temp_path: string[]
        main_driver: string
        main_risk: string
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
    input: {
      latestTime?: string
    }
  }
  error?: string
  detail?: string
}

export interface TorontoWeatherResponse {
  success: boolean
  data?: {
    oracle: {
      cityKey: string
      cityName: string
      stationId: string
      latestTime: string
      analysisContext: {
        window_status: 'pre_window' | 'optimal' | 'degraded' | 'expired'
        note: string
        hours_to_model_peak: number | null
        model_peak_timing_label: string | null
        model_peak_window_start: string | null
        model_peak_window_end: string | null
      }
      dataSufficiency: {
        analysis_allowed: boolean
        lake_breeze_analysis_allowed: boolean
        active_neighbor_count: number
        active_inland_neighbor_count: number
        active_lakeshore_neighbor_count: number
        status_codes: string[]
      }
      facts: {
        stationState: {
          temp_now: number | null
          dewpoint_now: number | null
          spread_now: number | null
          current_max_so_far: number | null
          warming_rate_1h: number | null
          warming_rate_2h: number | null
          warming_acceleration: number | null
          dewpoint_change_60m: number | null
          spread_change_60m: number | null
        }
        neighborStates: {
          lakeBreezeSignalState: {
            signal: 'supportive' | 'mixed' | 'disruptive'
            score: number
          }
        }
        modelState: {
          model_key: string
          model_label: string
          model_provider: string
          model_temp_now?: number | null
          model_temp_plus1h?: number | null
          model_temp_plus2h?: number | null
          model_temp_plus3h?: number | null
          model_temp_trend_1h?: number | null
          model_temp_trend_2h?: number | null
          remaining_model_warming: number | null
          time_to_model_peak: number | null
          model_peak_time: string | null
          model_consensus_score: number | null
        } | null
        modelObservationAlignment: {
          temp_model_minus_obs: number | null
          dewpoint_model_minus_obs: number | null
          wind_dir_model_vs_obs_diff: number | null
          wind_speed_model_minus_obs: number | null
          cloud_model_minus_obs: number | null
        } | null
        shortHorizonProjection: {
          anchor_station: string
          source_model: string
          current_obs_temp_c: number | null
          current_model_temp_c: number | null
          current_bias_c: number | null
          decay_weights: {
            plus1h: number
            plus2h: number
            plus3h: number
          }
          model_temp_plus1h_c: number | null
          model_temp_plus2h_c: number | null
          model_temp_plus3h_c: number | null
          predicted_temp_plus1h_c: number | null
          predicted_temp_plus2h_c: number | null
          predicted_temp_plus3h_c: number | null
          predicted_peak_temp_c: number | null
          predicted_additional_warming_3h_c: number | null
          current_settlement_bucket_floor: number
          projected_target_bucket_low: number
          projected_target_bucket_high: number
        } | null
      }
      citySpecificAnalysis: {
        diagnosticLabel: string
        chainBias: 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data'
        supportiveSignals: string[]
        disruptiveSignals: string[]
      }
    }
    signalSummary: {
      weather_scores: {
        continuation_score: number
        exhaustion_score: number
        net_edge_score: number
        model_trust_score: number
      }
      peak_window_projection: {
        current_temp_c: number
        current_max_so_far_c: number
        projected_additional_warming_low_c: number
        projected_additional_warming_high_c: number
        projected_target_bucket_low: number
        projected_target_bucket_high: number
        hours_to_peak_anchor: number | null
        peak_anchor_time: string | null
        peak_window_start: string | null
        peak_window_end: string | null
        peak_timing_label: string | null
        model_consensus_score: number | null
        ensemble_members?: Array<{
          model_key: string
          model_label: string
          model_provider: string
          model_reference_time: string | null
          model_peak_time: string | null
          time_to_model_peak: number | null
          remaining_model_warming: number | null
          model_temp_trend_1h: number | null
          model_temp_trend_2h: number | null
        }>
      }
      short_horizon_projection: {
        source_model: string
        current_obs_temp_c: number | null
        current_model_temp_c: number | null
        current_bias_c: number | null
        predicted_temp_plus1h_c: number | null
        predicted_temp_plus2h_c: number | null
        predicted_temp_plus3h_c: number | null
        predicted_peak_temp_c: number | null
        predicted_additional_warming_3h_c: number | null
        projected_target_bucket_low: number
        projected_target_bucket_high: number
      } | null
    }
  }
  error?: string
}

export interface TorontoLlmAnalyzeResponse {
  success: boolean
  data?: {
    analysis: {
      analysis_allowed: boolean
      blocking_reason: string
      chain_assessment: {
        summary: string
        confidence: 'low' | 'medium' | 'high'
        model_trust: 'low' | 'medium' | 'high'
        time_window_status: 'optimal' | 'degraded' | 'expired' | 'pre_window'
        anchor_station: string
      }
      short_horizon_chain: {
        status: 'supportive' | 'fragile' | 'neutral' | 'fading'
        summary: string
        expected_temp_path: string[]
        main_driver: string
        main_risk: string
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
    input: {
      latestTime?: string
    }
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
    input: {
      latestTime?: string
    }
  }
  error?: string
  detail?: string
}

export interface ChengduLlmAnalyzeResponse {
  success: boolean
  data?: {
    analysis: {
      analysis_allowed: boolean
      blocking_reason: string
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
    input: {
      generatedAt?: string
    }
  }
  error?: string
  detail?: string
}
