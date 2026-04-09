import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { buildMunichOracleBundle } from '@/services/munich-oracle-service'

const execFileAsync = promisify(execFile)

type FlatPair = {
  metric: string
  tsValue: string
  pyValue: string
  same: boolean
}

function stringifyValue(value: unknown) {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(4)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return String(value)
}

function numericClose(a: unknown, b: unknown, tolerance = 0.15) {
  if (typeof a !== 'number' || typeof b !== 'number') return false
  return Math.abs(a - b) <= tolerance
}

function sameish(a: unknown, b: unknown) {
  if (a === b) return true
  if (numericClose(a, b)) return true
  return false
}

async function loadPythonBaseline() {
  const repoRoot = path.resolve(process.cwd(), '..')
  const pythonCode = `
import json, os, sys
sys.path.insert(0, os.path.join(${JSON.stringify(repoRoot)}, "temp/weather"))
from munich_v2 import build_result, sanitize_for_json
from munich_signal_service import compute_weather_scores, estimate_peak_window_projection
oracle = sanitize_for_json(build_result())
scores = compute_weather_scores(oracle)
projection = estimate_peak_window_projection(oracle, scores)
print(json.dumps({
  "oracle": oracle,
  "scores": scores,
  "projection": projection,
}, ensure_ascii=False))
`.trim()

  const { stdout } = await execFileAsync('python3', ['-c', pythonCode], {
    cwd: repoRoot,
    maxBuffer: 8 * 1024 * 1024,
  })
  return JSON.parse(stdout)
}

async function main() {
  const [tsBundle, pyBaseline] = await Promise.all([
    buildMunichOracleBundle(),
    loadPythonBaseline(),
  ])

  const pairs: FlatPair[] = [
    {
      metric: 'analysis.window_status',
      tsValue: stringifyValue(tsBundle.oracle.analysisContext.window_status),
      pyValue: stringifyValue(pyBaseline.oracle.analysisContext.window_status),
      same: sameish(tsBundle.oracle.analysisContext.window_status, pyBaseline.oracle.analysisContext.window_status),
    },
    {
      metric: 'analysis.analysis_allowed',
      tsValue: stringifyValue(tsBundle.oracle.dataSufficiency.analysis_allowed),
      pyValue: stringifyValue(pyBaseline.oracle.dataSufficiency.analysis_allowed),
      same: sameish(tsBundle.oracle.dataSufficiency.analysis_allowed, pyBaseline.oracle.dataSufficiency.analysis_allowed),
    },
    {
      metric: 'station.temp_now',
      tsValue: stringifyValue(tsBundle.oracle.facts.stationState.temp_now),
      pyValue: stringifyValue(pyBaseline.oracle.facts.stationState.temp_now),
      same: sameish(tsBundle.oracle.facts.stationState.temp_now, pyBaseline.oracle.facts.stationState.temp_now),
    },
    {
      metric: 'station.spread_now',
      tsValue: stringifyValue(tsBundle.oracle.facts.stationState.spread_now),
      pyValue: stringifyValue(pyBaseline.oracle.facts.stationState.spread_now),
      same: sameish(tsBundle.oracle.facts.stationState.spread_now, pyBaseline.oracle.facts.stationState.spread_now),
    },
    {
      metric: 'station.warming_rate_1h',
      tsValue: stringifyValue(tsBundle.oracle.facts.stationState.warming_rate_1h),
      pyValue: stringifyValue(pyBaseline.oracle.facts.stationState.warming_rate_1h),
      same: sameish(tsBundle.oracle.facts.stationState.warming_rate_1h, pyBaseline.oracle.facts.stationState.warming_rate_1h),
    },
    {
      metric: 'station.current_max_so_far',
      tsValue: stringifyValue(tsBundle.oracle.facts.stationState.current_max_so_far),
      pyValue: stringifyValue(pyBaseline.oracle.facts.stationState.current_max_so_far),
      same: sameish(tsBundle.oracle.facts.stationState.current_max_so_far, pyBaseline.oracle.facts.stationState.current_max_so_far),
    },
    {
      metric: 'core.temp_delta_mean_vs_city',
      tsValue: stringifyValue(tsBundle.oracle.facts.neighborStates.coreNeighborState.temp_delta_mean_vs_city),
      pyValue: stringifyValue(pyBaseline.oracle.facts.neighborStates.coreNeighborState.temp_delta_mean_vs_city),
      same: sameish(
        tsBundle.oracle.facts.neighborStates.coreNeighborState.temp_delta_mean_vs_city,
        pyBaseline.oracle.facts.neighborStates.coreNeighborState.temp_delta_mean_vs_city,
      ),
    },
    {
      metric: 'core.temp_trend_60m_mean',
      tsValue: stringifyValue(tsBundle.oracle.facts.neighborStates.coreNeighborState.temp_trend_60m_mean),
      pyValue: stringifyValue(pyBaseline.oracle.facts.neighborStates.coreNeighborState.temp_trend_60m_mean),
      same: sameish(
        tsBundle.oracle.facts.neighborStates.coreNeighborState.temp_trend_60m_mean,
        pyBaseline.oracle.facts.neighborStates.coreNeighborState.temp_trend_60m_mean,
      ),
    },
    {
      metric: 'foehn.signal',
      tsValue: stringifyValue(tsBundle.oracle.facts.neighborStates.foehnSignalState.signal),
      pyValue: stringifyValue(pyBaseline.oracle.facts.neighborStates.foehnSignalState.signal),
      same: sameish(tsBundle.oracle.facts.neighborStates.foehnSignalState.signal, pyBaseline.oracle.facts.neighborStates.foehnSignalState.signal),
    },
    {
      metric: 'foehn.score',
      tsValue: stringifyValue(tsBundle.oracle.facts.neighborStates.foehnSignalState.score),
      pyValue: stringifyValue(pyBaseline.oracle.facts.neighborStates.foehnSignalState.score),
      same: sameish(tsBundle.oracle.facts.neighborStates.foehnSignalState.score, pyBaseline.oracle.facts.neighborStates.foehnSignalState.score),
    },
    {
      metric: 'model.time_to_model_peak',
      tsValue: stringifyValue(tsBundle.oracle.facts.modelState?.time_to_model_peak ?? null),
      pyValue: stringifyValue(pyBaseline.oracle.facts.modelState?.time_to_model_peak ?? null),
      same: sameish(
        tsBundle.oracle.facts.modelState?.time_to_model_peak ?? null,
        pyBaseline.oracle.facts.modelState?.time_to_model_peak ?? null,
      ),
    },
    {
      metric: 'model.remaining_model_warming',
      tsValue: stringifyValue(tsBundle.oracle.facts.modelState?.remaining_model_warming ?? null),
      pyValue: stringifyValue(pyBaseline.oracle.facts.modelState?.remaining_model_warming ?? null),
      same: sameish(
        tsBundle.oracle.facts.modelState?.remaining_model_warming ?? null,
        pyBaseline.oracle.facts.modelState?.remaining_model_warming ?? null,
      ),
    },
    {
      metric: 'scores.continuation',
      tsValue: stringifyValue(tsBundle.signalSummary.weather_scores.continuation_score),
      pyValue: stringifyValue(pyBaseline.scores.continuation_score),
      same: sameish(tsBundle.signalSummary.weather_scores.continuation_score, pyBaseline.scores.continuation_score),
    },
    {
      metric: 'scores.exhaustion',
      tsValue: stringifyValue(tsBundle.signalSummary.weather_scores.exhaustion_score),
      pyValue: stringifyValue(pyBaseline.scores.exhaustion_score),
      same: sameish(tsBundle.signalSummary.weather_scores.exhaustion_score, pyBaseline.scores.exhaustion_score),
    },
    {
      metric: 'scores.net_edge',
      tsValue: stringifyValue(tsBundle.signalSummary.weather_scores.net_edge_score),
      pyValue: stringifyValue(pyBaseline.scores.net_edge_score),
      same: sameish(tsBundle.signalSummary.weather_scores.net_edge_score, pyBaseline.scores.net_edge_score),
    },
    {
      metric: 'projection.low_bucket',
      tsValue: stringifyValue(tsBundle.signalSummary.peak_window_projection.projected_target_bucket_low),
      pyValue: stringifyValue(pyBaseline.projection.projected_target_bucket_low),
      same: sameish(
        tsBundle.signalSummary.peak_window_projection.projected_target_bucket_low,
        pyBaseline.projection.projected_target_bucket_low,
      ),
    },
    {
      metric: 'projection.high_bucket',
      tsValue: stringifyValue(tsBundle.signalSummary.peak_window_projection.projected_target_bucket_high),
      pyValue: stringifyValue(pyBaseline.projection.projected_target_bucket_high),
      same: sameish(
        tsBundle.signalSummary.peak_window_projection.projected_target_bucket_high,
        pyBaseline.projection.projected_target_bucket_high,
      ),
    },
    {
      metric: 'projection.low_gain',
      tsValue: stringifyValue(tsBundle.signalSummary.peak_window_projection.projected_additional_warming_low_c),
      pyValue: stringifyValue(pyBaseline.projection.projected_additional_warming_low_c),
      same: sameish(
        tsBundle.signalSummary.peak_window_projection.projected_additional_warming_low_c,
        pyBaseline.projection.projected_additional_warming_low_c,
      ),
    },
    {
      metric: 'projection.high_gain',
      tsValue: stringifyValue(tsBundle.signalSummary.peak_window_projection.projected_additional_warming_high_c),
      pyValue: stringifyValue(pyBaseline.projection.projected_additional_warming_high_c),
      same: sameish(
        tsBundle.signalSummary.peak_window_projection.projected_additional_warming_high_c,
        pyBaseline.projection.projected_additional_warming_high_c,
      ),
    },
  ]

  const matched = pairs.filter((pair) => pair.same).length
  console.log(`Munich migration comparison: ${matched}/${pairs.length} matched`)
  console.table(
    pairs.map((pair) => ({
      metric: pair.metric,
      ts: pair.tsValue,
      py: pair.pyValue,
      same: pair.same ? 'yes' : 'no',
    })),
  )
}

main().catch((error) => {
  console.error('compare-munich-migration failed', error)
  process.exit(1)
})
