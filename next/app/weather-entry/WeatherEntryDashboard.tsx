'use client'

import { useEffect, useState } from 'react'
import { cities } from '@/weather-entry/strategy'
import type { DashboardData, WatchedCityDay } from '@/weather-entry/status-types'

const labels: Record<string, string> = {
  invalid_config: '启动配置缺失', startup_failed: '启动失败',
  worker_started: '任务启动', worker_stopping: '任务停止', heartbeat: '心跳',
  discovery_complete: '市场扫描完成', discovery_failed: '市场扫描失败', market_discovered: '发现市场',
  market_stream_connected: '盘口已连接', market_stream_gap: '盘口断流', market_stream_error: '盘口连接失败',
  stream_timestamp_rejected: '盘口时间戳异常',
  subscriptions_changed: '订阅变更', opening_watch_armed: '已确认开盘前覆盖',
  pre_submit_read_retry: '盘口复查重试', quote_recovery: '缺价恢复',
  first_touch: '观察到跨越', pre_submit: '下单前检查', execution_skipped: '跳过执行',
  order_claim: '锁定城市日', order_queued: '进入下单队列', order_acknowledged: '交易所回执',
  order_not_sent: '订单未发出', order_result_unknown: '提交结果待确认', order_reconciled: '成交对账',
  reconcile_failed: '对账失败', reconcile_manual_review: '需要人工核对', city_day_summary: '城市日归档',
  qualified: '触达且符合条件', opening_unverified: '开盘覆盖未确认', history_incomplete: '目标档历史不足，继续盯盘',
  history_below_floor: '历史最低价低于65¢', trigger_panel_incomplete: '触发时盘口不完整',
  ambiguous_first_touch: '多个温度档同时触达', first_touch_at_100: '首次观测已到100¢',
  budget_below_minimum_size: '$4 低于市场最小订单份额', pilot_budget_exhausted: '试运行预算已用完',
  duplicate_city_day: '该城市日已锁定', ask_above_cap: '卖一超过买价上限',
  bid_missing: '买一缺失', bid_at_or_below_60: '买一未超过60¢',
  crossed_book: '买一高于卖一', spread_above_cap: '买卖价差超过上限',
  book_timestamp_stale: '盘口快照已过期', market_not_accepting: '市场当前不接受下单',
  network_timeout: '网络请求超时', ready: '下单检查通过', summarized: '已归档',
  claimed: '已锁定', acknowledged: '已收到回执', unknown: '结果待确认', closed: '已结束',
  full: '全成交', partial: '部分成交', zero: '零成交', pending: '待核对',
  starting: '正在启动', running: '运行中', stopped: '已停止', blocked: '配置阻塞',
}
const eventTypes = ['invalid_config', 'startup_failed', 'first_touch', 'pre_submit', 'execution_skipped', 'order_claim', 'order_queued', 'order_acknowledged',
  'order_not_sent', 'order_result_unknown', 'order_reconciled', 'reconcile_failed', 'reconcile_manual_review',
  'market_stream_gap', 'stream_timestamp_rejected', 'discovery_failed', 'city_day_summary', 'heartbeat']
const translate = (value: unknown) => typeof value === 'string' ? labels[value] ?? value : '—'
const cents = (value: unknown) => typeof value === 'number' ? Number((value * 100).toFixed(2)) + '¢' : '—'
const usd = (value: unknown) => typeof value === 'number' ? '$' + value.toFixed(2) : '—'
const time = (value: number | string | null | undefined) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'
const cityName = (key: string | null) => key ? cities.find(city => city.id === Number(key.split(':')[0]))?.nameCn ?? key : '全局'
const panel = 'rounded-lg border border-border bg-surface p-4'
const table = 'w-full whitespace-nowrap text-left text-sm [&_th]:px-3 [&_th]:py-2 [&_td]:px-3 [&_td]:py-2 [&_tr]:border-b [&_tr]:border-border'
const control = 'rounded border border-border bg-background px-2 py-1.5 text-sm disabled:opacity-40'

function Details({ value, title = '展开' }: { value: unknown; title?: string }) {
  return <details><summary className="cursor-pointer">{title}</summary>
    <pre className="max-w-[32rem] whitespace-pre-wrap break-all text-xs">{JSON.stringify(value, null, 2)}</pre>
  </details>
}

export default function WeatherEntryDashboard() {
  const [data, setData] = useState<DashboardData | null>(null)
  const [error, setError] = useState(false)
  const [city, setCity] = useState('')
  const [day, setDay] = useState('')
  const [event, setEvent] = useState('')
  const [cursors, setCursors] = useState<number[]>([])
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
  const statusLabel = error ? '状态读取失败' : !data ? '正在读取'
    : data.state === 'unconfigured' ? '未配置账本' : !status ? '等待任务启动'
    : status.phase === 'stopped' || status.phase === 'blocked' ? translate(status.phase)
    : stale ? '心跳超时' : translate(status.phase)
  const markets = status?.markets ?? []
  const marketRows = cities.filter(item => !city || String(item.id) === city).flatMap<{ item: typeof cities[number]; market: WatchedCityDay | null; localDay: string }>(item => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: item.timezone,
      year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
    const localDay = ['year', 'month', 'day'].map(field => parts.find(part => part.type === field)?.value).join('-')
    const rows = markets.filter(market => market.cityId === item.id &&
      (day ? market.day === day : allDates || market.day === localDay)).sort((a, b) => a.day.localeCompare(b.day))
    return rows.length ? rows.map(market => ({ item, market, localDay: market.day })) : [{ item, market: null, localDay: day || localDay }]
  })
  const cards = [
    ['行情连接', stale ? '状态已过期' : status?.connected ? '已连接' : '未连接', '最后消息 ' + time(status?.lastMessageAt)],
    ['市场 / 订阅档位', status ? markets.length + ' / ' + status.subscribedAssets : '—', '最近完整扫描 ' + time(status?.lastDiscoveryAt)],
    ['已锁定 / 试运行预算', status ? usd(data?.reservedUsd) + ' / ' + usd(status.budget) : '—',
      '最高买价 ' + cents(status?.maxPrice) + ' · 执行中 ' + (status?.inFlight ?? '—')],
    ['任务心跳', time(data?.asOf), status?.runId ?? '等待首条状态记录'],
  ]

  return <div className="mx-auto max-w-[1500px] space-y-5 p-4 text-foreground md:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs text-muted-foreground">天气市场 / 自动执行</p>
        <h1 className="mt-1 text-2xl font-semibold">18城扫尾盘</h1>
        <p className="mt-1 text-sm text-muted-foreground">前1小时卖一一直 ≥65¢ · 预热后首次跨越 · $4 含费 FAK</p></div>
      <div className={control}>实盘 · {statusLabel}</div>
    </header>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{cards.map(([title, value, sub]) => <div className={panel} key={title}>
      <div className="text-xs text-muted-foreground">{title}</div><div className="mt-1 text-lg font-semibold tabular-nums">{value}</div>
      <div className="mt-1 break-all text-xs text-muted-foreground">{sub}</div>
    </div>)}</div>
    {(error || data?.state === 'unconfigured' || data?.state === 'waiting' || stale) && <p role="status" className={panel}>
      {error ? '读取失败。检查 Web 进程是否能读取 worker 的 SQLite 账本和 WAL 文件。'
        : data?.state === 'unconfigured' ? '项目 SQLite 路径未解析。'
        : data?.state === 'waiting' ? '等待 worker 在项目 SQLite 写入状态。'
        : '最后一条任务状态已超过20秒，以下数据为上次快照。'}
    </p>}
    {status?.reason && <p className="text-sm text-muted-foreground">{status.reason}</p>}
    <section className={panel}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">城市盯盘</h2>
        <div className="flex flex-wrap gap-2">
          <select aria-label="城市" className={control} value={city} onChange={e => { setCity(e.target.value); setCursors([]) }}>
            <option value="">全部城市</option>{cities.map(item => <option key={item.id} value={item.id}>{item.nameCn}</option>)}
          </select>
          <input aria-label="当地市场日" className={control} type="date" value={day} onChange={e => { setDay(e.target.value); setCursors([]) }} />
          {!day && <label className={control}><input type="checkbox" checked={allDates} onChange={e => setAllDates(e.target.checked)} /> 显示其他日期</label>}
        </div>
      </div>
      <div className="overflow-x-auto"><table className={table}>
        <thead><tr>{['城市 / 当地日', '入场门槛', '最高卖一档', '有效盘口', '开盘覆盖', '状态'].map(x => <th key={x}>{x}</th>)}</tr></thead>
        <tbody>{marketRows.map(({ item, market, localDay }) => <tr key={item.id + ':' + localDay}>
          <td>{item.nameCn} <span className="text-muted-foreground">{localDay}</span>
            {market?.slug && <a href={'https://polymarket.com/event/' + encodeURIComponent(market.slug)}
              target="_blank" rel="noopener noreferrer"
              aria-label={item.nameCn + ' ' + localDay + ' 在 Polymarket 查看市场'}
              className="ml-2 inline-flex min-h-8 items-center text-xs font-medium text-teal-700 underline underline-offset-2 dark:text-teal-400">
              Polymarket ↗
            </a>}
          </td><td>{cents(item.threshold)}</td>
          <td>{market?.leadingBucket ?? '—'} {cents(market?.leadingAsk)}</td>
          <td>{market ? market.quotedCount + '/' + market.bucketCount : '—'}</td>
          <td>{market ? market.openingVerified ? '已确认' : '未确认' : '—'}</td>
          <td>{market?.outcome ? translate(market.outcome) : market?.accepting ? '盯盘中' : market ? '等待开放' : '未发现市场'}</td>
        </tr>)}</tbody>
      </table></div>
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
        <thead><tr>{['更新时间', '城市 / 当地日', '状态', '锁定预算', '成交份额', '成交均价', '名义金额 / 费用', '订单与详情'].map(x => <th key={x}>{x}</th>)}</tr></thead>
        <tbody>{data?.orders.map(order => <tr key={order.key}>
          <td>{time(order.updatedAt)}</td><td>{cityName(order.key)} {order.key.split(':')[1]}</td>
          <td>{translate(order.details?.fill ?? order.status)}</td><td>{usd(order.reserved)}</td>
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
