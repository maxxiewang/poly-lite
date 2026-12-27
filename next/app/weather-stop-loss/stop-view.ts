import { weatherCities } from '../weather/cities'
import type { Appointment } from '../../weather-stop-loss/review'

export type Position = {
  token: string; title: string; updatedAt?: number; state: string; remainingShares: number; orderId: string | null; note: string
  review?: { appointment?: Appointment | null; due: number; metar: string | null; reason: string | null; percent: number | null; target: number | null }
}
export type StopEvent = { id: number; at: number; token: string | null; event: string; details: string }
export type Snapshot = {
  enabled: boolean; initialized: boolean; alertRules: typeof import('../../weather-stop-loss/logic').ALERT_RULES; exitPercent: number
  health: { fresh: boolean; at: number; phase: string } | null
  positions: Position[]
  events: StopEvent[]
}
export const categories = ['全部','复核','交易','监测','异常'] as const
export type Category = typeof categories[number]
export type Tone = 'green' | 'blue' | 'amber' | 'red' | 'gray'
const states: Record<string,string> = {
  watching:'监测中', paused:'复核暂停', reviewing:'DSH 复核', sizing:'计算份额', exiting:'退出中',
  submitting:'提交中', reconciling:'核对成交', unknown:'需人工核对', done:'本轮结束',
}
const messages: Record<string,string> = {
  manual_review_ended:'已人工结束复核。本次持仓不再触发自动止损，未卖出。移出监测后重新加入将按新仓处理。',
  temperature_exceeded:'常规 METAR 实测温度已超过持仓档上限，本轮停止复核，未据此卖出。等待市场结算。',
  no_seller_at_ceiling:'买一达到 99.9¢ 或以上且无卖单，暂停 DSH。每分钟检查一次盘口。',
  no_buyer_at_floor:'卖一低至 0.1¢ 或以下且无买单，暂停 DSH。每分钟检查一次盘口，买单出现或卖一回升后恢复。',
  open_orders_block_exit:'仍有未处理的挂单，卖出暂停。', no_sellable_balance:'当前没有可卖份额，等待余额更新。',
  empty_bid_book:'盘口暂无买单，等待可用的买一报价。', remaining_below_market_minimum:'剩余待卖份额低于市场最小委托量。',
  manual_control_paused:'该持仓已由人工接管，自动卖出暂停。', external_order_history_unknown:'其他订单的结果尚未确认，暂停卖出。',
  other_execution_pending:'同一持仓还有订单在处理中。', submission_unknown_manual_review:'无法确认卖单是否已提交，请人工核对。系统不会重复提交。',
  submission_unknown:'无法确认卖单是否已提交，请人工核对。系统不会重复提交。', awaiting_order_finality:'订单尚未返回可确认的最终成交量。',
  order_rejected:'这次卖单未被接受，系统将重新尝试。', awaiting_dsh_review:'等待 DSH 重新复核持仓。',
  missing_order_id:'缺少订单编号，需核对提交结果。', invalid_fill:'成交份额异常，需核对订单。',
  invalid_reconciliation_state:'订单核对信息不完整。', dsh_review_due:'已触发复核，等待 DSH 判断。',
}
export const stateLabel = (state:string) => states[state] ?? '状态待确认'
export const noteText = (note:string) => messages[note]
export const executing = (p:Position) => ['sizing','exiting','submitting','reconciling'].includes(p.state)
export const attention = (p:Position) => p.state === 'unknown' || (p.state !== 'done' && !!messages[p.note] &&
  !['no_seller_at_ceiling','no_buyer_at_floor','awaiting_dsh_review','dsh_review_due','awaiting_order_finality','other_execution_pending'].includes(p.note))
export function positionTone(p:Position):Tone {
  return attention(p) ? 'red' : p.state==='reviewing' ? 'blue' : executing(p) ? 'amber' : p.state==='done' ? 'gray' : 'green'
}
export function watchText(w: Appointment['marketWatches'][number]) {
  switch (w.type) {
    case 'HOLDER_ASK_BELOW': return '持仓卖一 ≤ ' + w.cents + '¢'
    case 'HOLDER_ASK_ABOVE': return '持仓卖一 ≥ ' + w.cents + '¢'
    case 'HIGHER_ASK_ABOVE': return '竞争档卖一 ≥ ' + w.cents + '¢'
    case 'ASK_GAP': return '持仓卖一减竞争档卖一 ≤ ' + w.maxCents + '¢'
    case 'LEAD_AT_LEAST': return '竞争档领先 ≥ '+w.cents+'¢'
    case 'LEAD_GAIN': return '竞争档较复核时扩大领先 ≥ '+w.cents+'¢'
    case 'LEAD_GAIN_60S': return '竞争档 1 分钟内扩大领先 ≥ '+w.cents+'¢'
    case 'LEAD_ACCELERATING': return '竞争档领先持续扩大且加速'
    case 'HOLDER_LEADS': return '持仓重新领先'
    case 'HIGHER_LEADS': return '竞争档卖一持续领先 ' + w.holdSeconds + ' 秒'
  }
}
const monthNames = 'january february march april may june july august september october november december'.split(' ')
const cityNames = new Map(weatherCities.map(c=>[c.nameEn.toLowerCase(),c.nameCn]))
export function hasMarketTitle(title: string | undefined, token: string): title is string {
  return !!title?.trim() && title.trim() !== token && !/^(?:\d{14,}|0x[a-f\d]{64})$/i.test(title.trim()) && title.trim() !== '未命名市场'
}
export function temperatureLabel(range:string) {
  return range.replace(/^between (.+?) and (.+)$/i,'$1–$2').replace(/^between /i,'')
    .replace(/^(-?\d+)-(-?\d+°[CF])$/i,'$1–$2')
    .replace(/ or (below|lower)$/i,'及以下').replace(/ or (higher|above)$/i,'及以上')
}
export function marketName(title:string | undefined, token:string | null, holding?:string, slug?:string) {
  if (!token) return '系统'
  if (!hasMarketTitle(title,token))
    return ['城市和日期暂缺',holding && holding !== '持仓档' && temperatureLabel(holding)].filter(Boolean).join(' · ')
  const match = title.trim().match(/^Will the highest temperature in (.+?) be (.+?) on ([a-z]+) (\d{1,2})(?:,? (\d{4}))?\??$/i)
  if (!match) return title
  const [,city,range,month,day,year] = match
  const n = monthNames.indexOf(month.toLowerCase())+1
  if (!n) return title
  // Questions often omit the year. The market slug includes it even for closed markets.
  const date = slug?.match(/-on-([a-z]+)-(\d{1,2})-(\d{4})(?:-|$)/i)
  const marketYear = year || (date && date[1].toLowerCase() === month.toLowerCase() && +date[2] === +day ? date[3] : '')
  const marketDay = (marketYear ? marketYear+'年' : '')+n+'月'+Number(day)+'日'
  return [cityNames.get(city.toLowerCase()) ?? city,marketDay,temperatureLabel(range)].join(' · ')
}

const dt = new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
const date = new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long',day:'numeric'})
export const clock = (at:number) => dt.format(at)
export const day = (at:number) => date.format(at)
export const when = (at:number, base:number) => (day(at)===day(base)?'':day(at)+' ')+clock(at)
const fmt = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:6})
export const shares = (n:number) => fmt.format(n)+' 份'
export const price = (n:number | null | undefined) => typeof n === 'number' && Number.isFinite(n) ? fmt.format(n)+'¢' : '—'
export const record = (v:unknown):Record<string,unknown> =>
  v && typeof v==='object' && !Array.isArray(v) ? v as Record<string,unknown> : {}
const num = (v:unknown) => typeof v==='number' && Number.isFinite(v) ? v : null
export const str = (v:unknown) => typeof v==='string' ? v.trim() : ''
function decode(details:string) {
  try { return record(JSON.parse(details)) } catch { return {} }
}

const wakeNames:Record<string,string> = {
  LARGE_LEAD:'竞争档大幅领先，买一同向确认',EXIT_READY:'满足新的退出条件',
  RAPID_DROP:'持仓卖一急跌', SUSTAINED_LEAD:'竞争档领先至少 40¢ 且连续超过 30 分钟', MADIS_RISK:'美国 MADIS 跨档风险', LOW_ASK:'卖一 ≤ 75¢ 二次确认',
  LEAD_AT_LEAST:'竞争档达到指定领先幅度',LEAD_GAIN:'竞争档领先扩大',LEAD_GAIN_60S:'竞争档近一分钟领先扩大',
  LEAD_ACCELERATING:'竞争档领先持续扩大且加速',HOLDER_LEADS:'持仓重新领先',
  CHALLENGER_CHANGED:'竞争档已更换',
  timer:'定时复核',review_due:'进入复核',METAR:'新机场报文',HOLDER_ASK_BELOW:'持仓卖一下探',
  HOLDER_ASK_ABOVE:'持仓卖一回升',HIGHER_ASK_ABOVE:'竞争档卖一上涨',ASK_GAP:'卖一差缩小',HIGHER_LEADS:'竞争档持续领先',
}
const failures:Record<string,string> = {
  trend_not_eligible:'复核时尚未满足退出条件',trend_changed:'返回时原退出依据已失效',
  incomplete_pair:'双档报价不完整或竞争档已变化',lead_recovered:'持仓已恢复至持平或领先',ask_recovered:'持仓卖一或两档卖一差已回升',
}
const routes:Record<string,string> = {
  LARGE_LEAD:'大幅领先',CONFIRMED_DROP:'急跌后领先',EXPANDING:'四分钟领先扩大',
}
const gates:Record<string,string> = {
  no_alert:'未进入警戒',missing_pair:'缺少双档报价',not_leading:'竞争档未领先',
  threshold_lost:'窗口内未保持领先条件',warming_up:'观察时长不足',clock_gap:'报价时钟中断',
  low_coverage:'有效采样不足',no_confirmation:'未满足退出条件',qualified:'已确认',
}
const problemTitles:Record<string,string> = {
  submission_unknown:'提交待核对',submission_unknown_manual_review:'需人工核对',order_rejected:'卖单被拒',
  no_sellable_balance:'无可卖余额',remaining_below_market_minimum:'余量不足',empty_bid_book:'暂无买单',
  open_orders_block_exit:'挂单未清',manual_control_paused:'人工接管',other_execution_pending:'等待其他订单',
  external_order_history_unknown:'外部订单待核对',awaiting_order_finality:'等待成交确认',
}

export function describeEvent(e:StopEvent) {
  const d = decode(e.details)
  const reason = str(d.reason), percent = num(d.percent)
  const timestamp = num(d.due)
  const due = timestamp && timestamp > 0 && timestamp <= 8640000000000000 ? timestamp : null
  const filled = num(d.filled), remaining = num(d.remaining), target = num(d.target), size = num(d.shares)
  const min = num(d.minPrice), ask = num(d.ask)
  const current = record(d.current), book = record(d.book)
  // Older events stored book prices in dollars, current review snapshots use cents.
  const oldAsk = num(book.ask), oldBid = num(book.bid)
  const holder = record(current.holder), higher = record(current.higher)
  const holderAsk = num(holder.ask) ?? (oldAsk === null ? null : oldAsk*100)
  const holderBid = num(holder.bid) ?? (oldBid === null ? null : oldBid*100)
  const higherAsk = num(higher.ask), higherBid = num(higher.bid)
  const holding = str(d.holding), challenger = temperatureLabel(str(d.challenger))
  const facts = [
    holderAsk !== null && '持仓卖一 '+price(holderAsk),
    higherAsk !== null && (challenger ? '竞争档 '+challenger+' ' : '竞争档')+'卖一 '+price(higherAsk),
    e.event==='dsh_hold' && due && '下次复核 '+when(due,e.at),
  ].filter((v):v is string=>typeof v==='string')
  const rows: [string,string][] = []
  const add = (key:string,value:string) => { if (value) rows.push([key,value]) }
  add('唤醒原因',wakeNames[str(d.wake)])
  if (d.lostLead === true) add('重新复核','分析期间竞争档已反超')
  else if (d.crossed) add('重新复核',wakeNames[str(d.crossed)])
  const afterChallenger = temperatureLabel(str(d.afterChallenger))
  if (afterChallenger && afterChallenger !== challenger) add('返回时竞争档',afterChallenger)
  if (e.event==='position_left_monitor' && str(d.previousState)) add('移出前状态',stateLabel(str(d.previousState)))
  if (holderAsk !== null || holderBid !== null) add(temperatureLabel(holding) || '持仓档','卖一 '+price(holderAsk)+'　买一 '+price(holderBid))
  if (higherAsk !== null || higherBid !== null) add(challenger || '竞争档','卖一 '+price(higherAsk)+'　买一 '+price(higherBid))
  add('数据缺口',str(d.gap))
  const trend = record(d.trend)
  const sampling = record(d.sampling60m)
  if (num(sampling.samples) !== null && num(sampling.incompleteOrDiscontinuous) !== null)
    add('近一小时采样',sampling.samples+' 次，缺样或中断 '+sampling.incompleteOrDiscontinuous+' 次')
  if (d.exitAllowed === true) add('允许退出',routes[str(trend.route)])
  if (d.exitAllowed === false) add('暂不允许退出',gates[str(d.gate)])
  for (const [key,label] of [['rapid','急跌确认'],['large','大幅领先'],['growth','四分钟趋势']]) {
    const window = record(trend[key])
    if (Array.isArray(window.coverage))
      add(label,(gates[str(window.status)] || '待确认')+' · 有效格占比 '+window.coverage.join('% / ')+'%')
  }
  if (num(trend.leadCents) !== null) add('竞争档卖一 − 持仓卖一',price(Number(trend.leadCents)))
  if (num(d.drop) !== null) add('持仓卖一较 5 分钟高点下跌',price(Number(d.drop)))
  if (Array.isArray(trend.minuteMedians) && trend.minuteMedians.length === 4) {
    add('每分钟领先中位数',trend.minuteMedians.map(price).join(' → '))
    if (Array.isArray(trend.speeds)) add('扩大速度（¢/分钟）',trend.speeds.join(' → '))
    if (Array.isArray(trend.accelerations)) add('加速度（¢/分钟²）',trend.accelerations.join(' → '))
  }
  if (e.event==='dsh_exit_invalidated') {
    const after = record(d.after)
    const askAfter = num(record(after.holder).ask), challengerAfter = num(record(after.higher).ask)
    if (askAfter !== null || challengerAfter !== null)
      add('返回时卖一','持仓 '+price(askAfter)+'　竞争档 '+price(challengerAfter))
    add('已失效的判断',reason)
  }
  add('复核重点',str(d.nextCheck))
  if (due) add('预约时间',day(due)+' '+clock(due))
  const triggers = Array.isArray(d.marketWatches) ? d.marketWatches.flatMap(w => {
    const rule = record(w)
    if (!['LEAD_ACCELERATING','HOLDER_LEADS'].includes(str(rule.type)) && num(rule.cents ?? rule.holdSeconds ?? rule.maxCents) == null) return []
    return [watchText(rule as Appointment['marketWatches'][number])]
  }) : []
  if (d.wakeOnMetar === true) triggers.push('收到新机场报文')
  add('提前复核',triggers.filter(Boolean).join(' 或 '))
  if (num(d.available) !== null) add('可卖余额',shares(Number(d.available)))
  if (percent !== null) add('退出比例',percent+'%')
  add('订单编号',str(d.orderId))

  function event(category:Exclude<Category,'全部'>,tone:Tone,label:string,summary:string) {
    return { ...e, category,tone,label,summary,facts,rows,holding,marketTitle:str(d.marketTitle) || str(d.title) }
  }
  switch (e.event) {
    case 'position_left_monitor': return event('监测','gray','移出监测','扫描时已不在监测范围内。是否卖出请查看成交核对记录。')
    case 'dsh_channel_open': return event('复核','blue','触发复核',wakeNames[str(d.wake)] || (ask===null?'卖一触及唤醒阈值，开始 DSH 复核。':'持仓卖一降至 '+price(ask*100)+'，二次确认后开始 DSH 复核。'))
    case 'manual_review_ended': return event('复核','gray','人工结束复核',messages.manual_review_ended)
    case 'temperature_exceeded': return event('监测','gray','实测越界',str(d.station)+' '+str(d.observedAt)+' 实测 '+num(d.fahrenheit)+'°F，超过持仓上限 '+num(d.upper)+'°F。已停止复核，未据此卖出。')
    case 'dsh_paused': return event('监测','gray','复核暂停',d.note==='no_seller_at_ceiling' ? messages.no_seller_at_ceiling : messages.no_buyer_at_floor)
    case 'dsh_resumed': return event('监测','blue','恢复监测','盘口已脱离单边极值，恢复原监测流程。')
    case 'dsh_hold': return d.exitAllowed === false
      ? event('复核','gray','等待退出条件',reason || gates[str(d.gate)] || '等待确认')
      : event('复核','green','继续持有',reason || 'DSH 决定继续持有，等待下一次复核。')
    case 'dsh_exit': return event('复核','amber','决定退出',reason || 'DSH 已决定退出，等待核定卖出份额。')
    case 'dsh_exit_invalidated': return event('复核','amber','退出失效',(failures[str(d.invalid)] || '盘口变化或证据不足')+'，取消本次退出决定，等待复核。')
    case 'exit_target_locked': return event('交易','amber','锁定份额',target===null?'已核定本轮卖出目标。':'本轮计划卖出 '+shares(target)+(percent===null?'':'，占可卖余额的 '+percent+'%')+'。')
    case 'sell_submitted': return event('交易','blue','卖单已提交',(size===null?'已提交卖单':'委托卖出 '+shares(size))+(min===null?'':'，最低价 '+price(min*100))+'，等待成交确认。')
    case 'order_reconciled': return event('交易',filled===null || filled===0?'gray':'green','成交核对',(filled===null?'已核对订单':'本单确认成交 '+shares(filled))+
      (remaining===null?'。':remaining<0.01?'，本轮卖出目标已完成。':'，仍需卖出 '+shares(remaining)+'。'))
    case 'awaiting_order_finality': case 'other_execution_pending': return event('交易','blue',problemTitles[e.event],messages[e.event])
    default: return messages[e.event] ? event('异常','red',problemTitles[e.event] || '需关注',messages[e.event])
      : event('监测','gray','监测记录',reason || '查看详情了解这条记录。')
  }
}
export type EventView = ReturnType<typeof describeEvent>
