#!/usr/bin/env bash
# 仅查询 2026-12-26 Atlanta 止损记录。仅在本机新建一份私有报告。
set -euo pipefail
umask 077
cd "${STOP_APP_DIR:-/var/www/next-app/poly-lite/next}"
report="$(mktemp -d /tmp/atlanta-XXXXXX)/atlanta-stoploss-20261226.txt"
trap 'echo "诊断未完成，部分输出保存在 $report" >&2' ERR
node --env-file=.env.production --import tsx - >"$report" <<'NODE'
const fs = require('node:fs')
const path = require('node:path')
const readline = require('node:readline')
const {createGunzip} = require('node:zlib')
const DB = require('better-sqlite3')
const {wallet, enabled} = require('./weather-stop-loss/config.ts').stopConfig()
const open = file => new DB(file, {readonly:true, fileMustExist:true})
const has = (db,name) => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
const start = Date.parse('2026-12-24T00:00:00-05:00')
const end = Date.parse('2026-12-29T00:00:00-05:00')
const format = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',dateStyle:'short',timeStyle:'medium'})
const time = ms => ms == null ? null : format.format(new Date(ms))
const match = /Atlanta.*Dec(?:ember)?\.?\s+26\b/i
const ids = new Set()
const out = (label,obj) => console.log(label, JSON.stringify(obj))
const pick = (o,keys) => Object.fromEntries(keys.split(' ').filter(k => o?.[k] !== undefined).map(k => [k,o[k]]))
const key = '29:2026-12-26'
console.log('Atlanta / KATL  2026-12-26  America/New_York  盘口单位为美分')
console.log('查询范围 12-24 至 12-28，按当前配置的钱包过滤止损账本。配置和持仓状态仅代表查询时。')
console.log('当前配置 enabled =',enabled)
const db = open(require('./database/db.ts').getDatabasePath())
function entry(d,src) {
  if (!has(d,'weather_entry_claims')) return
  for (const row of d.prepare('SELECT token,status FROM weather_entry_claims WHERE key=?').all(key)) {
    ids.add(row.token)
    out(src+' 入场登记（不证明成交）',row)
  }
}
const file = path.resolve(process.env.WEATHER_DSH_DIR || '../output/weather/dsh','entry-orders.sqlite')
try {
  const d = open(file)
  try { entry(d,'DSH') } finally { d.close() }
} catch(e) { console.log('DSH 入场账本不可用',e.code) }
entry(db,'主库')
if (has(db,'polymarket_manual_trading_controls')) {
  const manual = db.prepare('SELECT asset_id,title,enabled,updated_at FROM polymarket_manual_trading_controls WHERE event_slug=?')
  for (const p of manual.all('highest-temperature-in-atlanta-on-december-26-2026')) {
    ids.add(p.asset_id)
    out('人工接管设置',p)
  }
}
const params = [wallet,start,end]
const filter = ' WHERE wallet=? AND at>=? AND at<?'
const positions = db.prepare('SELECT token,title,state,note,remaining,updated_at FROM weather_stop_positions WHERE wallet=?').all(wallet)
for (const p of positions) if (match.test(p.title)) {
  ids.add(p.token)
  out('当前止损记录',{...p,updated_at:time(p.updated_at)})
}
const span = db.prepare('SELECT min(at) a,max(at) b,count(*) n FROM weather_stop_events WHERE wallet=?').get(wallet)
out('当前钱包保留范围',{first:time(span.a),last:time(span.b),rows:span.n})
const lookup = db.prepare("SELECT token,json_extract(details,'$.marketTitle') title FROM weather_stop_events"+filter+" AND token IS NOT NULL AND json_valid(details) AND details LIKE '%Atlanta%'")
for (const r of lookup.iterate(...params)) if (match.test(r.title)) ids.add(r.token)
out('候选 token',[...ids])
const counts = {}
const events = db.prepare('SELECT id,at,token,event,details FROM weather_stop_events'+filter+' ORDER BY id')
for (const r of events.iterate(...params)) {
  if (!ids.has(r.token)) continue
  counts[r.event] = (counts[r.event] || 0) + 1
  let d
  try { d = JSON.parse(r.details) } catch { d = {note:'invalid_json'} }
  const fields = pick(d,'marketTitle holding challenger alert wake drop gap reason invalid note previousState station observedAt fahrenheit upper raw askCents bidCents percent available target shares minPrice filled remaining nextCheck reviewAfterSeconds')
  if (d.due) fields.due = time(d.due)
  for (const k of ['current','after']) if (d[k]) fields[k] = {holder:d[k].holder,rival:d[k].higher,askGap:d[k].askGap}
  for (const k of ['trend','afterTrend']) if (d[k]) fields[k] = pick(d[k],'leadCents minuteMedians speeds accelerations exitEligible')
  out([time(r.at),'#'+r.id,r.token.slice(-10),r.event].join(' '),fields)
}
db.close()
out('止损事件计数',counts)
if (!Object.keys(counts).length) console.log('未找到匹配事件。可能缺少 token 映射或记录已清理，不能据此断定未触发。')
console.log('\n服务日志（仅目标 token 异常和全局故障，跨日时间范围同上）')
async function logs() {
  const dir = process.env.STOP_LOG_DIR || '/var/log/poly-lite'
  const files = fs.readdirSync(dir).filter(n=>/^weather-stop-loss(?:-error)?(?:__[\d_-]+)?\.log(?:\.\d+)?(?:\.gz)?$/.test(n)).sort()
  if (!files.length) console.log('未找到 worker 日志')
  for (const name of files) {
    const src = fs.createReadStream(path.join(dir,name))
    const stream = name.endsWith('.gz') ? src.pipe(createGunzip()) : src
    if (stream !== src) src.on('error',e=>stream.destroy(e))
    let first, last, count = 0
    try {
      for await (const line of readline.createInterface({input:stream,crlfDelay:Infinity})) {
        const i = line.indexOf('{')
        if (i < 0) continue
        let r
        try { r = JSON.parse(line.slice(i)) } catch { continue }
        const at = Date.parse(r?.at)
        if (!(at >= start && at < end) || r.service !== 'weather-stop-loss') continue
        first ??= at
        last = at
        const global = ['discovery_failed','fatal_configuration_or_storage_error','disabled','shutdown'].includes(r.event)
        if (!global && !(ids.has(r.token) && ['position_check_failed','stop_sample_failed','entry_gtd_cancel_requested'].includes(r.event))) continue
        out(time(at)+' '+r.event,{...pick(r,'stage reason errorName errorCode httpStatus'),token:ids.has(r.token)?r.token.slice(-10):undefined})
        count++
      }
    } catch(e) { console.log('日志读取不完整',name,e.code) }
    out('日志覆盖',{name,first:time(first),last:time(last),matches:count})
  }
}
logs().catch(e=>console.log('日志目录不可用',e.code))
NODE
printf '报告已生成 %s\n' "$report"
