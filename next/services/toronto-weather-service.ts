export const TORONTO_CITY_KEY = 'toronto'
export const TORONTO_CITY_NAME = 'Toronto'
export const TORONTO_STATION_ID = 'CYYZ'
export const TORONTO_TIMEZONE = 'America/Toronto'

export type WindowStatus = 'pre_window' | 'optimal' | 'degraded' | 'expired'
export type Bias = 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data'
export type LakeSignal = 'supportive' | 'mixed' | 'disruptive'

export type HistoryPoint = {
  time: Date
  temp_c: number | null
  dewpoint_c: number | null
  wind_dir: number | null
  wind_spd: number | null
  cloud_code: number | null
  wx: string | null
}

export type GroupState = {
  station_ids: string[]
  station_count: number
  temp_mean: number | null
  dewpoint_mean: number | null
  spread_mean: number | null
  temp_delta_mean_vs_anchor: number | null
  dewpoint_delta_mean_vs_anchor: number | null
  temp_trend_60m_mean: number | null
  cloud_code_mean: number | null
}

export type StationSnapshot = {
  stationId: string
  temp_now: number | null
  dewpoint_now: number | null
  temp_trend_60m: number | null
  dewpoint_change_60m: number | null
  wind_dir_now: number | null
  cloud_code_now: number | null
}

export type StationState = {
  obs_time: string
  temp_now: number | null
  dewpoint_now: number | null
  spread_now: number | null
  warming_rate_1h: number | null
  warming_rate_2h: number | null
  warming_acceleration: number | null
  dewpoint_change_60m: number | null
  spread_change_60m: number | null
  wind_dir_now: number | null
  wind_speed_now: number | null
  cloud_code_now: number | null
  cloud_code_change_60m: number | null
  current_max_so_far: number | null
}

export type ModelMember = {
  model_key: string
  model_label: string
  model_provider: string
  model_reference_time: string | null
  model_peak_time: string | null
  time_to_model_peak: number | null
  remaining_model_warming: number | null
  model_temp_trend_1h: number | null
  model_temp_trend_2h: number | null
  model_temp_plus1h?: number | null
  model_temp_plus2h?: number | null
  model_temp_plus3h?: number | null
}

export type ModelState = ModelMember & {
  model_temp_now: number | null
  model_dewpoint_now: number | null
  model_wind_speed_now: number | null
  model_wind_dir_now: number | null
  model_cloud_now: number | null
  model_temp_plus1h: number | null
  model_temp_plus2h: number | null
  model_temp_plus3h: number | null
  model_peak_window_start: string | null
  model_peak_window_end: string | null
  model_consensus_score: number | null
  peak_timing_label: string | null
  ensemble_members: ModelMember[]
}

export type ModelObservationAlignment = {
  temp_model_minus_obs: number | null
  dewpoint_model_minus_obs: number | null
  wind_dir_model_vs_obs_diff: number | null
  wind_speed_model_minus_obs: number | null
  cloud_model_minus_obs: number | null
}

export type ShortHorizonProjection = {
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
}

export type TorontoWeatherBundle = {
  oracle: {
    cityKey: string
    cityName: string
    stationId: string
    latestTime: string
    analysisContext: {
      window_status: WindowStatus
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
      stationState: StationState
      neighborStates: {
        lakeshoreState: GroupState
        westInlandState: GroupState
        northInlandState: GroupState
        eastInlandState: GroupState
        inlandCompositeState: GroupState
        lakeBreezeSignalState: {
          signal: LakeSignal
          score: number
          anchor_onshore_flow: boolean
          anchor_moistening: boolean
          supportiveSignals: string[]
          disruptiveSignals: string[]
        }
      }
      modelState: ModelState | null
      modelObservationAlignment: ModelObservationAlignment | null
      shortHorizonProjection: ShortHorizonProjection | null
    }
    citySpecificAnalysis: {
      diagnosticLabel: string
      chainBias: Bias
      supportiveSignals: string[]
      disruptiveSignals: string[]
    }
    diagnostics: {
      observationSources: {
        primarySource: 'eccc_past_conditions_plus_metar'
        anchorStationId: string
        anchorSourceMix: Array<'eccc' | 'metar'>
        activeEcccStations: Array<{ stationId: string; name: string; ecccCode: string; zone: string; historyPoints: number }>
        activeMetarStations: Array<{ stationId: string; name: string; metarId: string; historyPoints: number }>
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
      peak_anchor_time: string | null
      hours_to_peak_anchor: number | null
      peak_window_start: string | null
      peak_window_end: string | null
      peak_timing_label: string | null
      model_consensus_score: number | null
      ensemble_members: ModelMember[]
    }
    short_horizon_projection: ShortHorizonProjection | null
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

export interface TorontoBundleAssembly {
  latestAnchorTime: Date
  anchorRowCount: number
  activeNeighborCount: number
  stationState: StationState
  lakeshoreState: GroupState
  westInlandState: GroupState
  northInlandState: GroupState
  eastInlandState: GroupState
  inlandCompositeState: GroupState
  lakefrontWatchState: GroupState
  directLakefrontState: GroupState
  westLakefrontState: GroupState
  northCorridorState: GroupState
  eastCorridorState: GroupState
  snapshots: {
    cYTZ: StationSnapshot | null
    xTO: StationSnapshot | null
    wWB: StationSnapshot | null
    oKN: StationSnapshot | null
    tUX: StationSnapshot | null
    cYOO: StationSnapshot | null
  }
  modelState: ModelState | null
  modelObservationAlignment: ModelObservationAlignment | null
  shortHorizonProjection: ShortHorizonProjection | null
  activeEcccStations: Array<{ stationId: string; name: string; ecccCode: string; zone: string; historyPoints: number }>
  activeMetarStations: Array<{ stationId: string; name: string; metarId: string; historyPoints: number }>
}

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v))
const safeNum = (v: unknown, d = 0) => (v === null || v === undefined || Number.isNaN(Number(v)) ? d : Number(v))

function mean(values: Array<number | null | undefined>) {
  const filtered = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  if (!filtered.length) return null
  return filtered.reduce((sum, value) => sum + value, 0) / filtered.length
}

function hourDecimal(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TORONTO_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0')
  return get('hour') + get('minute') / 60
}

export function computeTorontoModelTrust(alignment: ModelObservationAlignment | null) {
  if (!alignment) return 0.3
  return clamp(
    0.8
      - clamp(Math.abs(safeNum(alignment.temp_model_minus_obs)) / 8, 0, 0.28)
      - clamp(safeNum(alignment.wind_dir_model_vs_obs_diff) / 180, 0, 0.12),
    0.3,
    0.9,
  )
}

export function buildTorontoWeatherBundleFromAssembly(assembly: TorontoBundleAssembly): TorontoWeatherBundle {
  const {
    latestAnchorTime,
    anchorRowCount,
    activeNeighborCount,
    stationState,
    lakeshoreState,
    westInlandState,
    northInlandState,
    eastInlandState,
    inlandCompositeState,
    lakefrontWatchState,
    directLakefrontState,
    westLakefrontState,
    northCorridorState,
    eastCorridorState,
    snapshots,
    modelState,
    modelObservationAlignment,
    shortHorizonProjection,
    activeEcccStations,
    activeMetarStations,
  } = assembly

  const { cYTZ, xTO, wWB, oKN, tUX, cYOO } = snapshots

  const anchorOnshoreFlow = stationState.wind_dir_now !== null && stationState.wind_dir_now >= 80 && stationState.wind_dir_now <= 190
  const anchorMoistening = safeNum(stationState.dewpoint_change_60m) > 0.8
  const anchorLaggingInland = safeNum(inlandCompositeState.temp_trend_60m_mean) - safeNum(stationState.warming_rate_1h) >= 0.8
  const anchorKeepingPace = safeNum(stationState.warming_rate_1h) > 0 && safeNum(stationState.warming_rate_1h) >= safeNum(inlandCompositeState.temp_trend_60m_mean) - 0.4
  const broadNorthSupportive = safeNum(northInlandState.temp_trend_60m_mean) > 0 && safeNum(northInlandState.temp_delta_mean_vs_anchor) > -8
  const lakefrontClearlyCooler = safeNum(lakefrontWatchState.temp_delta_mean_vs_anchor) <= -3
  const lakefrontWeakening = safeNum(lakefrontWatchState.temp_trend_60m_mean) <= 0.2
  const eastTransitionWeakening = safeNum(eastInlandState.temp_trend_60m_mean) <= 0.3
  const eastTransitionMoistening = safeNum(cYOO?.dewpoint_change_60m) > 0.6
  const islandWindDir = cYTZ?.wind_dir_now ?? null
  const islandOnshore = islandWindDir !== null && islandWindDir >= 70 && islandWindDir <= 170
  const downtownCooler = safeNum(xTO?.temp_now) - safeNum(stationState.temp_now) <= -2.5
  const downtownWeakening = safeNum(xTO?.temp_trend_60m) <= 0.1
  const downtownMoistening = safeNum(xTO?.dewpoint_change_60m) >= 0.7
  const burlingtonCooler = safeNum(wWB?.temp_now) - safeNum(stationState.temp_now) <= -3
  const burlingtonWeakening = safeNum(wWB?.temp_trend_60m) <= 0.1
  const kingCitySupportive = safeNum(oKN?.temp_trend_60m) >= 0.5 && safeNum(oKN?.temp_now) - safeNum(stationState.temp_now) >= -2
  const uxbridgeSupportive = safeNum(tUX?.temp_trend_60m) >= 0.5 && safeNum(tUX?.temp_now) - safeNum(stationState.temp_now) >= -2
  const directLakefrontCooling = safeNum(directLakefrontState.temp_delta_mean_vs_anchor) <= -2.2
  const directLakefrontWeak = safeNum(directLakefrontState.temp_trend_60m_mean) <= 0.2
  const westLakefrontCooling = safeNum(westLakefrontState.temp_delta_mean_vs_anchor) <= -3.2
  const westLakefrontWeak = safeNum(westLakefrontState.temp_trend_60m_mean) <= 0.2
  const northCorridorStrong = safeNum(northCorridorState.temp_trend_60m_mean) >= 0.55 && safeNum(northCorridorState.temp_delta_mean_vs_anchor) > -3.5
  const northCorridorFading = safeNum(northCorridorState.temp_trend_60m_mean) <= 0.15
  const eastCorridorStrong = safeNum(eastCorridorState.temp_trend_60m_mean) >= 0.6 && safeNum(eastCorridorState.temp_delta_mean_vs_anchor) > -3.5
  const eastCorridorFading = safeNum(eastCorridorState.temp_trend_60m_mean) <= 0.15
  const corridorTrendGap = safeNum(mean([northCorridorState.temp_trend_60m_mean, eastCorridorState.temp_trend_60m_mean])) - safeNum(stationState.warming_rate_1h)
  const directLakefrontStillAdvancing = directLakefrontCooling && safeNum(directLakefrontState.temp_trend_60m_mean) > 0.35
  const corridorDualStrong = northCorridorStrong && eastCorridorStrong
  const softLakeMoisteningOnly = (downtownMoistening || islandOnshore) && !directLakefrontWeak && safeNum(stationState.warming_rate_1h) > 0.5
  const corridorOverrideSupport = corridorDualStrong && directLakefrontStillAdvancing && !anchorLaggingInland && !anchorOnshoreFlow
  const encroachmentWarning = (downtownMoistening || islandOnshore) && directLakefrontWeak && anchorMoistening

  let lakeScore = 0
  const lakeSupport: string[] = []
  const lakeRisk: string[] = []
  if (safeNum(inlandCompositeState.temp_trend_60m_mean) > 0.4) { lakeScore += 1; lakeSupport.push('Inland stations are still warming') }
  if (safeNum(stationState.warming_rate_1h) > 0) { lakeScore += 1 }
  if (!anchorOnshoreFlow) { lakeScore += 1; lakeSupport.push('Anchor wind is not yet cleanly onshore') }
  if (anchorKeepingPace) { lakeScore += 1; lakeSupport.push('CYYZ is still keeping pace with inland warming') }
  if (broadNorthSupportive) { lakeScore += 0.5; lakeSupport.push('Broader north-side inland background is not collapsing') }
  if (kingCitySupportive) { lakeScore += 0.35; lakeSupport.push('King City North still supports inland heating reaching the GTA north side') }
  if (uxbridgeSupportive) { lakeScore += 0.35; lakeSupport.push('Uxbridge still supports an inland corridor east of CYYZ') }
  if (northCorridorStrong) { lakeScore += 0.55; lakeSupport.push('The north corridor is still propagating inland warmth toward the GTA') }
  if (eastCorridorStrong) { lakeScore += 0.45; lakeSupport.push('The east corridor is still warming and has not rolled over yet') }
  if (corridorOverrideSupport) { lakeScore += 0.65; lakeSupport.push('Both inland corridors are still strong while the direct lakefront has not fully stalled, so the anchor can still squeeze out more warming') }
  if (safeNum(lakeshoreState.temp_delta_mean_vs_anchor) <= -1.2) { lakeScore -= 0.8; lakeRisk.push('Immediate lakeshore is notably cooler than the anchor') }
  if (directLakefrontCooling && directLakefrontWeak) { lakeScore -= 1.15; lakeRisk.push('The direct lakefront pair is cooler and stalling, which is more dangerous for CYYZ than a broad lake signal alone') }
  if (westLakefrontCooling && westLakefrontWeak) { lakeScore -= 0.4; lakeRisk.push('The west lakefront remains cool and weak, but this is a softer background warning than a direct downtown cutoff') }
  if (downtownCooler && downtownWeakening) { lakeScore -= 0.9; lakeRisk.push('Toronto Downtown is cooler and no longer warming, which points to stronger near-lake restraint') }
  if (downtownMoistening) { lakeScore -= 0.45; lakeRisk.push('Toronto Downtown is moistening, which supports lake-modified air on the lakefront') }
  if (burlingtonCooler && burlingtonWeakening) { lakeScore -= 0.3; lakeRisk.push('Burlington lakefront remains much cooler and weak, which supports a west-lake moderation signal') }
  if (lakefrontClearlyCooler && lakefrontWeakening) { lakeScore -= 1; lakeRisk.push('The lakeshore watch layer is cooler and no longer warming much') }
  if (eastTransitionWeakening) { lakeScore -= 0.35; lakeRisk.push('The east-side transition station is no longer warming strongly') }
  if (eastTransitionMoistening) { lakeScore -= 0.5; lakeRisk.push('The east-side transition station is moistening, which can precede broader lake influence') }
  if (islandOnshore) { lakeScore -= 0.5; lakeRisk.push('Toronto Island is already in an onshore-looking flow regime') }
  if (anchorOnshoreFlow) { lakeScore -= 1; lakeRisk.push('Anchor wind has shifted into a lake-breeze sector') }
  if (anchorMoistening) { lakeScore -= 1; lakeRisk.push('Rapid moistening suggests lake-modified air') }
  if (anchorLaggingInland) { lakeScore -= 1; lakeRisk.push('CYYZ is now lagging inland warming, which raises the risk of lake influence taking over') }
  if (northCorridorFading) { lakeScore -= 0.45; lakeRisk.push('The north corridor has faded, so inland support into CYYZ is less reliable') }
  if (eastCorridorFading) { lakeScore -= 0.35; lakeRisk.push('The east corridor has faded, reducing the odds that inland momentum keeps spreading') }
  if (corridorTrendGap >= 0.9) { lakeScore -= 0.65; lakeRisk.push('The corridor stations are outpacing CYYZ by too much, which often shows the anchor is losing the best inland feed') }
  if (safeNum(inlandCompositeState.temp_delta_mean_vs_anchor) >= 1 && safeNum(lakeshoreState.temp_delta_mean_vs_anchor) < 0) { lakeScore -= 1.5; lakeRisk.push('Inland-lakeshore thermal split is widening') }
  if (softLakeMoisteningOnly) { lakeScore += 0.35; lakeSupport.push('Lakefront moistening has started, but the anchor and direct lakefront are still advancing enough to delay a clean cutoff') }
  if (encroachmentWarning) { lakeScore -= 0.55; lakeRisk.push('Lakefront moistening is now pairing with a stalled shoreline signal, which is a more credible encroachment setup') }
  const lakeSignal: LakeSignal = lakeScore >= 2 ? 'supportive' : lakeScore <= -2 ? 'disruptive' : 'mixed'

  const hd = hourDecimal(latestAnchorTime)
  const window_status: WindowStatus = hd >= 18 ? 'expired' : hd >= 16.5 ? 'degraded' : hd >= 8 ? 'optimal' : 'pre_window'
  const analysis_allowed = anchorRowCount >= 6 && activeNeighborCount >= 4 && window_status !== 'expired'
  const lake_breeze_analysis_allowed = analysis_allowed && lakeshoreState.station_count >= 1 && inlandCompositeState.station_count >= 2
  const status_codes = [
    ...(anchorRowCount >= 6 ? [] : ['anchor_history_too_short']),
    ...(activeNeighborCount >= 4 ? [] : ['not_enough_neighbors']),
    ...(window_status !== 'expired' ? [] : ['outside_valid_window']),
    ...(lakeshoreState.station_count >= 1 ? [] : ['no_lakeshore_watcher']),
    ...(modelState ? [] : ['model_missing']),
  ]

  const warming1h = safeNum(stationState.warming_rate_1h)
  const spreadNow = safeNum(stationState.spread_now)
  const dewpointChange = safeNum(stationState.dewpoint_change_60m)
  const inlandTrend = safeNum(inlandCompositeState.temp_trend_60m_mean)
  const modelTrust = computeTorontoModelTrust(modelObservationAlignment)

  let chainBias: Bias = 'mixed'
  if (!analysis_allowed) {
    chainBias = 'insufficient_data'
  } else if (warming1h > 0.3 && inlandTrend > 0.25 && spreadNow >= 4 && lakeSignal !== 'disruptive') {
    chainBias = 'supportive'
  } else if (warming1h <= 0 || dewpointChange > 0.8 || lakeSignal === 'disruptive') {
    chainBias = 'disruptive'
  }

  const supportiveSignals = Array.from(new Set([
    ...(warming1h > 0 ? ['CYYZ is still warming over the last hour'] : []),
    ...(inlandTrend > 0 ? ['Inland stations are still warming'] : []),
    ...(spreadNow >= 4.5 ? ['Current spread still supports daytime mixing'] : []),
    ...(shortHorizonProjection?.predicted_additional_warming_3h_c !== null && safeNum(shortHorizonProjection?.predicted_additional_warming_3h_c) > 0.4
      ? [`HRDPS bias-corrected path still leaves about ${safeNum(shortHorizonProjection?.predicted_additional_warming_3h_c).toFixed(1)}C of upside over the next three hours`]
      : []),
    ...lakeSupport.filter((item) => item !== 'Inland stations are still warming').slice(0, 2),
  ]))

  const disruptiveSignals = Array.from(new Set([
    ...(warming1h < 0 ? ['CYYZ has already turned cooler over the last hour'] : []),
    ...(dewpointChange > 0.8 ? ['Rapid moistening suggests lake-modified air'] : []),
    ...(shortHorizonProjection?.current_bias_c !== null && safeNum(shortHorizonProjection?.current_bias_c) < -1.2
      ? ['Current observation is running materially below HRDPS at the anchor, which weakens the short-horizon warming path']
      : []),
    ...lakeRisk.slice(0, 3),
  ]))

  return {
    oracle: {
      cityKey: TORONTO_CITY_KEY,
      cityName: TORONTO_CITY_NAME,
      stationId: TORONTO_STATION_ID,
      latestTime: latestAnchorTime.toISOString(),
      analysisContext: {
        window_status,
        note:
          window_status === 'optimal'
            ? 'Main daytime heating window for Toronto.'
            : window_status === 'degraded'
              ? 'Late-day heating now competes more directly with lake influence.'
              : window_status === 'expired'
                ? 'Primary daytime heating window is over.'
                : 'Still early before the full inland heating regime develops.',
        hours_to_model_peak: modelState?.time_to_model_peak ?? null,
        model_peak_timing_label: modelState?.peak_timing_label ?? null,
        model_peak_window_start: modelState?.model_peak_window_start ?? null,
        model_peak_window_end: modelState?.model_peak_window_end ?? null,
      },
      dataSufficiency: {
        analysis_allowed,
        lake_breeze_analysis_allowed,
        active_neighbor_count: activeNeighborCount,
        active_inland_neighbor_count: inlandCompositeState.station_count,
        active_lakeshore_neighbor_count: lakeshoreState.station_count,
        status_codes,
      },
      facts: {
        stationState,
        neighborStates: {
          lakeshoreState,
          westInlandState,
          northInlandState,
          eastInlandState,
          inlandCompositeState,
          lakeBreezeSignalState: {
            signal: lakeSignal,
            score: lakeScore,
            anchor_onshore_flow: anchorOnshoreFlow,
            anchor_moistening: anchorMoistening,
            supportiveSignals: lakeSupport,
            disruptiveSignals: lakeRisk,
          },
        },
        modelState,
        modelObservationAlignment,
        shortHorizonProjection,
      },
      citySpecificAnalysis: {
        diagnosticLabel: 'Toronto inland heating versus lake-breeze interruption',
        chainBias,
        supportiveSignals,
        disruptiveSignals,
      },
      diagnostics: {
        observationSources: {
          primarySource: 'eccc_past_conditions_plus_metar',
          anchorStationId: TORONTO_STATION_ID,
          anchorSourceMix: ['eccc', 'metar'],
          activeEcccStations,
          activeMetarStations,
        },
      },
    },
    signalSummary: {
      weather_scores: {
        continuation_score: chainBias === 'supportive' ? 1 : chainBias === 'mixed' ? 0.5 : 0,
        exhaustion_score: chainBias === 'disruptive' ? 1 : chainBias === 'mixed' ? 0.5 : 0,
        net_edge_score: chainBias === 'supportive' ? 1 : chainBias === 'disruptive' ? -1 : 0,
        model_trust_score: Number(modelTrust.toFixed(4)),
      },
      peak_window_projection: {
        current_temp_c: Number(safeNum(stationState.temp_now).toFixed(2)),
        current_max_so_far_c: Number(safeNum(stationState.current_max_so_far).toFixed(2)),
        projected_additional_warming_low_c: Number(safeNum(shortHorizonProjection?.predicted_additional_warming_3h_c).toFixed(2)),
        projected_additional_warming_high_c: Number(safeNum(shortHorizonProjection?.predicted_additional_warming_3h_c).toFixed(2)),
        projected_target_bucket_low: shortHorizonProjection?.projected_target_bucket_low ?? Math.round(safeNum(stationState.current_max_so_far)),
        projected_target_bucket_high: shortHorizonProjection?.projected_target_bucket_high ?? Math.round(safeNum(stationState.current_max_so_far)),
        peak_anchor_time: modelState?.model_peak_time ?? null,
        hours_to_peak_anchor: modelState?.time_to_model_peak ?? null,
        peak_window_start: modelState?.model_peak_window_start ?? null,
        peak_window_end: modelState?.model_peak_window_end ?? null,
        peak_timing_label: modelState?.peak_timing_label ?? null,
        model_consensus_score: modelState?.model_consensus_score ?? null,
        ensemble_members: modelState?.ensemble_members ?? [],
      },
      short_horizon_projection: shortHorizonProjection,
      thesis: supportiveSignals.slice(0, 4).length
        ? supportiveSignals.slice(0, 4)
        : ['The anchor does not currently have a strong continuation case'],
      invalidations: [
        'If CYYZ 1h warming turns zero or negative, the continuation case weakens',
        'If dewpoint jumps and spread compresses, lake-modified air is likely gaining control',
        'If inland stations stop warming while the anchor nears peak, further bucket migration becomes less likely',
        'If the next METAR/SPECI keeps printing below the HRDPS-adjusted path, the 3-hour warming chain should be discounted',
      ],
    },
    chainGroups: [
      { groupKey: 'lakeshore', groupLabel: 'Lakeshore watchers', stationCount: lakeshoreState.station_count, stationIds: lakeshoreState.station_ids, tempMean: lakeshoreState.temp_mean, dewpointMean: lakeshoreState.dewpoint_mean, spreadMean: lakeshoreState.spread_mean, tempDeltaVsAnchor: lakeshoreState.temp_delta_mean_vs_anchor, dewpointDeltaVsAnchor: lakeshoreState.dewpoint_delta_mean_vs_anchor, tempTrend60mMean: lakeshoreState.temp_trend_60m_mean, cloudCodeMean: lakeshoreState.cloud_code_mean },
      { groupKey: 'lakefront_watch', groupLabel: 'Lakefront watch layer', stationCount: lakefrontWatchState.station_count, stationIds: lakefrontWatchState.station_ids, tempMean: lakefrontWatchState.temp_mean, dewpointMean: lakefrontWatchState.dewpoint_mean, spreadMean: lakefrontWatchState.spread_mean, tempDeltaVsAnchor: lakefrontWatchState.temp_delta_mean_vs_anchor, dewpointDeltaVsAnchor: lakefrontWatchState.dewpoint_delta_mean_vs_anchor, tempTrend60mMean: lakefrontWatchState.temp_trend_60m_mean, cloudCodeMean: lakefrontWatchState.cloud_code_mean },
      { groupKey: 'inland_composite', groupLabel: 'Inland composite', stationCount: inlandCompositeState.station_count, stationIds: inlandCompositeState.station_ids, tempMean: inlandCompositeState.temp_mean, dewpointMean: inlandCompositeState.dewpoint_mean, spreadMean: inlandCompositeState.spread_mean, tempDeltaVsAnchor: inlandCompositeState.temp_delta_mean_vs_anchor, dewpointDeltaVsAnchor: inlandCompositeState.dewpoint_delta_mean_vs_anchor, tempTrend60mMean: inlandCompositeState.temp_trend_60m_mean, cloudCodeMean: inlandCompositeState.cloud_code_mean },
      { groupKey: 'west_inland', groupLabel: 'West inland', stationCount: westInlandState.station_count, stationIds: westInlandState.station_ids, tempMean: westInlandState.temp_mean, dewpointMean: westInlandState.dewpoint_mean, spreadMean: westInlandState.spread_mean, tempDeltaVsAnchor: westInlandState.temp_delta_mean_vs_anchor, dewpointDeltaVsAnchor: westInlandState.dewpoint_delta_mean_vs_anchor, tempTrend60mMean: westInlandState.temp_trend_60m_mean, cloudCodeMean: westInlandState.cloud_code_mean },
      { groupKey: 'north_inland', groupLabel: 'North inland', stationCount: northInlandState.station_count, stationIds: northInlandState.station_ids, tempMean: northInlandState.temp_mean, dewpointMean: northInlandState.dewpoint_mean, spreadMean: northInlandState.spread_mean, tempDeltaVsAnchor: northInlandState.temp_delta_mean_vs_anchor, dewpointDeltaVsAnchor: northInlandState.dewpoint_delta_mean_vs_anchor, tempTrend60mMean: northInlandState.temp_trend_60m_mean, cloudCodeMean: northInlandState.cloud_code_mean },
      { groupKey: 'east_inland', groupLabel: 'East inland', stationCount: eastInlandState.station_count, stationIds: eastInlandState.station_ids, tempMean: eastInlandState.temp_mean, dewpointMean: eastInlandState.dewpoint_mean, spreadMean: eastInlandState.spread_mean, tempDeltaVsAnchor: eastInlandState.temp_delta_mean_vs_anchor, dewpointDeltaVsAnchor: eastInlandState.dewpoint_delta_mean_vs_anchor, tempTrend60mMean: eastInlandState.temp_trend_60m_mean, cloudCodeMean: eastInlandState.cloud_code_mean },
    ],
  }
}
