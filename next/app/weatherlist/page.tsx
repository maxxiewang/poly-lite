'use client'

import { useState, useEffect } from 'react'
import { PCLayout } from '@/components/layout/PCLayout'
import { ChevronDown, ChevronRight, RefreshCw, Sparkles } from 'lucide-react'

interface City {
  id: number
  nameEn: string
  nameCn: string
  country: string
  countryEn: string
  timezone: string
  utcOffset: string
}

interface AnchorMetarRow {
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

interface AnchorMetarResponse {
  success: boolean
  cityKey?: string
  stationId?: string
  localDate?: string
  rows?: AnchorMetarRow[]
  error?: string
}

interface ChengduWeatherResponse {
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

interface BeijingWeatherResponse {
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
      tempTrend60mMean: number | null
      cloudCodeMean: number | null
    }>
  }
  error?: string
}

interface MunichWeatherResponse {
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

interface MunichLlmAnalyzeResponse {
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
      latestTime?: string
    }
  }
  error?: string
  detail?: string
}

interface MadridWeatherResponse {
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
          model_label: string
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
        supportiveSignals: string[]
        disruptiveSignals: string[]
        summary: string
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
      spreadMean: number | null
      tempDeltaVsAnchor: number | null
      tempTrend60mMean: number | null
      cloudCodeMean: number | null
    }>
    diagnostics: {
      observationSources: {
        primarySource: string
        anchorStationId: string
        activeStations: Array<{
          stationId: string
          name: string
          zone: string
          historyPoints: number
        }>
      }
    }
  }
  error?: string
}

interface MadridLlmAnalyzeResponse {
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
      latestTime?: string
    }
  }
  error?: string
  detail?: string
}

interface TorontoWeatherResponse {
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
          model_label: string
          model_temp_now?: number | null
          model_temp_plus1h?: number | null
          model_temp_plus2h?: number | null
          model_temp_plus3h?: number | null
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
      diagnostics: {
        observationSources: {
          primarySource: 'eccc_past_conditions_plus_metar'
          anchorStationId: string
          anchorSourceMix: Array<'eccc' | 'metar'>
          activeEcccStations: Array<{
            stationId: string
            name: string
            ecccCode: string
            zone: 'anchor' | 'lakeshore' | 'west_inland' | 'north_inland' | 'east_inland'
            historyPoints: number
          }>
          activeMetarStations: Array<{
            stationId: string
            name: string
            metarId: string
            historyPoints: number
          }>
        }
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

interface TorontoLlmAnalyzeResponse {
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
      latestTime?: string
    }
  }
  error?: string
  detail?: string
}

interface BeijingLlmAnalyzeResponse {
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
      latestTime?: string
    }
  }
  error?: string
  detail?: string
}

interface ChengduLlmAnalyzeResponse {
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

const cities: City[] = [
  {
    id: 1,
    nameEn: 'Wellington',
    nameCn: '惠灵顿',
    country: '🇳🇿 新西兰',
    countryEn: 'New Zealand',
    timezone: 'Pacific/Auckland',
    utcOffset: 'UTC+12',
  },
  {
    id: 2,
    nameEn: 'Seoul',
    nameCn: '首尔',
    country: '🇰🇷 韩国',
    countryEn: 'South Korea',
    timezone: 'Asia/Seoul',
    utcOffset: 'UTC+9',
  },
  {
    id: 3,
    nameEn: 'Tokyo',
    nameCn: '东京',
    country: '🇯🇵 日本',
    countryEn: 'Japan',
    timezone: 'Asia/Tokyo',
    utcOffset: 'UTC+9',
  },
  {
    id: 4,
    nameEn: 'Beijing',
    nameCn: '北京',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Shanghai',
    utcOffset: 'UTC+8',
  },
  {
    id: 5,
    nameEn: 'Chengdu',
    nameCn: '成都',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Shanghai',
    utcOffset: 'UTC+8',
  },
  {
    id: 6,
    nameEn: 'Chongqing',
    nameCn: '重庆',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Shanghai',
    utcOffset: 'UTC+8',
  },
  {
    id: 7,
    nameEn: 'Shanghai',
    nameCn: '上海',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Shanghai',
    utcOffset: 'UTC+8',
  },
  {
    id: 8,
    nameEn: 'Shenzhen',
    nameCn: '深圳',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Shanghai',
    utcOffset: 'UTC+8',
  },
  {
    id: 9,
    nameEn: 'Taipei',
    nameCn: '台北',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Taipei',
    utcOffset: 'UTC+8',
  },
  {
    id: 10,
    nameEn: 'Wuhan',
    nameCn: '武汉',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Shanghai',
    utcOffset: 'UTC+8',
  },
  {
    id: 11,
    nameEn: 'Hong Kong',
    nameCn: '香港',
    country: '🇭🇰 中国香港',
    countryEn: 'Hong Kong',
    timezone: 'Asia/Hong_Kong',
    utcOffset: 'UTC+8',
  },
  {
    id: 12,
    nameEn: 'Singapore',
    nameCn: '新加坡',
    country: '🇸🇬 新加坡',
    countryEn: 'Singapore',
    timezone: 'Asia/Singapore',
    utcOffset: 'UTC+8',
  },
  {
    id: 13,
    nameEn: 'Lucknow',
    nameCn: '勒克瑙',
    country: '🇮🇳 印度',
    countryEn: 'India',
    timezone: 'Asia/Kolkata',
    utcOffset: 'UTC+5:30',
  },
  {
    id: 14,
    nameEn: 'Moscow',
    nameCn: '莫斯科',
    country: '🇷🇺 俄罗斯',
    countryEn: 'Russia',
    timezone: 'Europe/Moscow',
    utcOffset: 'UTC+3',
  },
  {
    id: 15,
    nameEn: 'Ankara',
    nameCn: '安卡拉',
    country: '🇹🇷 土耳其',
    countryEn: 'Turkey',
    timezone: 'Europe/Istanbul',
    utcOffset: 'UTC+3',
  },
  {
    id: 16,
    nameEn: 'Istanbul',
    nameCn: '伊斯坦布尔',
    country: '🇹🇷 土耳其',
    countryEn: 'Turkey',
    timezone: 'Europe/Istanbul',
    utcOffset: 'UTC+3',
  },
  {
    id: 17,
    nameEn: 'Tel Aviv',
    nameCn: '特拉维夫',
    country: '🇮🇱 以色列',
    countryEn: 'Israel',
    timezone: 'Asia/Jerusalem',
    utcOffset: 'UTC+2',
  },
  {
    id: 18,
    nameEn: 'Warsaw',
    nameCn: '华沙',
    country: '🇵🇱 波兰',
    countryEn: 'Poland',
    timezone: 'Europe/Warsaw',
    utcOffset: 'UTC+1',
  },
  {
    id: 19,
    nameEn: 'Paris',
    nameCn: '巴黎',
    country: '🇫🇷 法国',
    countryEn: 'France',
    timezone: 'Europe/Paris',
    utcOffset: 'UTC+1',
  },
  {
    id: 20,
    nameEn: 'Milan',
    nameCn: '米兰',
    country: '🇮🇹 意大利',
    countryEn: 'Italy',
    timezone: 'Europe/Rome',
    utcOffset: 'UTC+1',
  },
  {
    id: 21,
    nameEn: 'Munich',
    nameCn: '慕尼黑',
    country: '🇩🇪 德国',
    countryEn: 'Germany',
    timezone: 'Europe/Berlin',
    utcOffset: 'UTC+1',
  },
  {
    id: 22,
    nameEn: 'Madrid',
    nameCn: '马德里',
    country: '🇪🇸 西班牙',
    countryEn: 'Spain',
    timezone: 'Europe/Madrid',
    utcOffset: 'UTC+1',
  },
  {
    id: 23,
    nameEn: 'London',
    nameCn: '伦敦',
    country: '🇬🇧 英国',
    countryEn: 'UK',
    timezone: 'Europe/London',
    utcOffset: 'UTC+0',
  },
  {
    id: 24,
    nameEn: 'Buenos Aires',
    nameCn: '布宜诺斯艾利斯',
    country: '🇦🇷 阿根廷',
    countryEn: 'Argentina',
    timezone: 'America/Argentina/Buenos_Aires',
    utcOffset: 'UTC-3',
  },
  {
    id: 25,
    nameEn: 'Sao Paulo',
    nameCn: '圣保罗',
    country: '🇧🇷 巴西',
    countryEn: 'Brazil',
    timezone: 'America/Sao_Paulo',
    utcOffset: 'UTC-3',
  },
  {
    id: 26,
    nameEn: 'Toronto',
    nameCn: '多伦多',
    country: '🇨🇦 加拿大',
    countryEn: 'Canada',
    timezone: 'America/Toronto',
    utcOffset: 'UTC-5',
  },
  {
    id: 27,
    nameEn: 'NYC',
    nameCn: '纽约',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/New_York',
    utcOffset: 'UTC-5',
  },
  {
    id: 28,
    nameEn: 'Miami',
    nameCn: '迈阿密',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/New_York',
    utcOffset: 'UTC-5',
  },
  {
    id: 29,
    nameEn: 'Atlanta',
    nameCn: '亚特兰大',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/New_York',
    utcOffset: 'UTC-5',
  },
  {
    id: 30,
    nameEn: 'Chicago',
    nameCn: '芝加哥',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Chicago',
    utcOffset: 'UTC-6',
  },
  {
    id: 31,
    nameEn: 'Austin',
    nameCn: '奥斯汀',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Chicago',
    utcOffset: 'UTC-6',
  },
  {
    id: 32,
    nameEn: 'Dallas',
    nameCn: '达拉斯',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Chicago',
    utcOffset: 'UTC-6',
  },
  {
    id: 33,
    nameEn: 'Houston',
    nameCn: '休斯顿',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Chicago',
    utcOffset: 'UTC-6',
  },
  {
    id: 34,
    nameEn: 'Mexico City',
    nameCn: '墨西哥城',
    country: '🇲🇽 墨西哥',
    countryEn: 'Mexico',
    timezone: 'America/Mexico_City',
    utcOffset: 'UTC-6',
  },
  {
    id: 35,
    nameEn: 'Denver',
    nameCn: '丹佛',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Denver',
    utcOffset: 'UTC-7',
  },
  {
    id: 36,
    nameEn: 'Los Angeles',
    nameCn: '洛杉矶',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Los_Angeles',
    utcOffset: 'UTC-8',
  },
  {
    id: 37,
    nameEn: 'San Francisco',
    nameCn: '旧金山',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Los_Angeles',
    utcOffset: 'UTC-8',
  },
  {
    id: 38,
    nameEn: 'Seattle',
    nameCn: '西雅图',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Los_Angeles',
    utcOffset: 'UTC-8',
  },
]

function formatLocalTime(timezone: string): string {
  try {
    const now = new Date()
    return now.toLocaleTimeString('zh-CN', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  } catch {
    return '--:--:--'
  }
}

function formatTimeOnly(isoString: string | null | undefined): string {
  if (!isoString) return '--'
  try {
    // 兼容有秒和无秒两种格式，如 2026-04-09T14:00:00.000Z / 2026-04-09T14:00
    const match = isoString.match(/T(\d{2}):(\d{2})(?::\d{2})?/)
    if (match) {
      return `${match[1]}:${match[2]}`
    }
    return '--'
  } catch {
    return '--'
  }
}

function formatTimeOnlyInZone(isoString: string | null | undefined, timeZone: string): string {
  if (!isoString) return '--'
  try {
    const value = new Date(isoString)
    if (Number.isNaN(value.getTime())) return formatTimeOnly(isoString)
    return value.toLocaleTimeString('zh-CN', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  } catch {
    return formatTimeOnly(isoString)
  }
}

function formatLocalDate(timezone: string): string {
  try {
    const now = new Date()
    return now.toLocaleDateString('zh-CN', {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
      weekday: 'short',
    })
  } catch {
    return '--'
  }
}

function formatObservedTime(localIso: string | null | undefined): string {
  if (!localIso) return '--'
  const match = localIso.match(/T(\d{2}):(\d{2})(?::(\d{2}))?/)
  if (!match) return '--'
  return `${match[1]}:${match[2]}`
}

function cloudCodeLabel(code: number | null | undefined) {
  if (code === 3) return 'OVC'
  if (code === 2) return 'BKN'
  if (code === 1) return 'SCT'
  if (code === 0) return 'SKC'
  return '--'
}

function AnchorMetarHistoryCard({
  stationId,
  localDate,
  rows,
}: {
  stationId: string
  localDate?: string
  rows: AnchorMetarRow[]
}) {
  return (
    <div className="rounded-lg border border-gray-200 overflow-hidden">
      <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
        今日日内锚点 METAR
      </div>
      <div className="p-3">
        <div className="text-xs text-gray-500 mb-3">
          {stationId} | {localDate || '--'} | 当天全量锚点观测
        </div>
        {rows.length === 0 ? (
          <div className="text-sm text-gray-500">今天还没有可展示的锚点 METAR 记录。</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">时间</th>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">温度</th>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">露点</th>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">温差</th>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">风</th>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">云量</th>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">天气现象</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((row) => (
                  <tr key={`${row.observed_at_utc}-${row.temp_c ?? '--'}`} className="hover:bg-gray-50/50">
                    <td className="px-2 py-2 font-mono text-gray-900">{formatObservedTime(row.observed_at_local)}</td>
                    <td className="px-2 py-2 text-gray-700">{row.temp_c ?? '--'}°C</td>
                    <td className="px-2 py-2 text-gray-700">{row.dewpoint_c ?? '--'}°C</td>
                    <td className="px-2 py-2 text-gray-700">{row.spread_c ?? '--'}°C</td>
                    <td className="px-2 py-2 text-gray-700">
                      {row.wind_dir_deg ?? '--'}° / {row.wind_speed_mps ?? '--'}m/s
                    </td>
                    <td className="px-2 py-2 text-gray-700">{cloudCodeLabel(row.cloud_code)}</td>
                    <td className="px-2 py-2 text-gray-700">{row.weather_text || '--'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

function getFormattedDateForUrl(): string {
  const now = new Date()
  const months = [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ]
  const month = months[now.getMonth()]
  const day = now.getDate()
  const year = now.getFullYear()
  return `${month}-${day}-${year}`
}

function chainToneClass(chainBias: 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data') {
  if (chainBias === 'supportive') return 'bg-emerald-50 border-emerald-100 text-emerald-700'
  if (chainBias === 'disruptive') return 'bg-rose-50 border-rose-100 text-rose-700'
  if (chainBias === 'insufficient_data') return 'bg-gray-50 border-gray-200 text-gray-700'
  return 'bg-amber-50 border-amber-100 text-amber-700'
}

function tradingBiasZh(
  value: 'bullish' | 'cautious bullish' | 'neutral' | 'cautious bearish' | 'bearish',
) {
  if (value === 'bullish') return '偏多'
  if (value === 'cautious bullish') return '谨慎偏多'
  if (value === 'neutral') return '中性观望'
  if (value === 'cautious bearish') return '谨慎偏空'
  return '偏空'
}

function chainBiasZh(value: 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data') {
  if (value === 'supportive') return '链路支持延续'
  if (value === 'mixed') return '多空信号混合'
  if (value === 'disruptive') return '链路受破坏'
  return '数据不足'
}

function directionToneClass(direction: 'watch-upside' | 'base-migration' | 'near-exhaustion') {
  if (direction === 'watch-upside') return 'bg-emerald-50 border-emerald-100 text-emerald-700'
  if (direction === 'near-exhaustion') return 'bg-rose-50 border-rose-100 text-rose-700'
  return 'bg-sky-50 border-sky-100 text-sky-700'
}

function chengduDirectionLabel(direction: 'watch-upside' | 'base-migration' | 'near-exhaustion') {
  if (direction === 'watch-upside') return '仍有上冲空间'
  if (direction === 'near-exhaustion') return '接近见顶'
  return '继续观察'
}

function chengduConfidenceLabel(confidence: 'low' | 'medium' | 'high') {
  if (confidence === 'high') return '高'
  if (confidence === 'low') return '低'
  return '中'
}

function chengduWindowLabel(windowStatus: 'pre_window' | 'optimal' | 'degraded' | 'expired') {
  if (windowStatus === 'pre_window') return '预热时段'
  if (windowStatus === 'optimal') return '主升温窗口'
  if (windowStatus === 'degraded') return '后段窗口'
  return '窗口结束'
}

function chengduPeakTimingLabel(label: string | null | undefined) {
  if (label === 'peak_likely_passed') return '峰值大概率已过'
  if (label === 'near_peak') return '接近峰值'
  if (label === 'late_rising_window') return '仍在午后升温窗口'
  if (label === 'still_rising_window') return '仍有较完整上升窗口'
  return '暂无明确判断'
}

function buildReadableSummary(data: NonNullable<ChengduWeatherResponse['data']>) {
  const { chainAnalysis, projection, model } = data

  const highGain = projection.projectedAdditionalWarmingHighC
  const sameBucket =
    projection.currentSettlementBucket !== null &&
    projection.projectedTargetBucketLow !== null &&
    projection.projectedTargetBucketHigh !== null &&
    projection.currentSettlementBucket === projection.projectedTargetBucketLow &&
    projection.currentSettlementBucket === projection.projectedTargetBucketHigh
  const modelNearOrPastPeak = model?.peakTimingLabel === 'peak_likely_passed' || (model?.timeToModelPeak ?? 99) <= 0.5

  let headline = '当前判断：成都升温链信号偏中性，先继续观察。'
  if (projection.directionLabel === 'near-exhaustion' || highGain <= 0.3 || (sameBucket && modelNearOrPastPeak)) {
    headline = '当前判断：成都链路虽未明显转坏，但后续大幅冲高空间已经比较有限。'
  } else if (projection.directionLabel === 'watch-upside') {
    headline = '当前判断：成都升温链仍有延续条件，未来 1 到 3 小时还有继续冲高机会。'
  } else if (chainAnalysis.chainBias === 'disruptive') {
    headline = '当前判断：成都升温链正在转弱，后续继续上冲空间有限。'
  }

  let targetLine = `温度目标：当前已实现高点 ${projection.currentMaxSoFarC ?? '--'}°C，保守目标 ${
    projection.projectedTargetTempLowC ?? '--'
  }°C，乐观目标 ${projection.projectedTargetTempHighC ?? '--'}°C。`
  if (sameBucket) {
    targetLine += ` 对应结算桶更像维持在 ${projection.currentSettlementBucket}°C 附近。`
  } else if (projection.projectedTargetBucketLow !== null && projection.projectedTargetBucketHigh !== null) {
    targetLine += ` 对应结算桶大致看 ${projection.projectedTargetBucketLow}°C 到 ${projection.projectedTargetBucketHigh}°C。`
  }

  let modelLine = '模型峰值时间：当前还没有拿到清晰的模型峰值窗口。'
  if (model) {
    if (model.peakTimingLabel === 'peak_likely_passed' || (model.remainingModelWarming ?? 0) <= 0.2) {
      modelLine = `${model.modelLabel} 显示峰值窗口已经很近或大概率已过，模型剩余升温空间接近 ${
        model.remainingModelWarming ?? 0
      }°C。`
    } else {
      modelLine = `${model.modelLabel} 认为峰值大约在 ${formatTimeOnly(model.modelPeakTime)}，距离现在约 ${
        model.timeToModelPeak ?? '--'
      } 小时，模型剩余升温空间约 ${model.remainingModelWarming ?? '--'}°C。`
    }
  }

  return { headline, targetLine, modelLine }
}

function buildBeijingReadableSummary(data: NonNullable<BeijingWeatherResponse['data']>) {
  const { oracle, signalSummary } = data
  const station = oracle.facts.stationState
  const projection = signalSummary.peak_window_projection
  const mountain = oracle.facts.neighborStates.mountainState
  const primary = oracle.facts.neighborStates.primaryUpwindState

  let headline = '当前判断：北京链路偏中性，先观察 ZBAA 是否还能继续抬温。'
  if (oracle.citySpecificAnalysis.chainBias === 'supportive') {
    headline = '当前判断：北京干热山前混合链仍有延续条件，ZBAA 还有继续刷高机会。'
  } else if (oracle.citySpecificAnalysis.chainBias === 'disruptive') {
    headline = '当前判断：北京白天链路正在转弱，ZBAA 后续刷高空间有限。'
  }

  let targetLine = `温度目标：当前已实现高点 ${projection.current_max_so_far_c ?? '--'}°C，基础目标 ${
    projection.projected_target_temp_low_c ?? '--'
  }°C，上沿目标 ${projection.projected_target_temp_high_c ?? '--'}°C。`
  if (projection.projected_target_bucket_low !== null && projection.projected_target_bucket_high !== null) {
    targetLine += ` 对应结算桶大致看 ${projection.projected_target_bucket_low}°C 到 ${projection.projected_target_bucket_high}°C。`
  }

  const modelLine = oracle.facts.modelState
    ? `多模型认为峰值大约在 ${formatTimeOnlyInZone(
        oracle.facts.modelState.model_peak_time,
        'Asia/Shanghai'
      )}，距现在约 ${oracle.facts.modelState.time_to_model_peak ?? '--'} 小时，模型剩余升温空间约 ${
        oracle.facts.modelState.remaining_model_warming ?? '--'
      }°C。`
    : '当前没有拿到可用的多模型峰值窗口。'

  const contextLine = `ZBAA 最近1小时升温 ${station.warming_rate_1h ?? '--'}°C，山前站组相对城区温差 ${
    mountain.temp_delta_mean_vs_city ?? '--'
  }°C，主上风向站组近1小时趋势 ${primary.temp_trend_60m_mean ?? '--'}°C。`

  return { headline, targetLine, modelLine, contextLine }
}

function buildMunichReadableSummary(data: NonNullable<MunichWeatherResponse['data']>) {
  const { oracle, signalSummary } = data
  const { citySpecificAnalysis, facts, analysisContext } = oracle
  const projection = signalSummary.peak_window_projection

  let headline = '当前判断：Munich 升温链偏中性，先继续观察。'
  if (citySpecificAnalysis.chainBias === 'supportive') {
    headline = '当前判断：Munich 升温链仍偏延续，平原混合和阿尔卑斯边缘背景仍有支撑。'
  } else if (citySpecificAnalysis.chainBias === 'disruptive') {
    headline = '当前判断：Munich 升温链更像接近尾声，后续继续刷高空间有限。'
  } else if (citySpecificAnalysis.chainBias === 'insufficient_data') {
    headline = '当前判断：Munich 当前数据不足，暂不适合做高置信升温链判断。'
  }

  const targetLine = `温度目标：当前温度 ${projection.current_temp_c ?? '--'}°C，当前已实现高点 ${
    projection.current_max_so_far_c ?? '--'
  }°C，基础目标桶 ${projection.projected_target_bucket_low ?? '--'}°C，上行目标桶 ${
    projection.projected_target_bucket_high ?? '--'
  }°C。`
  const modelLine = facts.modelState
    ? `模型峰值时间：${formatTimeOnly(facts.modelState.model_peak_time)}，距离现在约 ${
        facts.modelState.time_to_model_peak ?? '--'
      } 小时，模型剩余升温空间约 ${facts.modelState.remaining_model_warming ?? '--'}°C。`
    : '模型峰值时间：当前没有拿到可用的多模型峰值窗口。'
  const contextLine = `分析窗口：${analysisContext.window_status}，EDDM 近1小时升温 ${
    facts.stationState.warming_rate_1h ?? '--'
  }°C，温差 ${facts.stationState.spread_now ?? '--'}°C。`

  return { headline, targetLine, modelLine, contextLine }
}

function buildMadridReadableSummary(data: NonNullable<MadridWeatherResponse['data']>) {
  const { oracle, signalSummary } = data
  const station = oracle.facts.stationState
  const primary = oracle.facts.neighborStates.primaryUpwindState
  const mountain = oracle.facts.neighborStates.mountainState
  const projection = signalSummary.peak_window_projection

  let headline = '当前判断：Madrid 升温链中性，先观察 LEMD 是否还有继续冲高空间。'
  if (oracle.citySpecificAnalysis.chainBias === 'supportive') {
    headline = '当前判断：Madrid 升温链仍偏延续，上风向暖输送和城区混合仍有支撑。'
  } else if (oracle.citySpecificAnalysis.chainBias === 'disruptive') {
    headline = '当前判断：Madrid 升温链更接近转弱，山区扰动或上风向降温会限制后续冲高。'
  } else if (oracle.citySpecificAnalysis.chainBias === 'insufficient_data') {
    headline = '当前判断：Madrid 当前数据不足，不适合给出高置信的升温链结论。'
  }

  const targetLine = `温度目标：当前温度 ${projection.current_temp_c ?? '--'}°C，当前已实现高点 ${
    projection.current_max_so_far_c ?? '--'
  }°C，基础目标档 ${projection.projected_target_bucket_low ?? '--'}°C，上沿目标档 ${
    projection.projected_target_bucket_high ?? '--'
  }°C。`
  const modelLine = oracle.facts.modelState
    ? `${oracle.facts.modelState.model_label} 认为峰值大约在 ${formatTimeOnlyInZone(
        oracle.facts.modelState.model_peak_time,
        'Europe/Madrid'
      )}，距离现在约 ${oracle.facts.modelState.time_to_model_peak ?? '--'} 小时，模型剩余升温空间约 ${
        oracle.facts.modelState.remaining_model_warming ?? '--'
      }°C。`
    : '模型峰值窗口：当前没有拿到可用的短临模式峰值判断。'
  const contextLine = `LEMD 最近1小时升温 ${station.warming_rate_1h ?? '--'}°C，主上风向站组近1小时趋势 ${
    primary.temp_trend_60m_mean ?? '--'
  }°C，山区站组相对城区温差 ${mountain.temp_delta_mean_vs_city ?? '--'}°C。`

  return { headline, targetLine, modelLine, contextLine }
}

function describeMunichPeakTimingLabel(label: string | null | undefined) {
  if (label === 'peak_likely_passed') return '多数模型认为峰值大概率已过'
  if (label === 'near_peak') return '多数模型认为已接近峰值'
  if (label === 'late_rising_window') return '多数模型认为仍处于升温后段'
  if (label === 'still_rising_window') return '多数模型认为仍有较明显升温窗口'
  return '模型峰值时段暂不明确'
}

function buildTorontoReadableSummary(data: NonNullable<TorontoWeatherResponse['data']>) {
  const { oracle, signalSummary } = data
  const projection = signalSummary.peak_window_projection
  const lake = oracle.facts.neighborStates.lakeBreezeSignalState

  let headline = 'Current read: Toronto is neutral for now, keep watching CYYZ versus the lake-breeze setup.'
  if (oracle.citySpecificAnalysis.chainBias === 'supportive') {
    headline =
      'Current read: Toronto still leans supportive, and CYYZ has not been cleanly cut off from inland heating yet.'
  } else if (oracle.citySpecificAnalysis.chainBias === 'disruptive') {
    headline = 'Current read: Toronto leans disruptive, and lake-modified air may be limiting further upside at CYYZ.'
  } else if (oracle.citySpecificAnalysis.chainBias === 'insufficient_data') {
    headline = 'Current read: Toronto data is not sufficient for a high-confidence intraday warming-chain call.'
  }

  const targetLine = `Temperature target: current ${projection.current_temp_c ?? '--'}°C, current high ${
    projection.current_max_so_far_c ?? '--'
  }°C, base bucket ${projection.projected_target_bucket_low ?? '--'}°C, upside bucket ${
    projection.projected_target_bucket_high ?? '--'
  }°C.`
  const modelLine = oracle.facts.modelState
    ? `Model peak time: ${formatTimeOnly(oracle.facts.modelState.model_peak_time)}, about ${
        oracle.facts.modelState.time_to_model_peak ?? '--'
      }h away, remaining model warming ${oracle.facts.modelState.remaining_model_warming ?? '--'}°C.`
    : 'Model peak time: no usable multi-model peak window is available right now.'
  const contextLine = `Analysis window: ${oracle.analysisContext.window_status}. CYYZ 1h warming ${
    oracle.facts.stationState.warming_rate_1h ?? '--'
  }°C, spread ${oracle.facts.stationState.spread_now ?? '--'}°C, lake-breeze signal ${lake.signal} (${lake.score}).`

  return { headline, targetLine, modelLine, contextLine }
}

function buildTorontoObservationSummary(data: NonNullable<TorontoWeatherResponse['data']>) {
  const sources = data.oracle.diagnostics.observationSources
  const keyEccc = sources.activeEcccStations
    .filter((station) => ['XTO', 'WWB', 'OKN', 'TUX'].includes(station.stationId))
    .map((station) => station.stationId)
  const ecccLine = sources.activeEcccStations
    .slice(0, 8)
    .map((station) => `${station.stationId}/${station.ecccCode.toUpperCase()}`)
    .join(', ')
  const metarLine = sources.activeMetarStations.map((station) => station.stationId).join(', ')

  return {
    headline: `Observation mix: ${sources.activeEcccStations.length} ECCC stations plus ${sources.activeMetarStations.length} METAR anchors are active.`,
    detail: `Key lake-breeze and inland checks now include ${
      keyEccc.length ? keyEccc.join(', ') : 'XTO, WWB, OKN, TUX'
    } around CYYZ.`,
    ecccLine,
    metarLine,
  }
}

function buildTorontoReadableSummaryZh(data: NonNullable<TorontoWeatherResponse['data']>) {
  const { oracle, signalSummary } = data
  const projection = signalSummary.peak_window_projection
  const lake = oracle.facts.neighborStates.lakeBreezeSignalState

  let headline = '当前判断：多伦多升温链暂时偏中性，先继续观察 CYYZ 与湖风切入的拉扯。'
  if (oracle.citySpecificAnalysis.chainBias === 'supportive') {
    headline = '当前判断：多伦多升温链仍偏延续，CYYZ 还没有被湖风干净利落地切离内陆升温背景。'
  } else if (oracle.citySpecificAnalysis.chainBias === 'disruptive') {
    headline = '当前判断：多伦多升温链偏向受阻，湖修饰空气可能正在压制 CYYZ 后续上冲空间。'
  } else if (oracle.citySpecificAnalysis.chainBias === 'insufficient_data') {
    headline = '当前判断：多伦多当前数据不足，暂时不适合做高置信度的日内升温链判断。'
  }

  const targetLine = `温度目标：当前温度 ${projection.current_temp_c ?? '--'}°C，当前已实现高点 ${
    projection.current_max_so_far_c ?? '--'
  }°C，基础目标桶 ${projection.projected_target_bucket_low ?? '--'}°C，上行目标桶 ${
    projection.projected_target_bucket_high ?? '--'
  }°C。`
  const modelLine = oracle.facts.modelState
    ? `模型峰值时间：${formatTimeOnly(oracle.facts.modelState.model_peak_time)}，距离现在约 ${
        oracle.facts.modelState.time_to_model_peak ?? '--'
      } 小时，模型剩余升温空间约 ${oracle.facts.modelState.remaining_model_warming ?? '--'}°C。`
    : '模型峰值时间：当前没有拿到可用的多模型峰值窗口。'
  const contextLine = `分析窗口：${oracle.analysisContext.window_status}。CYYZ 近 1 小时升温 ${
    oracle.facts.stationState.warming_rate_1h ?? '--'
  }°C，温露差 ${oracle.facts.stationState.spread_now ?? '--'}°C，湖风信号 ${lake.signal}（${lake.score}）。`

  return { headline, targetLine, modelLine, contextLine }
}

function buildTorontoObservationSummaryZh(data: NonNullable<TorontoWeatherResponse['data']>) {
  const sources = data.oracle.diagnostics.observationSources
  const keyEccc = sources.activeEcccStations
    .filter((station) => ['XTO', 'WWB', 'OKN', 'TUX'].includes(station.stationId))
    .map((station) => station.stationId)
  const ecccLine = sources.activeEcccStations
    .slice(0, 8)
    .map((station) => `${station.stationId}/${station.ecccCode.toUpperCase()}`)
    .join(', ')
  const metarLine = sources.activeMetarStations.map((station) => station.stationId).join(', ')

  return {
    headline: `观测源组合：当前启用了 ${sources.activeEcccStations.length} 个 ECCC 站点和 ${sources.activeMetarStations.length} 个 METAR 锚点。`,
    detail: `本轮重点参与湖风与内陆链判断的关键站包括 ${keyEccc.length ? keyEccc.join(', ') : 'XTO, WWB, OKN, TUX'}。`,
    ecccLine,
    metarLine,
  }
}

export default function WeatherListPage() {
  const [currentTimes, setCurrentTimes] = useState<Record<number, string>>({})
  const [currentDates, setCurrentDates] = useState<Record<number, string>>({})
  const [todayUrlDate, setTodayUrlDate] = useState<string>('')
  const [showCityList, setShowCityList] = useState(false)
  const [munichData, setMunichData] = useState<MunichWeatherResponse['data'] | null>(null)
  const [munichLoading, setMunichLoading] = useState(true)
  const [munichError, setMunichError] = useState<string | null>(null)
  const [munichLocalTime, setMunichLocalTime] = useState<string>('--:--:--')
  const [munichLlmData, setMunichLlmData] = useState<MunichLlmAnalyzeResponse['data'] | null>(null)
  const [munichLlmLoading, setMunichLlmLoading] = useState(false)
  const [munichLlmError, setMunichLlmError] = useState<string | null>(null)
  const [madridData, setMadridData] = useState<MadridWeatherResponse['data'] | null>(null)
  const [madridLoading, setMadridLoading] = useState(true)
  const [madridError, setMadridError] = useState<string | null>(null)
  const [madridLocalTime, setMadridLocalTime] = useState<string>('--:--:--')
  const [madridLlmData, setMadridLlmData] = useState<MadridLlmAnalyzeResponse['data'] | null>(null)
  const [madridLlmLoading, setMadridLlmLoading] = useState(false)
  const [madridLlmError, setMadridLlmError] = useState<string | null>(null)
  const [torontoData, setTorontoData] = useState<TorontoWeatherResponse['data'] | null>(null)
  const [torontoLoading, setTorontoLoading] = useState(true)
  const [torontoError, setTorontoError] = useState<string | null>(null)
  const [torontoLocalTime, setTorontoLocalTime] = useState<string>('--:--:--')
  const [torontoLlmData, setTorontoLlmData] = useState<TorontoLlmAnalyzeResponse['data'] | null>(null)
  const [torontoLlmLoading, setTorontoLlmLoading] = useState(false)
  const [torontoLlmError, setTorontoLlmError] = useState<string | null>(null)
  const [beijingData, setBeijingData] = useState<BeijingWeatherResponse['data'] | null>(null)
  const [beijingLoading, setBeijingLoading] = useState(true)
  const [beijingError, setBeijingError] = useState<string | null>(null)
  const [beijingLlmData, setBeijingLlmData] = useState<BeijingLlmAnalyzeResponse['data'] | null>(null)
  const [beijingLlmLoading, setBeijingLlmLoading] = useState(false)
  const [beijingLlmError, setBeijingLlmError] = useState<string | null>(null)
  const [chengduData, setChengduData] = useState<ChengduWeatherResponse['data'] | null>(null)
  const [chengduTask, setChengduTask] = useState<ChengduWeatherResponse['collectionTask'] | null>(null)
  const [chengduLoading, setChengduLoading] = useState(true)
  const [chengduToggleLoading, setChengduToggleLoading] = useState(false)
  const [chengduError, setChengduError] = useState<string | null>(null)
  const [chengduLlmData, setChengduLlmData] = useState<ChengduLlmAnalyzeResponse['data'] | null>(null)
  const [chengduLlmLoading, setChengduLlmLoading] = useState(false)
  const [chengduLlmError, setChengduLlmError] = useState<string | null>(null)
  const [anchorMetarRowsByCity, setAnchorMetarRowsByCity] = useState<Record<string, AnchorMetarRow[]>>({})
  const [anchorMetarDateByCity, setAnchorMetarDateByCity] = useState<Record<string, string>>({})

  // 天气卡片展开/折叠状态，默认全部折叠
  const [showMunich, setShowMunich] = useState(false)
  const [showMadrid, setShowMadrid] = useState(false)
  const [showToronto, setShowToronto] = useState(false)
  const [showBeijing, setShowBeijing] = useState(false)
  const [showChengdu, setShowChengdu] = useState(false)

  useEffect(() => {
    setTodayUrlDate(getFormattedDateForUrl())
    const updateTimes = () => {
      const times: Record<number, string> = {}
      const dates: Record<number, string> = {}
      cities.forEach((city) => {
        times[city.id] = formatLocalTime(city.timezone)
        dates[city.id] = formatLocalDate(city.timezone)
      })
      setCurrentTimes(times)
      setCurrentDates(dates)
      setMunichLocalTime(formatLocalTime('Europe/Berlin'))
      setMadridLocalTime(formatLocalTime('Europe/Madrid'))
      setTorontoLocalTime(formatLocalTime('America/Toronto'))
    }

    updateTimes()
    const interval = setInterval(updateTimes, 1000)
    return () => clearInterval(interval)
  }, [])

  useEffect(() => {
    void loadMunich()
    void loadMadrid()
    void loadToronto()
    void loadBeijing()
    void loadChengdu()
    void loadAnchorMetarHistory('munich')
    void loadAnchorMetarHistory('madrid')
    void loadAnchorMetarHistory('toronto')
    void loadAnchorMetarHistory('beijing')
    void loadAnchorMetarHistory('chengdu')
  }, [])

  async function loadAnchorMetarHistory(cityKey: 'munich' | 'madrid' | 'toronto' | 'beijing' | 'chengdu') {
    try {
      const response = await fetch(`/api/weather/anchor-metar?cityKey=${cityKey}`, { cache: 'no-store' })
      const payload = (await response.json()) as AnchorMetarResponse
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || `Failed to load ${cityKey} anchor METAR history`)
      }
      setAnchorMetarRowsByCity((current) => ({ ...current, [cityKey]: payload.rows || [] }))
      setAnchorMetarDateByCity((current) => ({ ...current, [cityKey]: payload.localDate || '' }))
    } catch (error) {
      console.error(`[weatherlist:${cityKey}:anchor-metar] load failed`, error)
      setAnchorMetarRowsByCity((current) => ({ ...current, [cityKey]: [] }))
    }
  }

  async function loadMunich() {
    try {
      setMunichLoading(true)
      setMunichError(null)
      const response = await fetch('/api/weather/munich', { cache: 'no-store' })
      const payload = (await response.json()) as MunichWeatherResponse
      console.log('[weatherlist:munich] fetch response', {
        status: response.status,
        ok: response.ok,
        payload,
      })
      if (!response.ok || !payload.success || !payload.data) {
        console.error('[weatherlist:munich] invalid payload', {
          status: response.status,
          payload,
        })
        throw new Error(payload.error || '慕尼黑天气数据获取失败')
      }
      setMunichData(payload.data)
      void loadAnchorMetarHistory('munich')
    } catch (error) {
      console.error('[weatherlist:munich] load failed', error)
      setMunichError(error instanceof Error ? error.message : '慕尼黑天气数据获取失败')
    } finally {
      setMunichLoading(false)
    }
  }

  async function runMunichLlmAnalysis() {
    try {
      setMunichLlmLoading(true)
      setMunichLlmError(null)
      const response = await fetch('/api/weather/munich/llm-analyze', {
        method: 'POST',
        cache: 'no-store',
      })
      const payload = (await response.json()) as MunichLlmAnalyzeResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '慕尼黑 LLM 分析失败')
      }
      setMunichLlmData(payload.data)
    } catch (error) {
      console.error('[weatherlist:munich:llm] analyze failed', error)
      setMunichLlmError(error instanceof Error ? error.message : '慕尼黑 LLM 分析失败')
    } finally {
      setMunichLlmLoading(false)
    }
  }

  async function loadMadrid() {
    try {
      setMadridLoading(true)
      setMadridError(null)
      const response = await fetch('/api/weather/madrid', { cache: 'no-store' })
      const payload = (await response.json()) as MadridWeatherResponse
      console.log('[weatherlist:madrid] fetch response', {
        status: response.status,
        ok: response.ok,
        payload,
      })
      if (!response.ok || !payload.success || !payload.data) {
        console.error('[weatherlist:madrid] invalid payload', {
          status: response.status,
          payload,
        })
        throw new Error(payload.error || 'Madrid weather data fetch failed')
      }
      setMadridData(payload.data)
      void loadAnchorMetarHistory('madrid')
    } catch (error) {
      console.error('[weatherlist:madrid] load failed', error)
      setMadridError(error instanceof Error ? error.message : 'Madrid weather data fetch failed')
    } finally {
      setMadridLoading(false)
    }
  }

  async function runMadridLlmAnalysis() {
    try {
      setMadridLlmLoading(true)
      setMadridLlmError(null)
      const response = await fetch('/api/weather/madrid/llm-analyze', {
        method: 'POST',
        cache: 'no-store',
      })
      const payload = (await response.json()) as MadridLlmAnalyzeResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || 'Madrid LLM analysis failed')
      }
      setMadridLlmData(payload.data)
    } catch (error) {
      console.error('[weatherlist:madrid:llm] analyze failed', error)
      setMadridLlmError(error instanceof Error ? error.message : 'Madrid LLM analysis failed')
    } finally {
      setMadridLlmLoading(false)
    }
  }

  async function loadToronto() {
    try {
      setTorontoLoading(true)
      setTorontoError(null)
      const response = await fetch('/api/weather/toronto', { cache: 'no-store' })
      const payload = (await response.json()) as TorontoWeatherResponse
      console.log('[weatherlist:toronto] fetch response', {
        status: response.status,
        ok: response.ok,
        payload,
      })
      if (!response.ok || !payload.success || !payload.data) {
        console.error('[weatherlist:toronto] invalid payload', {
          status: response.status,
          payload,
        })
        throw new Error(payload.error || 'Toronto weather data fetch failed')
      }
      setTorontoData(payload.data)
      void loadAnchorMetarHistory('toronto')
    } catch (error) {
      console.error('[weatherlist:toronto] load failed', error)
      setTorontoError(error instanceof Error ? error.message : 'Toronto weather data fetch failed')
    } finally {
      setTorontoLoading(false)
    }
  }

  async function runTorontoLlmAnalysis() {
    try {
      setTorontoLlmLoading(true)
      setTorontoLlmError(null)
      const response = await fetch('/api/weather/toronto/llm-analyze', {
        method: 'POST',
        cache: 'no-store',
      })
      const payload = (await response.json()) as TorontoLlmAnalyzeResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || 'Toronto LLM analysis failed')
      }
      setTorontoLlmData(payload.data)
    } catch (error) {
      console.error('[weatherlist:toronto:llm] analyze failed', error)
      setTorontoLlmError(error instanceof Error ? error.message : 'Toronto LLM analysis failed')
    } finally {
      setTorontoLlmLoading(false)
    }
  }

  async function loadBeijing() {
    try {
      setBeijingLoading(true)
      setBeijingError(null)
      const response = await fetch('/api/weather/beijing', { cache: 'no-store' })
      const payload = (await response.json()) as BeijingWeatherResponse
      console.log('[weatherlist:beijing] fetch response', {
        status: response.status,
        ok: response.ok,
        payload,
      })
      if (!response.ok || !payload.success || !payload.data) {
        console.error('[weatherlist:beijing] invalid payload', {
          status: response.status,
          payload,
        })
        throw new Error(payload.error || '北京天气数据获取失败')
      }
      setBeijingData(payload.data)
      void loadAnchorMetarHistory('beijing')
    } catch (error) {
      console.error('[weatherlist:beijing] load failed', error)
      setBeijingError(error instanceof Error ? error.message : '北京天气数据获取失败')
    } finally {
      setBeijingLoading(false)
    }
  }

  async function runBeijingLlmAnalysis() {
    try {
      setBeijingLlmLoading(true)
      setBeijingLlmError(null)
      const response = await fetch('/api/weather/beijing/llm-analyze', {
        method: 'POST',
        cache: 'no-store',
      })
      const payload = (await response.json()) as BeijingLlmAnalyzeResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '北京 LLM 分析失败')
      }
      setBeijingLlmData(payload.data)
    } catch (error) {
      console.error('[weatherlist:beijing:llm] analyze failed', error)
      setBeijingLlmError(error instanceof Error ? error.message : '北京 LLM 分析失败')
    } finally {
      setBeijingLlmLoading(false)
    }
  }

  async function loadChengdu() {
    try {
      setChengduLoading(true)
      setChengduError(null)
      const response = await fetch('/api/weather/chengdu', { cache: 'no-store' })
      const payload = (await response.json()) as ChengduWeatherResponse
      console.log('[weatherlist:chengdu] fetch response', {
        status: response.status,
        ok: response.ok,
        payload,
      })
      setChengduTask(payload.collectionTask || null)
      if (!response.ok || !payload.success || !payload.data) {
        console.error('[weatherlist:chengdu] invalid payload', {
          status: response.status,
          payload,
        })
        throw new Error(payload.error || '成都天气数据获取失败')
      }
      setChengduData(payload.data)
      void loadAnchorMetarHistory('chengdu')
    } catch (error) {
      console.error('[weatherlist:chengdu] load failed', error)
      setChengduError(error instanceof Error ? error.message : '成都天气数据获取失败')
    } finally {
      setChengduLoading(false)
    }
  }

  async function runChengduLlmAnalysis() {
    try {
      setChengduLlmLoading(true)
      setChengduLlmError(null)
      const response = await fetch('/api/weather/chengdu/llm-analyze', {
        method: 'POST',
        cache: 'no-store',
      })
      const payload = (await response.json()) as ChengduLlmAnalyzeResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '成都 LLM 分析失败')
      }
      setChengduLlmData(payload.data)
      void loadAnchorMetarHistory('chengdu')
    } catch (error) {
      console.error('[weatherlist:chengdu:llm] analyze failed', error)
      setChengduLlmError(error instanceof Error ? error.message : '成都 LLM 分析失败')
    } finally {
      setChengduLlmLoading(false)
    }
  }

  async function toggleChengduCollection(enabled: boolean) {
    try {
      setChengduToggleLoading(true)
      const response = await fetch('/api/weather/chengdu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, intervalMinutes: 15 }),
      })
      const payload = (await response.json()) as {
        success: boolean
        task?: ChengduWeatherResponse['collectionTask']
        error?: string
      }
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || '更新成都采集状态失败')
      }
      setChengduTask(payload.task || null)
    } catch (error) {
      setChengduError(error instanceof Error ? error.message : '更新成都采集状态失败')
    } finally {
      setChengduToggleLoading(false)
    }
  }

  const chengduUrl = `https://polymarket.com/event/highest-temperature-in-chengdu-on-${todayUrlDate}`
  const beijingUrl = `https://polymarket.com/event/highest-temperature-in-beijing-on-${todayUrlDate}`
  const munichUrl = `https://polymarket.com/event/highest-temperature-in-munich-on-${todayUrlDate}`
  const madridUrl = `https://polymarket.com/event/highest-temperature-in-madrid-on-${todayUrlDate}`
  const torontoUrl = `https://polymarket.com/event/highest-temperature-in-toronto-on-${todayUrlDate}`

  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-80px)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          {/* 全球城市时间列表 */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden mb-4">
            <div
              onClick={() => setShowCityList((value) => !value)}
              className="px-4 py-3 border-b border-gray-200 bg-gradient-to-r from-teal-500/5 to-cyan-500/5 flex items-center justify-between gap-3 cursor-pointer"
            >
              <div>
                <h1 className="text-lg font-bold text-gray-900">全球城市时间列表</h1>
                <p className="text-xs text-gray-500 mt-0.5">实时显示各城市当地时间（按UTC+12至UTC-8排列）</p>
              </div>
            </div>
            {showCityList ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-12">
                        序号
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        城市信息
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-20">
                        时区
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-28">
                        日期
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-40">
                        时间
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {cities.map((city) => (
                      <tr key={city.id} className="hover:bg-gray-50/50 transition-colors">
                        <td className="px-3 py-1.5 text-xs text-gray-500 text-center">{city.id}</td>
                        <td className="px-3 py-1.5">
                          <a
                            href={`https://polymarket.com/event/highest-temperature-in-${city.nameEn
                              .toLowerCase()
                              .replace(/\s+/g, '-')}-on-${todayUrlDate}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1.5 flex-wrap hover:text-teal-600 transition-colors cursor-pointer"
                          >
                            <span className="text-sm text-gray-700">{city.country.split(' ')[0]}</span>
                            <span className="text-sm font-medium text-gray-900 hover:underline">{city.nameEn}</span>
                            <span className="text-gray-300 text-xs">|</span>
                            <span className="text-sm text-gray-700">{city.nameCn}</span>
                          </a>
                        </td>
                        <td className="px-3 py-1.5 text-xs text-gray-500 font-mono">{city.utcOffset}</td>
                        <td className="px-3 py-1.5 text-xs text-gray-500">{currentDates[city.id] || '--'}</td>
                        <td className="px-3 py-1.5">
                          <span className="text-xl font-mono text-teal-600 font-bold tracking-wide">
                            {currentTimes[city.id] || '--:--:--'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>

          {/* 慕尼黑天气 */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden mb-4">
            <div
              onClick={() => setShowMunich((value) => !value)}
              className="px-4 py-3 border-b border-gray-200 bg-gradient-to-r from-sky-500/5 to-cyan-500/5 flex items-center justify-between gap-3 cursor-pointer"
            >
              <div>
                <a
                  href={munichUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => event.stopPropagation()}
                  className="text-lg font-bold text-gray-900 hover:text-sky-600 transition-colors"
                >
                  慕尼黑 Munich
                </a>
                <p className="text-xs text-gray-500 mt-0.5">EDDM 锚点 + DWD 站网 + 多模型峰值窗口</p>
              </div>
              <div className="flex items-center gap-3">
                <div className="text-lg font-mono font-bold text-sky-600">{munichLocalTime}</div>
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    void loadMunich()
                  }}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-sky-500 text-white text-sm font-medium hover:bg-sky-600 transition-colors"
                >
                  <RefreshCw className={`w-4 h-4 ${munichLoading ? 'animate-spin' : ''}`} />
                  刷新
                </button>
              </div>
            </div>

            {showMunich ? (
              <div className="p-4">
                {munichError ? (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {munichError}
                  </div>
                ) : munichLoading && !munichData ? (
                  <div className="text-sm text-gray-500">正在加载慕尼黑天气研究数据...</div>
                ) : munichData ? (
                  <div className="space-y-4">
                    {(() => {
                      const summary = buildMunichReadableSummary(munichData)
                      return (
                        <div className="rounded-xl border border-sky-200 bg-gradient-to-r from-sky-50 to-cyan-50 p-4">
                          <div className="text-sm font-semibold text-sky-900">当前模型判断</div>
                          <div className="mt-2 text-base font-medium text-gray-900">{summary.headline}</div>
                          <div className="mt-2 text-sm text-gray-700 leading-6">{summary.targetLine}</div>
                          <div className="mt-2 text-sm text-gray-700 leading-6">{summary.modelLine}</div>
                          <div className="mt-2 text-sm text-gray-700 leading-6">{summary.contextLine}</div>
                          <div className="mt-2 text-sm text-gray-700 leading-6">
                            峰值时段解读：
                            {describeMunichPeakTimingLabel(
                              munichData.signalSummary.peak_window_projection.peak_timing_label
                            )}
                            {munichData.signalSummary.peak_window_projection.within_peak_window_3h === true
                              ? '，当前已经进入距离模型峰值较近的 3 小时窗口。'
                              : munichData.signalSummary.peak_window_projection.within_peak_window_3h === false
                              ? '，当前还没有进入模型定义的近峰值 3 小时窗口。'
                              : ''}
                          </div>
                        </div>
                      )
                    })()}

                    <div className="rounded-xl border border-fuchsia-200 bg-gradient-to-r from-fuchsia-50 to-white p-4">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2 text-sm font-semibold text-fuchsia-900">
                            <Sparkles className="w-4 h-4" />
                            Munich LLM 研判
                          </div>
                          <div className="mt-1 text-sm text-gray-600">
                            基于 Munich 专用 Prompt 和当前事实包，对 EDDM 的未来 1 到 3 小时升温链做解释性判断。
                          </div>
                        </div>
                        <button
                          onClick={() => void runMunichLlmAnalysis()}
                          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-fuchsia-600 text-white text-sm font-medium hover:bg-fuchsia-700 transition-colors"
                        >
                          <Sparkles className={`w-4 h-4 ${munichLlmLoading ? 'animate-pulse' : ''}`} />
                          {munichLlmLoading ? '分析中...' : munichLlmData ? '重新分析' : '开始分析'}
                        </button>
                      </div>

                      {munichLlmError ? (
                        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                          {munichLlmError}
                        </div>
                      ) : null}

                      {munichLlmData ? (
                        <div className="mt-4 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">LLM 结论</div>
                              <div className="mt-1 font-medium text-gray-900">
                                {munichLlmData.analysis.chain_assessment.summary}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">交易偏向</div>
                              <div className="mt-1 font-mono text-gray-900">{munichLlmData.analysis.trading_bias}</div>
                              <div className="text-xs text-gray-500 mt-1">
                                {tradingBiasZh(munichLlmData.analysis.trading_bias)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">置信度 / 模式信任</div>
                              <div className="mt-1 font-mono text-gray-900">
                                {munichLlmData.analysis.chain_assessment.confidence} /{' '}
                                {munichLlmData.analysis.chain_assessment.model_trust}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">调用信息</div>
                              <div className="mt-1 text-gray-900">
                                {munichLlmData.modelName} · {munichLlmData.durationMs}ms
                              </div>
                              <div className="text-xs text-gray-500 mt-1">
                                {new Date(munichLlmData.analyzedAt).toLocaleString('zh-CN')}
                              </div>
                            </div>
                          </div>

                          {!munichLlmData.analysis.analysis_allowed ? (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                              当前不建议生产级判断：{munichLlmData.analysis.blocking_reason || '数据或窗口受限'}
                            </div>
                          ) : null}

                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-sm">
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">支持证据</div>
                              <div className="space-y-1 text-gray-700">
                                {munichLlmData.analysis.supporting_evidence.length > 0 ? (
                                  munichLlmData.analysis.supporting_evidence.slice(0, 4).map((item) => (
                                    <div key={item}>• {item}</div>
                                  ))
                                ) : (
                                  <div>暂无明显支持证据</div>
                                )}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">破坏证据</div>
                              <div className="space-y-1 text-gray-700">
                                {munichLlmData.analysis.disruptive_evidence.length > 0 ? (
                                  munichLlmData.analysis.disruptive_evidence.slice(0, 4).map((item) => (
                                    <div key={item}>• {item}</div>
                                  ))
                                ) : (
                                  <div>暂无明显破坏证据</div>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-sm">
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">失效条件</div>
                              <div className="space-y-1 text-gray-700">
                                {munichLlmData.analysis.key_invalidation.slice(0, 3).map((item) => (
                                  <div key={item}>• {item}</div>
                                ))}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">说明</div>
                              <div className="space-y-1 text-gray-700">
                                {munichLlmData.analysis.reasoning_notes.slice(0, 3).map((item) => (
                                  <div key={item}>• {item}</div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                      <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                        <div className="text-xs text-gray-500">结算锚点</div>
                        <div className="mt-1 text-lg font-bold text-gray-900">{munichData.oracle.stationId}</div>
                        <div className="text-xs text-gray-500 mt-1">{munichData.oracle.latestTime}</div>
                      </div>
                      <div className="rounded-lg bg-sky-50 border border-sky-100 p-3">
                        <div className="text-xs text-sky-600">链路偏向</div>
                        <div className="mt-1">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${chainToneClass(
                              munichData.oracle.citySpecificAnalysis.chainBias
                            )}`}
                          >
                            {munichData.oracle.citySpecificAnalysis.chainBias}
                          </span>
                          <div className="text-xs text-sky-700 mt-2">
                            {chainBiasZh(munichData.oracle.citySpecificAnalysis.chainBias)}
                          </div>
                        </div>
                        <div className="text-xs text-sky-700 mt-2">
                          {munichData.oracle.citySpecificAnalysis.diagnosticLabel}
                        </div>
                      </div>
                      <div className="rounded-lg bg-emerald-50 border border-emerald-100 p-3">
                        <div className="text-xs text-emerald-600">当前温度 / 已实现高点</div>
                        <div className="mt-1 text-lg font-bold text-emerald-700">
                          {munichData.signalSummary.peak_window_projection.current_temp_c}°C /{' '}
                          {munichData.signalSummary.peak_window_projection.current_max_so_far_c}°C
                        </div>
                        <div className="text-xs text-emerald-700 mt-1">
                          目标桶 {munichData.signalSummary.peak_window_projection.projected_target_bucket_low}°C 到{' '}
                          {munichData.signalSummary.peak_window_projection.projected_target_bucket_high}°C
                        </div>
                      </div>
                      <div className="rounded-lg bg-violet-50 border border-violet-100 p-3">
                        <div className="text-xs text-violet-600">DWD 站数 / 分析许可</div>
                        <div className="mt-1 text-lg font-bold text-violet-700">
                          {Object.keys(munichData.diagnostics.dwdStations).length} /{' '}
                          {munichData.oracle.dataSufficiency.analysis_allowed ? '允许' : '受限'}
                        </div>
                        <div className="text-xs text-violet-700 mt-1">
                          核心平原站 {munichData.oracle.dataSufficiency.active_core_neighbor_count} | 邻站{' '}
                          {munichData.oracle.dataSufficiency.active_neighbor_count}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                          Munich Weather Scores
                        </div>
                        <div className="p-3 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                            <div className="rounded-lg bg-emerald-50 border border-emerald-100 p-3">
                              <div className="text-xs text-emerald-600">延续分</div>
                              <div className="mt-1 text-2xl font-bold text-emerald-700">
                                {munichData.signalSummary.weather_scores.continuation_score.toFixed(2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-rose-50 border border-rose-100 p-3">
                              <div className="text-xs text-rose-600">衰竭分</div>
                              <div className="mt-1 text-2xl font-bold text-rose-700">
                                {munichData.signalSummary.weather_scores.exhaustion_score.toFixed(2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-sky-50 border border-sky-100 p-3">
                              <div className="text-xs text-sky-600">净优势</div>
                              <div className="mt-1 text-2xl font-bold text-sky-700">
                                {munichData.signalSummary.weather_scores.net_edge_score.toFixed(2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-violet-50 border border-violet-100 p-3">
                              <div className="text-xs text-violet-600">模型可信度</div>
                              <div className="mt-1 text-2xl font-bold text-violet-700">
                                {munichData.signalSummary.weather_scores.model_trust_score.toFixed(2)}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">支持逻辑</div>
                              <div className="space-y-1 text-gray-700">
                                {munichData.signalSummary.thesis.map((item) => (
                                  <div key={item}>• {item}</div>
                                ))}
                              </div>
                            </div>
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">失效条件</div>
                              <div className="space-y-1 text-gray-700">
                                {munichData.signalSummary.invalidations.map((item) => (
                                  <div key={item}>• {item}</div>
                                ))}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">支持继续升温的原因</div>
                              <div className="space-y-1 text-gray-700">
                                {munichData.oracle.citySpecificAnalysis.supportiveSignals.slice(0, 4).map((item) => (
                                  <div key={item}>• {item}</div>
                                ))}
                                {munichData.oracle.citySpecificAnalysis.supportiveSignals.length === 0 ? (
                                  <div className="text-gray-500">暂无明显支持信号</div>
                                ) : null}
                              </div>
                            </div>
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">可能打断升温的风险点</div>
                              <div className="space-y-1 text-gray-700">
                                {munichData.oracle.citySpecificAnalysis.disruptiveSignals.slice(0, 4).map((item) => (
                                  <div key={item}>• {item}</div>
                                ))}
                                {munichData.oracle.citySpecificAnalysis.disruptiveSignals.length === 0 ? (
                                  <div className="text-gray-500">当前没有明显破坏信号</div>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                          模型峰值窗口
                        </div>
                        <div className="p-3 space-y-3">
                          <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-sm text-gray-700">
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">窗口状态</span>
                                <span className="font-mono text-gray-900">
                                  {munichData.oracle.analysisContext.window_status}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">模型峰值时间</span>
                                <span className="font-mono text-gray-900">
                                  {formatTimeOnly(munichData.signalSummary.peak_window_projection.peak_anchor_time)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">离峰值还剩</span>
                                <span className="font-mono text-gray-900">
                                  {munichData.signalSummary.peak_window_projection.hours_to_peak_anchor ?? '--'}h
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">模型一致性</span>
                                <span className="font-mono text-gray-900">
                                  {munichData.signalSummary.peak_window_projection.model_consensus_score ?? '--'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">峰值标签</span>
                                <span className="font-mono text-gray-900">
                                  {describeMunichPeakTimingLabel(
                                    munichData.signalSummary.peak_window_projection.peak_timing_label
                                  )}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">预计还能升温</span>
                                <span className="font-mono text-gray-900">
                                  {munichData.signalSummary.peak_window_projection.projected_additional_warming_low_c.toFixed(
                                    1
                                  )}
                                  C 到{' '}
                                  {munichData.signalSummary.peak_window_projection.projected_additional_warming_high_c.toFixed(
                                    1
                                  )}
                                  C
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">峰值窗口</span>
                                <span className="font-mono text-gray-900">
                                  {formatTimeOnly(munichData.signalSummary.peak_window_projection.peak_window_start)} 至{' '}
                                  {formatTimeOnly(munichData.signalSummary.peak_window_projection.peak_window_end)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">3小时内接近峰值</span>
                                <span className="font-mono text-gray-900">
                                  {munichData.signalSummary.peak_window_projection.within_peak_window_3h === undefined
                                    ? '--'
                                    : munichData.signalSummary.peak_window_projection.within_peak_window_3h
                                    ? '是'
                                    : '否'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                            <div className="text-xs font-semibold text-gray-500 mb-2">城市链路诊断</div>
                            <div className="space-y-1 text-sm text-gray-700">
                              {munichData.oracle.citySpecificAnalysis.supportiveSignals.slice(0, 3).map((item) => (
                                <div key={item}>• {item}</div>
                              ))}
                              {munichData.oracle.citySpecificAnalysis.disruptiveSignals.slice(0, 2).map((item) => (
                                <div key={item}>• {item}</div>
                              ))}
                            </div>
                          </div>

                          {munichData.signalSummary.peak_window_projection.ensemble_members &&
                          munichData.signalSummary.peak_window_projection.ensemble_members.length > 0 ? (
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">多模型成员摘要</div>
                              <div className="space-y-2 text-xs text-gray-700">
                                {munichData.signalSummary.peak_window_projection.ensemble_members.map((member) => (
                                  <div
                                    key={member.model_key}
                                    className="rounded-md bg-white border border-gray-200 px-3 py-2"
                                  >
                                    <div className="font-medium text-gray-900">{member.model_label}</div>
                                    <div className="mt-1 grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-1">
                                      <div className="flex justify-between gap-2">
                                        <span className="text-gray-500">峰值时间</span>
                                        <span className="font-mono">{formatTimeOnly(member.model_peak_time)}</span>
                                      </div>
                                      <div className="flex justify-between gap-2">
                                        <span className="text-gray-500">剩余时间</span>
                                        <span className="font-mono">{member.time_to_model_peak ?? '--'}h</span>
                                      </div>
                                      <div className="flex justify-between gap-2">
                                        <span className="text-gray-500">剩余升温</span>
                                        <span className="font-mono">{member.remaining_model_warming ?? '--'}°C</span>
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <AnchorMetarHistoryCard
                      stationId="EDDM"
                      localDate={anchorMetarDateByCity.munich}
                      rows={anchorMetarRowsByCity.munich || []}
                    />

                    <div className="rounded-lg border border-gray-200 overflow-hidden">
                      <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                        慕尼黑区域链路分组
                      </div>
                      <div className="p-3 grid grid-cols-1 lg:grid-cols-3 gap-3 text-sm">
                        {munichData.chainGroups.map((group) => (
                          <div key={group.groupKey} className="rounded-lg bg-white border border-gray-200 p-3">
                            <div className="flex items-center justify-between gap-3">
                              <div className="font-medium text-gray-900">{group.groupLabel}</div>
                              <div className="text-xs text-gray-500">stations={group.stationCount}</div>
                            </div>
                            <div className="mt-1 text-[11px] text-gray-500 break-words">
                              {group.stationIds.length > 0 ? group.stationIds.join(', ') : '暂无站组'}
                            </div>
                            <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-gray-700">
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-500">平均温度</span>
                                <span className="font-mono">{group.tempMean ?? '--'}°C</span>
                              </div>
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-500">平均露点</span>
                                <span className="font-mono">{group.dewpointMean ?? '--'}°C</span>
                              </div>
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-500">平均温差</span>
                                <span className="font-mono">{group.spreadMean ?? '--'}°C</span>
                              </div>
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-500">近1h趋势</span>
                                <span className="font-mono">{group.tempTrend60mMean ?? '--'}°C</span>
                              </div>
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-500">相对锚点温差</span>
                                <span className="font-mono">{group.tempDeltaVsAnchor ?? '--'}°C</span>
                              </div>
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-500">相对锚点露点差</span>
                                <span className="font-mono">{group.dewpointDeltaVsAnchor ?? '--'}°C</span>
                              </div>
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-500">相对锚点温差差</span>
                                <span className="font-mono">{group.spreadDeltaVsAnchor ?? '--'}°C</span>
                              </div>
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-500">平均云量码</span>
                                <span className="font-mono">{group.cloudCodeMean ?? '--'}</span>
                              </div>
                              <div className="flex justify-between gap-2 col-span-2">
                                <span className="text-gray-500">风向一致性</span>
                                <span className="font-mono">{group.windAlignmentMean ?? '--'}°</span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* 多伦多天气 */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden mb-4">
            <div
              onClick={() => setShowMadrid((value) => !value)}
              className="px-4 py-3 border-b border-gray-200 bg-gradient-to-r from-amber-500/5 to-orange-500/5 flex items-center justify-between gap-3 cursor-pointer"
            >
              <div>
                <a
                  href={madridUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => event.stopPropagation()}
                  className="text-lg font-bold text-gray-900 hover:text-amber-600 transition-colors"
                >
                  马德里 Madrid
                </a>
                <p className="text-xs text-gray-500 mt-0.5">LEMD 锚点 + 上风向输送 + 山区扰动 + 短临模式窗口</p>
              </div>
              <div className="flex items-center gap-3">
                <div className="text-lg font-mono font-bold text-amber-600">{madridLocalTime}</div>
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    void loadMadrid()
                  }}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500 text-white text-sm font-medium hover:bg-amber-600 transition-colors"
                >
                  <RefreshCw className={`w-4 h-4 ${madridLoading ? 'animate-spin' : ''}`} />
                  刷新
                </button>
              </div>
            </div>

            {showMadrid ? (
              <div className="p-4">
                {madridError ? (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {madridError}
                  </div>
                ) : madridLoading && !madridData ? (
                  <div className="text-sm text-gray-500">正在加载马德里天气研究数据...</div>
                ) : madridData ? (
                  <div className="space-y-4">
                    {(() => {
                      const summary = buildMadridReadableSummary(madridData)
                      return (
                        <div className="rounded-xl border border-amber-200 bg-gradient-to-r from-amber-50 to-orange-50 p-4">
                          <div className="text-sm font-semibold text-amber-900">当前模型判断</div>
                          <div className="mt-2 text-base font-medium text-gray-900">{summary.headline}</div>
                          <div className="mt-2 text-sm text-gray-700 leading-6">{summary.targetLine}</div>
                          <div className="mt-2 text-sm text-gray-700 leading-6">{summary.modelLine}</div>
                          <div className="mt-2 text-sm text-gray-700 leading-6">{summary.contextLine}</div>
                        </div>
                      )
                    })()}

                    <div className="rounded-xl border border-fuchsia-200 bg-gradient-to-r from-fuchsia-50 to-white p-4">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2 text-sm font-semibold text-fuchsia-900">
                            <Sparkles className="w-4 h-4" />
                            Madrid LLM 研判
                          </div>
                          <div className="mt-1 text-sm text-gray-600">
                            基于 Madrid 专用 Prompt 和当前事实包，对 LEMD 未来 1 到 3 小时升温链做解释性判断。
                          </div>
                        </div>
                        <button
                          onClick={() => void runMadridLlmAnalysis()}
                          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-fuchsia-600 text-white text-sm font-medium hover:bg-fuchsia-700 transition-colors"
                        >
                          <Sparkles className={`w-4 h-4 ${madridLlmLoading ? 'animate-pulse' : ''}`} />
                          {madridLlmLoading ? '分析中...' : madridLlmData ? '重新分析' : '开始分析'}
                        </button>
                      </div>

                      {madridLlmError ? (
                        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                          {madridLlmError}
                        </div>
                      ) : null}

                      {madridLlmData ? (
                        <div className="mt-4 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">LLM 结论</div>
                              <div className="mt-1 font-medium text-gray-900">
                                {madridLlmData.analysis.chain_assessment.summary}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">交易倾向</div>
                              <div className="mt-1 font-mono text-gray-900">{madridLlmData.analysis.trading_bias}</div>
                              <div className="text-xs text-gray-500 mt-1">
                                {tradingBiasZh(madridLlmData.analysis.trading_bias)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">置信度 / 模型信任</div>
                              <div className="mt-1 font-mono text-gray-900">
                                {madridLlmData.analysis.chain_assessment.confidence} /{' '}
                                {madridLlmData.analysis.chain_assessment.model_trust}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">调用信息</div>
                              <div className="mt-1 text-gray-900">
                                {madridLlmData.modelName} · {madridLlmData.durationMs}ms
                              </div>
                              <div className="text-xs text-gray-500 mt-1">
                                {new Date(madridLlmData.analyzedAt).toLocaleString('zh-CN')}
                              </div>
                            </div>
                          </div>

                          {!madridLlmData.analysis.analysis_allowed ? (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                              当前不建议给出生产级判断：{madridLlmData.analysis.blocking_reason || '数据或窗口受限'}
                            </div>
                          ) : null}

                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-sm">
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">支持证据</div>
                              <div className="space-y-1 text-gray-700">
                                {madridLlmData.analysis.supporting_evidence.length > 0 ? (
                                  madridLlmData.analysis.supporting_evidence.slice(0, 4).map((item) => (
                                    <div key={item}>• {item}</div>
                                  ))
                                ) : (
                                  <div>暂无明显支持证据</div>
                                )}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">破坏证据</div>
                              <div className="space-y-1 text-gray-700">
                                {madridLlmData.analysis.disruptive_evidence.length > 0 ? (
                                  madridLlmData.analysis.disruptive_evidence.slice(0, 4).map((item) => (
                                    <div key={item}>• {item}</div>
                                  ))
                                ) : (
                                  <div>暂无明显破坏证据</div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                      <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                        <div className="text-xs text-gray-500">结算锚点</div>
                        <div className="mt-1 text-lg font-bold text-gray-900">{madridData.oracle.stationId}</div>
                        <div className="text-xs text-gray-500 mt-1">{madridData.oracle.latestTime}</div>
                      </div>
                      <div className="rounded-lg bg-amber-50 border border-amber-100 p-3">
                        <div className="text-xs text-amber-600">链路偏向</div>
                        <div className="mt-1">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${chainToneClass(
                              madridData.oracle.citySpecificAnalysis.chainBias
                            )}`}
                          >
                            {madridData.oracle.citySpecificAnalysis.chainBias}
                          </span>
                          <div className="text-xs text-amber-700 mt-2">
                            {chainBiasZh(madridData.oracle.citySpecificAnalysis.chainBias)}
                          </div>
                        </div>
                        <div className="text-xs text-amber-700 mt-2">
                          {madridData.oracle.citySpecificAnalysis.diagnosticLabel}
                        </div>
                      </div>
                      <div className="rounded-lg bg-emerald-50 border border-emerald-100 p-3">
                        <div className="text-xs text-emerald-600">当前温度 / 已实现高点</div>
                        <div className="mt-1 text-lg font-bold text-emerald-700">
                          {madridData.signalSummary.peak_window_projection.current_temp_c}°C /{' '}
                          {madridData.signalSummary.peak_window_projection.current_max_so_far_c}°C
                        </div>
                        <div className="text-xs text-emerald-700 mt-1">
                          目标档 {madridData.signalSummary.peak_window_projection.projected_target_bucket_low}°C 到{' '}
                          {madridData.signalSummary.peak_window_projection.projected_target_bucket_high}°C
                        </div>
                      </div>
                      <div className="rounded-lg bg-violet-50 border border-violet-100 p-3">
                        <div className="text-xs text-violet-600">活跃站数 / 分析许可</div>
                        <div className="mt-1 text-lg font-bold text-violet-700">
                          {madridData.diagnostics.observationSources.activeStations.length} /{' '}
                          {madridData.oracle.dataSufficiency.analysis_allowed ? '允许' : '受限'}
                        </div>
                        <div className="text-xs text-violet-700 mt-1">
                          核心平原 {madridData.oracle.dataSufficiency.active_core_neighbor_count} | 山区{' '}
                          {madridData.oracle.dataSufficiency.active_mountain_count}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                          Madrid Weather Scores
                        </div>
                        <div className="p-3 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                            <div className="rounded-lg bg-emerald-50 border border-emerald-100 p-3">
                              <div className="text-xs text-emerald-600">延续分</div>
                              <div className="mt-1 text-2xl font-bold text-emerald-700">
                                {madridData.signalSummary.weather_scores.continuation_score.toFixed(2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-rose-50 border border-rose-100 p-3">
                              <div className="text-xs text-rose-600">衰竭分</div>
                              <div className="mt-1 text-2xl font-bold text-rose-700">
                                {madridData.signalSummary.weather_scores.exhaustion_score.toFixed(2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-sky-50 border border-sky-100 p-3">
                              <div className="text-xs text-sky-600">净优势</div>
                              <div className="mt-1 text-2xl font-bold text-sky-700">
                                {madridData.signalSummary.weather_scores.net_edge_score.toFixed(2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-violet-50 border border-violet-100 p-3">
                              <div className="text-xs text-violet-600">模型可信度</div>
                              <div className="mt-1 text-2xl font-bold text-violet-700">
                                {madridData.signalSummary.weather_scores.model_trust_score.toFixed(2)}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">支持逻辑</div>
                              <div className="space-y-1 text-gray-700">
                                {madridData.signalSummary.thesis.map((item) => (
                                  <div key={item}>• {item}</div>
                                ))}
                              </div>
                            </div>
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">失效条件</div>
                              <div className="space-y-1 text-gray-700">
                                {madridData.signalSummary.invalidations.map((item) => (
                                  <div key={item}>• {item}</div>
                                ))}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">支持信号</div>
                              <div className="space-y-1 text-gray-700">
                                {madridData.oracle.citySpecificAnalysis.supportiveSignals.length > 0 ? (
                                  madridData.oracle.citySpecificAnalysis.supportiveSignals.slice(0, 4).map((item) => (
                                    <div key={item}>• {item}</div>
                                  ))
                                ) : (
                                  <div className="text-gray-500">暂无明显支持信号</div>
                                )}
                              </div>
                            </div>
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">风险信号</div>
                              <div className="space-y-1 text-gray-700">
                                {madridData.oracle.citySpecificAnalysis.disruptiveSignals.length > 0 ? (
                                  madridData.oracle.citySpecificAnalysis.disruptiveSignals.slice(0, 4).map((item) => (
                                    <div key={item}>• {item}</div>
                                  ))
                                ) : (
                                  <div className="text-gray-500">当前没有明显破坏信号</div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                          Madrid 上风向与山区
                        </div>
                        <div className="p-3 space-y-3">
                          <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-sm text-gray-700">
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">窗口状态</span>
                                <span className="font-mono text-gray-900">
                                  {madridData.oracle.analysisContext.window_status}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">模型峰值时间</span>
                                <span className="font-mono text-gray-900">
                                  {formatTimeOnlyInZone(
                                    madridData.oracle.facts.modelState?.model_peak_time,
                                    'Europe/Madrid'
                                  )}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">距峰值还剩</span>
                                <span className="font-mono text-gray-900">
                                  {madridData.signalSummary.peak_window_projection.hours_to_peak_anchor ?? '--'}h
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">预计还能升温</span>
                                <span className="font-mono text-gray-900">
                                  {madridData.signalSummary.peak_window_projection.projected_additional_warming_low_c.toFixed(
                                    1
                                  )}
                                  °C 到{' '}
                                  {madridData.signalSummary.peak_window_projection.projected_additional_warming_high_c.toFixed(
                                    1
                                  )}
                                  °C
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">主上风向站组</span>
                                <span className="font-mono text-gray-900">
                                  {madridData.oracle.facts.neighborStates.primaryUpwindState.station_ids.join(', ') ||
                                    '--'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">山区扰动</span>
                                <span className="font-mono text-gray-900">
                                  {madridData.oracle.facts.neighborStates.mountainState.wx_codes_present.join(', ') ||
                                    'none'}
                                </span>
                              </div>
                            </div>
                          </div>

                          {madridData.signalSummary.peak_window_projection.ensemble_members.length > 0 ? (
                            <>
                              <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                                <div className="text-xs font-semibold text-gray-500 mb-2">多模型峰值窗口</div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-sm text-gray-700">
                                  <div className="flex items-center justify-between gap-3">
                                    <span className="text-gray-500">共识峰值时间</span>
                                    <span className="font-mono text-gray-900">
                                      {formatTimeOnlyInZone(
                                        madridData.signalSummary.peak_window_projection.peak_anchor_time,
                                        'Europe/Madrid'
                                      )}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-3">
                                    <span className="text-gray-500">模型一致性</span>
                                    <span className="font-mono text-gray-900">
                                      {madridData.signalSummary.peak_window_projection.model_consensus_score ?? '--'}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-3">
                                    <span className="text-gray-500">峰值窗口</span>
                                    <span className="font-mono text-gray-900">
                                      {formatTimeOnlyInZone(
                                        madridData.signalSummary.peak_window_projection.peak_window_start,
                                        'Europe/Madrid'
                                      )}{' '}
                                      至{' '}
                                      {formatTimeOnlyInZone(
                                        madridData.signalSummary.peak_window_projection.peak_window_end,
                                        'Europe/Madrid'
                                      )}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-3">
                                    <span className="text-gray-500">峰值标签</span>
                                    <span className="text-right text-gray-900">
                                      {describeMunichPeakTimingLabel(
                                        madridData.signalSummary.peak_window_projection.peak_timing_label
                                      )}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                                <div className="text-xs font-semibold text-gray-500 mb-2">多模型成员摘要</div>
                                <div className="space-y-2 text-xs text-gray-700">
                                  {madridData.signalSummary.peak_window_projection.ensemble_members.map((member) => (
                                    <div
                                      key={member.model_key}
                                      className="rounded-md bg-white border border-gray-200 px-3 py-2"
                                    >
                                      <div className="font-medium text-gray-900">{member.model_label}</div>
                                      <div className="mt-1 grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-1">
                                        <div className="flex justify-between gap-2">
                                          <span className="text-gray-500">峰值时间</span>
                                          <span className="font-mono">
                                            {formatTimeOnlyInZone(member.model_peak_time, 'Europe/Madrid')}
                                          </span>
                                        </div>
                                        <div className="flex justify-between gap-2">
                                          <span className="text-gray-500">剩余时间</span>
                                          <span className="font-mono">{member.time_to_model_peak ?? '--'}h</span>
                                        </div>
                                        <div className="flex justify-between gap-2">
                                          <span className="text-gray-500">剩余升温</span>
                                          <span className="font-mono">
                                            {member.remaining_model_warming ?? '--'}°C
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </>
                          ) : null}

                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">主上风向</div>
                              <div className="space-y-1 text-gray-700">
                                <div>站数：{madridData.oracle.facts.neighborStates.primaryUpwindState.station_count}</div>
                                <div>
                                  近1h趋势：
                                  {madridData.oracle.facts.neighborStates.primaryUpwindState.temp_trend_60m_mean ??
                                    '--'}
                                  °C
                                </div>
                                <div>
                                  相对城区温差：
                                  {madridData.oracle.facts.neighborStates.primaryUpwindState.temp_delta_mean_vs_city ??
                                    '--'}
                                  °C
                                </div>
                              </div>
                            </div>
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">次上风向</div>
                              <div className="space-y-1 text-gray-700">
                                <div>站数：{madridData.oracle.facts.neighborStates.secondaryUpwindState.station_count}</div>
                                <div>
                                  近1h趋势：
                                  {madridData.oracle.facts.neighborStates.secondaryUpwindState.temp_trend_60m_mean ??
                                    '--'}
                                  °C
                                </div>
                                <div>
                                  相对城区温差：
                                  {madridData.oracle.facts.neighborStates.secondaryUpwindState.temp_delta_mean_vs_city ??
                                    '--'}
                                  °C
                                </div>
                              </div>
                            </div>
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">山区观察</div>
                              <div className="space-y-1 text-gray-700">
                                <div>站数：{madridData.oracle.facts.neighborStates.mountainState.station_count}</div>
                                <div>
                                  近1h趋势：
                                  {madridData.oracle.facts.neighborStates.mountainState.temp_trend_60m_mean ?? '--'}°C
                                </div>
                                <div>
                                  湿度/云系风险：
                                  {madridData.oracle.facts.neighborStates.mountainState.spread_delta_mean_vs_city ??
                                    '--'}
                                  °C
                                </div>
                              </div>
                            </div>
                          </div>

                          {madridData.oracle.facts.modelObservationAlignment ? (
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">模式与观测对齐</div>
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm text-gray-700">
                                <div>温度偏差：{madridData.oracle.facts.modelObservationAlignment.temp_model_minus_obs ?? '--'}°C</div>
                                <div>
                                  风向偏差：
                                  {madridData.oracle.facts.modelObservationAlignment.wind_dir_model_vs_obs_diff ?? '--'}°
                                </div>
                                <div>云量偏差：{madridData.oracle.facts.modelObservationAlignment.cloud_model_minus_obs ?? '--'}</div>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <AnchorMetarHistoryCard
                      stationId="LEMD"
                      localDate={anchorMetarDateByCity.madrid}
                      rows={anchorMetarRowsByCity.madrid || []}
                    />

                    <div className="rounded-lg border border-gray-200 overflow-hidden">
                      <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                        马德里区域链路分组
                      </div>
                      <div className="p-3 grid grid-cols-1 lg:grid-cols-3 gap-3 text-sm">
                        {madridData.chainGroups.map((group) => (
                          <div key={group.groupKey} className="rounded-lg bg-white border border-gray-200 p-3">
                            <div className="flex items-center justify-between gap-3">
                              <div className="font-medium text-gray-900">{group.groupLabel}</div>
                              <div className="text-xs text-gray-500">stations={group.stationCount}</div>
                            </div>
                            <div className="mt-1 text-[11px] text-gray-500 break-words">
                              {group.stationIds.length > 0 ? group.stationIds.join(', ') : '暂无站组'}
                            </div>
                            <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-gray-700">
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-500">平均温度</span>
                                <span className="font-mono">{group.tempMean ?? '--'}°C</span>
                              </div>
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-500">平均温差</span>
                                <span className="font-mono">{group.spreadMean ?? '--'}°C</span>
                              </div>
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-500">相对锚点温差</span>
                                <span className="font-mono">{group.tempDeltaVsAnchor ?? '--'}°C</span>
                              </div>
                              <div className="flex justify-between gap-2">
                                <span className="text-gray-500">近1h趋势</span>
                                <span className="font-mono">{group.tempTrend60mMean ?? '--'}°C</span>
                              </div>
                              <div className="flex justify-between gap-2 col-span-2">
                                <span className="text-gray-500">平均云量码</span>
                                <span className="font-mono">{group.cloudCodeMean ?? '--'}</span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden mb-4">
            <div
              onClick={() => setShowToronto((value) => !value)}
              className="px-4 py-3 border-b border-gray-200 bg-gradient-to-r from-emerald-500/5 to-cyan-500/5 flex items-center justify-between gap-3 cursor-pointer"
            >
              <div>
                <a
                  href={torontoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => event.stopPropagation()}
                  className="text-lg font-bold text-gray-900 hover:text-emerald-600 transition-colors"
                >
                  多伦多 Toronto
                </a>
                <p className="text-xs text-gray-500 mt-0.5">CYYZ 锚点 + 内陆站链 + 湖风切入监测</p>
              </div>
              <div className="flex items-center gap-3">
                <div className="text-lg font-mono font-bold text-emerald-600">{torontoLocalTime}</div>
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    void runTorontoLlmAnalysis()
                  }}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-fuchsia-600 text-white text-sm font-medium hover:bg-fuchsia-700 transition-colors"
                >
                  <Sparkles className={`w-4 h-4 ${torontoLlmLoading ? 'animate-pulse' : ''}`} />
                  {torontoLlmLoading ? '分析中...' : torontoLlmData ? '重新分析' : 'LLM 分析'}
                </button>
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    void loadToronto()
                  }}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-500 text-white text-sm font-medium hover:bg-emerald-600 transition-colors"
                >
                  <RefreshCw className={`w-4 h-4 ${torontoLoading ? 'animate-spin' : ''}`} />
                  刷新
                </button>
              </div>
            </div>

            {showToronto ? (
              <div className="p-4">
                {torontoError ? (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {torontoError}
                  </div>
                ) : torontoLoading && !torontoData ? (
                  <div className="text-sm text-gray-500">正在加载多伦多天气研究数据...</div>
                ) : torontoData ? (
                  <div className="space-y-4">
                    {(() => {
                      const summary = buildTorontoReadableSummaryZh(torontoData)
                      const observationSummary = buildTorontoObservationSummaryZh(torontoData)
                      return (
                        <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
                          <div className="xl:col-span-2 rounded-xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-cyan-50 p-4">
                            <div className="text-sm font-semibold text-emerald-900">当前模型判断</div>
                            <div className="mt-2 text-base font-medium text-gray-900">{summary.headline}</div>
                            <div className="mt-2 text-sm text-gray-700 leading-6">{summary.targetLine}</div>
                            <div className="mt-2 text-sm text-gray-700 leading-6">{summary.modelLine}</div>
                            <div className="mt-2 text-sm text-gray-700 leading-6">{summary.contextLine}</div>
                          </div>
                          <div className="rounded-xl border border-sky-200 bg-gradient-to-r from-sky-50 to-white p-4">
                            <div className="text-sm font-semibold text-sky-900">观测源摘要</div>
                            <div className="mt-2 text-sm text-gray-800 leading-6">{observationSummary.headline}</div>
                            <div className="mt-2 text-sm text-gray-700 leading-6">{observationSummary.detail}</div>
                            <div className="mt-3 text-xs font-semibold text-gray-500">当前 ECCC 站点</div>
                            <div className="mt-1 text-xs text-gray-700 leading-5 break-words">
                              {observationSummary.ecccLine || '--'}
                            </div>
                            <div className="mt-3 text-xs font-semibold text-gray-500">当前 METAR 锚点</div>
                            <div className="mt-1 text-xs text-gray-700 leading-5 break-words">
                              {observationSummary.metarLine || '--'}
                            </div>
                          </div>
                        </div>
                      )
                    })()}

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                      <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                        <div className="text-xs text-gray-500">结算锚点</div>
                        <div className="mt-1 text-lg font-bold text-gray-900">{torontoData.oracle.stationId}</div>
                        <div className="text-xs text-gray-500 mt-1">{torontoData.oracle.latestTime}</div>
                      </div>
                      <div className="rounded-lg bg-emerald-50 border border-emerald-100 p-3">
                        <div className="text-xs text-emerald-600">链路偏向</div>
                        <div className="mt-1">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${chainToneClass(
                              torontoData.oracle.citySpecificAnalysis.chainBias
                            )}`}
                          >
                            {torontoData.oracle.citySpecificAnalysis.chainBias}
                          </span>
                          <div className="text-xs text-emerald-700 mt-2">
                            {chainBiasZh(torontoData.oracle.citySpecificAnalysis.chainBias)}
                          </div>
                        </div>
                        <div className="text-xs text-emerald-700 mt-2">
                          {torontoData.oracle.citySpecificAnalysis.diagnosticLabel}
                        </div>
                      </div>
                      <div className="rounded-lg bg-sky-50 border border-sky-100 p-3">
                        <div className="text-xs text-sky-600">当前 / 已实现高点</div>
                        <div className="mt-1 text-lg font-bold text-sky-700">
                          {torontoData.signalSummary.peak_window_projection.current_temp_c}°C /{' '}
                          {torontoData.signalSummary.peak_window_projection.current_max_so_far_c}°C
                        </div>
                        <div className="text-xs text-sky-700 mt-1">
                          目标桶 {torontoData.signalSummary.peak_window_projection.projected_target_bucket_low}°C 到{' '}
                          {torontoData.signalSummary.peak_window_projection.projected_target_bucket_high}°C
                        </div>
                      </div>
                      <div className="rounded-lg bg-violet-50 border border-violet-100 p-3">
                        <div className="text-xs text-violet-600">湖风 / 分析状态</div>
                        <div className="mt-1 text-lg font-bold text-violet-700">
                          {torontoData.oracle.facts.neighborStates.lakeBreezeSignalState.signal} /{' '}
                          {torontoData.oracle.dataSufficiency.analysis_allowed ? '可分析' : '受限'}
                        </div>
                        <div className="text-xs text-violet-700 mt-1">
                          内陆 {torontoData.oracle.dataSufficiency.active_inland_neighbor_count} | 湖岸{' '}
                          {torontoData.oracle.dataSufficiency.active_lakeshore_neighbor_count}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                          多伦多天气评分
                        </div>
                        <div className="p-3 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                            <div className="rounded-lg bg-emerald-50 border border-emerald-100 p-3">
                              <div className="text-xs text-emerald-600">延续分</div>
                              <div className="mt-1 text-2xl font-bold text-emerald-700">
                                {torontoData.signalSummary.weather_scores.continuation_score.toFixed(2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-rose-50 border border-rose-100 p-3">
                              <div className="text-xs text-rose-600">衰竭分</div>
                              <div className="mt-1 text-2xl font-bold text-rose-700">
                                {torontoData.signalSummary.weather_scores.exhaustion_score.toFixed(2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-sky-50 border border-sky-100 p-3">
                              <div className="text-xs text-sky-600">净优势</div>
                              <div className="mt-1 text-2xl font-bold text-sky-700">
                                {torontoData.signalSummary.weather_scores.net_edge_score.toFixed(2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-violet-50 border border-violet-100 p-3">
                              <div className="text-xs text-violet-600">模型信任度</div>
                              <div className="mt-1 text-2xl font-bold text-violet-700">
                                {torontoData.signalSummary.weather_scores.model_trust_score.toFixed(2)}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">支持逻辑</div>
                              <div className="space-y-1 text-gray-700">
                                {torontoData.signalSummary.thesis.map((item) => (
                                  <div key={item}>• {item}</div>
                                ))}
                              </div>
                            </div>
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">失效条件</div>
                              <div className="space-y-1 text-gray-700">
                                {torontoData.signalSummary.invalidations.map((item) => (
                                  <div key={item}>• {item}</div>
                                ))}
                              </div>
                            </div>
                          </div>

                          <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                            <div className="text-xs font-semibold text-gray-500 mb-2">城市特异信号</div>
                            <div className="space-y-1 text-sm text-gray-700">
                              {torontoData.oracle.citySpecificAnalysis.supportiveSignals.slice(0, 3).map((item) => (
                                <div key={item}>• {item}</div>
                              ))}
                              {torontoData.oracle.citySpecificAnalysis.disruptiveSignals.slice(0, 3).map((item) => (
                                <div key={item}>• {item}</div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                          湖风与峰值窗口
                        </div>
                        <div className="p-3 space-y-3">
                          <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-sm text-gray-700">
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">窗口状态</span>
                                <span className="font-mono text-gray-900">
                                  {torontoData.oracle.analysisContext.window_status}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">模型峰值时间</span>
                                <span className="font-mono text-gray-900">
                                  {formatTimeOnly(torontoData.signalSummary.peak_window_projection.peak_anchor_time)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">距峰值时间</span>
                                <span className="font-mono text-gray-900">
                                  {torontoData.signalSummary.peak_window_projection.hours_to_peak_anchor ?? '--'}h
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">模型一致性</span>
                                <span className="font-mono text-gray-900">
                                  {torontoData.signalSummary.peak_window_projection.model_consensus_score ?? '--'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">剩余升温空间</span>
                                <span className="font-mono text-gray-900">
                                  {torontoData.signalSummary.peak_window_projection.projected_additional_warming_low_c.toFixed(
                                    1
                                  )}
                                  °C 到{' '}
                                  {torontoData.signalSummary.peak_window_projection.projected_additional_warming_high_c.toFixed(
                                    1
                                  )}
                                  °C
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">峰值窗口</span>
                                <span className="font-mono text-gray-900">
                                  {formatTimeOnly(torontoData.signalSummary.peak_window_projection.peak_window_start)}{' '}
                                  to {formatTimeOnly(torontoData.signalSummary.peak_window_projection.peak_window_end)}
                                </span>
                              </div>
                            </div>
                          </div>

                          {torontoData.signalSummary.peak_window_projection.ensemble_members &&
                          torontoData.signalSummary.peak_window_projection.ensemble_members.length > 0 ? (
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">多模型成员摘要</div>
                              <div className="space-y-2 text-xs text-gray-700">
                                {torontoData.signalSummary.peak_window_projection.ensemble_members.map((member) => (
                                  <div
                                    key={member.model_key}
                                    className="rounded-md bg-white border border-gray-200 px-3 py-2"
                                  >
                                    <div className="font-medium text-gray-900">{member.model_label}</div>
                                    <div className="mt-1 grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-1">
                                      <div className="flex justify-between gap-2">
                                        <span className="text-gray-500">峰值时间</span>
                                        <span className="font-mono">{formatTimeOnly(member.model_peak_time)}</span>
                                      </div>
                                      <div className="flex justify-between gap-2">
                                        <span className="text-gray-500">剩余时间</span>
                                        <span className="font-mono">{member.time_to_model_peak ?? '--'}h</span>
                                      </div>
                                      <div className="flex justify-between gap-2">
                                        <span className="text-gray-500">剩余升温</span>
                                        <span className="font-mono">{member.remaining_model_warming ?? '--'}°C</span>
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : null}

                          <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                            <div className="text-xs font-semibold text-gray-500 mb-2">站点分组</div>
                            <div className="space-y-2 text-xs text-gray-700">
                              {torontoData.chainGroups.map((group) => (
                                <div
                                  key={group.groupKey}
                                  className="rounded-md bg-white border border-gray-200 px-3 py-2"
                                >
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="font-medium text-gray-900">{group.groupLabel}</div>
                                    <div className="text-gray-500">站点数={group.stationCount}</div>
                                  </div>
                                  <div className="mt-1 grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-1">
                                    <div className="flex justify-between gap-2">
                                      <span className="text-gray-500">Temp mean</span>
                                      <span className="font-mono">{group.tempMean ?? '--'}°C</span>
                                    </div>
                                    <div className="flex justify-between gap-2">
                                      <span className="text-gray-500">Delta vs CYYZ</span>
                                      <span className="font-mono">{group.tempDeltaVsAnchor ?? '--'}°C</span>
                                    </div>
                                    <div className="flex justify-between gap-2">
                                      <span className="text-gray-500">Trend 60m</span>
                                      <span className="font-mono">{group.tempTrend60mMean ?? '--'}°C</span>
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-4">
                        <div className="text-sm font-semibold text-emerald-900">3 小时残差路径</div>
                        <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                          <div className="rounded-lg bg-white border border-emerald-100 p-3">
                            <div className="text-xs text-gray-500">当前 bias</div>
                            <div className="mt-1 text-lg font-bold text-gray-900">
                              {torontoData.signalSummary.short_horizon_projection?.current_bias_c ?? '--'}°C
                            </div>
                          </div>
                          <div className="rounded-lg bg-white border border-emerald-100 p-3">
                            <div className="text-xs text-gray-500">+1h</div>
                            <div className="mt-1 text-lg font-bold text-gray-900">
                              {torontoData.signalSummary.short_horizon_projection?.predicted_temp_plus1h_c ?? '--'}°C
                            </div>
                          </div>
                          <div className="rounded-lg bg-white border border-emerald-100 p-3">
                            <div className="text-xs text-gray-500">+2h</div>
                            <div className="mt-1 text-lg font-bold text-gray-900">
                              {torontoData.signalSummary.short_horizon_projection?.predicted_temp_plus2h_c ?? '--'}°C
                            </div>
                          </div>
                          <div className="rounded-lg bg-white border border-emerald-100 p-3">
                            <div className="text-xs text-gray-500">+3h</div>
                            <div className="mt-1 text-lg font-bold text-gray-900">
                              {torontoData.signalSummary.short_horizon_projection?.predicted_temp_plus3h_c ?? '--'}°C
                            </div>
                          </div>
                        </div>
                        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-sm text-gray-700">
                          <div className="rounded-lg bg-white border border-emerald-100 p-3">
                            <div>模型: {torontoData.oracle.facts.shortHorizonProjection?.source_model ?? '--'}</div>
                            <div className="mt-1">3h 追加升温: {torontoData.oracle.facts.shortHorizonProjection?.predicted_additional_warming_3h_c ?? '--'}°C</div>
                            <div className="mt-1">预测峰值: {torontoData.oracle.facts.shortHorizonProjection?.predicted_peak_temp_c ?? '--'}°C</div>
                            <div className="mt-1">目标桶: {torontoData.oracle.facts.shortHorizonProjection?.projected_target_bucket_low ?? '--'}°C</div>
                          </div>
                          <div className="rounded-lg bg-white border border-emerald-100 p-3">
                            <div>温度偏差: {torontoData.oracle.facts.modelObservationAlignment?.temp_model_minus_obs ?? '--'}°C</div>
                            <div className="mt-1">露点偏差: {torontoData.oracle.facts.modelObservationAlignment?.dewpoint_model_minus_obs ?? '--'}°C</div>
                            <div className="mt-1">风向差: {torontoData.oracle.facts.modelObservationAlignment?.wind_dir_model_vs_obs_diff ?? '--'}°</div>
                            <div className="mt-1">风速偏差: {torontoData.oracle.facts.modelObservationAlignment?.wind_speed_model_minus_obs ?? '--'}</div>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg border border-fuchsia-200 bg-fuchsia-50/60 p-4">
                        <div className="flex items-center justify-between gap-3">
                          <div className="text-sm font-semibold text-fuchsia-900">LLM 裁决</div>
                          <button
                            onClick={() => void runTorontoLlmAnalysis()}
                            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-fuchsia-600 text-white text-sm font-medium hover:bg-fuchsia-700 transition-colors"
                          >
                            <Sparkles className={`w-4 h-4 ${torontoLlmLoading ? 'animate-pulse' : ''}`} />
                            {torontoLlmLoading ? '分析中...' : torontoLlmData ? '重新分析' : '开始分析'}
                          </button>
                        </div>

                        {torontoLlmError ? (
                          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                            {torontoLlmError}
                          </div>
                        ) : null}

                        {torontoLlmData ? (
                          <div className="mt-3 space-y-3 text-sm">
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">结论</div>
                              <div className="mt-1 font-medium text-gray-900">
                                {torontoLlmData.analysis.chain_assessment.summary}
                              </div>
                              <div className="mt-2 text-xs text-gray-500">
                                {torontoLlmData.analysis.trading_bias} / {tradingBiasZh(torontoLlmData.analysis.trading_bias)}
                              </div>
                            </div>
                            {!torontoLlmData.analysis.analysis_allowed ? (
                              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                                当前不建议生产级判断：{torontoLlmData.analysis.blocking_reason || '数据或窗口受限'}
                              </div>
                            ) : null}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                                <div className="text-xs font-semibold text-gray-500 mb-2">支持证据</div>
                                <div className="space-y-1 text-gray-700">
                                  {torontoLlmData.analysis.supporting_evidence.slice(0, 4).map((item) => (
                                    <div key={item}>• {item}</div>
                                  ))}
                                </div>
                              </div>
                              <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                                <div className="text-xs font-semibold text-gray-500 mb-2">破坏证据</div>
                                <div className="space-y-1 text-gray-700">
                                  {torontoLlmData.analysis.disruptive_evidence.slice(0, 4).map((item) => (
                                    <div key={item}>• {item}</div>
                                  ))}
                                </div>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-3 text-sm text-gray-600">
                            这里会显示 DeepSeek 对 “HRDPS + bias 衰减路径” 的可信度裁决。
                          </div>
                        )}
                      </div>
                    </div>

                    <AnchorMetarHistoryCard
                      stationId="CYYZ"
                      localDate={anchorMetarDateByCity.toronto}
                      rows={anchorMetarRowsByCity.toronto || []}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* 北京天气 */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden mb-4">
            <div
              onClick={() => setShowBeijing((value) => !value)}
              className="px-4 py-3 border-b border-gray-200 bg-gradient-to-r from-red-500/5 to-orange-500/5 flex items-center justify-between gap-3 cursor-pointer"
            >
              <div>
                <a
                  href={beijingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => event.stopPropagation()}
                  className="text-lg font-bold text-gray-900 hover:text-red-600 transition-colors"
                >
                  北京
                </a>
                <p className="text-xs text-gray-500 mt-0.5">ZBAA 锚点 + 山前/平原链 + 多模型峰值窗口</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    void runBeijingLlmAnalysis()
                  }}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-fuchsia-600 text-white text-sm font-medium hover:bg-fuchsia-700 transition-colors"
                >
                  <Sparkles className={`w-4 h-4 ${beijingLlmLoading ? 'animate-pulse' : ''}`} />
                  {beijingLlmLoading ? '分析中...' : beijingLlmData ? '重新分析' : 'LLM 分析'}
                </button>
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    void loadBeijing()
                  }}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-red-500 text-white text-sm font-medium hover:bg-red-600 transition-colors"
                >
                  <RefreshCw className={`w-4 h-4 ${beijingLoading ? 'animate-spin' : ''}`} />
                  刷新
                </button>
              </div>
            </div>

            {showBeijing ? (
              <div className="p-4">
                {beijingError ? (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {beijingError}
                  </div>
                ) : beijingLoading && !beijingData ? (
                  <div className="text-sm text-gray-500">正在加载北京天气研究数据...</div>
                ) : beijingData ? (
                  <div className="space-y-4">
                    {(() => {
                      const summary = buildBeijingReadableSummary(beijingData)
                      return (
                        <div className="rounded-xl border border-red-200 bg-gradient-to-r from-red-50 to-orange-50 p-4">
                          <div className="text-sm font-semibold text-red-900">当前模型判断</div>
                          <div className="mt-2 text-base font-medium text-gray-900">{summary.headline}</div>
                          <div className="mt-2 text-sm text-gray-700 leading-6">{summary.targetLine}</div>
                          <div className="mt-2 text-sm text-gray-700 leading-6">{summary.modelLine}</div>
                          <div className="mt-2 text-sm text-gray-700 leading-6">{summary.contextLine}</div>
                        </div>
                      )
                    })()}

                    <div className="rounded-xl border border-fuchsia-200 bg-gradient-to-r from-fuchsia-50 to-white p-4">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2 text-sm font-semibold text-fuchsia-900">
                            <Sparkles className="w-4 h-4" />
                            Beijing LLM 研判
                          </div>
                          <div className="mt-1 text-sm text-gray-600">
                            基于 Beijing 专用 Prompt 和当前事实包，对 ZBAA 未来 1 到 3 小时升温链做解释性裁决。
                          </div>
                        </div>
                        <button
                          onClick={() => void runBeijingLlmAnalysis()}
                          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-fuchsia-600 text-white text-sm font-medium hover:bg-fuchsia-700 transition-colors"
                        >
                          <Sparkles className={`w-4 h-4 ${beijingLlmLoading ? 'animate-pulse' : ''}`} />
                          {beijingLlmLoading ? '分析中...' : beijingLlmData ? '重新分析' : '开始分析'}
                        </button>
                      </div>

                      {beijingLlmError ? (
                        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                          {beijingLlmError}
                        </div>
                      ) : null}

                      {beijingLlmData ? (
                        <div className="mt-4 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">LLM 结论</div>
                              <div className="mt-1 font-medium text-gray-900">
                                {beijingLlmData.analysis.chain_assessment.summary}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">交易倾向</div>
                              <div className="mt-1 font-mono text-gray-900">
                                {beijingLlmData.analysis.trading_bias}
                              </div>
                              <div className="text-xs text-gray-500 mt-1">
                                {tradingBiasZh(beijingLlmData.analysis.trading_bias)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">置信度 / 模型信任</div>
                              <div className="mt-1 font-mono text-gray-900">
                                {beijingLlmData.analysis.chain_assessment.confidence} /{' '}
                                {beijingLlmData.analysis.chain_assessment.model_trust}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">调用信息</div>
                              <div className="mt-1 text-gray-900">
                                {beijingLlmData.modelName} / {beijingLlmData.durationMs}ms
                              </div>
                              <div className="text-xs text-gray-500 mt-1">
                                {new Date(beijingLlmData.analyzedAt).toLocaleString('zh-CN')}
                              </div>
                            </div>
                          </div>

                          {!beijingLlmData.analysis.analysis_allowed ? (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                              当前不建议生产级判断：{beijingLlmData.analysis.blocking_reason || '数据或窗口受限'}
                            </div>
                          ) : null}

                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-sm">
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">支持证据</div>
                              <div className="space-y-1 text-gray-700">
                                {beijingLlmData.analysis.supporting_evidence.length > 0 ? (
                                  beijingLlmData.analysis.supporting_evidence.slice(0, 4).map((item) => (
                                    <div key={item}>• {item}</div>
                                  ))
                                ) : (
                                  <div>暂无</div>
                                )}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">破坏证据</div>
                              <div className="space-y-1 text-gray-700">
                                {beijingLlmData.analysis.disruptive_evidence.length > 0 ? (
                                  beijingLlmData.analysis.disruptive_evidence.slice(0, 4).map((item) => (
                                    <div key={item}>• {item}</div>
                                  ))
                                ) : (
                                  <div>暂无</div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-3 text-sm text-gray-600">
                          这里会显示 DeepSeek 对北京升温链和数值路径可信度的裁决。
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                      <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                        <div className="text-xs text-gray-500">结算锚点</div>
                        <div className="mt-1 text-lg font-bold text-gray-900">{beijingData.oracle.stationId}</div>
                        <div className="text-xs text-gray-500 mt-1">{beijingData.oracle.latestTime}</div>
                      </div>
                      <div className="rounded-lg bg-red-50 border border-red-100 p-3">
                        <div className="text-xs text-red-600">链路偏向</div>
                        <div className="mt-1">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${chainToneClass(
                              beijingData.oracle.citySpecificAnalysis.chainBias
                            )}`}
                          >
                            {beijingData.oracle.citySpecificAnalysis.chainBias}
                          </span>
                          <div className="text-xs text-red-700 mt-2">
                            {chainBiasZh(beijingData.oracle.citySpecificAnalysis.chainBias)}
                          </div>
                        </div>
                        <div className="text-xs text-red-700 mt-2">
                          {beijingData.oracle.citySpecificAnalysis.diagnosticLabel}
                        </div>
                      </div>
                      <div className="rounded-lg bg-amber-50 border border-amber-100 p-3">
                        <div className="text-xs text-amber-600">当前 / 已实现高点</div>
                        <div className="mt-1 text-lg font-bold text-amber-700">
                          {beijingData.signalSummary.peak_window_projection.current_temp_c}°C /{' '}
                          {beijingData.signalSummary.peak_window_projection.current_max_so_far_c}°C
                        </div>
                        <div className="text-xs text-amber-700 mt-1">
                          目标桶 {beijingData.signalSummary.peak_window_projection.projected_target_bucket_low}°C 到{' '}
                          {beijingData.signalSummary.peak_window_projection.projected_target_bucket_high}°C
                        </div>
                      </div>
                      <div className="rounded-lg bg-violet-50 border border-violet-100 p-3">
                        <div className="text-xs text-violet-600">窗口 / 模型一致性</div>
                        <div className="mt-1 text-lg font-bold text-violet-700">
                          {beijingData.oracle.analysisContext.window_status} /{' '}
                          {beijingData.signalSummary.peak_window_projection.model_consensus_score ?? '--'}
                        </div>
                        <div className="text-xs text-violet-700 mt-1">
                          山前站 {beijingData.oracle.facts.neighborStates.mountainState.station_count} | 主上风组{' '}
                          {beijingData.oracle.facts.neighborStates.primaryUpwindState.station_count}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                          北京天气评分
                        </div>
                        <div className="p-3 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                            <div className="rounded-lg bg-emerald-50 border border-emerald-100 p-3">
                              <div className="text-xs text-emerald-600">延续分</div>
                              <div className="mt-1 text-2xl font-bold text-emerald-700">
                                {beijingData.signalSummary.weather_scores.continuation_score.toFixed(2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-rose-50 border border-rose-100 p-3">
                              <div className="text-xs text-rose-600">衰竭分</div>
                              <div className="mt-1 text-2xl font-bold text-rose-700">
                                {beijingData.signalSummary.weather_scores.exhaustion_score.toFixed(2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-sky-50 border border-sky-100 p-3">
                              <div className="text-xs text-sky-600">净优势</div>
                              <div className="mt-1 text-2xl font-bold text-sky-700">
                                {beijingData.signalSummary.weather_scores.net_edge_score.toFixed(2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-violet-50 border border-violet-100 p-3">
                              <div className="text-xs text-violet-600">模型信任度</div>
                              <div className="mt-1 text-2xl font-bold text-violet-700">
                                {beijingData.signalSummary.weather_scores.model_trust_score.toFixed(2)}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">支持逻辑</div>
                              <div className="space-y-1 text-gray-700">
                                {beijingData.signalSummary.thesis.map((item) => (
                                  <div key={item}>• {item}</div>
                                ))}
                              </div>
                            </div>
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">失效条件</div>
                              <div className="space-y-1 text-gray-700">
                                {beijingData.signalSummary.invalidations.map((item) => (
                                  <div key={item}>• {item}</div>
                                ))}
                              </div>
                            </div>
                          </div>

                          <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                            <div className="text-xs font-semibold text-gray-500 mb-2">城市特异信号</div>
                            <div className="space-y-1 text-sm text-gray-700">
                              {beijingData.oracle.citySpecificAnalysis.supportiveSignals.slice(0, 3).map((item) => (
                                <div key={item}>• {item}</div>
                              ))}
                              {beijingData.oracle.citySpecificAnalysis.disruptiveSignals.slice(0, 3).map((item) => (
                                <div key={item}>• {item}</div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>

                      <AnchorMetarHistoryCard
                        stationId="ZBAA"
                        localDate={anchorMetarDateByCity.beijing}
                        rows={anchorMetarRowsByCity.beijing || []}
                      />

                      <div className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                          峰值窗口与成员摘要
                        </div>
                        <div className="p-3 space-y-3">
                          <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-sm text-gray-700">
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">窗口状态</span>
                                <span className="font-mono text-gray-900">
                                  {beijingData.oracle.analysisContext.window_status}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">模型峰值时间</span>
                                <span className="font-mono text-gray-900">
                                  {formatTimeOnlyInZone(
                                    beijingData.signalSummary.peak_window_projection.peak_anchor_time,
                                    'Asia/Shanghai'
                                  )}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">距峰值时间</span>
                                <span className="font-mono text-gray-900">
                                  {beijingData.signalSummary.peak_window_projection.hours_to_peak_anchor ?? '--'}h
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">模型一致性</span>
                                <span className="font-mono text-gray-900">
                                  {beijingData.signalSummary.peak_window_projection.model_consensus_score ?? '--'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">预计还能升温</span>
                                <span className="font-mono text-gray-900">
                                  {beijingData.signalSummary.peak_window_projection.projected_additional_warming_low_c.toFixed(
                                    1
                                  )}
                                  °C 到{' '}
                                  {beijingData.signalSummary.peak_window_projection.projected_additional_warming_high_c.toFixed(
                                    1
                                  )}
                                  °C
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-gray-500">峰值窗口</span>
                                <span className="font-mono text-gray-900">
                                  {formatTimeOnlyInZone(
                                    beijingData.signalSummary.peak_window_projection.peak_window_start,
                                    'Asia/Shanghai'
                                  )}{' '}
                                  至{' '}
                                  {formatTimeOnlyInZone(
                                    beijingData.signalSummary.peak_window_projection.peak_window_end,
                                    'Asia/Shanghai'
                                  )}
                                </span>
                              </div>
                            </div>
                          </div>

                          {beijingData.signalSummary.peak_window_projection.ensemble_members.length > 0 ? (
                            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">多模型成员摘要</div>
                              <div className="space-y-2 text-xs text-gray-700">
                                {beijingData.signalSummary.peak_window_projection.ensemble_members.map((member) => (
                                  <div
                                    key={member.model_key}
                                    className="rounded-md bg-white border border-gray-200 px-3 py-2"
                                  >
                                    <div className="font-medium text-gray-900">{member.model_label}</div>
                                    <div className="mt-1 grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-1">
                                      <div className="flex justify-between gap-2">
                                        <span className="text-gray-500">峰值时间</span>
                                        <span className="font-mono">
                                          {formatTimeOnlyInZone(member.model_peak_time, 'Asia/Shanghai')}
                                        </span>
                                      </div>
                                      <div className="flex justify-between gap-2">
                                        <span className="text-gray-500">剩余时间</span>
                                        <span className="font-mono">{member.time_to_model_peak ?? '--'}h</span>
                                      </div>
                                      <div className="flex justify-between gap-2">
                                        <span className="text-gray-500">剩余升温</span>
                                        <span className="font-mono">{member.remaining_model_warming ?? '--'}°C</span>
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : null}

                          <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                            <div className="text-xs font-semibold text-gray-500 mb-2">站组摘要</div>
                            <div className="space-y-2 text-xs text-gray-700">
                              {beijingData.chainGroups.map((group) => (
                                <div
                                  key={group.groupKey}
                                  className="rounded-md bg-white border border-gray-200 px-3 py-2"
                                >
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="font-medium text-gray-900">{group.groupLabel}</div>
                                    <div className="text-gray-500">站点数={group.stationCount}</div>
                                  </div>
                                  <div className="mt-1 grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-1">
                                    <div className="flex justify-between gap-2">
                                      <span className="text-gray-500">Temp mean</span>
                                      <span className="font-mono">{group.tempMean ?? '--'}°C</span>
                                    </div>
                                    <div className="flex justify-between gap-2">
                                      <span className="text-gray-500">Delta vs ZBAA</span>
                                      <span className="font-mono">{group.tempDeltaVsAnchor ?? '--'}°C</span>
                                    </div>
                                    <div className="flex justify-between gap-2">
                                      <span className="text-gray-500">Trend 60m</span>
                                      <span className="font-mono">{group.tempTrend60mMean ?? '--'}°C</span>
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* 成都天气 */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden mb-4">
            <div
              onClick={() => setShowChengdu((value) => !value)}
              className="px-4 py-3 border-b border-gray-200 bg-gradient-to-r from-orange-500/5 to-amber-500/5 flex items-center justify-between gap-3 cursor-pointer"
            >
              <div>
                <a
                  href={chengduUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => event.stopPropagation()}
                  className="text-lg font-bold text-gray-900 hover:text-orange-600 transition-colors"
                >
                  成都
                </a>
                <p className="text-xs text-gray-500 mt-0.5">ZUUU 结算锚点 + 成都区域传播链研究</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    void runChengduLlmAnalysis()
                  }}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-fuchsia-600 text-white text-sm font-medium hover:bg-fuchsia-700 transition-colors"
                >
                  <Sparkles className={`w-4 h-4 ${chengduLlmLoading ? 'animate-pulse' : ''}`} />
                  {chengduLlmLoading ? '分析中...' : chengduLlmData ? '重新分析' : 'LLM 分析'}
                </button>
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    void toggleChengduCollection(!(chengduTask?.enabled === 1))
                  }}
                  disabled={chengduToggleLoading}
                  className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                    chengduTask?.enabled === 1
                      ? 'bg-rose-500 text-white hover:bg-rose-600'
                      : 'bg-emerald-500 text-white hover:bg-emerald-600'
                  } disabled:opacity-60`}
                >
                  {chengduToggleLoading ? '处理中...' : chengduTask?.enabled === 1 ? '关闭预测' : '开启预测'}
                </button>
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    void loadChengdu()
                  }}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-orange-500 text-white text-sm font-medium hover:bg-orange-600 transition-colors"
                >
                  <RefreshCw className={`w-4 h-4 ${chengduLoading ? 'animate-spin' : ''}`} />
                  刷新
                </button>
              </div>
            </div>

            {showChengdu ? (
              <div className="p-4">
                {chengduError ? (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {chengduError}
                  </div>
                ) : chengduLoading && !chengduData ? (
                  <div className="text-sm text-gray-500">正在加载成都数据...</div>
                ) : chengduData ? (
                  <div className="space-y-4">
                    {(() => {
                      const summary = buildReadableSummary(chengduData)
                      return (
                        <div className="rounded-xl border border-orange-200 bg-gradient-to-r from-orange-50 to-amber-50 p-4">
                          <div className="text-sm font-semibold text-orange-900">当前模型判断</div>
                          <div className="mt-2 text-base font-medium text-gray-900">{summary.headline}</div>
                          <div className="mt-2 text-sm text-gray-700 leading-6">{summary.targetLine}</div>
                          <div className="mt-2 text-sm text-gray-700 leading-6">{summary.modelLine}</div>
                        </div>
                      )
                    })()}

                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
                      <div className="text-sm font-semibold text-emerald-900">3 小时残差路径</div>
                      <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                        <div className="rounded-lg bg-white border border-emerald-100 p-3">
                          <div className="text-xs text-gray-500">当前 bias</div>
                          <div className="mt-1 text-lg font-bold text-gray-900">
                            {chengduData.shortHorizonProjection?.current_bias_c ?? '--'}°C
                          </div>
                        </div>
                        <div className="rounded-lg bg-white border border-emerald-100 p-3">
                          <div className="text-xs text-gray-500">+1h</div>
                          <div className="mt-1 text-lg font-bold text-gray-900">
                            {chengduData.shortHorizonProjection?.predicted_temp_plus1h_c ?? '--'}°C
                          </div>
                        </div>
                        <div className="rounded-lg bg-white border border-emerald-100 p-3">
                          <div className="text-xs text-gray-500">+2h</div>
                          <div className="mt-1 text-lg font-bold text-gray-900">
                            {chengduData.shortHorizonProjection?.predicted_temp_plus2h_c ?? '--'}°C
                          </div>
                        </div>
                        <div className="rounded-lg bg-white border border-emerald-100 p-3">
                          <div className="text-xs text-gray-500">+3h</div>
                          <div className="mt-1 text-lg font-bold text-gray-900">
                            {chengduData.shortHorizonProjection?.predicted_temp_plus3h_c ?? '--'}°C
                          </div>
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-sm text-gray-700">
                        <div className="rounded-lg bg-white border border-emerald-100 p-3">
                          <div>模型: {chengduData.shortHorizonProjection?.source_model ?? '--'}</div>
                          <div className="mt-1">
                            3h 追加升温: {chengduData.shortHorizonProjection?.predicted_additional_warming_3h_c ?? '--'}°C
                          </div>
                          <div className="mt-1">
                            预测峰值: {chengduData.shortHorizonProjection?.predicted_peak_temp_c ?? '--'}°C
                          </div>
                          <div className="mt-1">
                            目标桶: {chengduData.shortHorizonProjection?.projected_target_bucket_low ?? '--'}°C
                          </div>
                        </div>
                        <div className="rounded-lg bg-white border border-emerald-100 p-3">
                          <div>
                            温度偏差: {chengduData.modelObservationAlignment?.temp_model_minus_obs ?? '--'}°C
                          </div>
                          <div className="mt-1">
                            露点偏差: {chengduData.modelObservationAlignment?.dewpoint_model_minus_obs ?? '--'}°C
                          </div>
                          <div className="mt-1">
                            风向差: {chengduData.modelObservationAlignment?.wind_dir_model_vs_obs_diff ?? '--'}°
                          </div>
                          <div className="mt-1">
                            风速偏差: {chengduData.modelObservationAlignment?.wind_speed_model_minus_obs ?? '--'}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-fuchsia-200 bg-gradient-to-r from-fuchsia-50 to-white p-4">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2 text-sm font-semibold text-fuchsia-900">
                            <Sparkles className="w-4 h-4" />
                            Chengdu LLM 研判
                          </div>
                          <div className="mt-1 text-sm text-gray-600">
                            基于成都专用 Prompt 和当前事实包，对 ZUUU 未来 1 到 3 小时升温链做解释性裁决。
                          </div>
                        </div>
                        <button
                          onClick={() => void runChengduLlmAnalysis()}
                          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-fuchsia-600 text-white text-sm font-medium hover:bg-fuchsia-700 transition-colors"
                        >
                          <Sparkles className={`w-4 h-4 ${chengduLlmLoading ? 'animate-pulse' : ''}`} />
                          {chengduLlmLoading ? '分析中...' : chengduLlmData ? '重新分析' : '开始分析'}
                        </button>
                      </div>

                      {chengduLlmError ? (
                        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                          {chengduLlmError}
                        </div>
                      ) : null}

                      {chengduLlmData ? (
                        <div className="mt-4 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">LLM 结论</div>
                              <div className="mt-1 font-medium text-gray-900">
                                {chengduLlmData.analysis.chain_assessment.summary}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">交易倾向</div>
                              <div className="mt-1 font-mono text-gray-900">
                                {chengduLlmData.analysis.trading_bias}
                              </div>
                              <div className="text-xs text-gray-500 mt-1">
                                {tradingBiasZh(chengduLlmData.analysis.trading_bias)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">置信度 / 模型信任</div>
                              <div className="mt-1 font-mono text-gray-900">
                                {chengduLlmData.analysis.chain_assessment.confidence} /{' '}
                                {chengduLlmData.analysis.chain_assessment.model_trust}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs text-gray-500">调用信息</div>
                              <div className="mt-1 text-gray-900">
                                {chengduLlmData.modelName} / {chengduLlmData.durationMs}ms
                              </div>
                              <div className="text-xs text-gray-500 mt-1">
                                {new Date(chengduLlmData.analyzedAt).toLocaleString('zh-CN')}
                              </div>
                            </div>
                          </div>

                          {!chengduLlmData.analysis.analysis_allowed ? (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                              当前不建议生产级判断：{chengduLlmData.analysis.blocking_reason || '数据或窗口受限'}
                            </div>
                          ) : null}

                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-sm">
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">支持证据</div>
                              <div className="space-y-1 text-gray-700">
                                {chengduLlmData.analysis.supporting_evidence.length > 0 ? (
                                  chengduLlmData.analysis.supporting_evidence.slice(0, 4).map((item) => (
                                    <div key={item}>• {item}</div>
                                  ))
                                ) : (
                                  <div>暂无</div>
                                )}
                              </div>
                            </div>
                            <div className="rounded-lg bg-white border border-fuchsia-100 p-3">
                              <div className="text-xs font-semibold text-gray-500 mb-2">破坏证据</div>
                              <div className="space-y-1 text-gray-700">
                                {chengduLlmData.analysis.disruptive_evidence.length > 0 ? (
                                  chengduLlmData.analysis.disruptive_evidence.slice(0, 4).map((item) => (
                                    <div key={item}>• {item}</div>
                                  ))
                                ) : (
                                  <div>暂无</div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-3 text-sm text-gray-600">
                          这里会显示 DeepSeek 对成都升温链和数值路径可信度的裁决。
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                      <div className="rounded-lg bg-violet-50 border border-violet-100 p-3">
                        <div className="text-xs text-violet-600">采集状态</div>
                        <div className="mt-1 text-lg font-bold text-violet-700">
                          {chengduTask?.enabled === 1 ? '已开启' : '已关闭'}
                        </div>
                        <div className="text-xs text-violet-600 mt-1">
                          窗口内每 {chengduTask?.interval_minutes ?? '--'} 分钟自动分析
                        </div>
                      </div>
                      <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                        <div className="text-xs text-gray-500">结算锚点</div>
                        <div className="mt-1 text-lg font-bold text-gray-900">
                          {chengduData.marketContext.stationId}
                        </div>
                        <div className="text-xs text-gray-500 mt-1">
                          {chengduData.metar.obsTime
                            ? new Date(chengduData.metar.obsTime).toLocaleString('zh-CN')
                            : '--'}
                        </div>
                      </div>
                      <div className="rounded-lg bg-orange-50 border border-orange-100 p-3">
                        <div className="text-xs text-orange-600">METAR 温度</div>
                        <div className="mt-1 text-2xl font-bold text-orange-700">
                          {chengduData.metar.tempC ?? '--'}°C
                        </div>
                        <div className="text-xs text-orange-600 mt-1">
                          露点 {chengduData.metar.dewpointC ?? '--'}°C | 温差 {chengduData.metar.spreadC ?? '--'}°C
                        </div>
                      </div>
                      <div className="rounded-lg bg-teal-50 border border-teal-100 p-3">
                        <div className="text-xs text-teal-600">贴合锚点参考</div>
                        <div className="mt-1 text-lg font-bold text-teal-700">
                          {chengduData.bestProxy?.proxy || '暂无'}
                        </div>
                        <div className="text-xs text-teal-600 mt-1">
                          温度偏差 {chengduData.bestProxy?.tempBiasC ?? '--'}°C | 风向差{' '}
                          {chengduData.bestProxy?.windDirDiffDeg ?? '--'}°
                        </div>
                      </div>
                      <div className="rounded-lg bg-blue-50 border border-blue-100 p-3">
                        <div className="text-xs text-blue-600">研究备注</div>
                        <div className="mt-1 text-sm text-blue-800 leading-5">
                          {chengduData.marketContext.strategyNote}
                        </div>
                      </div>
                    </div>

                    {chengduTask ? (
                      <div className="rounded-lg bg-gray-50 border border-gray-200 px-4 py-3 text-xs text-gray-600">
                        上次采集：{chengduTask.last_collected_at || '--'} | 状态：{chengduTask.last_status || '--'}
                        {chengduTask.last_error ? ` | 错误：${chengduTask.last_error}` : ''}
                      </div>
                    ) : null}

                    <AnchorMetarHistoryCard
                      stationId="ZUUU"
                      localDate={anchorMetarDateByCity.chengdu}
                      rows={anchorMetarRowsByCity.chengdu || []}
                    />

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {(() => {
                        const airportRing = chengduData.chainGroups.find((group) => group.groupKey === 'airport_ring')
                        const westernPlain = chengduData.chainGroups.find((group) => group.groupKey === 'western_plain')
                        const urbanCore = chengduData.chainGroups.find((group) => group.groupKey === 'urban_core')

                        return (
                          <>
                            <div className="rounded-lg border border-gray-200 overflow-hidden">
                              <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                                核心预测
                              </div>
                              <div className="p-3 space-y-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${directionToneClass(
                                      chengduData.projection.directionLabel
                                    )}`}
                                  >
                                    {chengduDirectionLabel(chengduData.projection.directionLabel)}
                                  </span>
                                  <span className="text-sm text-gray-600">
                                    置信度 {chengduConfidenceLabel(chengduData.projection.confidenceLabel)}
                                  </span>
                                  <span className="text-sm text-gray-500">
                                    {chengduWindowLabel(chengduData.chainAnalysis.windowStatus)}
                                  </span>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                  <div className="rounded-lg bg-orange-50 border border-orange-100 p-3">
                                    <div className="text-xs text-orange-600">当前 / 已实现高点</div>
                                    <div className="mt-1 text-2xl font-bold text-orange-700">
                                      {chengduData.projection.currentTempC ?? '--'}°C /{' '}
                                      {chengduData.projection.currentMaxSoFarC ?? '--'}°C
                                    </div>
                                  </div>
                                  <div className="rounded-lg bg-sky-50 border border-sky-100 p-3">
                                    <div className="text-xs text-sky-600">预计还能升温</div>
                                    <div className="mt-1 text-2xl font-bold text-sky-700">
                                      {chengduData.projection.projectedAdditionalWarmingLowC.toFixed(1)}°C 到{' '}
                                      {chengduData.projection.projectedAdditionalWarmingHighC.toFixed(1)}°C
                                    </div>
                                  </div>
                                  <div className="rounded-lg bg-emerald-50 border border-emerald-100 p-3">
                                    <div className="text-xs text-emerald-600">目标温度</div>
                                    <div className="mt-1 text-2xl font-bold text-emerald-700">
                                      {chengduData.projection.projectedTargetTempLowC ?? '--'}°C 到{' '}
                                      {chengduData.projection.projectedTargetTempHighC ?? '--'}°C
                                    </div>
                                    <div className="mt-1 text-xs text-emerald-700">
                                      结算桶 {chengduData.projection.projectedTargetBucketLow ?? '--'}°C 到{' '}
                                      {chengduData.projection.projectedTargetBucketHigh ?? '--'}°C
                                    </div>
                                  </div>
                                  <div className="rounded-lg bg-violet-50 border border-violet-100 p-3">
                                    <div className="text-xs text-violet-600">峰值时间</div>
                                    <div className="mt-1 text-2xl font-bold text-violet-700">
                                      {chengduData.model
                                        ? `${formatTimeOnly(chengduData.model.modelPeakWindowStart)} - ${formatTimeOnly(
                                            chengduData.model.modelPeakWindowEnd
                                          )}`
                                        : '--'}
                                    </div>
                                    <div className="mt-1 text-xs text-violet-700">
                                      {chengduData.model
                                        ? `${chengduPeakTimingLabel(chengduData.model.peakTimingLabel)} | 还剩 ${
                                            chengduData.model.timeToModelPeak ?? '--'
                                          }h`
                                        : '暂无可用模型窗口'}
                                    </div>
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                                  <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                                    <div className="text-xs font-semibold text-gray-500 mb-2">判断依据</div>
                                    <div className="space-y-1 text-gray-700">
                                      {chengduData.projection.thesis.map((item) => (
                                        <div key={item}>• {item}</div>
                                      ))}
                                    </div>
                                  </div>
                                  <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                                    <div className="text-xs font-semibold text-gray-500 mb-2">失效条件</div>
                                    <div className="space-y-1 text-gray-700">
                                      {chengduData.projection.invalidations.map((item) => (
                                        <div key={item}>• {item}</div>
                                      ))}
                                    </div>
                                  </div>
                                </div>

                                <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                                  <div className="text-xs font-semibold text-gray-500 mb-2">关键读数</div>
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 text-sm text-gray-700">
                                    <div className="flex items-center justify-between gap-3">
                                      <span className="text-gray-500">锚点温露差</span>
                                      <span className="font-mono text-gray-900">
                                        {chengduData.metar.spreadC ?? '--'}°C
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-3">
                                      <span className="text-gray-500">模型一致性</span>
                                      <span className="font-mono text-gray-900">
                                        {chengduData.model?.modelConsensusScore ?? '--'}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-3">
                                      <span className="text-gray-500">机场环近1h</span>
                                      <span className="font-mono text-gray-900">
                                        {airportRing?.tempTrend60m ?? '--'}°C
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-3">
                                      <span className="text-gray-500">西侧平原近1h</span>
                                      <span className="font-mono text-gray-900">
                                        {westernPlain?.tempTrend60m ?? '--'}°C
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-3">
                                      <span className="text-gray-500">模型剩余升温</span>
                                      <span className="font-mono text-gray-900">
                                        {chengduData.model?.remainingModelWarming ?? '--'}°C
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-3">
                                      <span className="text-gray-500">链路状态</span>
                                      <span className="font-mono text-gray-900">
                                        {chengduData.chainAnalysis.chainBias}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="mt-2 text-xs text-gray-500">
                                    锚点短窗读数来自 ZUUU 最近一个有效 METAR 采样窗口，不代表固定 30 分钟整点报。
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div className="rounded-lg border border-gray-200 overflow-hidden">
                              <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                                研究参考
                              </div>
                              <div className="p-3 space-y-3">
                                <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                                  <div className="text-xs font-semibold text-gray-500 mb-2">区域链读数</div>
                                  <div className="space-y-2 text-xs text-gray-700">
                                    {[airportRing, westernPlain, urbanCore].map((group) =>
                                      group ? (
                                        <div
                                          key={group.groupKey}
                                          className="rounded-md bg-white border border-gray-200 px-3 py-2"
                                        >
                                          <div className="flex items-center justify-between gap-3">
                                            <div className="font-medium text-gray-900">{group.groupLabel}</div>
                                            <div className="text-gray-500">samples={group.sampleCount}</div>
                                          </div>
                                          <div className="mt-1 grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-1">
                                            <div className="flex justify-between gap-2">
                                              <span className="text-gray-500">温度</span>
                                              <span className="font-mono">{group.tempNow ?? '--'}°C</span>
                                            </div>
                                            <div className="flex justify-between gap-2">
                                              <span className="text-gray-500">近1h趋势</span>
                                              <span className="font-mono">{group.tempTrend60m ?? '--'}°C</span>
                                            </div>
                                            <div className="flex justify-between gap-2">
                                              <span className="text-gray-500">相对锚点</span>
                                              <span className="font-mono">{group.tempDeltaVsAnchor ?? '--'}°C</span>
                                            </div>
                                          </div>
                                        </div>
                                      ) : null
                                    )}
                                  </div>
                                </div>

                                {chengduData.model ? (
                                  <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                                    <div className="text-xs font-semibold text-gray-500 mb-2">多模型峰值窗口</div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-sm text-gray-700">
                                      <div className="flex items-center justify-between gap-3">
                                        <span className="text-gray-500">模型框架</span>
                                        <span className="font-mono text-gray-900">{chengduData.model.modelLabel}</span>
                                      </div>
                                      <div className="flex items-center justify-between gap-3">
                                        <span className="text-gray-500">共识峰值</span>
                                        <span className="font-mono text-gray-900">
                                          {formatTimeOnly(chengduData.model.modelPeakTime)}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between gap-3">
                                        <span className="text-gray-500">峰值窗口</span>
                                        <span className="font-mono text-gray-900">
                                          {formatTimeOnly(chengduData.model.modelPeakWindowStart)} 至{' '}
                                          {formatTimeOnly(chengduData.model.modelPeakWindowEnd)}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between gap-3">
                                        <span className="text-gray-500">峰值标签</span>
                                        <span className="font-mono text-gray-900">
                                          {chengduPeakTimingLabel(chengduData.model.peakTimingLabel)}
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                ) : null}

                                {chengduData.model?.ensembleMembers && chengduData.model.ensembleMembers.length > 0 ? (
                                  <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                                    <div className="text-xs font-semibold text-gray-500 mb-2">多模型成员摘要</div>
                                    <div className="space-y-2 text-xs text-gray-700">
                                      {chengduData.model.ensembleMembers.map((member) => (
                                        <div
                                          key={member.modelKey}
                                          className="rounded-md bg-white border border-gray-200 px-3 py-2"
                                        >
                                          <div className="font-medium text-gray-900">{member.modelLabel}</div>
                                          <div className="mt-1 grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-1">
                                            <div className="flex justify-between gap-2">
                                              <span className="text-gray-500">峰值时间</span>
                                              <span className="font-mono">{formatTimeOnly(member.modelPeakTime)}</span>
                                            </div>
                                            <div className="flex justify-between gap-2">
                                              <span className="text-gray-500">剩余时间</span>
                                              <span className="font-mono">{member.timeToModelPeak ?? '--'}h</span>
                                            </div>
                                            <div className="flex justify-between gap-2">
                                              <span className="text-gray-500">剩余升温</span>
                                              <span className="font-mono">
                                                {member.remainingModelWarming ?? '--'}°C
                                              </span>
                                            </div>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                ) : null}

                                <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                                  <div className="text-xs font-semibold text-gray-500 mb-2">链路补充说明</div>
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                                    <div>
                                      <div className="text-xs font-semibold text-gray-500 mb-2">支持信号</div>
                                      <div className="space-y-1 text-gray-700">
                                        {chengduData.chainAnalysis.supportiveSignals.length > 0 ? (
                                          chengduData.chainAnalysis.supportiveSignals
                                            .slice(0, 3)
                                            .map((item) => <div key={item}>• {item}</div>)
                                        ) : (
                                          <div className="text-gray-500">暂无明显支持信号</div>
                                        )}
                                      </div>
                                    </div>
                                    <div>
                                      <div className="text-xs font-semibold text-gray-500 mb-2">风险信号</div>
                                      <div className="space-y-1 text-gray-700">
                                        {chengduData.chainAnalysis.disruptiveSignals.length > 0 ? (
                                          chengduData.chainAnalysis.disruptiveSignals
                                            .slice(0, 3)
                                            .map((item) => <div key={item}>• {item}</div>)
                                        ) : (
                                          <div className="text-gray-500">暂无明显破坏信号</div>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </>
                        )
                      })()}

                      <div className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                          Geovis 区域观测点
                        </div>
                        <div className="divide-y divide-gray-200">
                          {chengduData.geovis.map((point) => {
                            const comparison = chengduData.comparisons.find((item) => item.proxy === point.label)
                            return (
                              <div key={point.key} className="px-3 py-3">
                                <div className="flex items-center justify-between gap-3">
                                  <div>
                                    <div className="text-sm font-medium text-gray-900">{point.label}</div>
                                    <div className="text-xs text-gray-500">
                                      {point.tempC ?? '--'}°C / 露点 {point.dewpointC ?? '--'}°C / 云量{' '}
                                      {point.cloudCoverPct ?? '--'}%
                                    </div>
                                  </div>
                                  <div className="text-right text-xs text-gray-500">
                                    <div>
                                      风 {point.windDirDeg ?? '--'}° / {point.windSpeedMps ?? '--'}m/s
                                    </div>
                                    <div>辐射 {point.radiationWm2 ?? '--'}W/m2</div>
                                  </div>
                                </div>
                                <div className="mt-2 text-xs text-gray-600 flex flex-wrap gap-x-4 gap-y-1">
                                  <span>温度偏差 {comparison?.tempBiasC ?? '--'}°C</span>
                                  <span>露点偏差 {comparison?.dewpointBiasC ?? '--'}°C</span>
                                  <span>风向差 {comparison?.windDirDiffDeg ?? '--'}°</span>
                                  <span>风速偏差 {comparison?.windSpeedBiasMps ?? '--'}m/s</span>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>

                      <div className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 text-sm font-semibold text-gray-800">
                          ZUUU 原始 METAR
                        </div>
                        <div className="p-3 space-y-2">
                          <div className="text-sm text-gray-700">
                            当前风场: {chengduData.metar.windDirDeg ?? 'VRB'}° /{' '}
                            {chengduData.metar.windSpeedMps ?? '--'}
                            m/s
                          </div>
                          <div className="text-sm text-gray-700">
                            云码: {chengduData.metar.cloudCode} | 原始报文用于最终结算锚点对照
                          </div>
                          <pre className="rounded-lg bg-gray-900 text-gray-100 p-3 text-xs overflow-x-auto whitespace-pre-wrap break-all">
                            {chengduData.metar.raw || '暂无 METAR 原始报文'}
                          </pre>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </PCLayout>
  )
}
