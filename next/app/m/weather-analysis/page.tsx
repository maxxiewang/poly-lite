'use client'

import { RefreshCw } from 'lucide-react'

import { MobileWeatherAnalysisCard } from '@/components/mobile/MobileWeatherAnalysisCard'
import { useWeatherAnalysis } from '@/app/weather-analysis/useWeatherAnalysis'

export default function MobileWeatherAnalysisPage() {
  const weather = useWeatherAnalysis()

  return (
    <div className="flex min-h-full w-full min-w-0 flex-col overflow-x-hidden bg-slate-50">
      <div className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-slate-950">天气分析</h1>
            <p className="mt-0.5 truncate text-xs text-slate-500">盘口、METAR、模型与 AI 解读</p>
          </div>
          <button
            type="button"
            onClick={() => weather.setAllExpanded(!weather.allExpanded)}
            className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 active:border-teal-200 active:text-teal-700"
          >
            {weather.allExpanded ? '全部折叠' : '全部展开'}
          </button>
        </div>
      </div>

      <div className="min-w-0 flex-1 px-3 py-3">
        {weather.error ? (
          <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-sm text-rose-700">
            {weather.error}
          </div>
        ) : null}

        <div className="grid min-w-0 gap-3">
          {weather.cities.map((city) => {
            const card = weather.getDisplayCard(city)
            const expanded = weather.expandedMap[city.id] ?? false

            return (
              <MobileWeatherAnalysisCard
                key={`${city.id}-${card.href}`}
                city={city}
                card={card}
                expanded={expanded}
                onToggle={() => weather.toggleExpanded(city.id)}
                onRefresh={() => void weather.fetchCityCard(city.id)}
                onLoadTomorrow={() => void weather.loadTomorrowForecast(city.id)}
                onToggleTomorrowTracking={() => void weather.toggleTomorrowTracking(city.id)}
                onRefreshNwp={() => void weather.loadNwpAnalysis(city.id, true)}
                onAnalyzeTrend={() => void weather.runTrendAnalysis(city.id)}
                localDate={weather.currentDates[city.id]}
                localTime={weather.currentTimes[city.id]}
                loading={Boolean(weather.refreshingMap[city.id])}
                error={!weather.refreshingMap[city.id] && !card.success ? card.error || '暂无盘口数据' : null}
                tomorrowLoading={Boolean(weather.tomorrowLoadingMap[city.id])}
                tomorrowError={weather.tomorrowErrorMap[city.id] ?? null}
                tomorrowData={weather.tomorrowDataMap[city.id] ?? null}
                tomorrowTracked={Boolean(weather.tomorrowTrackedMap[city.id])}
                tomorrowTrackingLoading={Boolean(weather.tomorrowTrackingLoadingMap[city.id])}
                tomorrowTrackedCity={weather.tomorrowTrackedMap[city.id] ?? null}
                tomorrowHistory={weather.tomorrowHistoryMap[city.id] ?? []}
                metarLoading={Boolean(weather.metarLoadingMap[city.id])}
                metarError={weather.metarErrorMap[city.id] ?? null}
                metarRows={weather.metarRowsMap[city.id] ?? null}
                nwpData={weather.nwpDataMap[city.id] ?? null}
                nwpLoading={Boolean(weather.nwpLoadingMap[city.id])}
                nwpError={weather.nwpErrorMap[city.id] ?? null}
                trendLoading={Boolean(weather.trendLoadingMap[city.id])}
                trendError={weather.trendErrorMap[city.id] ?? null}
                trendData={weather.trendDataMap[city.id] ?? null}
              />
            )
          })}
        </div>

        {!weather.cities.length ? (
          <div className="flex h-40 items-center justify-center text-sm text-slate-500">
            <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
            加载中...
          </div>
        ) : null}
      </div>
    </div>
  )
}
