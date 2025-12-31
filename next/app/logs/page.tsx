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
      <div className="h-[calc(100vh-64px)] flex flex-col bg-gray-50">
        {error && (
          <div className="p-4 bg-red-50 border-b border-red-200 flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0" />
            <span className="text-red-700 text-sm">{error}</span>
          </div>
        )}

        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="bg-white border-b border-gray-200">
            <div className="px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <FileText className="w-5 h-5 text-primary-600" />
                <h2 className="text-sm font-medium text-gray-900">日志文件 ({files.length})</h2>
              </div>
              <button
                onClick={fetchFiles}
                disabled={loading}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                刷新
              </button>
            </div>

            <div className="px-4 pb-3">
              {files.length === 0 ? (
                <div className="text-center py-8 text-gray-400 text-sm">{loading ? '加载中...' : '暂无日志文件'}</div>
              ) : (
                <div className="flex gap-2 overflow-x-auto pb-2">
                  {files.map((file) => (
                    <button
                      key={file.name}
                      onClick={() => {
                        setSelectedFile(file.name)
                        setOffset(0)
                      }}
                      className={`flex-shrink-0 px-3 py-2 rounded-lg border text-left transition-all ${
                        selectedFile === file.name
                          ? 'border-primary-500 bg-primary-50 text-primary-900'
                          : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <FileText
                          className={`w-4 h-4 flex-shrink-0 ${
                            selectedFile === file.name ? 'text-primary-600' : 'text-gray-400'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate max-w-[200px]">{file.name}</div>
                          <div className="text-[10px] text-gray-500 mt-0.5">{formatFileSize(file.size)}</div>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {selectedFile ? (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="bg-white border-b border-gray-200 px-4 py-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <h3 className="text-sm font-medium text-gray-900 truncate max-w-md">{selectedFile}</h3>
                    {logContent && (
                      <div className="flex items-center gap-3 text-xs text-gray-500">
                        <span>{logContent.totalLines} 行</span>
                        <span>{formatFileSize(logContent.size)}</span>
                      </div>
                    )}
                  </div>
                  <button
                    onClick={() => handleDownload(selectedFile)}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-primary-600 text-white rounded-lg text-xs font-medium hover:bg-primary-700 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    下载
                  </button>
                </div>

                <div className="flex items-center gap-3 mt-2">
                  <div className="flex items-center gap-1">
                    <label className="text-xs text-gray-600">行数:</label>
                    <select
                      value={lines}
                      onChange={(e) => {
                        setLines(Number(e.target.value))
                        setOffset(0)
                      }}
                      className="px-2 py-1 border border-gray-300 rounded text-xs"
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
                      className="p-1 hover:bg-gray-100 rounded disabled:opacity-40 disabled:cursor-not-allowed"
                      title="上一页"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs text-gray-600 min-w-[60px] text-center">{offset}</span>
                    <button
                      onClick={() => setOffset(offset + lines)}
                      disabled={!logContent || offset + lines >= logContent.totalLines}
                      className="p-1 hover:bg-gray-100 rounded disabled:opacity-40 disabled:cursor-not-allowed"
                      title="下一页"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  <button
                    onClick={() => setOffset(0)}
                    className="text-xs text-gray-600 hover:text-gray-900 px-2 py-1 hover:bg-gray-100 rounded transition-colors"
                  >
                    返回最新
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-hidden p-4">
                {loading ? (
                  <div className="h-full flex items-center justify-center">
                    <RefreshCw className="w-6 h-6 text-primary-600 animate-spin" />
                  </div>
                ) : logContent ? (
                  <div className="h-full bg-gray-900 rounded-lg overflow-auto">
                    <pre className="text-xs text-gray-100 whitespace-pre font-mono p-4 leading-relaxed">
                      {logContent.content || '日志文件为空'}
                    </pre>
                  </div>
                ) : (
                  <div className="h-full flex items-center justify-center text-gray-400 text-sm">加载日志内容</div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-center">
                <FileText className="w-12 h-12 mx-auto text-gray-300 mb-3" />
                <p className="text-sm text-gray-500">选择日志文件查看内容</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </PCLayout>
  )
}
