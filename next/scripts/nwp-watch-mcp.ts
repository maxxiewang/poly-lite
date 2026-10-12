import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createNwpWatchServer } from '../nwp-watch-mcp/server'

async function main() {
  const server = createNwpWatchServer()
  await server.connect(new StdioServerTransport())
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => { void server.close().finally(() => process.exit(0)) })
  }
}

main().catch(() => {
  console.error('NWP watch MCP startup failed. Check Node 24 and local API origin.')
  process.exitCode = 1
})
