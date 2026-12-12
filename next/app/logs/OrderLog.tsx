import { cities } from '@/weather-entry/cities'
import { localDate } from '../api/weather-dashboard/metar/source'
import { z } from 'zod'
import { cityDayLog } from './city-day'
import InteractionLog from './InteractionLog'

export type Filters = { date?: string; city?: string }

export default async function OrderLog({ filters }: { filters: Filters }) {
  const city = filters.city ? cities.find(c => String(c.id) === filters.city) : cities[0]
  const date = filters.date || (city && localDate(new Date(), city.timezone))
  const report = city && date && z.iso.date().safeParse(date).success ? await cityDayLog(city, date) : null
  return <section className="mx-auto w-full max-w-5xl space-y-5 px-4 py-6 text-sm text-foreground">
    <h1 className="text-2xl font-semibold tracking-tight">城市日交互日志</h1>
    <form className="flex flex-wrap items-end gap-3 border-y border-border py-4">
      <label className="grid gap-1">城市<select name="city" defaultValue={city?.id} className="rounded border border-border bg-surface px-3 py-2">{cities.map(c => <option key={c.id} value={c.id}>{c.nameCn}</option>)}</select></label>
      <label className="grid gap-1">当地市场日<input type="date" name="date" defaultValue={date} className="rounded border border-border bg-surface px-3 py-2"/></label>
      <button className="rounded bg-foreground px-4 py-2 text-background" type="submit">查询日志</button>
    </form>
    {report ? <InteractionLog report={report}/> : <p role="alert">请选择有效的城市和市场日期。</p>}
  </section>
}
