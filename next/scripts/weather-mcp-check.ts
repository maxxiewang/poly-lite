import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'

async function main() {
  const client = new Client({ name: 'weather-mcp-check', version: '0.1.0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', fileURLToPath(new URL('./weather-mcp.ts', import.meta.url))],
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: { WEATHER_API_BASE_URL: process.env.WEATHER_API_BASE_URL || 'http://127.0.0.1:3000' },
    stderr: 'inherit',
  })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    console.log('MCP tools:', tools.map((tool) => tool.name).join(', '))
    const calls = [
      { name: 'list_watch_candidates', arguments: { region: 'asia', minScore: 4 } },
      { name: 'get_city_context', arguments: { cityId: 6 } },
      ...(process.argv.includes('--live') ? [
        { name: 'get_market_snapshot', arguments: { cityId: 6 } },
        { name: 'get_weather_reports', arguments: { cityId: 6, limit: 3 } },
        { name: 'get_nwp_peak_outlook', arguments: { cityId: 6 } },
        { name: 'get_five_minute_review', arguments: { cityId: 6 } },
        { name: 'get_backtest_study', arguments: { cityId: 6, checkpointLocal: '16:05', thresholdCents: 80 } },
      ] : []),
    ]
    for (const call of calls) {
      const response = await client.callTool(call)
      console.log(`${call.name}: ${response.isError ? 'ERROR' : 'OK'}`)
      console.log(JSON.stringify(response.content, null, 2))
      if (response.isError) process.exitCode = 1
    }
  } finally {
    await client.close()
    await transport.close()
  }
}
main().catch(() => {
  console.error('MCP check failed; verify Node 24, installed dependencies and local Next.js availability.')
  process.exitCode = 1
})
