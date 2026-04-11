import { buildTorontoWeatherBundle } from '@/services/toronto-oracle-service'

function fmt(value: unknown, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return value.toFixed(digits)
}

async function main() {
  const bundle = await buildTorontoWeatherBundle()
  const { oracle, signalSummary } = bundle
  const shortHorizon = signalSummary.short_horizon_projection
  console.log('Toronto weather signal report')
  console.log(`Anchor: ${oracle.stationId} (${oracle.cityName})`)
  console.log(`Latest obs: ${oracle.latestTime}`)
  console.log(`Window: ${oracle.analysisContext.window_status}`)
  console.log(`Chain bias: ${oracle.citySpecificAnalysis.chainBias}`)
  console.log(`Projection: +${fmt(signalSummary.peak_window_projection.projected_additional_warming_low_c)}C to +${fmt(signalSummary.peak_window_projection.projected_additional_warming_high_c)}C => bucket ${signalSummary.peak_window_projection.projected_target_bucket_low} to ${signalSummary.peak_window_projection.projected_target_bucket_high}`)
  if (shortHorizon) {
    console.log(`Short horizon model: ${shortHorizon.source_model}`)
    console.log(`Bias: obs=${fmt(shortHorizon.current_obs_temp_c)}C model=${fmt(shortHorizon.current_model_temp_c)}C bias=${fmt(shortHorizon.current_bias_c)}C`)
    console.log(`Path: +1h=${fmt(shortHorizon.predicted_temp_plus1h_c)}C +2h=${fmt(shortHorizon.predicted_temp_plus2h_c)}C +3h=${fmt(shortHorizon.predicted_temp_plus3h_c)}C`)
  }
  console.log(`Lake-breeze signal: ${oracle.facts.neighborStates.lakeBreezeSignalState.signal} (score=${oracle.facts.neighborStates.lakeBreezeSignalState.score})`)
  console.log('Lake-breeze supports:')
  for (const item of oracle.facts.neighborStates.lakeBreezeSignalState.supportiveSignals) console.log(`- ${item}`)
  console.log('Lake-breeze risks:')
  for (const item of oracle.facts.neighborStates.lakeBreezeSignalState.disruptiveSignals) console.log(`- ${item}`)
  console.log('City supports:')
  for (const item of oracle.citySpecificAnalysis.supportiveSignals) console.log(`- ${item}`)
  console.log('City risks:')
  for (const item of oracle.citySpecificAnalysis.disruptiveSignals) console.log(`- ${item}`)
}

main().catch((error) => {
  console.error('debug-toronto-weather failed', error)
  process.exit(1)
})
