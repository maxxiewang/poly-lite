export type BacktestGridPoint = {
  checkpoint_local: string
  threshold_cents: number
  checkpoint_days: number
  signals: number
  wins: number
  hit_rate: number | null
  mean_display_price_cents: number | null
  mean_proxy_pnl_cents: number | null
  total_stake_proxy_pnl_usd: number | null
  mean_stake_proxy_pnl_usd: number | null
  checkpoint_entries: number
  later_entries: number
  losses?: number
  failure_rate?: number | null
  failure_rate_upper_95?: number | null
  excluded_days?: number
  statuses?: Record<string, number>
}

export type WeatherBacktestHighlight = Pick<
  BacktestGridPoint,
  'checkpoint_local' | 'threshold_cents' | 'hit_rate' | 'total_stake_proxy_pnl_usd'
>

export type WeatherBacktestStudy = {
  study: string
  rule: string
  price_basis: string
  analysis_population: { method: string; market_dates: number }
  stake_basis: string
  grid: BacktestGridPoint[]
  selected_by_full_sample_stake_proxy_pnl: BacktestGridPoint
  selection_note: string
  market_date_range: { start: string; end: string }
  fidelity_minutes: number
  max_staleness_minutes: number
}

// A city appears here only after a complete, locally archived, settled-market
// replay has produced its descriptive full-sample JSON report.
export const WEATHER_BACKTEST_FILES: Record<number, string> = {
  1: 'polymarket_wellington_5m_threshold_60_85_closed_time_full_archive.summary.json',
  2: 'polymarket_seoul_5m_threshold_60_85_closed_time_full_archive.summary.json',
  4: 'polymarket_beijing_5m_threshold_60_85_closed_time_full_archive.summary.json',
  5: 'polymarket_chengdu_5m_threshold_60_85_closed_time_full_archive.summary.json',
  6: 'polymarket_chongqing_5m_threshold_60_85_closed_time_full_archive.summary.json',
  7: 'polymarket_shanghai_5m_threshold_60_85_closed_time_full_archive.summary.json',
  8: 'polymarket_shenzhen_5m_threshold_60_85_closed_time_full_archive.summary.json',
  9: 'polymarket_taipei_5m_threshold_60_85_closed_time_full_archive.summary.json',
  10: 'polymarket_wuhan_5m_threshold_60_85_closed_time_full_archive.summary.json',
  11: 'polymarket_hong_kong_5m_threshold_60_85_closed_time_full_archive.summary.json',
  12: 'polymarket_singapore_5m_threshold_60_85_closed_time_full_archive.summary.json',
  13: 'polymarket_lucknow_5m_threshold_60_85_closed_time_full_archive.summary.json',
  14: 'polymarket_moscow_5m_threshold_60_85_closed_time_full_archive.summary.json',
  15: 'polymarket_ankara_5m_threshold_60_85_closed_time_full_archive.summary.json',
  16: 'polymarket_istanbul_5m_threshold_60_85_closed_time_full_archive.summary.json',
  17: 'polymarket_tel_aviv_5m_threshold_60_85_closed_time_full_archive.summary.json',
  18: 'polymarket_warsaw_5m_threshold_60_85_closed_time_full_archive.summary.json',
  20: 'polymarket_milan_5m_threshold_60_85_closed_time_full_archive.summary.json',
  21: 'polymarket_munich_5m_threshold_60_85_closed_time_full_archive.summary.json',
  22: 'polymarket_madrid_5m_threshold_60_85_closed_time_full_archive.summary.json',
  23: 'polymarket_london_5m_threshold_60_85_closed_time_full_archive.summary.json',
  3: 'polymarket_tokyo_5m_threshold_60_85_closed_time_full_archive.summary.json',
  39: 'polymarket_busan_5m_threshold_60_85_closed_time_full_archive.summary.json',
  40: 'polymarket_kuala_lumpur_5m_threshold_60_85_closed_time_full_archive.summary.json',
  24: 'polymarket_buenos_aires_5m_threshold_60_85_closed_time_full_archive.summary.json',
  25: 'polymarket_sao_paulo_5m_threshold_60_85_closed_time_full_archive.summary.json',
  26: 'polymarket_toronto_5m_threshold_60_85_closed_time_full_archive.summary.json',
  28: 'polymarket_miami_5m_threshold_60_85_closed_time_full_archive.summary.json',
  29: 'polymarket_atlanta_5m_threshold_60_85_closed_time_full_archive.summary.json',
  30: 'polymarket_chicago_5m_threshold_60_85_closed_time_full_archive.summary.json',
  31: 'polymarket_austin_5m_threshold_60_85_closed_time_full_archive.summary.json',
  32: 'polymarket_dallas_5m_threshold_60_85_closed_time_full_archive.summary.json',
  33: 'polymarket_houston_5m_threshold_60_85_closed_time_full_archive.summary.json',
  34: 'polymarket_mexico_city_5m_threshold_60_85_closed_time_full_archive.summary.json',
  35: 'polymarket_denver_5m_threshold_60_85_closed_time_full_archive.summary.json',
  36: 'polymarket_los_angeles_5m_threshold_60_85_closed_time_full_archive.summary.json',
  37: 'polymarket_san_francisco_5m_threshold_60_85_closed_time_full_archive.summary.json',
  38: 'polymarket_seattle_5m_threshold_60_85_closed_time_full_archive.summary.json',
  42: 'polymarket_jeddah_5m_threshold_60_85_closed_time_full_archive.summary.json',
  43: 'polymarket_helsinki_5m_threshold_60_85_closed_time_full_archive.summary.json',
  44: 'polymarket_cape_town_5m_threshold_60_85_closed_time_full_archive.summary.json',
  45: 'polymarket_amsterdam_5m_threshold_60_85_closed_time_full_archive.summary.json',
  47: 'polymarket_panama_city_5m_threshold_60_85_closed_time_full_archive.summary.json',
  48: 'polymarket_guangzhou_5m_threshold_60_85_closed_time_full_archive.summary.json',
  49: 'polymarket_qingdao_5m_threshold_60_85_closed_time_full_archive.summary.json',
  50: 'polymarket_manila_5m_threshold_60_85_closed_time_full_archive.summary.json',
  51: 'polymarket_karachi_5m_threshold_60_85_closed_time_full_archive.summary.json',
}

export function hasWeatherBacktest(cityId: number) {
  return Object.prototype.hasOwnProperty.call(WEATHER_BACKTEST_FILES, cityId)
}

// Separate from the standard 60--85c study: user-requested 80--95c grid,
// replayed offline against the frozen 2026-10-20 archive.
export const WEATHER_HIGH_PRICE_BACKTEST_FILES: Record<number, string> = Object.fromEntries(
  [3, 4, 8, 9, 16, 17, 22, 24, 25, 26, 29, 30, 33, 36, 37, 47, 49, 50, 51]
    .map((id) => [id, `high_price_80_95/${id}/closed_time_full_archive.summary.json`]),
)

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function optionalFiniteNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value)
}

function isGridPoint(value: unknown): value is BacktestGridPoint {
  if (!value || typeof value !== 'object') return false
  const point = value as Record<string, unknown>
  return typeof point.checkpoint_local === 'string'
    && isFiniteNumber(point.threshold_cents)
    && isFiniteNumber(point.checkpoint_days)
    && isFiniteNumber(point.signals)
    && isFiniteNumber(point.wins)
    && optionalFiniteNumber(point.hit_rate)
    && optionalFiniteNumber(point.mean_display_price_cents)
    && optionalFiniteNumber(point.mean_proxy_pnl_cents)
    && optionalFiniteNumber(point.total_stake_proxy_pnl_usd)
    && optionalFiniteNumber(point.mean_stake_proxy_pnl_usd)
    && isFiniteNumber(point.checkpoint_entries)
    && isFiniteNumber(point.later_entries)
}

export function parseWeatherBacktestStudy(value: unknown): WeatherBacktestStudy | null {
  if (!value || typeof value !== 'object') return null
  const study = value as Record<string, unknown>
  const population = study.analysis_population as Record<string, unknown> | undefined
  const dateRange = study.market_date_range as Record<string, unknown> | undefined
  if (
    typeof study.study !== 'string'
    || typeof study.rule !== 'string'
    || typeof study.price_basis !== 'string'
    || typeof study.stake_basis !== 'string'
    || typeof study.selection_note !== 'string'
    || !population
    || typeof population.method !== 'string'
    || !isFiniteNumber(population.market_dates)
    || !dateRange
    || typeof dateRange.start !== 'string'
    || typeof dateRange.end !== 'string'
    || !isFiniteNumber(study.fidelity_minutes)
    || !isFiniteNumber(study.max_staleness_minutes)
    || !Array.isArray(study.grid)
    || !study.grid.every(isGridPoint)
    || !isGridPoint(study.selected_by_full_sample_stake_proxy_pnl)
  ) return null
  return study as WeatherBacktestStudy
}
