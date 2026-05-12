const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const nextEnvLocal = path.resolve(__dirname, '../next/.env.local')

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {}

  const env = {}
  const content = fs.readFileSync(filePath, 'utf8')
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    const match = trimmed.match(/^([\w.-]+)\s*=\s*(.*)$/)
    if (!match) continue

    let value = match[2].trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }

    env[match[1]] = value
  }

  return env
}

function hasProxy(env) {
  return Boolean(
    env.HTTPS_PROXY ||
      env.https_proxy ||
      env.HTTP_PROXY ||
      env.http_proxy ||
      env.GLOBAL_AGENT_HTTP_PROXY
  )
}

function withUseEnvProxy(nodeOptions = '') {
  const parts = nodeOptions.split(/\s+/).filter(Boolean)
  if (!parts.includes('--use-env-proxy')) parts.push('--use-env-proxy')
  return parts.join(' ')
}

if (!process.env.POLY_LITE_LOCAL_PROXY_BOOTSTRAPPED) {
  const envFromFile = loadEnvFile(nextEnvLocal)
  const env = {
    ...process.env,
    ...Object.fromEntries(
      Object.entries(envFromFile).filter(([key]) => process.env[key] === undefined)
    ),
    POLY_LITE_LOCAL_PROXY_BOOTSTRAPPED: '1',
  }

  if (hasProxy(env)) {
    env.NODE_OPTIONS = withUseEnvProxy(env.NODE_OPTIONS)
    const proxyUrl = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy
    console.log(`[local-proxy] Re-running with Node env proxy: ${proxyUrl}`)

    const result = spawnSync(process.execPath, process.argv.slice(1), {
      env,
      stdio: 'inherit',
    })

    process.exit(result.status ?? 1)
  }

  console.warn('[local-proxy] No proxy env found in shell or next/.env.local; using direct network')
}
