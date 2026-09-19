import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createTradingServer } from '../trading-mcp/server'

async function main() {
  const server = createTradingServer()
  await server.connect(new StdioServerTransport())
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => { void server.close().finally(() => process.exit(0)) })
  }
}

main().catch(() => {
  // stdout is the JSON-RPC transport.  Do not print credentials or internals.
  console.error('Trading MCP startup failed. Check dependencies and required production environment variables.')
  process.exitCode = 1
})
