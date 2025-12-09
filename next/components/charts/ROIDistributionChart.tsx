'use client'
import { useMemo } from 'react'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts'
interface ROIDistributionChartProps {
  positions: Array<{ invested_usd: number; overall_gain_usd: number }>
  height?: number
}
// ROI 区间配置（细化维度）
const ROI_BINS = [
  { min: -Infinity, max: -100, label: '<-100', color: '#7f1d1d' },
  { min: -100, max: -80, label: '-100~-80', color: '#991b1b' },
  { min: -80, max: -60, label: '-80~-60', color: '#b91c1c' },
  { min: -60, max: -40, label: '-60~-40', color: '#dc2626' },
  { min: -40, max: -20, label: '-40~-20', color: '#ef4444' },
  { min: -20, max: 0, label: '-20~0', color: '#f87171' },
  { min: 0, max: 20, label: '0~20', color: '#86efac' },
  { min: 20, max: 40, label: '20~40', color: '#4ade80' },
  { min: 40, max: 60, label: '40~60', color: '#22c55e' },
  { min: 60, max: 80, label: '60~80', color: '#16a34a' },
  { min: 80, max: 100, label: '80~100', color: '#15803d' },
  { min: 100, max: Infinity, label: '>100', color: '#14532d' },
]
export default function ROIDistributionChart({ positions, height = 200 }: ROIDistributionChartProps) {
  const chartData = useMemo(() => {
    // 计算每个持仓的 ROI 并分组
    const counts = ROI_BINS.map((bin) => ({ ...bin, count: 0 }))
    for (const pos of positions) {
      if (!pos.invested_usd || pos.invested_usd <= 0) continue
      const roi = (pos.overall_gain_usd / pos.invested_usd) * 100
      for (const bin of counts) {
        if (roi > bin.min && roi <= bin.max) {
          bin.count++
          break
        }
      }
    }
    return counts
  }, [positions])
  if (!positions.length) {
    return <div className="flex items-center justify-center h-[200px] text-gray-400">暂无数据</div>
  }
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={chartData} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" tick={{ fontSize: 11 }} />
        <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
        <Tooltip formatter={(value: number) => [`${value} 笔`, '持仓数']} labelFormatter={(label) => `ROI: ${label}`} />
        <Bar dataKey="count" radius={[4, 4, 0, 0]}>
          {chartData.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={entry.color} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}
