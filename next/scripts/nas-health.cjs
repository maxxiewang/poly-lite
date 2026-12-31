const { execFileSync } = require('node:child_process')
const { apps } = require('../ecosystem.nas.config.js')
const list = JSON.parse(execFileSync('pm2', ['jlist'], { encoding: 'utf8', timeout: 8000 }))
const offline = apps.filter(({ name }) => !list.some(p => p.name === name && p.pm2_env.status === 'online'))
if (offline.length) {
  console.error('Offline:', offline.map(p => p.name).join(', '))
  process.exitCode = 1
}
