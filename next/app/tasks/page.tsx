'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { RefreshCw, Play, CheckCircle, AlertCircle, Clock, X, Search } from 'lucide-react'
import { PCLayout } from '@/components/layout/PCLayout'

interface Task {
  id: string
  name: string
  tag: string
  timePeriod?: string
  lastSnapshot: string | null
  traderCount: number
}

interface TaskParams {
  minTotalPositions: number
  minActivePositions: number
  minPnL: number
  minWinRate: number
}

interface Toast {
  type: 'success' | 'error'
  message: string
}

export default function TasksPage() {
  const queryClient = useQueryClient()
  const [runningTask, setRunningTask] = useState<string | null>(null)
  const [scanningTask, setScanningTask] = useState<string | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [globalParams, setGlobalParams] = useState<TaskParams>({
    minTotalPositions: 20,
    minActivePositions: 0,
    minPnL: 1000,
    minWinRate: 65,
  })

  const showToast = (type: Toast['type'], message: string) => {
    setToast({ type, message })
    setTimeout(() => setToast(null), 5000)
  }

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['tasks'],
    queryFn: async () => {
      const res = await fetch('/api/tasks/leaderboard')
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
  })

  // 官方 API 任务 - Sports
  const {
    data: officialData,
    isLoading: officialLoading,
    refetch: refetchOfficial,
  } = useQuery({
    queryKey: ['official-tasks'],
    queryFn: async () => {
      const res = await fetch('/api/tasks/leaderboard/official')
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
  })

  // 官方 API 任务 - Weather
  const {
    data: weatherOfficialData,
    isLoading: weatherOfficialLoading,
    refetch: refetchWeatherOfficial,
  } = useQuery({
    queryKey: ['weather-official-tasks'],
    queryFn: async () => {
      const res = await fetch('/api/tasks/leaderboard/official?category=weather')
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
  })

  // 官方 API 采集
  const officialMutation = useMutation({
    mutationFn: async (taskId: string) => {
      const res = await fetch('/api/tasks/leaderboard/official', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId }),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || '执行失败')
      }
      return res.json()
    },
    onMutate: (taskId) => {
      setRunningTask(taskId)
    },
    onSuccess: (data) => {
      showToast('success', `采集完成: ${data.count} 条`)
      queryClient.invalidateQueries({ queryKey: ['official-tasks'] })
    },
    onError: (error) => {
      showToast('error', `采集失败: ${error.message}`)
    },
    onSettled: () => {
      setRunningTask(null)
    },
  })

  // 官方 API 扫描 - Sports
  const officialScanMutation = useMutation({
    mutationFn: async ({ timePeriod, limit }: { timePeriod: string; limit?: number }) => {
      const res = await fetch('/api/tasks/leaderboard/official/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timePeriod, category: 'sports', limit }),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || '扫描失败')
      }
      return res.json()
    },
    onMutate: ({ timePeriod }) => {
      setScanningTask(`sports-${timePeriod}`)
    },
    onSuccess: (data) => {
      showToast('success', `扫描完成: 成功 ${data.success}, 跳过 ${data.skipped}, 失败 ${data.error}`)
    },
    onError: (error) => {
      showToast('error', `扫描失败: ${error.message}`)
    },
    onSettled: () => {
      setScanningTask(null)
    },
  })

  // 官方 API 扫描 - Weather
  const weatherOfficialScanMutation = useMutation({
    mutationFn: async ({ timePeriod, limit }: { timePeriod: string; limit?: number }) => {
      const res = await fetch('/api/tasks/leaderboard/official/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timePeriod, category: 'weather', limit }),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || '扫描失败')
      }
      return res.json()
    },
    onMutate: ({ timePeriod }) => {
      setScanningTask(`weather-${timePeriod}`)
    },
    onSuccess: (data) => {
      showToast('success', `Weather扫描完成: 成功 ${data.success}, 跳过 ${data.skipped}, 失败 ${data.error}`)
      queryClient.invalidateQueries({ queryKey: ['weather-official-tasks'] })
    },
    onError: (error) => {
      showToast('error', `Weather扫描失败: ${error.message}`)
    },
    onSettled: () => {
      setScanningTask(null)
    },
  })

  const runMutation = useMutation({
    mutationFn: async (taskId: string) => {
      const res = await fetch('/api/tasks/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, ...globalParams }),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || '执行失败')
      }
      return res.json()
    },
    onMutate: (taskId) => {
      setRunningTask(taskId)
    },
    onSuccess: (data) => {
      showToast('success', `采集完成: ${data.count} 条数据`)
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
    },
    onError: (error) => {
      showToast('error', `采集失败: ${error.message}`)
    },
    onSettled: () => {
      setRunningTask(null)
    },
  })

  // 扫描全部用户
  const scanMutation = useMutation({
    mutationFn: async ({ category, limit }: { category: string; limit?: number }) => {
      const res = await fetch('/api/tasks/leaderboard/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, limit }),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || '扫描失败')
      }
      return res.json()
    },
    onMutate: ({ category }) => {
      setScanningTask(category)
    },
    onSuccess: (data) => {
      showToast('success', `扫描完成: 成功 ${data.success}, 跳过 ${data.skipped}, 失败 ${data.error}`)
    },
    onError: (error) => {
      showToast('error', `扫描失败: ${error.message}`)
    },
    onSettled: () => {
      setScanningTask(null)
    },
  })

  const tasks: Task[] = data?.tasks || []
  const officialTasks: Task[] = officialData?.tasks || []
  const weatherOfficialTasks: Task[] = weatherOfficialData?.tasks || []

  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-80px)] max-w-7xl mx-auto px-4 py-4 space-y-6">
        {/* Toast 通知 */}
        {toast && (
          <div
            className={`fixed top-4 right-4 z-50 flex items-center gap-2 px-4 py-3 rounded-lg shadow-lg ${
              toast.type === 'success'
                ? 'bg-green-50 text-green-800 border border-green-200'
                : 'bg-red-50 text-red-800 border border-red-200'
            }`}
          >
            {toast.type === 'success' ? <CheckCircle className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
            <span className="text-sm font-medium">{toast.message}</span>
            <button onClick={() => setToast(null)} className="ml-2 hover:opacity-70">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {/* 左右布局 */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* 左侧：Analytics 排行榜 */}
          <div className="bg-white rounded-lg shadow-sm p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-3">
                <Clock className="w-6 h-6 text-primary-600" />
                <h1 className="text-xl font-bold text-gray-900">Analytics任务</h1>
                <span className="text-sm text-gray-400">排行榜数据采集</span>
              </div>
              <button
                onClick={() => refetch()}
                disabled={isLoading}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-sm bg-gray-100 text-gray-700 rounded hover:bg-gray-200"
              >
                <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
                刷新
              </button>
            </div>

            {/* 全局参数配置 */}
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
              <h3 className="text-sm font-semibold text-gray-900 mb-3">全局采集参数</h3>
              <div className="grid grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs text-gray-600 mb-1">最小总交易数</label>
                  <input
                    type="number"
                    value={globalParams.minTotalPositions}
                    onChange={(e) =>
                      setGlobalParams((prev) => ({ ...prev, minTotalPositions: parseInt(e.target.value) || 0 }))
                    }
                    className="w-full px-2 py-1.5 text-sm border rounded focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1">最小活跃持仓</label>
                  <input
                    type="number"
                    value={globalParams.minActivePositions}
                    onChange={(e) =>
                      setGlobalParams((prev) => ({ ...prev, minActivePositions: parseInt(e.target.value) || 0 }))
                    }
                    className="w-full px-2 py-1.5 text-sm border rounded focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1">最小总盈利($)</label>
                  <input
                    type="number"
                    value={globalParams.minPnL}
                    onChange={(e) => setGlobalParams((prev) => ({ ...prev, minPnL: parseInt(e.target.value) || 0 }))}
                    className="w-full px-2 py-1.5 text-sm border rounded focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1">最小胜率(%)</label>
                  <input
                    type="number"
                    value={globalParams.minWinRate}
                    onChange={(e) =>
                      setGlobalParams((prev) => ({ ...prev, minWinRate: parseInt(e.target.value) || 0 }))
                    }
                    className="w-full px-2 py-1.5 text-sm border rounded focus:ring-1 focus:ring-blue-500"
                  />
                </div>
              </div>
            </div>

            {/* 任务列表 */}
            <div className="space-y-3">
              {isLoading ? (
                <div className="text-center py-8 text-gray-500">
                  <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2" />
                  加载中...
                </div>
              ) : tasks.length === 0 ? (
                <div className="text-center py-8 text-gray-500">暂无任务</div>
              ) : (
                tasks.map((task) => (
                  <div key={task.id} className="border rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                      <span className="font-medium text-gray-900">{task.name}</span>
                      <div className="flex items-center gap-4 text-xs text-gray-500">
                        {task.lastSnapshot ? (
                          <>
                            <span className="flex items-center gap-1 text-green-600">
                              <CheckCircle className="w-3 h-3" />
                              {task.lastSnapshot}
                            </span>
                            <span>{task.traderCount} 用户</span>
                          </>
                        ) : (
                          <span className="flex items-center gap-1 text-gray-400">
                            <AlertCircle className="w-3 h-3" />
                            从未执行
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => runMutation.mutate(task.id)}
                        disabled={runningTask !== null || scanningTask !== null}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium ${
                          runningTask === task.id
                            ? 'bg-gray-100 text-gray-400'
                            : 'bg-primary-600 text-white hover:bg-primary-700'
                        }`}
                      >
                        {runningTask === task.id ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            采集中...
                          </>
                        ) : (
                          <>
                            <Play className="w-4 h-4" />
                            采集排行榜
                          </>
                        )}
                      </button>
                      <button
                        onClick={() => scanMutation.mutate({ category: task.tag })}
                        disabled={runningTask !== null || scanningTask !== null || !task.lastSnapshot}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium ${
                          scanningTask === task.tag
                            ? 'bg-gray-100 text-gray-400'
                            : !task.lastSnapshot
                            ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                            : 'bg-blue-600 text-white hover:bg-blue-700'
                        }`}
                        title={!task.lastSnapshot ? '请先采集排行榜' : '扫描全部用户并生成画像'}
                      >
                        {scanningTask === task.tag ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            扫描中...
                          </>
                        ) : (
                          <>
                            <Search className="w-4 h-4" />
                            全量扫描
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 右侧：官方 API 排行榜 */}
          <div className="bg-white rounded-lg shadow-sm p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-3">
                <Clock className="w-6 h-6 text-blue-600" />
                <h2 className="text-xl font-bold text-gray-900">官方 API 排行榜</h2>
                <span className="text-sm text-gray-400">data-api.polymarket.com</span>
              </div>
              <button
                onClick={() => refetchOfficial()}
                disabled={officialLoading}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-sm bg-gray-100 text-gray-700 rounded hover:bg-gray-200"
              >
                <RefreshCw className={`w-4 h-4 ${officialLoading ? 'animate-spin' : ''}`} />
                刷新
              </button>
            </div>
            <div className="space-y-3">
              {officialLoading ? (
                <div className="text-center py-8 text-gray-500">
                  <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2" />
                  加载中...
                </div>
              ) : officialTasks.filter((t: any) => t.category === 'sports').length === 0 ? (
                <div className="text-center py-8 text-gray-500">暂无任务</div>
              ) : (
                officialTasks.filter((t: any) => t.category === 'sports').map((task) => (
                  <div key={task.id} className="border rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-gray-900">{task.name}</span>
                      </div>
                      <div className="flex items-center gap-4 text-xs text-gray-500">
                        {task.lastSnapshot ? (
                          <>
                            <span className="flex items-center gap-1 text-green-600">
                              <CheckCircle className="w-3 h-3" />
                              {task.lastSnapshot}
                            </span>
                            <span>{task.traderCount} 用户</span>
                          </>
                        ) : (
                          <span className="flex items-center gap-1 text-gray-400">
                            <AlertCircle className="w-3 h-3" />
                            从未执行
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => officialMutation.mutate(task.id)}
                        disabled={runningTask !== null || scanningTask !== null}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium ${
                          runningTask === task.id
                            ? 'bg-gray-100 text-gray-400'
                            : 'bg-blue-600 text-white hover:bg-blue-700'
                        }`}
                      >
                        {runningTask === task.id ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            采集中...
                          </>
                        ) : (
                          <>
                            <Play className="w-4 h-4" />
                            采集排行榜
                          </>
                        )}
                      </button>
                      <button
                        onClick={() => officialScanMutation.mutate({ timePeriod: task.timePeriod! })}
                        disabled={runningTask !== null || scanningTask !== null || !task.lastSnapshot}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium ${
                          scanningTask === `sports-${task.timePeriod}`
                            ? 'bg-gray-100 text-gray-400'
                            : !task.lastSnapshot
                            ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                            : 'bg-green-600 text-white hover:bg-green-700'
                        }`}
                        title={!task.lastSnapshot ? '请先采集排行榜' : '扫描全部用户并生成画像'}
                      >
                        {scanningTask === `sports-${task.timePeriod}` ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            扫描中...
                          </>
                        ) : (
                          <>
                            <Search className="w-4 h-4" />
                            全量扫描
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Weather 官方 API 排行榜 */}
        <div className="bg-white rounded-lg shadow-sm p-6 mt-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <Clock className="w-6 h-6 text-cyan-600" />
              <h2 className="text-xl font-bold text-gray-900">Weather 官方 API 排行榜</h2>
              <span className="text-sm text-gray-400">data-api.polymarket.com</span>
            </div>
            <button
              onClick={() => refetchWeatherOfficial()}
              disabled={weatherOfficialLoading}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-sm bg-gray-100 text-gray-700 rounded hover:bg-gray-200"
            >
              <RefreshCw className={`w-4 h-4 ${weatherOfficialLoading ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
          <div className="space-y-3">
            {weatherOfficialLoading ? (
              <div className="text-center py-8 text-gray-500">
                <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2" />
                加载中...
              </div>
            ) : weatherOfficialTasks.length === 0 ? (
              <div className="text-center py-8 text-gray-500">暂无任务</div>
            ) : (
              weatherOfficialTasks.map((task) => (
                <div key={task.id} className="border rounded-lg p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-gray-900">{task.name}</span>
                    </div>
                    <div className="flex items-center gap-4 text-xs text-gray-500">
                      {task.lastSnapshot ? (
                        <>
                          <span className="flex items-center gap-1 text-green-600">
                            <CheckCircle className="w-3 h-3" />
                            {task.lastSnapshot}
                          </span>
                          <span>{task.traderCount} 用户</span>
                        </>
                      ) : (
                        <span className="flex items-center gap-1 text-gray-400">
                          <AlertCircle className="w-3 h-3" />
                          从未执行
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => officialMutation.mutate(task.id)}
                      disabled={runningTask !== null || scanningTask !== null}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium ${
                        runningTask === task.id
                          ? 'bg-gray-100 text-gray-400'
                          : 'bg-cyan-600 text-white hover:bg-cyan-700'
                      }`}
                    >
                      {runningTask === task.id ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          采集中...
                        </>
                      ) : (
                        <>
                          <Play className="w-4 h-4" />
                          采集排行榜
                        </>
                      )}
                    </button>
                    <button
                      onClick={() => weatherOfficialScanMutation.mutate({ timePeriod: task.timePeriod! })}
                      disabled={runningTask !== null || scanningTask !== null || !task.lastSnapshot}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium ${
                        scanningTask === `weather-${task.timePeriod}`
                          ? 'bg-gray-100 text-gray-400'
                          : !task.lastSnapshot
                          ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                          : 'bg-green-600 text-white hover:bg-green-700'
                      }`}
                      title={!task.lastSnapshot ? '请先采集排行榜' : '扫描全部用户并生成画像'}
                    >
                      {scanningTask === `weather-${task.timePeriod}` ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          扫描中...
                        </>
                      ) : (
                        <>
                          <Search className="w-4 h-4" />
                          全量扫描
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* 说明 */}
        <div className="bg-gray-50 rounded-lg p-4 text-sm text-gray-600">
          <h3 className="font-medium text-gray-900 mb-2">📋 说明</h3>
          <ul className="space-y-1 text-xs">
            <li>
              • <strong>采集排行榜</strong>：拉取排行榜数据，按天快照存储
            </li>
            <li>
              • <strong>全量扫描</strong>：对排行榜全部用户执行持仓采集和 Smart Score 计算
            </li>
            <li>• 扫描会自动跳过套利账号和无 Sports 持仓的用户</li>
            <li>• 官方 API 排行榜每次采集 1000 个用户（分 20 次请求）</li>
          </ul>
        </div>
      </div>
    </PCLayout>
  )
}
