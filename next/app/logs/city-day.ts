import path from 'node:path'
import { z } from 'zod'
import { cities } from '@/weather-entry/cities'
import { jsonFile, readDay, root } from '@/weather-analysts/files'
import type { CityDayRecord } from '@/weather-analysts/record'
import { opportunityEnded } from '@/weather-analysts/run-label'

type Run = CityDayRecord['analysts']['dsh'][number]
const turns = z.array(z.object({
  at: z.iso.datetime(), role: z.enum(['system', 'user', 'assistant']),
  content: z.string(), finishReason: z.string().nullable().optional(),
}))

async function readInteraction(eventId: string, run: Run) {
  // Archive identifiers must each be one safe path component, including on Windows.
  if (!/^\d+$/.test(eventId) || !/^[a-zA-Z0-9_-]+$/.test(run.id)) {
    return { ...run, input: null, turns: null, gaps: ['档案标识无效，无法关联交互'] }
  }
  async function load(folder: string) {
    const value = await jsonFile(path.join(root, folder, eventId, run.id + '.json'))
    return folder === 'interactions' && value !== null ? turns.parse(value) : value
  }
  const [snapshot, transcript] = await Promise.allSettled([load('inputs'), load('interactions')])
  const input: unknown = snapshot.status === 'fulfilled' ? snapshot.value : null
  const messages: z.infer<typeof turns> | null = transcript.status === 'fulfilled' ? transcript.value : null
  const gaps: string[] = []
  if (!input) gaps.push(snapshot.status === 'rejected' ? '输入快照读取失败' : '未找到输入快照')
  if (!messages?.length) gaps.push(transcript.status === 'rejected' ? '逐条交互读取失败' : '未归档逐条提示与原始答复')
  else if (messages.at(-1)?.role !== 'assistant') gaps.push('最后一次请求尚无已归档的答复')
  return { ...run, input, turns: messages, gaps }
}

export async function cityDayLog(city: typeof cities[number], date: string) {
  const gaps: string[] = []
  let archive: CityDayRecord | null = null
  try {
    archive = await readDay(city.id, date)
    if (archive && (archive.cityId !== city.id || archive.marketDate !== date)) throw new Error('identity')
    if (!archive) gaps.push('未找到该城市日的分析档案')
  } catch {
    archive = null
    gaps.push('城市日档案读取或校验失败')
  }
  const runs = []
  if (archive) {
    for (const run of archive.analysts.dsh) {
      if (run.trigger === 'settlement') break
      runs.push(await readInteraction(archive.eventId, run))
      if (run.outcome.status === 'completed' && opportunityEnded(run.outcome)) break
    }
  }
  return {
    version: 1, cityId: city.id, city: city.nameCn, marketDate: date, timezone: city.timezone,
    eventId: archive?.eventId ?? null, exportedAt: new Date().toISOString(), gaps, runs,
  }
}

export type CityDayLog = Awaited<ReturnType<typeof cityDayLog>>
