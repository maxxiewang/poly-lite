'use client'
import { useMemo } from 'react'
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid } from 'recharts'
import { format } from 'date-fns'

interface PnLDataPoint {
  date: string
  pnl: number
  cumulativePnl: number
}

interface HistoricalPnLChartProps {
  data: PnLDataPoint[]
  height?: number
}

// 格式化金额显示
function formatCurrency(value: number): string {
  if (Math.abs(value) >= 1000000) {
    return `$${(value / 1000000).toFixed(1)}M`
  } else if (Math.abs(value) >= 1000) {
    return `$${(value / 1000).toFixed(1)}K`
  }
  return `$${value.toFixed(0)}`
}

// 自定义 Tooltip
function CustomTooltip({ active, payload, label }: any) {
  if (!active || !payload || !payload.length) return null
  const data = payload[0].payload
  return (
    <div className="bg-white border border-gray-200 rounded-lg shadow-lg p-3">
      <p className="text-sm text-gray-500">{format(new Date(label), 'MMM d, yyyy')}</p>
      <p className={`text-sm font-semibold ${data.cumulativePnl >= 0 ? 'text-green-600' : 'text-red-600'}`}>
        累计盈亏: {formatCurrency(data.cumulativePnl)}
      </p>
      {data.pnl !== undefined && (
        <p className={`text-xs ${data.pnl >= 0 ? 'text-green-500' : 'text-red-500'}`}>
          当日: {data.pnl >= 0 ? '+' : ''}
          {formatCurrency(data.pnl)}
        </p>
      )}
    </div>
  )
}

export default function HistoricalPnLChart({ data, height = 300 }: HistoricalPnLChartProps) {
  // 计算数据范围，确定Y轴显示
  const { yDomain, gradientOffset } = useMemo(() => {
    if (!data.length) return { yDomain: [-100, 100] as [number, number], gradientOffset: 0.5 }
    const pnlValues = data.map((d) => d.cumulativePnl)
    const min = Math.min(...pnlValues)
    const max = Math.max(...pnlValues)
    const padding = Math.max(Math.abs(max), Math.abs(min)) * 0.1
    // 计算 0 线在渐变中的位置（用于分段渐变）
    const dataMax = Math.max(0, max + padding)
    const dataMin = Math.min(0, min - padding)
    const offset = dataMax / (dataMax - dataMin)
    return {
      yDomain: [dataMin, dataMax] as [number, number],
      gradientOffset: Math.max(0, Math.min(1, offset)),
    }
  }, [data])

  if (!data.length) {
    return <div className="flex items-center justify-center h-[300px] text-gray-400">暂无历史数据</div>
  }

  return (
    <div className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <defs>
            {/* 分段渐变：盈利绿色 + 亏损红色 */}
            <linearGradient id="splitGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#22c55e" stopOpacity={0.4} />
              <stop offset={`${gradientOffset * 100}%`} stopColor="#22c55e" stopOpacity={0.1} />
              <stop offset={`${gradientOffset * 100}%`} stopColor="#ef4444" stopOpacity={0.1} />
              <stop offset="100%" stopColor="#ef4444" stopOpacity={0.4} />
            </linearGradient>
            {/* 分段线条颜色 */}
            <linearGradient id="splitStroke" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#22c55e" />
              <stop offset={`${gradientOffset * 100}%`} stopColor="#22c55e" />
              <stop offset={`${gradientOffset * 100}%`} stopColor="#ef4444" />
              <stop offset="100%" stopColor="#ef4444" />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(date) => format(new Date(date), 'MMM d')}
            tick={{ fontSize: 11, fill: '#9ca3af' }}
            axisLine={{ stroke: '#e5e7eb' }}
            tickLine={false}
            minTickGap={30}
          />
          <YAxis
            domain={yDomain}
            tickFormatter={formatCurrency}
            tick={{ fontSize: 11, fill: '#9ca3af' }}
            axisLine={false}
            tickLine={false}
            width={60}
          />
          <Tooltip content={<CustomTooltip />} />
          <ReferenceLine y={0} stroke="#9ca3af" strokeDasharray="3 3" />
          {/* 使用分段渐变渲染整个区域 */}
          <Area
            type="monotone"
            dataKey="cumulativePnl"
            stroke="url(#splitStroke)"
            strokeWidth={2}
            fill="url(#splitGradient)"
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
