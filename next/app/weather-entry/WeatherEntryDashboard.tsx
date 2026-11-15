'use client'

import { useEffect, useRef, useState } from 'react'
import { HoverDetails } from './HoverDetails'
import { EntryConditions } from './EntryConditions'
import { ChevronDown } from 'lucide-react'
import { cities } from '@/weather-entry/strategy'
import { marketWatchLight } from '@/weather-entry/display-candidate'
import type { HistoryFloorEvidence } from '@/weather-entry/price-history'
import type { DashboardData, WatchedCityDay, WorkerStatus } from '@/weather-entry/status-types'

const labels: Record<string, string> = {
  near_terminal: '盘口已接近终值', city_day_ended: '本日结束', terminal_check_failed: '终值盘口复查失败', invalid_config: '启动配置缺失', startup_failed: '启动失败',
  worker_started: '任务启动', worker_stopping: '任务停止', heartbeat: '心跳',
  discovery_complete: '市场扫描完成', discovery_failed: '市场扫描失败', market_discovered: '发现市场',
  market_stream_connected: '盘口已连接', market_stream_gap: '盘口断流', market_stream_error: '盘口连接失败',
  stream_timestamp_rejected: '盘口时间戳异常',
  subscriptions_changed: '订阅变更', opening_watch_armed: '已确认开盘前覆盖',
  pre_submit_read_retry: '盘口复查重试', quote_recovery: '缺价恢复',
  recovery_evaluated: '恢复入场复查', historical_cross: '历史确认跨越', confirmed_not_sent: '原信号确认未发单', recovery_ask_below_threshold: '当前卖一已回到门槛以下',
  cross_detected: '收到卖一跨越', first_touch: '入场条件检查', pre_submit: '下单前检查', execution_skipped: '跳过执行',
  order_claim: '城市日防重', order_queued: '进入下单队列', order_acknowledged: '交易所回执',
  order_not_sent: '订单未发出', order_result_unknown: '提交结果待确认', order_reconciled: '成交对账',
  reconcile_failed: '对账失败', reconcile_manual_review: '需要人工核对', city_day_summary: '城市日归档',
  stale: '实时更新过期', future: '实时更新时间超前', malformed: '实时更新时间无效', out_of_order: '实时更新乱序',
  no_quote: '尚无报价或覆盖已重置', no_ask: '当前没有卖一', stale_quote: '卖一已过期',
  above_threshold: '已达门槛，持续复查入场条件', warming: '积累60分钟窗口', history_pending: '正在查询历史价',
  waiting_history_floor: '已跨门槛，等待前60分钟全部达到65¢', rolling_window: '跨越后滚动窗口达标',
  price_history_incomplete: '历史价覆盖不足', price_history_failed: '历史价查询失败',
  below_floor: '窗口内历史价低于65¢', awaiting_cross: '历史达标，等待价格达标',
  signal_expired: '信号已过期', submit_window_expired: '盘口复查后发单超时', market_stream_changed: '下单前盘口或连续性变化',
  pre_submit_retry: '发单前失败后补查', execution_timeout: '等待执行超时',
  warm_queue_timeout: '预热排队超时', warm_execution_timeout: '预热执行超时',
  stream_ask_missing: '下单前实时卖一缺失', stream_ask_above_cap: '下单前实时卖一涨过限价', stream_ask_below_threshold: '下单前实时卖一跌破门槛',
  gamma_read: '市场状态查询', execution_warm: '下单进程预热', final_book_read: '订单簿查询',
  price_history: '历史价格查询', durable_claim: '城市日防重记录', submit: '发单',
  book_stale_after_warm: '执行预热后报价过期', request_failed: '请求失败',
  invalid_price_tick: '价格不符合市场精度', market_constraints_missing: '缺少最小份额或价格精度',
  manual_trading_block: '该档位已由手动交易接管', execution_not_warmed: '下单进程预热未完成',
  qualified: '历史与卖一条件通过', opening_unverified: '开盘覆盖未确认', history_incomplete: '目标档历史价不足，继续盯盘',
  history_below_floor: '历史最低价低于65¢', trigger_panel_incomplete: '触发时盘口不完整',
  ambiguous_first_touch: '多个温度档同时触达', first_touch_at_100: '首次观测已到100¢',
  budget_below_minimum_size: '单笔上限不足以买到市场最小份额', pilot_budget_exhausted: '旧版累计预算已用完',
  duplicate_city_day: '该城市日已有执行记录', ask_above_cap: '卖一达到或超过上限',
  bid_missing: '买一缺失', bid_at_or_below_60: '买一未超过60¢',
  crossed_book: '买一高于卖一', spread_above_cap: '买卖价差超过上限',
  book_timestamp_stale: '盘口快照已过期', invalid_book_timestamp: '盘口时间戳无效或超前',
  market_not_accepting: '市场当前不接受下单',
  network_timeout: '网络请求超时', ready: '下单检查通过', summarized: '已归档',
  claimed: '已认领', acknowledged: '已收到回执', unknown: '结果待确认', closed: '已结束',
  full: '全成交', partial: '部分成交', zero: '零成交', pending: '待核对',
  starting: '正在启动', running: '运行中', stopped: '已停止', blocked: '配置阻塞',
}
const eventTypes = ['city_day_ended', 'terminal_check_failed', 'invalid_config', 'startup_failed', 'recovery_evaluated', 'cross_detected', 'first_touch', 'pre_submit', 'execution_skipped', 'order_claim', 'order_queued', 'order_acknowledged',
  'order_not_sent', 'order_result_unknown', 'order_reconciled', 'reconcile_failed', 'reconcile_manual_review',
  'market_stream_gap', 'stream_timestamp_rejected', 'discovery_failed', 'city_day_summary', 'heartbeat']
const translate = (value: unknown) => typeof value === 'string' ? labels[value] ?? value : '—'
const cents = (value: unknown) => typeof value === 'number' ? Number((value * 100).toFixed(2)) + '¢' : '—'
const usd = (value: unknown) => typeof value === 'number' ? '$' + value.toFixed(2) : '—'
const time = (value: number | string | null | undefined) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'
const cityName = (key: string | null) => key ? cities.find(city => city.id === Number(key.split(':')[0]))?.nameCn ?? key : '全局'
const panel = 'border border-border bg-surface p-3 sm:p-4'
const table = 'w-full whitespace-nowrap text-left text-[13px] tabular-nums [&_thead]:bg-surface-muted [&_th]:px-3 [&_th]:py-2 [&_th]:font-mono [&_th]:text-xs [&_th]:font-medium [&_th]:tracking-wide [&_th]:text-subtle-foreground [&_td]:px-3 [&_td]:py-3 [&_td]:align-top [&_tr]:border-b [&_tr]:border-border-muted [&_tbody_tr:last-child]:border-0 [&_tbody_tr:hover]:bg-surface-muted/50'
const control = '[color-scheme:light] dark:[color-scheme:dark] min-h-9 rounded-sm border border-border bg-surface px-2.5 py-1.5 text-[13px] text-foreground transition-colors hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 disabled:opacity-40'
const marketLink = 'inline-flex items-center text-[13px] font-medium text-teal-700 underline decoration-teal-700/30 underline-offset-4 hover:decoration-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:text-teal-400'

type MarketRow = { item: typeof cities[number]; market: WatchedCityDay | null; localDay: string }
type WatchLight = ReturnType<typeof marketWatchLight>
const lightColors: Record<WatchLight['color'], string> = {
  green: 'text-emerald-700 dark:text-emerald-400',
  yellow: 'text-amber-700 dark:text-amber-400',
  red: 'text-rose-700 dark:text-rose-400',
  gray: 'text-muted-foreground',
}

function Details({ value, title = '展开' }: { value: unknown; title?: string }) {
  return <details><summary className="cursor-pointer">{title}</summary>
    <pre className="max-w-[32rem] whitespace-pre-wrap break-all text-xs">{JSON.stringify(value, null, 2)}</pre>
  </details>
}

function DecisionEvidence({ fields }: { fields: Record<string, unknown> }) {
  if (fields.reason === 'ask_above_cap') {
    if (typeof fields.comparisonMaxPrice !== 'number') return null
    return <p className="my-2 rounded bg-background p-2 text-xs">
      复查卖一 <strong>{cents(fields.bestAsk)}</strong>，达到或超过本次上限 <strong>{cents(fields.comparisonMaxPrice)}</strong>
      {'，超出 ' + cents(fields.askOverCap) + '。'}
      <span>本次记录的全局上限为 {cents(fields.globalMaxPrice)}；价格恢复后会重新检查全部条件。</span>
    </p>
  }
  if (fields.retryablePreSubmit === true) {
    return <p className="my-2 rounded bg-background p-2 text-xs">本次未发单；当前版本会继续等待，条件恢复后重新检查。</p>
  }
  if (fields.reason !== 'history_below_floor') return null
  const evidence = fields.historyFloorEvidence as HistoryFloorEvidence | undefined
  const lastBelow = evidence?.below?.at(-1)
  if (!lastBelow || !evidence) return null
  return <div className="my-2 space-y-1 rounded bg-background p-2 text-xs">
    <p>检查窗口 {time(Number(fields.historyWindowStartAt))} 至 {time(Number(fields.historyAt))}
      {'（跨越报价时间，不含截止时刻）'}。低于 {cents(fields.historyFloor)} 共 <strong>{evidence.below.length}</strong> 个采样分钟。</p>
    <p>最后一个低价样本在 <strong>{time(lastBelow.sampleAt)} · {cents(lastBelow.price)}</strong>，原始报价时间 {time(lastBelow.sourceAt)}。</p>
    <p>{evidence.recovered
      ? <>此后第一个达标样本在 {time(evidence.recovered.sampleAt)} · {cents(evidence.recovered.price)}，原始报价时间 {time(evidence.recovered.sourceAt)}。</>
      : '最后一个低价样本之后，窗口内还没有达标样本。'}</p>
    <details>
      <summary className="cursor-pointer">查看全部低价样本</summary>
      <p className="my-1 text-muted-foreground">每个采样分钟取当时或更早的最近历史价。原始报价最多沿用 5 分钟，可能对应多个采样分钟。时间按浏览器时区显示。</p>
      <div className="overflow-x-auto">
        <table className={table}>
          <thead><tr><th>采样时间</th><th>原始报价时间</th><th>历史价</th></tr></thead>
          <tbody>{evidence.below.map(sample => <tr key={sample.sampleAt}>
            <td>{time(sample.sampleAt)}</td><td>{time(sample.sourceAt)}</td><td>{cents(sample.price)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </div>
}

function CandidateSummary({ market, compact = false }: { market: WatchedCityDay | null; compact?: boolean }) {
  if (market?.consumed) return <>本日判断已结束</>
  if (!market?.accepting) return <>—</>
  const candidate = market.closest
  const price = candidate?.ask ?? candidate?.lastSeenAsk
  if (!candidate || price == null) return <span className="text-muted-foreground">暂无接近门槛的有效或近期报价</span>
  const historical = candidate.ask === null
  const distance = price < market.threshold ? '差 ' + cents(market.threshold - price) : '已达门槛'
  const repeatsLeadingQuote = compact && !historical && candidate.label === market.leadingBucket && price === market.leadingAsk
  return <>
    {!repeatsLeadingQuote && <div>{candidate.label} · {historical ? '最近见 ' : ''}{cents(price)} · {distance}</div>}
    <div className="text-xs text-muted-foreground">
      {repeatsLeadingQuote && (price < market.threshold ? '距门槛 ' + cents(market.threshold - price) : distance) + ' · '}
      {candidate.reason === 'waiting_history_floor'
        ? translate(candidate.reason) + (historical ? ' · ' + time(candidate.lastSeenAt) : '')
        : historical ? '待实时报价 · ' + time(candidate.lastSeenAt) : translate(candidate.reason)}
      {' · 历史 ' + candidate.samples + '/60 · 最低 ' + cents(candidate.minimum)}
    </div>
  </>
}

function LatestDecision({ market, light }: { market: WatchedCityDay | null; light: WatchLight }) {
  const decision = market?.decision
  if (market?.endEvidence || light.label === '本日结束') {
    const ended = market?.endEvidence
    return <div className="flex items-baseline gap-2 whitespace-nowrap text-xs leading-5">
      <span className="inline-flex items-center gap-1.5 font-medium text-rose-700 dark:text-rose-400"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />本日结束</span>
      <HoverDetails label="详情">
        {ended ? <div className="space-y-1">
          <p className="font-medium">盘口已接近终值</p>
          <p className="font-mono tabular-nums">{ended.label} · 买一 {cents(ended.bid)} · {ended.ask === null ? '无卖盘' : '卖一 ' + cents(ended.ask)}</p>
          <p className="text-muted-foreground">其余 {ended.otherBuckets} 档卖一均 ≤0.1¢ · 连续两次确认</p>
          <p className="text-muted-foreground">确认时间：{time(ended.confirmedAt)} · 策略结束，非交易所结算</p>
        </div> : <div className="space-y-1">
          <p className="font-medium">{translate(decision?.reason ?? market?.outcome ?? 'summarized')}</p>
          {decision && <><p>{decision.bucket ?? '—'} · {translate(decision.event)}</p><p className="text-muted-foreground">判断时间：{time(decision.at)}</p></>}
        </div>}
      </HoverDetails>
    </div>
  }
  return <>
    <div className="flex flex-wrap items-baseline gap-x-2">
      {(!market?.closest || market.consumed || !market.accepting) && <span className={'inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ' + lightColors[light.color]}>
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" /><span className="sr-only">当前状态 </span>{light.label}
      </span>}
      {decision && <span className="min-w-0 break-words"><span className="text-muted-foreground">上次执行检查：</span>{translate(decision.event)} · {translate(decision.reason)}</span>}
      {!decision && market?.outcome && translate(market.outcome) !== light.label && <span>{translate(market.outcome)}</span>}
    </div>
    {decision && <div className="text-xs text-muted-foreground">{decision.bucket ?? '—'} · 判断时间：{time(decision.at)}</div>}

  </>
}

function MarketLink({ row, className }: { row: MarketRow; className: string }) {
  if (!row.market?.slug) return null
  return <a href={'https://polymarket.com/event/' + encodeURIComponent(row.market.slug)}
    target="_blank" rel="noopener noreferrer"
    aria-label={row.item.nameCn + ' ' + row.localDay + ' 在 Polymarket 查看市场'}
    className={marketLink + ' ' + className}>Polymarket ↗</a>
}

function MarketCard({ row, light, onDiagnose, status, unavailable }: { row: MarketRow; light: WatchLight; onDiagnose: () => void; status: WorkerStatus | null; unavailable: boolean }) {
  const { item, market, localDay } = row
  return <li className="min-w-0 border border-border bg-surface px-3 pb-3">
    <div className="flex min-h-12 items-center justify-between gap-2">
      <h3 className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-base font-semibold tracking-[-0.01em]">
        {item.nameCn} <time dateTime={localDay} className="font-mono text-[13px] font-normal tabular-nums text-muted-foreground">{localDay}</time>
      </h3>
      <div className="flex shrink-0 items-center gap-2">
        <MarketLink row={row} className="min-h-11" />
        <button type="button" aria-haspopup="dialog" aria-label={item.nameCn + ' ' + localDay + ' 查看诊断'}
          className={'inline-flex min-h-11 min-w-11 items-center justify-center text-xs text-muted-foreground underline decoration-border underline-offset-4 hover:text-teal-700 focus-visible:outline focus-visible:outline-2 dark:hover:text-teal-400'} onClick={onDiagnose}>诊断</button>
      </div>
    </div>
    <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)_minmax(0,1fr)] -mx-3 gap-x-2 border-y border-border-muted bg-surface-muted px-3 py-2 font-mono text-[13px] tabular-nums">
      <div><dt className="text-xs text-muted-foreground">入场门槛</dt><dd className="font-semibold text-foreground">{cents(item.threshold)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">最高卖一</dt><dd className="font-semibold">
        {(market?.endEvidence?.label ?? market?.leadingBucket) && <span className="font-normal">{market?.endEvidence?.label ?? market?.leadingBucket} · </span>}{market?.endEvidence ? market.endEvidence.ask === null ? '无卖盘' : cents(market.endEvidence.ask) : cents(market?.leadingAsk)}
      </dd></div>
      <div className="text-right"><dt className="text-xs text-muted-foreground">有效盘口</dt><dd className="font-semibold">{market ? market.quotedCount + '/' + market.bucketCount : '—'}</dd></div>
    </dl>
    {market?.accepting && !market.consumed && <div className="mt-2 min-w-0 border-b border-border-muted pb-2 text-[13px] text-muted-foreground"><CandidateSummary market={market} compact /></div>}
    <div className="mt-2 min-w-0 text-[13px] leading-5">
      <span className="sr-only">最新判定 / 执行</span>
      <EntryConditions market={market} status={status ?? null} unavailable={unavailable} />
      <LatestDecision market={market} light={light} />
    </div>
  </li>
}

function CityDiagnostics({ cityId, day, title, summary, onClose }: {
  cityId: number; day: string; title: string; summary: WatchedCityDay | null; onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const previousOverflow = document.body.style.overflow
    dialog.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      dialog.close()
      document.body.style.overflow = previousOverflow
    }
  }, [])
  const [data, setData] = useState<DashboardData | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let disposed = false
    let request: AbortController | null = null
    async function refresh() {
      if (request || document.hidden) return
      const controller = new AbortController()
      request = controller
      const deadline = setTimeout(() => controller.abort(), 6_000)
      try {
        const query = new URLSearchParams({ city: String(cityId), day, detail: '1' })
        const response = await fetch('/api/weather-entry/status?' + query, { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) throw new Error('detail unavailable')
        const result = await response.json() as DashboardData
        if (!disposed) { setData(result); setError(false) }
      } catch { if (!disposed) setError(true) }
      finally { clearTimeout(deadline); request = null }
    }
    void refresh()
    const timer = setInterval(refresh, 15_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      disposed = true
      request?.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [cityId, day])

  const market = data?.status?.markets[0]
  const historicalSource = data?.status?.historySource === 'prices-history'
  const order = data?.orders[0]
  const decisionLog = data?.events.filter(row => eventTypes.includes(row.event) || ['pre_submit_read_retry', 'price_history_failed'].includes(row.event)) ?? []
  const latest = decisionLog.find(row => !['city_day_summary', 'stream_timestamp_rejected'].includes(row.event))
  const facts = [
    ['失败阶段', 'stage'],
    ['有效分钟', 'historySamples'], ['窗口最低价', 'historyMinimum'], ['跨越前卖一', 'previousAsk'], ['触发卖一', 'triggerAsk'],
    ['复查买一', 'bestBid'], ['复查卖一', 'bestAsk'], ['价差（¢）', 'spreadCents'], ['价差上限（¢）', 'maxSpreadCents'],
    ['最高买价', 'maxPrice'], ['单笔含费上限（USD）', 'maxSpendUsd'], ['最小份额名义金额（USD）', 'minimumNotionalAtCapUsd'], ['卖一份额', 'bestAskShares'], ['最小份额', 'minOrderSize'],
    ['最终快照年龄（ms）', 'bookAgeMs'], ['首次快照年龄（ms）', 'initialBookAgeMs'], ['过期后重取', 'bookRefreshes'],
    ['读取重试', 'readRetries'], ['重试等待（ms）', 'delayMs'], ['行情年龄（ms）', 'sourceAgeMs'], ['历史读取（ms）', 'historyReadMs'],
    ['盘口复查（ms）', 'marketReadMs'], ['执行预热（ms）', 'executionWarmMs'], ['队列等待（ms）', 'queueWaitMs'], ['信号年龄（ms）', 'signalAgeMs'], ['HTTP 状态', 'httpStatus'],
    ['成交份额', 'filledShares'], ['成交均价', 'averageFillPrice'], ['平台状态', 'platformStatus'], ['订单 ID', 'orderId'],
  ]
  const priceFields = new Set(['historyMinimum', 'previousAsk', 'triggerAsk', 'bestBid', 'bestAsk', 'maxPrice', 'averageFillPrice'])

  return <dialog ref={dialogRef} aria-labelledby="weather-entry-diagnostics-title"
    onCancel={event => { event.preventDefault(); onClose() }}
    className="fixed inset-0 m-auto max-h-[90dvh] w-11/12 max-w-6xl overflow-y-auto overscroll-contain rounded-lg border border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/50">
    <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-4 py-3">
      <div><h3 id="weather-entry-diagnostics-title" className="font-semibold">{title} · {day} · 逐档诊断</h3>
        <p className="text-xs text-muted-foreground">快照 {time(data?.asOf)} · 每15秒更新</p></div>
      <button type="button" className={control + ' min-h-11'} onClick={onClose}>关闭</button>
    </header>
    <div className="space-y-4 p-3 md:p-4">
      <div className="rounded border border-border bg-surface p-2 text-sm">
        <CandidateSummary market={data?.status?.markets[0] ?? summary} />
      </div>
      {error && <p role="status">逐档详情读取失败或超过6秒，稍后重试。上方仍可查看最近摘要。</p>}
      {!data && !error && <p role="status">正在读取逐档诊断和执行记录…</p>}
      {data && <p className="text-sm">
        {latest ? <>最近决策 {translate(latest.event)} · {translate(latest.fields.reason ?? latest.fields.errorCategory ?? latest.fields.fill ?? latest.fields.platformStatus)} · {time(latest.at)}</> : '尚无触发或执行记录。'}
        {order && <> · 账本 {translate(order.details?.fill ?? order.status)}</>}
      </p>}
      {market?.bucketProgress ? <div className="overflow-x-auto"><table className={table}>
        <thead><tr>{['温度档', '当前卖一', '距门槛', historicalSource ? '历史价有效分钟' : '卖一有效分钟', historicalSource ? '历史最低价' : '窗口最低卖一', '历史数据更新', '报价收到时间', '盘口断档', '进度'].map(x => <th key={x}>{x}</th>)}</tr></thead>
        <tbody>{market.bucketProgress.map((bucket, index) => <tr key={index}>
          <td>{bucket.label}</td><td>{cents(bucket.ask)}
            {bucket.ask === null && bucket.lastSeenAsk !== undefined && <div className="text-xs text-muted-foreground">最近见 {cents(bucket.lastSeenAsk)} · {time(bucket.lastSeenAt)}</div>}
          </td>
          <td>{bucket.ask === null ? '—' : bucket.ask < market.threshold ? cents(market.threshold - bucket.ask) : '已达门槛'}</td>
          <td>{bucket.samples}/60</td><td>{cents(bucket.minimum)}</td><td>{time(bucket.historyFetchedAt)}</td><td>{time(bucket.lastQuoteAt)}</td><td>{bucket.gapCount}{bucket.gapReason && <div className="text-xs text-muted-foreground">{translate(bucket.gapReason)}</div>}</td>
          <td>{market.consumed ? '本日判断已结束' : !market.accepting ? '市场未开放' : translate(bucket.reason)}</td>
        </tr>)}</tbody>
      </table></div> : data && <p className="text-sm text-muted-foreground">暂无逐档快照。可能是市场已归档，或 worker 尚未部署新版。</p>}
      <div>
        <h4 className="mb-2 font-medium">近期触发与下单记录</h4>
        <ul className="space-y-2">{decisionLog.slice(0, 20).map(row => <li key={row.id} className="rounded border border-border p-2 text-sm">
          <div className="font-medium">{translate(row.event)} · {translate(row.fields.reason ?? row.fields.errorCategory ?? row.fields.fill ?? row.fields.platformStatus)}</div>
          <div className="text-xs text-muted-foreground">{time(row.at)} {typeof row.fields.bucket === 'string' && ' · ' + row.fields.bucket}
            {row.event === 'first_touch' && (row.fields.historySource === 'prices-history' ? ' · 价格历史' : ' · 旧版卖一窗口')}</div>
          <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {facts.map(([label, key]) => {
              const value = row.fields[key]
              if (typeof value !== 'string' && typeof value !== 'number') return null
              return <div key={key} className="flex gap-1"><dt className="text-muted-foreground">{label}</dt>
                <dd className="break-all tabular-nums">{priceFields.has(key) ? cents(value) : key === 'stage' ? translate(value) : typeof value === 'number' ? Number(value.toFixed(4)) : value}</dd></div>
            })}
          </dl>
          <DecisionEvidence fields={row.fields} />
          <Details value={row.fields} title="完整记录" />
        </li>)}</ul>
      </div>
    </div>
  </dialog>
}

export default function WeatherEntryDashboard({ mobile = false }: { mobile?: boolean }) {
  const [data, setData] = useState<DashboardData | null>(null)
  const [error, setError] = useState(false)
  const [city, setCity] = useState('')
  const [day, setDay] = useState('')
  const [event, setEvent] = useState('')
  const [cursors, setCursors] = useState<number[]>([])
  const [detail, setDetail] = useState<{ cityId: number; day: string; title: string } | null>(null)
  const [allDates, setAllDates] = useState(false)
  const [tab, setTab] = useState<'events' | 'orders'>('events')
  const before = cursors.at(-1)
  useEffect(() => {
    const controller = new AbortController()
    let pending = false
    async function refresh() {
      if (pending) return
      pending = true
      const query = new URLSearchParams()
      if (city) query.set('city', city)
      if (day) query.set('day', day)
      if (event) query.set('event', event)
      if (before) query.set('before', String(before))
      try {
        const response = await fetch('/api/weather-entry/status?' + query, { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) throw new Error('status unavailable')
        const value = await response.json() as DashboardData
        if (!controller.signal.aborted) { setData(value); setError(false) }
      } catch { if (!controller.signal.aborted) setError(true) }
      finally { pending = false }
    }
    void refresh()
    const timer = setInterval(refresh, 5_000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [city, day, event, before])

  const status = data?.status
  const stale = Boolean(data?.asOf && Date.now() - Date.parse(data.asOf) > 20_000)
  const snapshotUnavailable = error || stale || data?.state === 'unconfigured' || data?.state === 'unavailable'
  const statusLabel = error ? '状态读取失败' : !data ? '正在读取'
    : data.state === 'unconfigured' ? '未配置账本' : !status ? '等待任务启动'
    : status.phase === 'stopped' || status.phase === 'blocked' ? translate(status.phase)
    : stale ? '心跳超时' : translate(status.phase)
  const markets = status?.markets ?? []
  const marketRows = cities.filter(item => !city || String(item.id) === city).flatMap<MarketRow>(item => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: item.timezone,
      year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
    const localDay = ['year', 'month', 'day'].map(field => parts.find(part => part.type === field)?.value).join('-')
    const rows = markets.filter(market => market.cityId === item.id &&
      (day ? market.day === day : allDates || market.day === localDay)).sort((a, b) => a.day.localeCompare(b.day))
    return rows.length ? rows.map(market => ({ item, market, localDay: market.day })) : [{ item, market: null, localDay: day || localDay }]
  })
  const connectionLabel = stale ? '行情状态已过期' : status?.connected ? '行情已连接' : status ? '行情未连接' : '行情待确认'
  const runDetails = [
    ['行情连接', connectionLabel, '最后消息 ' + time(status?.lastMessageAt)],
    ['市场 / 订阅档位', status ? markets.length + ' / ' + status.subscribedAssets : '—', '最近完整扫描 ' + time(status?.lastDiscoveryAt)],
    ['单笔含费上限', usd(status?.maxSpendUsd),
      '最高买价 ' + cents(status?.maxPrice) + ' · 执行中 ' + (status?.inFlight ?? '—')],
    ['任务心跳', time(data?.asOf), status?.runId ?? '等待首条状态记录'],
  ]
  const diagnose = ({ item, localDay }: MarketRow) => setDetail({ cityId: item.id, day: localDay, title: item.nameCn })

  return <div className="mx-auto w-full min-w-0 max-w-[1600px] space-y-4 px-3 py-3 text-foreground sm:px-5 lg:px-8">
    <header className="space-y-2 border-b border-border-muted pb-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h1 className="text-lg font-semibold tracking-[-0.02em] sm:text-xl">{cities.length}城扫尾盘</h1>
        <span role="status" className="text-sm font-medium text-muted-foreground">实盘 · {statusLabel}</span>
      </div>
      <details className="group border border-border bg-surface">
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
          <span className="font-medium">运行详情</span>
          <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
            {connectionLabel}{status?.maxSpendUsd != null && ' · 单笔 ' + usd(status.maxSpendUsd)}
            <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 group-open:rotate-180" />
          </span>
        </summary>
        <div className="border-t border-border px-3 py-3">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4">
            {runDetails.map(([title, value, sub]) => <div className="min-w-0" key={title}>
              <dt className="text-xs text-muted-foreground">{title}</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums">{value}</dd>
              <dd className="mt-0.5 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">{sub}</dd>
            </div>)}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">{status?.historySource === 'prices-history' ? '前1小时历史价一直 ≥65¢' : status ? '前1小时卖一一直 ≥65¢（旧版）' : '前1小时价格一直 ≥65¢'} · 城市当地当天 · 五条件持续复查 · FAK</p>
        </div>
      </details>
    </header>
    {(error || data?.state === 'unconfigured' || data?.state === 'waiting' || stale) && <p role="status" className={panel}>
      {error ? '读取失败。检查 Web 进程是否能读取 worker 的 SQLite 账本和 WAL 文件。'
        : data?.state === 'unconfigured' ? '项目 SQLite 路径未解析。'
        : data?.state === 'waiting' ? '等待 worker 在项目 SQLite 写入状态。'
        : '最后一条任务状态已超过20秒，以下数据为上次快照。'}
    </p>}
    {status?.reason && <p className="text-sm text-muted-foreground">{status.reason}</p>}
    <section className={mobile ? 'min-w-0' : 'min-w-0 lg:border lg:border-border lg:bg-surface'}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 lg:mb-0 lg:border-b lg:border-border-muted lg:bg-surface lg:px-3 lg:py-2">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em]">城市盯盘</h2>
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <select aria-label="城市" className={control + ' min-h-11 min-w-0 lg:h-8 lg:min-h-8 lg:px-2 lg:py-0.5 lg:text-xs'} value={city} onChange={e => { setCity(e.target.value); setCursors([]) }}>
            <option value="">全部城市</option>{cities.map(item => <option key={item.id} value={item.id}>{item.nameCn}</option>)}
          </select>
          <input aria-label="当地市场日" className={control + ' min-h-11 w-full min-w-0 sm:w-auto lg:h-8 lg:min-h-8 lg:w-32 lg:px-2 lg:py-0.5 lg:text-xs'} type="date" value={day} onChange={e => { setDay(e.target.value); setCursors([]) }} />
          {!day && <label className="col-span-2 inline-flex min-h-11 cursor-pointer items-center gap-1.5 px-1 text-[13px] text-muted-foreground lg:min-h-8 lg:text-xs"><input type="checkbox" checked={allDates} onChange={e => setAllDates(e.target.checked)} /> 显示其他日期</label>}
        </div>
      </div>
      <ul className={'space-y-2' + (mobile ? '' : ' lg:hidden')}>
        {marketRows.map(row => <MarketCard key={row.item.id + ':' + row.localDay} row={row}
          status={status ?? null} unavailable={snapshotUnavailable} light={marketWatchLight(row.market, status, snapshotUnavailable)} onDiagnose={() => diagnose(row)} />)}
      </ul>
      {!mobile && <div className="hidden overflow-x-auto lg:block"><table className={table}>
        <thead><tr>{['城市 / 当地日', '入场门槛', '最高有效卖一档', '接近入场的档位', '五条条件 / 执行状态'].map(x => <th key={x}>{x}</th>)}</tr></thead>
        <tbody>{marketRows.map(row => {
          const { item, market, localDay } = row
          return <tr key={item.id + ':' + localDay}>
            <td>
              {market?.slug
                ? <a href={'https://polymarket.com/event/' + encodeURIComponent(market.slug)}
                  target="_blank" rel="noopener noreferrer"
                  aria-label={item.nameCn + ' ' + localDay + ' 在 Polymarket 查看市场'}
                  className="inline-flex items-baseline gap-1 rounded text-teal-700 underline decoration-teal-700/30 underline-offset-4 hover:decoration-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:text-teal-400">
                  <span>{item.nameCn}</span><time dateTime={localDay} className="font-mono text-[13px] font-normal tabular-nums text-muted-foreground">{localDay}</time>
                </a>
                : <>{item.nameCn} <time dateTime={localDay} className="text-muted-foreground">{localDay}</time></>}
              <button type="button" aria-haspopup="dialog" className="ml-2 inline-flex min-h-7 items-center text-xs font-normal text-muted-foreground underline decoration-border underline-offset-4 hover:text-teal-700 focus-visible:outline focus-visible:outline-2 dark:hover:text-teal-400"
                onClick={() => diagnose(row)}>
                查看诊断
              </button>
            </td>
            <td>{cents(item.threshold)}</td>
            <td>
              {market?.endEvidence
                ? <span className="font-mono tabular-nums">{market.endEvidence.label} · {market.endEvidence.ask === null ? '无卖盘' : cents(market.endEvidence.ask)}</span>
                : market?.leadingBucket && market.leadingAsk != null
                ? <span className="inline-flex items-baseline gap-2 font-mono tabular-nums">
                  <span>{market.leadingBucket}</span>
                  <span className="font-semibold text-teal-700 dark:text-teal-400">{cents(market.leadingAsk)}</span>
                </span>
                : <span className="text-muted-foreground">—</span>}
            </td>
            <td className="align-top"><CandidateSummary market={market} /></td>
            <td><EntryConditions market={market} status={status ?? null} unavailable={snapshotUnavailable} /><LatestDecision market={market} light={marketWatchLight(market, status, snapshotUnavailable)} /></td>
          </tr>
        })}</tbody>
      </table></div>}
      {detail && <CityDiagnostics key={detail.cityId + ':' + detail.day} {...detail} summary={markets.find(m => m.cityId === detail.cityId && m.day === detail.day) ?? null} onClose={() => setDetail(null)} />}
    </section>
    <section className={panel}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          <button type="button" aria-pressed={tab === 'events'} className={control + (tab === 'events' ? ' font-bold' : '')} onClick={() => setTab('events')}>运行日志</button>
          <button type="button" aria-pressed={tab === 'orders'} className={control + (tab === 'orders' ? ' font-bold' : '')} onClick={() => setTab('orders')}>订单账本</button>
        </div>
        {tab === 'orders' && <p className="text-xs text-muted-foreground">按城市和当地日筛选，显示最近200条。</p>}
        {tab === 'events' && <select className={control} aria-label="日志类型" value={event} onChange={e => { setEvent(e.target.value); setCursors([]) }}>
          <option value="">全部日志类型</option>{eventTypes.map(item => <option key={item} value={item}>{translate(item)}</option>)}
        </select>}
      </div>
      <div className="overflow-x-auto">{tab === 'events' ? <table className={table}>
        <thead><tr>{['时间', '城市', '事件', '结果 / 原因', '详情'].map(x => <th key={x}>{x}</th>)}</tr></thead>
        <tbody>{data?.events.map(row => <tr key={row.id}>
          <td>{time(row.at)}</td><td>{cityName(row.cityKey)}</td><td>{translate(row.event)}</td>
          <td>{translate(row.fields.reason ?? row.fields.errorCategory ?? row.fields.fill ?? row.fields.platformStatus)}</td>
          <td><Details value={{ runId: row.runId, ...row.fields }} /></td>
        </tr>)}</tbody>
      </table> : <table className={table}>
        <thead><tr>{['更新时间', '城市 / 当地日', '状态', '单笔含费上限', '成交份额', '成交均价', '名义金额 / 费用', '订单与详情'].map(x => <th key={x}>{x}</th>)}</tr></thead>
        <tbody>{data?.orders.map(order => <tr key={order.key}>
          <td>{time(order.updatedAt)}</td><td>{cityName(order.key)} {order.key.split(':')[1]}</td>
          <td>{translate(order.details?.fill ?? order.status)}</td><td>{usd(order.maxSpendUsd)}</td>
          <td>{typeof order.details?.filledShares === 'number' ? order.details.filledShares : '—'}</td>
          <td>{cents(order.details?.averageFillPrice)}</td><td>{usd(order.details?.notionalUsd)} / {usd(order.details?.feeUsd)}</td>
          <td><Details value={order} title={order.orderId ? order.orderId.slice(0, 14) + '…' : undefined} /></td>
        </tr>)}</tbody>
      </table>}</div>
      {!(tab === 'events' ? data?.events.length : data?.orders.length) && <p className="p-4 text-sm text-muted-foreground">当前筛选下暂无记录。</p>}
      {tab === 'events' && <div className="mt-3 flex gap-2">
        <button type="button" className={control} disabled={!before} onClick={() => setCursors([])}>回到最新</button>
        <button type="button" className={control} disabled={!before} onClick={() => setCursors(cursors.slice(0, -1))}>上一页</button>
        <button type="button" className={control} disabled={!data?.hasMoreEvents} onClick={() => {
          const last = data?.events.at(-1)?.id
          if (last) setCursors([...cursors, last])
        }}>更早记录</button>
      </div>}
    </section>
  </div>
}
