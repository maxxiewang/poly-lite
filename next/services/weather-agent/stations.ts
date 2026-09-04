// Shared by the manual analysis page and automated entry review. Keep in sync
// with weather_agent/stations/*.json (covered by an offline contract test).
export const WEATHER_AGENT_STATIONS = [
  'ZBAA', 'ZHHH', 'ZUUU', 'ZUCK', 'ZSPD', 'ZSQD', 'RKSI', 'RKPK',
  'UUWW', 'LLBG', 'FACT', 'SAEZ', 'LEMD', 'KDAL', 'SBGR',
] as const

export function supportsWeatherAgent(station: string) {
  return (WEATHER_AGENT_STATIONS as readonly string[]).includes(station)
}
