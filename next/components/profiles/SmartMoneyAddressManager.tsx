'use client'

import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2, Edit2, Check, X, Eye, EyeOff, RefreshCw, Copy, CheckCircle2 } from 'lucide-react'

interface SmartMoneyAddress {
  id: number
  address: string
  label?: string
  description?: string
  is_active: boolean
  created_at: string
  updated_at: string
}

export function SmartMoneyAddressManager() {
  const queryClient = useQueryClient()
  const [isExpanded, setIsExpanded] = useState(false)
  const [newAddress, setNewAddress] = useState('')
  const [newLabel, setNewLabel] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editAddress, setEditAddress] = useState('')
  const [editLabel, setEditLabel] = useState('')
  const [copiedId, setCopiedId] = useState<number | null>(null)

  // 获取地址列表
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['smart-money-addresses'],
    queryFn: async () => {
      const response = await fetch('/api/smart-money-addresses')
      if (!response.ok) throw new Error('获取失败')
      return response.json()
    },
  })

  const addresses: SmartMoneyAddress[] = data?.data || []
  const activeCount = addresses.filter((a) => a.is_active).length

  // 添加地址
  const addMutation = useMutation({
    mutationFn: async (data: { address: string; label?: string }) => {
      const response = await fetch('/api/smart-money-addresses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) {
        const err = await response.json()
        throw new Error(err.error || '添加失败')
      }
      return response.json()
    },
    onSuccess: () => {
      setNewAddress('')
      setNewLabel('')
      queryClient.invalidateQueries({ queryKey: ['smart-money-addresses'] })
    },
  })

  // 删除地址
  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const response = await fetch(`/api/smart-money-addresses/${id}`, {
        method: 'DELETE',
      })
      if (!response.ok) throw new Error('删除失败')
      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['smart-money-addresses'] })
    },
  })

  // 切换状态
  const toggleMutation = useMutation({
    mutationFn: async (id: number) => {
      const response = await fetch(`/api/smart-money-addresses/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle' }),
      })
      if (!response.ok) throw new Error('切换失败')
      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['smart-money-addresses'] })
    },
  })

  // 更新地址
  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: Partial<SmartMoneyAddress> }) => {
      const response = await fetch(`/api/smart-money-addresses/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) {
        const err = await response.json()
        throw new Error(err.error || '更新失败')
      }
      return response.json()
    },
    onSuccess: () => {
      setEditingId(null)
      queryClient.invalidateQueries({ queryKey: ['smart-money-addresses'] })
    },
  })

  const handleAdd = () => {
    if (!newAddress.trim()) return
    addMutation.mutate({ address: newAddress.trim(), label: newLabel.trim() || undefined })
  }

  const handleDelete = (id: number) => {
    if (confirm('确定要删除这个地址吗？')) {
      deleteMutation.mutate(id)
    }
  }

  const handleToggle = (id: number) => {
    toggleMutation.mutate(id)
  }

  const startEdit = (addr: SmartMoneyAddress) => {
    setEditingId(addr.id)
    setEditAddress(addr.address)
    setEditLabel(addr.label || '')
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditAddress('')
    setEditLabel('')
  }

  const saveEdit = () => {
    if (!editAddress.trim() || editingId === null) return
    updateMutation.mutate({
      id: editingId,
      data: { address: editAddress.trim(), label: editLabel.trim() || undefined },
    })
  }

  const copyAddress = (addr: SmartMoneyAddress) => {
    navigator.clipboard.writeText(addr.address)
    setCopiedId(addr.id)
    setTimeout(() => setCopiedId(null), 2000)
  }

  const formatAddress = (addr: string) => {
    if (addr.length <= 16) return addr
    return `${addr.slice(0, 8)}...${addr.slice(-8)}`
  }

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
      {/* 头部 */}
      <div
        className="flex items-center justify-between px-4 py-3 bg-gradient-to-r from-amber-500/5 to-orange-500/5 cursor-pointer hover:bg-gradient-to-r hover:from-amber-500/10 hover:to-orange-500/10 transition-colors"
        onClick={() => setIsExpanded(!isExpanded)}
      >
        <div className="flex items-center gap-2">
          <span className="text-lg">🐋</span>
          <div>
            <h3 className="text-sm font-semibold text-gray-900">聪明钱地址管理</h3>
            <p className="text-xs text-gray-500">
              共 {addresses.length} 个地址，{activeCount} 个活跃
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={(e) => {
              e.stopPropagation()
              refetch()
            }}
            disabled={isLoading}
            className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          {isExpanded ? (
            <EyeOff className="w-4 h-4 text-gray-400" />
          ) : (
            <Eye className="w-4 h-4 text-gray-400" />
          )}
        </div>
      </div>

      {/* 展开内容 */}
      {isExpanded && (
        <div className="p-4 border-t border-gray-200">
          {/* 添加新地址 */}
          <div className="flex gap-2 mb-4">
            <input
              type="text"
              value={newAddress}
              onChange={(e) => setNewAddress(e.target.value)}
              placeholder="输入钱包地址"
              className="flex-1 px-3 py-2 text-sm border border-gray-300 rounded-md focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
            />
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="标签（可选）"
              className="w-32 px-3 py-2 text-sm border border-gray-300 rounded-md focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
            />
            <button
              onClick={handleAdd}
              disabled={addMutation.isPending || !newAddress.trim()}
              className="px-3 py-2 text-sm bg-amber-500 text-white rounded-md hover:bg-amber-600 disabled:bg-gray-300 disabled:cursor-not-allowed transition-colors flex items-center gap-1"
            >
              {addMutation.isPending ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              添加
            </button>
          </div>

          {addMutation.isError && (
            <p className="text-xs text-red-500 mb-3">{(addMutation.error as Error).message}</p>
          )}

          {/* 地址列表 */}
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {addresses.length === 0 ? (
              <p className="text-center text-gray-400 py-4 text-sm">暂无地址，请添加</p>
            ) : (
              addresses.map((addr) => (
                <div
                  key={addr.id}
                  className={`flex items-center justify-between p-3 rounded-lg border ${
                    addr.is_active
                      ? 'bg-amber-50/50 border-amber-200'
                      : 'bg-gray-50 border-gray-200'
                  }`}
                >
                  {editingId === addr.id ? (
                    // 编辑模式
                    <div className="flex-1 flex gap-2">
                      <input
                        type="text"
                        value={editAddress}
                        onChange={(e) => setEditAddress(e.target.value)}
                        className="flex-1 px-2 py-1 text-sm border border-gray-300 rounded"
                      />
                      <input
                        type="text"
                        value={editLabel}
                        onChange={(e) => setEditLabel(e.target.value)}
                        placeholder="标签"
                        className="w-24 px-2 py-1 text-sm border border-gray-300 rounded"
                      />
                      <button
                        onClick={saveEdit}
                        disabled={updateMutation.isPending}
                        className="p-1 text-green-600 hover:bg-green-50 rounded"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        onClick={cancelEdit}
                        className="p-1 text-gray-400 hover:bg-gray-100 rounded"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    // 展示模式
                    <>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleToggle(addr.id)}
                            className={`px-2 py-0.5 text-xs rounded ${
                              addr.is_active
                                ? 'bg-green-100 text-green-700'
                                : 'bg-gray-200 text-gray-500'
                            }`}
                          >
                            {addr.is_active ? '活跃' : '停用'}
                          </button>
                          <span
                            className="font-mono text-sm text-gray-700 cursor-pointer hover:text-amber-600"
                            onClick={() => copyAddress(addr)}
                            title={addr.address}
                          >
                            {formatAddress(addr.address)}
                          </span>
                          {copiedId === addr.id && (
                            <CheckCircle2 className="w-3 h-3 text-green-500" />
                          )}
                        </div>
                        {addr.label && (
                          <p className="text-xs text-gray-500 mt-0.5 ml-14">{addr.label}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => copyAddress(addr)}
                          className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded transition-colors"
                          title="复制地址"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => startEdit(addr)}
                          className="p-1.5 text-blue-400 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors"
                          title="编辑"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDelete(addr.id)}
                          disabled={deleteMutation.isPending}
                          className="p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
                          title="删除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
