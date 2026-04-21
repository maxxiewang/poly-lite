'use client'

import { useQuery } from '@tanstack/react-query'
import { RefreshCw, Clock, Cloud } from 'lucide-react'
import { PCLayout } from '@/components/layout/PCLayout'

interface SchedulerStatus {
  isRunning: boolean
  lastRunAt?: string
  logs: Array<{
    timestamp: string
    status: 'running' | 'success' | 'error'
    message: string
    details?: any
  }>
}

export default function SchedulerPage() {
  const {
    data: status,
    isLoading,
    refetch,
  } = useQuery<SchedulerStatus>({
    queryKey: ['scheduler-status', 'auto_collect'],
    queryFn: async () => {
      const res = await fetch(`/api/scheduler?type=auto_collect`)
      if (!res.ok) throw new Error('获取状态失败')
      return res.json()
    },
    refetchInterval: (query) => (query.state.data?.isRunning ? 5000 : false),
  })

  if (isLoading) {
    return (
      <PCLayout>
        <div className="flex items-center justify-center h-screen">
          <RefreshCw className="w-8 h-8 animate-spin text-primary-600" />
        </div>
      </PCLayout>
    )
  }

  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-80px)] container mx-auto p-6 max-w-6xl">
        {/* 任务卡片 */}
        <div className="bg-white rounded-lg shadow-sm p-6 mb-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Cloud className="w-8 h-8 text-primary-600" />
              <div>
                <h1 className="text-xl font-bold text-gray-900">天气数据采集</h1>
                <p className="text-sm text-gray-500">
                  每 5 分钟采集锚点 METAR 数据及城市天气预测（由 PM2 独立进程管理）
                </p>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <div
                  className={`w-3 h-3 rounded-full ${status?.isRunning ? 'bg-green-500 animate-pulse' : 'bg-gray-300'}`}
                />
                <span className="text-sm font-medium text-gray-700">{status?.isRunning ? '运行中' : '已停止'}</span>
                <span className="text-xs text-gray-400 ml-1">(PM2)</span>
              </div>
              <span className="text-xs text-gray-500 bg-gray-100 px-3 py-2 rounded-lg">由 PM2 独立进程管理</span>
              <button onClick={() => refetch()} className="p-2 text-gray-500 hover:bg-gray-100 rounded-lg">
                <RefreshCw className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* 执行日志 */}
        <div className="bg-white rounded-lg shadow-sm p-6">
          <div className="flex items-center gap-2 mb-4">
            <Clock className="w-5 h-5 text-gray-600" />
            <h2 className="text-lg font-semibold text-gray-900">执行日志</h2>
            <span className="text-sm text-gray-500">（最近 50 条）</span>
          </div>
          {!status?.logs?.length ? (
            <div className="text-center py-12 text-gray-400">暂无执行记录</div>
          ) : (
            <div className="space-y-2 max-h-[500px] overflow-y-auto">
              {status.logs.map((log, i) => (
                <div
                  key={i}
                  className={`p-3 rounded-lg border ${
                    log.status === 'success'
                      ? 'bg-green-50 border-green-200'
                      : log.status === 'error'
                      ? 'bg-red-50 border-red-200'
                      : 'bg-blue-50 border-blue-200'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`w-2 h-2 rounded-full mt-1.5 ${
                        log.status === 'success'
                          ? 'bg-green-500'
                          : log.status === 'error'
                          ? 'bg-red-500'
                          : 'bg-blue-500'
                      }`}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-gray-900">{log.message}</span>
                        <span className="text-xs text-gray-500">{new Date(log.timestamp).toLocaleString('zh-CN')}</span>
                      </div>
                      {log.details && (
                        <pre className="text-xs text-gray-600 mt-1 overflow-x-auto">
                          {typeof log.details === 'string' ? log.details : JSON.stringify(log.details, null, 2)}
                        </pre>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </PCLayout>
  )
}
