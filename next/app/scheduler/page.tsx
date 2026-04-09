'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { RefreshCw, Play, Square, Clock, Users, Calendar } from 'lucide-react'
import { toast } from 'sonner'
import { PCLayout } from '@/components/layout/PCLayout'

type TaskType = 'auto_collect' | 'profile_refresh' | 'official_leaderboard'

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

const TASK_CONFIG = {
  auto_collect: {
    name: '比赛数据采集',
    desc: '每 30 分钟自动采集未来 35 分钟内开始的比赛数据（由 PM2 独立进程管理）',
    icon: Calendar,
    pm2Managed: true,
  },
  profile_refresh: {
    name: '用户画像刷新',
    desc: '每天 4:00 强制刷新所有用户画像（由 PM2 独立进程管理）',
    icon: Users,
    pm2Managed: true,
  },
  official_leaderboard: {
    name: '官方排行榜采集',
    desc: '日榜 02:00 / 周榜 周一 01:00 / 月榜 1日 02:00（由 PM2 独立进程管理）',
    icon: Users,
    pm2Managed: true,
  },
}

export default function SchedulerPage() {
  const [activeTab, setActiveTab] = useState<TaskType>('auto_collect')
  const queryClient = useQueryClient()

  const {
    data: status,
    isLoading,
    refetch,
  } = useQuery<SchedulerStatus>({
    queryKey: ['scheduler-status', activeTab],
    queryFn: async () => {
      const res = await fetch(`/api/scheduler?type=${activeTab}`)
      if (!res.ok) throw new Error('获取状态失败')
      return res.json()
    },
    refetchInterval: (query) => (query.state.data?.isRunning ? 5000 : false),
  })

  const toggleMutation = useMutation({
    mutationFn: async (action: 'start' | 'stop') => {
      const res = await fetch('/api/scheduler', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: activeTab, action }),
      })
      if (!res.ok) throw new Error('操作失败')
      return res.json()
    },
    onSuccess: (data) => {
      toast.success(data.message)
      refetch()
    },
    onError: (error: any) => toast.error(error.message),
  })

  const config = TASK_CONFIG[activeTab]
  const Icon = config.icon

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
        {/* Tab 切换 */}
        <div className="flex gap-2 mb-6">
          {(Object.keys(TASK_CONFIG) as TaskType[]).map((type) => {
            const cfg = TASK_CONFIG[type]
            const TabIcon = cfg.icon
            return (
              <button
                key={type}
                onClick={() => setActiveTab(type)}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-colors ${
                  activeTab === type ? 'bg-primary-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50 border'
                }`}
              >
                <TabIcon className="w-4 h-4" />
                {cfg.name}
              </button>
            )
          })}
        </div>

        {/* 任务卡片 */}
        <div className="bg-white rounded-lg shadow-sm p-6 mb-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Icon className="w-8 h-8 text-primary-600" />
              <div>
                <h1 className="text-xl font-bold text-gray-900">{config.name}</h1>
                <p className="text-sm text-gray-500">{config.desc}</p>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <div
                  className={`w-3 h-3 rounded-full ${status?.isRunning ? 'bg-green-500 animate-pulse' : 'bg-gray-300'}`}
                />
                <span className="text-sm font-medium text-gray-700">{status?.isRunning ? '运行中' : '已停止'}</span>
                {config.pm2Managed && <span className="text-xs text-gray-400 ml-1">(PM2)</span>}
              </div>
              {config.pm2Managed ? (
                <span className="text-xs text-gray-500 bg-gray-100 px-3 py-2 rounded-lg">由 PM2 独立进程管理</span>
              ) : (
                <button
                  onClick={() => toggleMutation.mutate(status?.isRunning ? 'stop' : 'start')}
                  disabled={toggleMutation.isPending}
                  className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-colors ${
                    status?.isRunning
                      ? 'bg-red-600 hover:bg-red-700 text-white'
                      : 'bg-green-600 hover:bg-green-700 text-white'
                  } disabled:opacity-50`}
                >
                  {status?.isRunning ? (
                    <>
                      <Square className="w-4 h-4" />
                      停止
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4" />
                      启动
                    </>
                  )}
                </button>
              )}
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
