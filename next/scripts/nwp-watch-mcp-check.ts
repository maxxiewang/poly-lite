import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'
import { weatherCities } from '../app/weather/cities'

async function main() {
  const client = new Client({ name: 'nwp-watch-check', version: '0.1.0' })
  const transport = new StdioClientTransport({
    command: '/bin/bash',
    args: [fileURLToPath(new URL('./nwp-watch-mcp.sh', import.meta.url))],
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: { ...process.env, WEATHER_API_BASE_URL: process.env.WEATHER_API_BASE_URL || 'http://127.0.0.1:3000' },
    stderr: 'inherit',
  })
  try {
    await client.connect(transport)
    const names = (await client.listTools()).tools.map((tool) => tool.name).sort()
    if (JSON.stringify(names) !== JSON.stringify(['get_nwp_city_history', 'get_nwp_model_peaks', 'get_nwp_watch_overview'])) {
      throw new Error(`工具清单不匹配: ${names.join(', ')}`)
    }
    for (const [name, args] of [
      ['get_nwp_watch_overview', {}],
      ['get_nwp_city_history', { cityId: 49 }],
      ['get_nwp_model_peaks', { cityId: 49 }],
    ] as const) {
      const response = await client.callTool({ name, arguments: args })
      const content = Array.isArray(response.content) ? response.content as Array<{ type: string; text?: string }> : []
      const text = content.find((item) => item.type === 'text')?.text
      const payload = text ? JSON.parse(text) : null
      if (response.isError || !payload) throw new Error(`${name}: ${JSON.stringify(payload)}`)
      if (name === 'get_nwp_watch_overview') {
        if (payload.cities?.length !== weatherCities.filter((city) => (city.experience.score ?? -1) >= 3).length) throw new Error(`概览城市数异常: ${payload.cities?.length}`)
        console.log(`概览 OK: ${payload.cities.length} 城；检查时间 ${payload.checkedAtUtc}`)
      } else if (name === 'get_nwp_city_history') {
        if (payload.cityId !== 49 || !payload.sources?.qweather || !payload.sources?.tomorrow) {
          throw new Error('青岛数据格式异常')
        }
        console.log(`青岛 OK: ${payload.date}；和风 ${payload.sources.qweather.captureCount} 次；Tomorrow.io ${payload.sources.tomorrow.captureCount} 次`)
      } else {
        if (payload.cityId !== 49 || !payload.sources?.ecmwf_ifs || !payload.sources?.dwd_icon || payload.historyAvailable !== false) {
          throw new Error('ECMWF/DWD摘要格式异常')
        }
        console.log(`青岛模型摘要 OK: ${payload.date}；ECMWF ${payload.sources.ecmwf_ifs.status}；DWD ${payload.sources.dwd_icon.status}；仅当前摘要`)
      }
    }
  } finally {
    await client.close()
    await transport.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'NWP MCP 自检失败')
  process.exitCode = 1
})
