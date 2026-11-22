import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'

export function createMcpHttpServer(token: string | undefined, routes: ReadonlyMap<string, () => McpServer>) {
  if (!token || token.length < 32) throw new Error('MCP bearer token must contain at least 32 characters')
  const expected = Buffer.from(`Bearer ${token}`)

  return createServer(async (request, response) => {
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

    try {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      })
      const mcp = createMcp()
      response.once('close', () => { void mcp.close() })
      await mcp.connect(transport)
      await transport.handleRequest(request, response)
    } catch {
      console.error('MCP HTTP request failed')
      if (!response.headersSent) response.writeHead(500)
      response.end()
    }
  })
}

export function listenMcpHttp(server: ReturnType<typeof createMcpHttpServer>, port: number) {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => server.close(error => process.exit(error ? 1 : 0)))
  }
  server.listen(port, '0.0.0.0', () => {
    const address = server.address()
    if (address && typeof address === 'object') console.log(`MCP listening on port ${address.port}`)
  })
}
