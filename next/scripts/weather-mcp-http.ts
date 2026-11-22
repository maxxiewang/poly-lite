import { createMcpHttpServer, listenMcpHttp } from '../mcp/http'
import { NwpWatchBackend } from '../nwp-watch-mcp/backend'
import { createNwpWatchServer } from '../nwp-watch-mcp/server'
import { WeatherBackend } from '../weather-mcp/backend'
import { createWeatherServer } from '../weather-mcp/server'

const weatherBackend = new WeatherBackend()
const nwpBackend = new NwpWatchBackend()
const routes = new Map([
  ['/mcp', () => createWeatherServer(weatherBackend)],
  ['/nwp/mcp', () => createNwpWatchServer(nwpBackend)],
])

listenMcpHttp(createMcpHttpServer(process.env.WEATHER_MCP_TOKEN, routes), Number(process.env.WEATHER_MCP_PORT ?? 3100))
