import type { BacktestGridPoint, WeatherBacktestStudy } from '../app/weather/backtest-studies'

// A compact, complete map of the same PnL grid used by the UI. Symbols expose
// broad regions without sending 2,210 verbose objects or inventing a strategy.
export function backtestOverview(study: WeatherBacktestStudy, localTime: string, currentPriceCents?: number) {
  const times = Array.from({ length: 85 }, (_, i) => {
    const minutes = 600 + i * 5
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  })
  const thresholds = Array.from({ length: 26 }, (_, i) => 85 - i)
  const indexed = new Map(study.grid.map((p) => [`${p.checkpoint_local}/${p.threshold_cents}`, p]))
  const values = study.grid.flatMap((p) => p.total_stake_proxy_pnl_usd === null ? [] : [p.total_stake_proxy_pnl_usd])
  const maxPositive = Math.max(0, ...values)
  const maxNegativeMagnitude = Math.max(0, ...values.map((p) => -p))
  function symbol(point: BacktestGridPoint | undefined) {
    const value = point?.total_stake_proxy_pnl_usd
    if (value == null) return '.'
    if (value === 0) return '0'
    const scale = value > 0 ? maxPositive : maxNegativeMagnitude
    const level = Math.min(3, Math.max(0, Math.ceil(Math.abs(value) / scale * 4) - 1))
    return (value > 0 ? 'ABCD' : 'abcd')[level]
  }
  function stats(points: Array<BacktestGridPoint | undefined>) {
    const valid = points.filter((p): p is BacktestGridPoint => p?.total_stake_proxy_pnl_usd != null)
    const best = valid.reduce<BacktestGridPoint | null>((a, b) => !a || b.total_stake_proxy_pnl_usd! > a.total_stake_proxy_pnl_usd! ? b : a, null)
    return {
      validCells: valid.length, missingCells: points.length - valid.length,
      positiveCells: valid.filter((p) => p.total_stake_proxy_pnl_usd! > 0).length,
      negativeCells: valid.filter((p) => p.total_stake_proxy_pnl_usd! < 0).length,
      zeroCells: valid.filter((p) => p.total_stake_proxy_pnl_usd === 0).length,
      signalsRange: valid.length ? [Math.min(...valid.map((p) => p.signals)), Math.max(...valid.map((p) => p.signals))] : null,
      bestCell: best ? { checkpointLocal: best.checkpoint_local, thresholdCents: best.threshold_cents,
        totalStakeProxyPnlUsd: best.total_stake_proxy_pnl_usd, signals: best.signals,
        meanStakeProxyPnlUsd: best.mean_stake_proxy_pnl_usd } : null,
    }
  }
  const [hour, minute] = localTime.split(':').map(Number)
  const localMinutes = hour * 60 + minute
  const column = localMinutes >= 600 && localMinutes <= 1020 ? Math.floor((localMinutes - 600) / 5) : null
  const priceInRange = currentPriceCents === undefined ? null : currentPriceCents >= 60 && currentPriceCents <= 85
  return {
    metric: 'total_stake_proxy_pnl_usd',
    map: {
      columnsLocal: times,
      rows: thresholds.map((thresholdCents) => ({ thresholdCents,
        cells: times.map((time) => symbol(indexed.get(`${time}/${thresholdCents}`))).join(''),
      })),
      legend: { '.': 'missing/null; never zero', '0': 'zero',
        ABCD: 'positive proxy PnL, increasing intensity in four equal bands relative to this city grid maximum',
        abcd: 'negative proxy PnL, increasing magnitude relative to this city grid worst loss' },
      maxPositive, maxNegativeMagnitude,
      interpretation: '每个字符对应一列5分钟 checkpoint，行从85¢到60¢。强度按本城市全图缩放，不能跨城市比较字符强弱。',
    },
    byThreshold: thresholds.map((thresholdCents) => ({ thresholdCents,
      ...stats(times.map((time) => indexed.get(`${time}/${thresholdCents}`))),
    })),
    byHalfHour: Array.from({ length: 15 }, (_, index) => {
      const columns = times.slice(index * 6, index * 6 + 6)
      return { fromLocal: columns[0], throughLocal: columns.at(-1),
        ...stats(columns.flatMap((time) => thresholds.map((threshold) => indexed.get(`${time}/${threshold}`)))),
      }
    }),
    currentPosition: {
      localTime, checkpointColumn: column === null ? null : times[column],
      actualPriceCents: currentPriceCents ?? null,
      priceSource: currentPriceCents === undefined ? 'not_provided' : 'caller_supplied; verify with dated market snapshot',
      priceWithinThresholdGrid: priceInRange,
      chartMarkerThresholdCents: currentPriceCents === undefined ? null : Math.round(Math.min(85, Math.max(60, currentPriceCents))),
      markerNote: '图上的限幅/取整位置仅用于显示，不替代实际价格。阈值是触发条件，并非固定成交价；不能把≥85¢规则收益说成93¢入场的收益。',
      columnCells: column === null ? [] : thresholds.map((threshold) => indexed.get(`${times[column]}/${threshold}`) ?? { checkpoint_local: times[column], threshold_cents: threshold, missing: true }),
    },
    interpretation: '全图正负分布只描述历史参数区域，格子高度相关，不能把正收益格子比例当作获胜概率。局部bestCell只是图形定位，原选定策略保持不变；不叠加网格收益。',
  }
}
