const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { parseDocument } = require('yaml')
const { z } = require('zod')
const positive = z.number().positive()
const cents = positive.lt(100)
const strategy = z.strictObject({
  WEATHER_ENTRY_MAX_PRICE_CENTS: cents.max(95),
  WEATHER_ENTRY_MAX_SPREAD_CENTS: cents,
  WEATHER_ENTRY_MAX_SPEND_USD: positive,
  WEATHER_ENTRY_GTD_SHARES: positive,
  WEATHER_ENTRY_REGULAR_USD: positive,
  WEATHER_ENTRY_REGULAR_GTD_SHARES: positive,
  WEATHER_DSH_TRIGGER_ASK_CENTS: cents,
  WEATHER_DSH_MODEL: z.string().trim().min(1),
  WEATHER_DSH_MAX_PRICE_CENTS: cents,
  WEATHER_DSH_EARLY_FAK_AMOUNT_USD: positive,
  WEATHER_DSH_EARLY_GTD_SHARES: positive,
  WEATHER_DSH_FAK_AMOUNT_USD: positive,
  WEATHER_DSH_GTD_SHARES: positive,
  WEATHER_DSH_HIGH_ASK_FAK_AMOUNT_USD: positive,
  WEATHER_DSH_HIGH_ASK_GTD_SHARES: positive,
})
function profile(cloud) {
  const flag = cloud ? z.boolean().nullable() : z.boolean()
  return z.strictObject({
    workers: z.strictObject({
      'weather-dsh': z.boolean(),
      'weather-entry': z.boolean(),
      'weather-stop-loss': flag,
      'qweather-archive': z.boolean(),
      'tomorrow-hourly-archive': z.boolean(),
      'madis-archive': z.boolean(),
      'sports-middle-live': z.boolean(),
    }),
    dshAnalysisEnabled: flag,
    dshOrdersEnabled: flag,
    entryOrdersEnabled: z.boolean(),
    strategy: cloud ? strategy.partial() : strategy,
  })
}
const schema = z.strictObject({ cloud: profile(true), nas: profile(false) })

function readConfig(text = readFileSync(join(__dirname, 'runtime.yaml'), 'utf8')) {
  const doc = parseDocument(text, { uniqueKeys: true })
  const issue = doc.errors[0] ?? doc.warnings[0]
  if (issue) throw new Error('runtime.yaml: ' + issue.message)
  return doc.toJS({ maxAliasCount: 0 })
}

function runtime(target, source = readConfig()) {
  if (target !== 'cloud' && target !== 'nas') throw Error('Unknown deployment target')
  const { cloud, nas } = schema.parse(source)
  // A new image cannot stop an older deployment. Switch the old host off first.
  if (nas.dshOrdersEnabled && cloud.dshOrdersEnabled !== false)
    throw Error('Set cloud.dshOrdersEnabled=false before enabling NAS orders')
  if (nas.workers['weather-stop-loss'] && cloud.workers['weather-stop-loss'] !== false)
    throw Error('Disable cloud weather-stop-loss before enabling NAS stop loss')
  if (nas.entryOrdersEnabled && cloud.entryOrdersEnabled) throw Error('Disable cloud mechanical orders before enabling NAS orders')
  if (nas.dshOrdersEnabled || cloud.dshOrdersEnabled) throw Error('DSH order entry retired')
  const config = target === 'cloud' ? cloud : nas
  const { workers } = config
  const values = {
    ...config.strategy,
    WEATHER_DSH_ANALYSIS_ENABLED: workers['weather-dsh'] && config.dshAnalysisEnabled,
    WEATHER_DSH_ORDERS_ENABLED: false,
    WEATHER_ENTRY_ORDERS_ENABLED: workers['weather-entry'] && config.entryOrdersEnabled,
    WEATHER_STOP_LOSS_ENABLED: workers['weather-stop-loss'],
  }
  // Null keeps the existing cloud process / .env.production setting during migration.
  const env = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null).map(([k,v]) => [k, String(v)]))
  const names = Object.keys(workers).filter(name => workers[name] !== false)
  return { names, env, workers }
}
module.exports = { runtime, readConfig }
if (require.main === module) console.log(runtime(process.argv[2]).names.join(' '))
