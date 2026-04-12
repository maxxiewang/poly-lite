'use client'

import { useMemo } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

type PfMember = {
  member: number
  temp_c: number
}

const CONTROL_TEMP_C = 25.577

const PF_MEMBERS: PfMember[] = [
  { member: 1, temp_c: 24.86 },
  { member: 2, temp_c: 24.396 },
  { member: 3, temp_c: 24.719 },
  { member: 4, temp_c: 25.678 },
  { member: 5, temp_c: 24.218 },
  { member: 6, temp_c: 24.14 },
  { member: 7, temp_c: 24.051 },
  { member: 8, temp_c: 23.958 },
  { member: 9, temp_c: 25.982 },
  { member: 10, temp_c: 24.177 },
  { member: 11, temp_c: 24.544 },
  { member: 12, temp_c: 25.216 },
  { member: 13, temp_c: 24.071 },
  { member: 14, temp_c: 24.628 },
  { member: 15, temp_c: 25.847 },
  { member: 16, temp_c: 25.239 },
  { member: 17, temp_c: 24.897 },
  { member: 18, temp_c: 24.776 },
  { member: 19, temp_c: 25.254 },
  { member: 20, temp_c: 24.284 },
  { member: 21, temp_c: 24.763 },
  { member: 22, temp_c: 24.899 },
  { member: 23, temp_c: 23.758 },
  { member: 24, temp_c: 24.513 },
  { member: 25, temp_c: 24.334 },
  { member: 26, temp_c: 25.669 },
  { member: 27, temp_c: 24.32 },
  { member: 28, temp_c: 24.47 },
  { member: 29, temp_c: 25.485 },
  { member: 30, temp_c: 23.484 },
  { member: 31, temp_c: 24.415 },
  { member: 32, temp_c: 24.808 },
  { member: 33, temp_c: 23.773 },
  { member: 34, temp_c: 24.414 },
  { member: 35, temp_c: 24.588 },
  { member: 36, temp_c: 24.055 },
  { member: 37, temp_c: 25.398 },
  { member: 38, temp_c: 25.509 },
  { member: 39, temp_c: 25.417 },
  { member: 40, temp_c: 23.73 },
  { member: 41, temp_c: 25.185 },
  { member: 42, temp_c: 23.653 },
  { member: 43, temp_c: 24.49 },
  { member: 44, temp_c: 24.818 },
  { member: 45, temp_c: 24.869 },
  { member: 46, temp_c: 24.501 },
  { member: 47, temp_c: 25.007 },
  { member: 48, temp_c: 24.447 },
  { member: 49, temp_c: 23.641 },
  { member: 50, temp_c: 23.483 },
]

function StatCard({ label, value, tone = 'slate' }: { label: string; value: string; tone?: 'slate' | 'emerald' | 'amber' }) {
  const toneClass =
    tone === 'emerald'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
      : tone === 'amber'
        ? 'border-amber-200 bg-amber-50 text-amber-700'
        : 'border-slate-200 bg-slate-50 text-slate-700'

  return (
    <div className={`rounded-xl border px-4 py-3 ${toneClass}`}>
      <div className="text-xs font-medium uppercase tracking-wide">{label}</div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
    </div>
  )
}

export function AifsEnsembleDemoPanel() {
  const { sortedMembers, histogramBins, pfMean, pfMin, pfMax, spread, controlVsMean } = useMemo(() => {
    const sorted = [...PF_MEMBERS]
      .sort((left, right) => left.temp_c - right.temp_c)
      .map((member, index) => ({
        ...member,
        rank: index + 1,
      }))

    const temps = PF_MEMBERS.map((item) => item.temp_c)
    const min = Math.min(...temps)
    const max = Math.max(...temps)
    const mean = temps.reduce((sum, value) => sum + value, 0) / temps.length
    const binSize = 0.4
    const start = Math.floor(min / binSize) * binSize
    const end = Math.ceil(max / binSize) * binSize
    const bins: Array<{ label: string; count: number; start: number; end: number }> = []

    for (let cursor = start; cursor < end; cursor += binSize) {
      const next = Number((cursor + binSize).toFixed(3))
      bins.push({
        label: `${cursor.toFixed(1)}-${next.toFixed(1)}`,
        count: temps.filter((value) => value >= cursor && value < next).length,
        start: cursor,
        end: next,
      })
    }

    return {
      sortedMembers: sorted,
      histogramBins: bins,
      pfMean: mean,
      pfMin: min,
      pfMax: max,
      spread: max - min,
      controlVsMean: CONTROL_TEMP_C - mean,
    }
  }, [])

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">AIFS-ENS 可视化实验</h2>
          <p className="text-sm text-slate-600">
            SAEZ 最近格点，2026-04-12 06z，step=12，对应布宜诺斯艾利斯本地 15:00 的 2 米气温。
          </p>
        </div>
        <div className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-600">
          1 个 cf + 50 个 pf
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="控制成员 cf" value={`${CONTROL_TEMP_C.toFixed(3)}°C`} tone="amber" />
        <StatCard label="50 个 pf 均值" value={`${pfMean.toFixed(3)}°C`} tone="emerald" />
        <StatCard label="pf 最低" value={`${pfMin.toFixed(3)}°C`} />
        <StatCard label="pf 最高" value={`${pfMax.toFixed(3)}°C`} />
        <StatCard label="离散度" value={`${spread.toFixed(3)}°C`} />
      </div>

      <div className="mt-3 text-sm text-slate-600">
        `cf` 相对 `pf` 均值 {controlVsMean >= 0 ? '偏高' : '偏低'} {Math.abs(controlVsMean).toFixed(3)}°C。
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4">
          <div className="mb-3">
            <div className="text-sm font-semibold text-slate-900">50 个 pf 排序曲线</div>
            <div className="text-xs text-slate-500">按温度从低到高排序，方便一眼看集合离散度。</div>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={sortedMembers} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="rank" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} domain={['dataMin - 0.2', 'dataMax + 0.2']} />
                <Tooltip
                  formatter={(value: number) => [`${value.toFixed(3)}°C`, 'pf 温度']}
                  labelFormatter={(label) => `排序位次 ${label}`}
                />
                <ReferenceLine y={CONTROL_TEMP_C} stroke="#f59e0b" strokeDasharray="6 4" label={{ value: 'cf', position: 'insideTopRight', fill: '#b45309', fontSize: 11 }} />
                <Line type="monotone" dataKey="temp_c" stroke="#0f766e" strokeWidth={2.5} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4">
          <div className="mb-3">
            <div className="text-sm font-semibold text-slate-900">pf 分布直方图</div>
            <div className="text-xs text-slate-500">看 50 个扰动成员主要聚集在哪个温度区间。</div>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={histogramBins} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} minTickGap={8} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <Tooltip
                  formatter={(value: number) => [`${value}`, '成员数']}
                  labelFormatter={(label) => `区间 ${label}°C`}
                />
                <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                  {histogramBins.map((bin) => {
                    const containsControl = CONTROL_TEMP_C >= bin.start && CONTROL_TEMP_C < bin.end
                    return <Cell key={bin.label} fill={containsControl ? '#f59e0b' : '#0f766e'} />
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/50 p-4">
        <div className="mb-3 text-sm font-semibold text-slate-900">成员明细</div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <div className="font-medium">cf</div>
            <div>{CONTROL_TEMP_C.toFixed(3)}°C</div>
          </div>
          {PF_MEMBERS.map((member) => (
            <div key={member.member} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
              <div className="font-medium">pf{member.member}</div>
              <div>{member.temp_c.toFixed(3)}°C</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
