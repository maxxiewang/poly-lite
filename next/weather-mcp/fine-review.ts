import { z } from 'zod'

const iso = z.string().datetime({ offset: true })
const point = z.object({ time: iso, temperature: z.number().finite() })
export const fineArchiveSchema = z.object({
  cityId: z.number().int(), date: z.string(), timezone: z.string(), now: iso,
  captureError: z.string().nullable(),
  snapshots: z.array(z.object({ capturedAtUtc: iso, points: z.array(point) })),
  observations: z.array(point.extend({ firstSeenAt: iso, rawText: z.string() })),
  polls: z.array(z.object({ capturedAtUtc: iso, forecastError: z.string().nullable(), observationError: z.string().nullable() })),
})
export const fineReviewFields = {
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('目标城市当地日期；默认今天，历史回看例如 2026-10-24。'),
  checkpointLocal: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5][05]$/).optional().describe('城市当地判断时刻，每5分钟，例如16:00。历史日期不指定时刻时只返回归档覆盖。'),
  decisionAtUtc: iso.optional().describe('可用带Z或偏移的ISO时刻精确指定判断时间；与checkpointLocal二选一，用于区分夏令时重复小时。'),
}
