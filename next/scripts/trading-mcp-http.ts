import { createMcpHttpServer, listenMcpHttp } from '../mcp/http'
import { TradingBackend } from '../trading-mcp/backend'
import { createTradingServer } from '../trading-mcp/server'

const backend = new TradingBackend()
const routes = new Map([
  ['/mcp', () => createTradingServer(backend, { requireLiveForCancellation: true })],
])

listenMcpHttp(createMcpHttpServer(process.env.TRADING_MCP_TOKEN, routes), 3100)
