'use client'

import { useEffect, useState, useCallback } from 'react'
import { FileText, Download, RefreshCw, AlertCircle, ChevronLeft, ChevronRight } from 'lucide-react'
import { PCLayout } from '@/components/layout/PCLayout'

interface LogFile {
  name: string
  size: number
  modified: Date
  isCompressed: boolean
}

interface LogContent {
  filename: string
  size: number
  modified: Date
  totalLines: number
  displayLines: number
  content: string
}

export default function LogsPage() {
  const [files, setFiles] = useState<LogFile[]>([])
  const [selectedFile, setSelectedFile] = useState<string | null>(null)
  const [logContent, setLogContent] = useState<LogContent | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lines, setLines] = useState(1000)
  const [offset, setOffset] = useState(0)

  const fetchFiles = async () => {
    try {
      setLoading(true)
      setError(null)
      const response = await fetch('/api/logs')
      const data = await response.json()

      if (!response.ok && data.error !== 'Log directory not found') {
        throw new Error(data.error || 'Failed to fetch log files')
      }

      if (data.error === 'Log directory not found') {
        setError(data.message || '日志目录不存在')
        setFiles([])
      } else {
        setFiles(data.files.map((f: any) => ({ ...f, modified: new Date(f.modified) })))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error')
      setFiles([])
    } finally {
      setLoading(false)
    }
  }

  const fetchLogContent = useCallback(
    async (filename: string) => {
      try {
        setLoading(true)
        setError(null)
        const response = await fetch(`/api/logs/${encodeURIComponent(filename)}?lines=${lines}&offset=${offset}`)
        if (!response.ok) throw new Error('Failed to fetch log content')
        const data = await response.json()
        setLogContent({ ...data, modified: new Date(data.modified) })
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unknown error')
      } finally {
        setLoading(false)
      }
    },
    [lines, offset]
  )

  useEffect(() => {
    fetchFiles()
  }, [])

  useEffect(() => {
    if (selectedFile) {
      fetchLogContent(selectedFile)
    }
  }, [selectedFile, fetchLogContent])

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return '0 B'
    const k = 1024
    const sizes = ['B', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`
  }

  const highlightLogLevels = (content: string) => {
    return content
      .replace(/(INFO)/g, '<span style="color: #9CA3AF;">$1</span>')
      .replace(/(WARN)/g, '<span style="color: #FBBF24;">$1</span>')
      .replace(/(ERROR)/g, '<span style="color: #F87171;">$1</span>')
  }

  const formatDate = (date: Date) => {
    return new Date(date).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  }

  const handleDownload = async (filename: string) => {
    try {
      const response = await fetch(`/api/logs/${encodeURIComponent(filename)}?lines=${logContent?.totalLines || 10000}`)
      if (!response.ok) throw new Error('Failed to download log file')
      const data = await response.json()
      const blob = new Blob([data.content], { type: 'text/plain' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download')
    }
  }

  return (
    <PCLayout>
      <div className="h-[calc(100vh-64px)] flex flex-col bg-surface-muted mt-16">
        {error && (
          <div className="p-4 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900 flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 flex-shrink-0" />
            <span className="text-red-700 dark:text-red-400 text-sm">{error}</span>
          </div>
        )}

        <div className="flex-1 flex overflow-hidden">
          <div className="w-64 bg-surface border-r border-border-muted flex flex-col">
            <div className="px-4 py-3 border-b border-border-muted flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-primary-600 dark:text-primary-400" />
                <h2 className="text-xs font-medium text-foreground">日志文件 ({files.length})</h2>
              </div>
              <button
                onClick={fetchFiles}
                disabled={loading}
                className="p-1 text-muted-foreground hover:bg-surface-muted dark:hover:bg-slate-800 rounded transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2 custom-scrollbar no-overscroll">
              {files.length === 0 ? (
                <div className="text-center py-8 text-subtle-foreground text-xs">{loading ? '加载中...' : '暂无日志文件'}</div>
              ) : (
                <div className="space-y-1">
                  {files.map((file) => (
                    <button
                      key={file.name}
                      onClick={() => {
                        setSelectedFile(file.name)
                        setOffset(0)
                      }}
                      className={`w-full px-3 py-2 rounded-lg border text-left transition-all ${
                        selectedFile === file.name
                          ? 'border-primary-500 dark:border-primary-400 bg-primary-50 dark:bg-primary-900/40 text-primary-900 dark:text-primary-300'
                          : 'border-border-muted bg-surface text-muted-foreground hover:border-border'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <FileText
                          className={`w-3.5 h-3.5 flex-shrink-0 ${
                            selectedFile === file.name ? 'text-primary-600 dark:text-primary-400' : 'text-subtle-foreground'
                          }`}
                        />
                        <div className="text-xs font-medium truncate">{file.name}</div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {selectedFile ? (
            <div className="flex-1 flex flex-col overflow-hidden bg-gray-900">
              <div className="bg-gray-800 border-b border-gray-700 px-4 py-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1">
                      <label className="text-xs text-subtle-foreground">行数:</label>
                      <select
                        value={lines}
                        onChange={(e) => {
                          setLines(Number(e.target.value))
                          setOffset(0)
                        }}
                        className="px-2 py-1 bg-gray-700 border border-gray-600 rounded text-xs text-gray-200"
                      >
                        <option value={100}>100</option>
                        <option value={500}>500</option>
                        <option value={1000}>1000</option>
                        <option value={2000}>2000</option>
                        <option value={5000}>5000</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => setOffset(Math.max(0, offset - lines))}
                        disabled={offset === 0}
                        className="p-1 hover:bg-gray-700 rounded disabled:opacity-40 disabled:cursor-not-allowed text-subtle-foreground hover:text-gray-200"
                        title="上一页"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="text-xs text-subtle-foreground min-w-[60px] text-center">{offset}</span>
                      <button
                        onClick={() => setOffset(offset + lines)}
                        disabled={!logContent || offset + lines >= logContent.totalLines}
                        className="p-1 hover:bg-gray-700 rounded disabled:opacity-40 disabled:cursor-not-allowed text-subtle-foreground hover:text-gray-200"
                        title="下一页"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    <button
                      onClick={() => setOffset(0)}
                      className="text-xs text-subtle-foreground hover:text-gray-200 px-2 py-1 hover:bg-gray-700 rounded transition-colors"
                      title="返回到最新的日志内容"
                    >
                      返回最新
                    </button>
                  </div>

                  <button
                    onClick={() => handleDownload(selectedFile)}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-700 text-gray-200 rounded-lg text-xs font-medium hover:bg-gray-600 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    下载
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-auto custom-scrollbar no-overscroll">
                {loading ? (
                  <div className="min-h-full flex items-center justify-center">
                    <RefreshCw className="w-6 h-6 text-subtle-foreground animate-spin" />
                  </div>
                ) : logContent ? (
                  <pre
                    className="text-xs text-gray-100 whitespace-pre font-mono p-4 leading-relaxed"
                    dangerouslySetInnerHTML={{ __html: highlightLogLevels(logContent.content || '日志文件为空') }}
                  />
                ) : (
                  <div className="min-h-full flex items-center justify-center text-subtle-foreground text-sm">加载日志内容</div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-center">
                <FileText className="w-12 h-12 mx-auto text-subtle-foreground mb-3" />
                <p className="text-sm text-muted-foreground">选择日志文件查看内容</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </PCLayout>
  )
}
