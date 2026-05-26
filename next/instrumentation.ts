export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startWeatherScheduler } = await import('./services/weather-scheduler')
    console.log('[instrumentation] Starting weather scheduler...')
    startWeatherScheduler(15000)
  }
}
