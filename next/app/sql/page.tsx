'use client'
import { useState } from 'react'
import { Play, AlertCircle, Clock, Rows3, History, Trash2 } from 'lucide-react'
import { PCLayout } from '@/components/layout/PCLayout'
import { toast } from 'sonner'
import { useSQLStore } from '@/stores/sql-store'

export default function SQLConsolePage() {
  const { sql, result, error, history, setSql, setResult, setError, addToHistory, clearHistory } = useSQLStore()

  const [loading, setLoading] = useState(false)
  const [showHistory, setShowHistory] = useState(false)

  const handleExecute = async () => {
    if (!sql.trim()) return
    setLoading(true)
    setError(null)
    setResult(null)
    try {
      const res = await fetch('/api/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || '查询失败')
        return
      }
      setResult(data)
      addToHistory(sql)
    } catch (err: any) {
      setError(err?.message || '请求失败')
    } finally {
      setLoading(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      handleExecute()
    }
  }

  const handleSelectHistory = (item: { sql: string }) => {
    setSql(item.sql)
    setShowHistory(false)
    setResult(null)
    setError(null)
  }

  const handleClearHistory = () => {
    clearHistory()
    toast.success('历史已清空')
  }

  const formatValue = (val: unknown): string => {
    if (val === null || val === undefined) return 'NULL'
    if (typeof val === 'object') return JSON.stringify(val)
    return String(val)
  }

  const formatTime = (timestamp: number): string => {
    const date = new Date(timestamp)
    const now = new Date()
    const isToday = date.toDateString() === now.toDateString()
    if (isToday) {
      return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    }
    return date.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  }

  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-80px)] px-4 max-w-7xl mx-auto py-4">
        <div className="bg-surface rounded-lg shadow-sm border border-border overflow-hidden">
          <div className="p-4">
            <textarea
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="输入 SQL 查询语句..."
              className="w-full h-32 font-mono text-sm border rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
              spellCheck={false}
            />
          </div>
          <div className="px-4 pb-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="text-xs text-subtle-foreground">⌘ + Enter 执行</span>
              <button
                onClick={() => setShowHistory(!showHistory)}
                className={`flex items-center gap-1 px-2 py-1 text-xs rounded ${
                  showHistory ? 'bg-indigo-100 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300' : 'text-muted-foreground hover:bg-surface-muted dark:hover:bg-slate-800'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                历史 ({history.length})
              </button>
            </div>
            <button
              onClick={handleExecute}
              disabled={loading || !sql.trim()}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Play className="w-4 h-4" />
              {loading ? '执行中...' : '执行查询'}
            </button>
          </div>
        </div>

        {/* 历史记录面板 */}
        {showHistory && (
          <div className="bg-surface rounded-lg shadow-sm border border-border overflow-hidden">
            <div className="px-4 py-3 bg-surface-muted border-b flex items-center justify-between">
              <span className="text-sm font-medium text-muted-foreground">查询历史</span>
              {history.length > 0 && (
                <button
                  onClick={handleClearHistory}
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-red-600 dark:text-red-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  清空
                </button>
              )}
            </div>
            {history.length === 0 ? (
              <div className="p-4 text-center text-subtle-foreground text-sm">暂无历史记录</div>
            ) : (
              <div className="divide-y max-h-64 overflow-y-auto">
                {history.map((item, idx) => (
                  <div
                    key={idx}
                    onClick={() => handleSelectHistory(item)}
                    className="px-4 py-3 hover:bg-surface-muted dark:hover:bg-slate-800 cursor-pointer group"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <code className="text-xs text-muted-foreground font-mono line-clamp-2 flex-1">{item.sql}</code>
                      <span className="text-xs text-subtle-foreground whitespace-nowrap">{formatTime(item.timestamp)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg p-4 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-500 dark:text-red-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-red-800 dark:text-red-400">查询错误</p>
              <p className="text-sm text-red-600 dark:text-red-400 mt-1 font-mono">{error}</p>
            </div>
          </div>
        )}
        {result && (
          <div className="bg-surface rounded-lg shadow-sm border border-border overflow-hidden">
            <div className="px-4 py-3 bg-surface-muted border-b flex items-center gap-4 text-sm text-muted-foreground">
              <div className="flex items-center gap-1">
                <Rows3 className="w-4 h-4" />
                <span>{result.total} 行</span>
                {result.truncated && <span className="text-orange-600">(已截断至 500 行)</span>}
              </div>
              <div className="flex items-center gap-1">
                <Clock className="w-4 h-4" />
                <span>{result.duration} ms</span>
              </div>
            </div>
            {result.data.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-surface-muted border-b">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground uppercase w-12">#</th>
                      {result.columns.map((col) => (
                        <th
                          key={col}
                          className="px-3 py-2 text-left text-xs font-medium text-muted-foreground uppercase whitespace-nowrap"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-muted">
                    {result.data.map((row, idx) => (
                      <tr key={idx} className="hover:bg-surface-muted dark:hover:bg-slate-800">
                        <td className="px-3 py-2 text-subtle-foreground text-xs">{idx + 1}</td>
                        {result.columns.map((col) => {
                          const val = formatValue(row[col])
                          return (
                            <td
                              key={col}
                              className="px-3 py-2 font-mono text-xs text-muted-foreground max-w-xs cursor-pointer hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors"
                              onClick={() => {
                                navigator.clipboard.writeText(val)
                                toast.success('已复制')
                              }}
                              title="点击复制"
                            >
                              <span className="truncate block max-w-xs">{val}</span>
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-8 text-center text-muted-foreground text-sm">查询结果为空</div>
            )}
          </div>
        )}
      </div>
    </PCLayout>
  )
}
