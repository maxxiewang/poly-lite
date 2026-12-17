// Read PM2 output on stdin. No worker imports, credentials, database or network.
import { createInterface } from 'node:readline'

const time = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour12: false,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
})
const roi = (q, cap) => (Number.isFinite(cap) && cap > 0 ? ((q / cap - 1) * 100).toFixed(2) + '%' : '—')
const skew = (pair) => {
  const dt = pair?.predict?.at - pair?.poly?.at
  return Number.isFinite(dt) ? Math.abs(dt) : '—'
}
function delta(ws, rest) {
  if (!Number.isFinite(ws?.avg) || !Number.isFinite(rest?.avg) || ws.needed !== rest.needed) return '—'
  const cents = (100 * (rest.avg - ws.avg)).toFixed(2)
  return Number(cents) > 0 ? '+' + cents : cents
}
let attempts = 0,
  compared = 0,
  resyncs = 0,
  bothSent = 0,
  verified = 0,
  invalid = 0
const totals = []
for await (const line of createInterface({ input: process.stdin })) {
  const marker = 'sports timing '
  const index = line.indexOf(marker)
  if (index < 0) continue
  let r
  try {
    r = JSON.parse(line.slice(index + marker.length))
    if (!Number.isFinite(new Date(r.at).getTime()) || !Number.isFinite(r.ms.total) || !Number.isFinite(r.q))
      throw Error()
  } catch {
    invalid++
    continue
  }
  const p = delta(r.ws?.predict, r.rest?.predict)
  const c = delta(r.ws?.poly, r.rest?.poly)
  if (p !== '—' && c !== '—') compared++
  if (Number.isFinite(r.ms.predictSendAt) && Number.isFinite(r.ms.polySendAt)) bothSent++
  if (r.polyResync === 'requested') resyncs++
  if (r.result === 'verified') verified++
  totals.push(r.ms.total)
  if (attempts === 0)
    console.log(
      '北京时间 市场/方向/净份 保守收益率(扫描→复查) Predict变化¢ Poly变化¢ 双边时差ms(WS→REST) 总耗时ms 结果',
    )
  attempts++
  console.log(
    time.format(r.at),
    [r.market, r.i, r.q].join('/'),
    roi(r.q, r.signalCap) + '→' + roi(r.q, r.costCap),
    p,
    c,
    skew(r.ws) + '→' + (r.bookSkewMs ?? '—'),
    r.ms.total,
    r.result,
    r.reason?.split(' · ')[0] ?? '',
    { requested: 'Poly已请求重订', updated: 'Poly缓存已变化', 'older-rest': 'Poly复查时间更早' }[
      r.polyResync
    ] ?? '',
  )
}
totals.sort((a, b) => a - b)
const mid = Math.floor(attempts / 2)
const median = attempts ? ((totals[mid] + totals[attempts - 1 - mid]) / 2).toFixed(2) + ' ms' : '—'
console.log(
  '执行复查',
  attempts,
  '· 双边价格可对照',
  compared,
  '· 双边发单尝试',
  bothSent,
  '· 初次核实双边成交',
  verified,
  '· Poly重订请求',
  resyncs,
  '· 总耗时中位数',
  median,
)
if (invalid) console.log('跳过不完整日志', invalid, '条')
