import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createWeatherServer } from '../weather-mcp/server'

async function main() {
  const server = createWeatherServer()
  await server.connect(new StdioServerTransport())
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => { void server.close().finally(() => process.exit(0)) })
  }
}

main().catch(() => {
  // stdout belongs exclusively to MCP JSON-RPC. Do not print environment or URLs.
  console.error('Weather MCP startup failed. Check the local API origin and installed dependencies.')
  process.exitCode = 1
})
