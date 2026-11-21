import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { NwpWatchBackend } from '../nwp-watch-mcp/backend'
import { createNwpWatchServer } from '../nwp-watch-mcp/server'
import { WeatherBackend } from '../weather-mcp/backend'
import { createWeatherServer } from '../weather-mcp/server'

function main() {
  const token = process.env.WEATHER_MCP_TOKEN
  if (!token || token.length < 32) throw new Error('WEATHER_MCP_TOKEN must contain at least 32 characters')
  const expected = Buffer.from(`Bearer ${token}`)
  const weatherBackend = new WeatherBackend()
  const nwpBackend = new NwpWatchBackend()
  const routes = new Map([
    ['/mcp', () => createWeatherServer(weatherBackend)],
    ['/nwp/mcp', () => createNwpWatchServer(nwpBackend)],
  ])

  const httpServer = createServer(async (request, response) => {
    const createMcp = routes.get(request.url ?? '')
    if (!createMcp) {
      response.writeHead(404).end()
      return
    }

    const authorization = Buffer.from(request.headers.authorization ?? '')
    if (authorization.length !== expected.length || !timingSafeEqual(authorization, expected)) {
      response.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end()
      return
    }
    if (request.headers.origin) {
      response.writeHead(403).end()
      return
    }

    // Both read-only servers work without session state or server-initiated messages.
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })
    const mcp = createMcp()
    response.once('close', () => { void mcp.close() })
    try {
      await mcp.connect(transport)
      await transport.handleRequest(request, response)
    } catch {
      console.error('Weather MCP request failed')
      if (!response.headersSent) response.writeHead(500)
      response.end()
    }
  })
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => httpServer.close())
  }
  httpServer.listen(3100, '0.0.0.0', () => console.log('Weather MCP listening on port 3100'))
}

main()
