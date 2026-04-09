import { buildTorontoWeatherBundle } from '@/services/toronto-weather-service'

function fmt(value: unknown, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return value.toFixed(digits)
}

async function main() {
  const bundle = await buildTorontoWeatherBundle()
  const { oracle, signalSummary, chainGroups } = bundle
  console.log('Toronto weather signal report')
  console.log(`Anchor: ${oracle.stationId} (${oracle.cityName})`)
  console.log(`Latest obs: ${oracle.latestTime}`)
  console.log(`Window: ${oracle.analysisContext.window_status}`)
  console.log(`Chain bias: ${oracle.citySpecificAnalysis.chainBias}`)
  console.log(`Scores: continuation=${fmt(signalSummary.weather_scores.continuation_score, 3)} exhaustion=${fmt(signalSummary.weather_scores.exhaustion_score, 3)} net=${fmt(signalSummary.weather_scores.net_edge_score, 3)}`)
  console.log(`Projection: +${fmt(signalSummary.peak_window_projection.projected_additional_warming_low_c)}C to +${fmt(signalSummary.peak_window_projection.projected_additional_warming_high_c)}C => bucket ${signalSummary.peak_window_projection.projected_target_bucket_low} to ${signalSummary.peak_window_projection.projected_target_bucket_high}`)
  console.log(`Lake-breeze signal: ${oracle.facts.neighborStates.lakeBreezeSignalState.signal} (score=${oracle.facts.neighborStates.lakeBreezeSignalState.score})`)
  console.log('Lake-breeze supports:')
  for (const item of oracle.facts.neighborStates.lakeBreezeSignalState.supportiveSignals) console.log(`- ${item}`)
  console.log('Lake-breeze risks:')
  for (const item of oracle.facts.neighborStates.lakeBreezeSignalState.disruptiveSignals) console.log(`- ${item}`)
  console.log('Thesis:')
  for (const item of signalSummary.thesis) console.log(`- ${item}`)
  console.log('Invalidations:')
  for (const item of signalSummary.invalidations) console.log(`- ${item}`)
  console.log('Chain groups:')
  for (const group of chainGroups) console.log(`- ${group.groupKey}: stations=${group.stationCount} tempMean=${fmt(group.tempMean)} deltaVsAnchor=${fmt(group.tempDeltaVsAnchor)} trend60m=${fmt(group.tempTrend60mMean)}`)
  console.log('Observation sources:')
  console.log(`- ECCC: ${oracle.diagnostics.observationSources.activeEcccStations.map((station) => station.stationId).join(', ')}`)
  console.log(`- METAR: ${oracle.diagnostics.observationSources.activeMetarStations.map((station) => station.stationId).join(', ')}`)
}

main().catch((error) => {
  console.error('debug-toronto-weather failed', error)
  process.exit(1)
})
