const { names, env } = require('./config/runtime.cjs').runtime('nas')
const scripts = {
  'weather-dsh': 'weather-dsh-worker.ts',
  'weather-entry': 'weather-entry-worker.ts',
  'weather-stop-loss': 'weather-stop-loss-worker.ts',
  'qweather-archive': 'qweather-archive.ts',
  'tomorrow-hourly-archive': 'tomorrow-hourly-archive.ts',
  'madis-archive': 'madis-archive.ts',
  'sports-middle-live': 'sports-middle-live.ts',
}
const apps = names.map(name => {
  const trading = name === 'weather-entry' || name === 'weather-dsh' || name === 'weather-stop-loss'
  return {
    name, cwd: __dirname, script: process.execPath, interpreter: 'none', exec_mode: 'fork', instances: 1,
    args: [
      ...(trading ? ['--env-file-if-exists=/run/worker-secrets/trading.env'] : []),
      '--import', 'tsx', 'scripts/' + scripts[name],
      ...(name === 'sports-middle-live' ? ['--watch'] : []),
    ],
    env: { ...env, NODE_ENV: 'production' },
    restart_delay: 5000, kill_timeout: name === 'weather-dsh' ? 150000 : 60000,
    out_file: '/dev/null', error_file: '/dev/null',
  }
})
// Keep the container healthy when a maintenance profile suspends all jobs.
if (!apps.length) apps.push({
  name: 'maintenance', script: process.execPath, interpreter: 'none',
  args: ['-e', 'setInterval(()=>{},3600000)'],
})
module.exports = { apps }
