/**
 * 天气卡片的城市当地钟点工具。
 *
 * 回测 checkpoint 按目标城市自身 IANA 时区解释（与离线回放一致），因此这里的所有
 * 换算都以「某瞬间在该时区的墙上钟点」为口径：不做任何服务器时区假设，也不把
 * checkpoint 当作 UTC 或运行机器的本地时间。
 */

const clockFormatters = new Map<string, Intl.DateTimeFormat>()

/** 读取某个瞬间在指定时区的日历字段。 */
export function zonedClockParts(timeZone: string, at: Date) {
  let formatter = clockFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    })
    clockFormatters.set(timeZone, formatter)
  }
  const parts = formatter.formatToParts(at)
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  return { year: value('year'), month: value('month'), day: value('day'), hour: value('hour'), minute: value('minute'), second: value('second') }
}

/** 解析 HH:MM 形式的当地钟点；非法值返回 null。 */
export function parseLocalClock(localClock: string | undefined) {
  const match = /^(\d{1,2}):(\d{2})$/.exec((localClock ?? '').trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return null
  return { hour, minute }
}

/**
 * 指定时区里「某一天 + 某钟点」对应的瞬间。
 *
 * 偏移必须按**目标那天**在该时区生效的规则取，否则跨夏令时切换日会整体偏一小时
 * （例如纽约 2024-03-10 的 15:50 用前一天的 EST 偏移会算成当地 16:50）。先用参考
 * 瞬间的偏移试算一次，再读目标瞬间自身的偏移收敛；两次即可覆盖一次切换。
 * 参考日被跳过的钟点会自然落到同一时区规则下的相邻日期，不会抛出异常。
 */
export function zonedInstant(timeZone: string, day: { year: number; month: number; day: number }, hour: number, minute: number, reference: Date) {
  const referenceSeconds = Math.floor(reference.getTime() / 1000) * 1000
  const local = zonedClockParts(timeZone, new Date(referenceSeconds))
  if (![local.year, local.month, local.day, local.hour, local.minute, local.second].every((value) => Number.isFinite(value))) return null
  const wallClockMs = Date.UTC(day.year, day.month - 1, day.day, hour, minute)
  let offsetMs = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second) - referenceSeconds
  let instant = new Date(wallClockMs - offsetMs)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const shifted = zonedClockParts(timeZone, instant)
    if (![shifted.year, shifted.month, shifted.day, shifted.hour, shifted.minute].every((value) => Number.isFinite(value))) break
    // 试算瞬间本来就是整分钟，这里补一次向下取整只是为了不把秒差算进偏移。
    const nextOffsetMs = Date.UTC(shifted.year, shifted.month - 1, shifted.day, shifted.hour, shifted.minute) - (instant.getTime() - (instant.getTime() % 60_000))
    if (nextOffsetMs === offsetMs) break
    offsetMs = nextOffsetMs
    instant = new Date(wallClockMs - offsetMs)
  }
  return Number.isNaN(instant.getTime()) ? null : instant
}

export type CheckpointSchedule = {
  /** 最近一次不晚于参考瞬间的 checkpoint；如果今天还没到，则是昨天的那一次。 */
  currentCheckpoint: Date
  /** 下一次 checkpoint（今天未到则是今天，已过则是明天）。 */
  nextCheckpoint: Date
  /** 当地时间当前处于「上一日 checkpoint → 今日 checkpoint」窗口内的比例，0–1。 */
  windowProgress: number
}

/**
 * checkpoint 每天在城市当地同一钟点重复一次；这里给出相对参考瞬间的「上一次 / 下一次」。
 * 全天候有效，不假设参考瞬间恰好落在 10:00–17:00 窗口内，因此日间与夜间卡片都有明确目标。
 */
export function nearestCheckpoints(localClock: string | undefined, timeZone: string, reference: Date): CheckpointSchedule | null {
  const parsed = parseLocalClock(localClock)
  if (!parsed) return null
  const today = zonedClockParts(timeZone, reference)
  if (![today.year, today.month, today.day].every((value) => Number.isFinite(value))) return null
  const todayCheckpoint = zonedInstant(timeZone, today, parsed.hour, parsed.minute, reference)
  if (!todayCheckpoint) return null

  const yesterday = new Date(Date.UTC(today.year, today.month - 1, today.day) - 86_400_000)
  const previousCheckpoint = zonedInstant(
    timeZone,
    { year: yesterday.getUTCFullYear(), month: yesterday.getUTCMonth() + 1, day: yesterday.getUTCDate() },
    parsed.hour,
    parsed.minute,
    reference,
  )
  if (!previousCheckpoint) return null

  const tomorrow = new Date(Date.UTC(today.year, today.month - 1, today.day) + 86_400_000)
  const followingCheckpoint = zonedInstant(
    timeZone,
    { year: tomorrow.getUTCFullYear(), month: tomorrow.getUTCMonth() + 1, day: tomorrow.getUTCDate() },
    parsed.hour,
    parsed.minute,
    reference,
  )
  if (!followingCheckpoint) return null

  const pendingToday = reference.getTime() < todayCheckpoint.getTime()
  const currentCheckpoint = pendingToday ? previousCheckpoint : todayCheckpoint
  const nextCheckpoint = pendingToday ? todayCheckpoint : followingCheckpoint
  const span = nextCheckpoint.getTime() - currentCheckpoint.getTime()
  const elapsed = reference.getTime() - currentCheckpoint.getTime()
  const windowProgress = span > 0 ? Math.min(1, Math.max(0, elapsed / span)) : 1
  return { currentCheckpoint, nextCheckpoint, windowProgress }
}

/**
 * 距 checkpoint 不足这个时长时按「即将到来」处理：卡片把倒计时切成秒级并加警示色。
 * 每张卡片只在此时订阅秒级时钟，避免 47 个城市同时每秒重渲染。
 */
export const COUNTDOWN_IMMINENT_MS = 15 * 60_000

/** 卡片只在最佳 checkpoint 前后各三小时内显示秒级相对计时。 */
export const CHECKPOINT_RELATIVE_WINDOW_MS = 3 * 60 * 60_000

export type CheckpointRelativeState = {
  /** 今天当地 checkpoint 减去参考瞬间；正数表示尚未到，负数表示已经过。 */
  differenceMs: number
  withinWindow: boolean
}

/**
 * 今天当地最佳 checkpoint 的相对时间，供卡片在前后各三小时内显示秒级计时。
 * 这里刻意不使用下一次 checkpoint：今天的时点过去后，仍要保留一段「已过」时间，
 * 而不能直接跳到明天。
 */
export function checkpointRelativeState(localClock: string | undefined, timeZone: string, reference: Date): CheckpointRelativeState | null {
  const parsed = parseLocalClock(localClock)
  if (!parsed) return null
  const today = zonedClockParts(timeZone, reference)
  if (![today.year, today.month, today.day].every((value) => Number.isFinite(value))) return null
  const checkpoint = zonedInstant(timeZone, today, parsed.hour, parsed.minute, reference)
  if (!checkpoint) return null
  const differenceMs = checkpoint.getTime() - reference.getTime()
  if (!Number.isFinite(differenceMs)) return null
  return { differenceMs, withinWindow: Math.abs(differenceMs) <= CHECKPOINT_RELATIVE_WINDOW_MS }
}

export type CountdownState = {
  /** 距下一个 checkpoint 的毫秒数，恒为正。 */
  remainingMs: number
  /** checkpoint 是否为「今天那一次」；false 表示今天已过、目标是明天。 */
  targetsToday: boolean
  /** 当天 checkpoint 已经过去（无论下一次还有多久）。 */
  passedToday: boolean
  imminent: boolean
  /** 参考瞬间在「上一 checkpoint → 下一 checkpoint」窗口内的比例，0–1。 */
  windowProgress: number
}

export function countdownState(localClock: string | undefined, timeZone: string, reference: Date): CountdownState | null {
  const schedule = nearestCheckpoints(localClock, timeZone, reference)
  if (!schedule) return null
  const remainingMs = schedule.nextCheckpoint.getTime() - reference.getTime()
  if (!Number.isFinite(remainingMs)) return null
  const targetsToday = zonedClockParts(timeZone, schedule.nextCheckpoint).day === zonedClockParts(timeZone, reference).day
  return {
    remainingMs,
    targetsToday,
    passedToday: !targetsToday,
    imminent: remainingMs <= COUNTDOWN_IMMINENT_MS,
    windowProgress: schedule.windowProgress,
  }
}

/** 倒计时文案：>1 天用 d+hh，>1 小时用 h+mm，<1 小时用分钟，最后 15 分钟精确到秒。 */
export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000))
  if (totalSeconds < 3600) {
    // 15 分钟内切到秒级，文案一直是 M:SS，宽度稳定不抖动。
    if (totalSeconds < COUNTDOWN_IMMINENT_MS / 1000) {
      return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`
    }
    return `${Math.max(1, Math.floor(totalSeconds / 60))}m`
  }
  const totalMinutes = Math.floor(totalSeconds / 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  const days = Math.floor(hours / 24)
  if (days >= 1) return `${days}d${String(hours % 24).padStart(2, '0')}h`
  return minutes ? `${hours}h${String(minutes).padStart(2, '0')}` : `${hours}h`
}

/** 前后各三小时的卡片计时统一显示 h:mm:ss。 */
export function formatPreciseCountdown(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(Math.abs(durationMs) / 1000))
  const hours = Math.floor(totalSeconds / 3_600)
  const minutes = Math.floor((totalSeconds % 3_600) / 60)
  const seconds = totalSeconds % 60
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/** 城市当地钟点的分钟偏移（10:00 → 600）；非法钟点返回 null。 */
export function localMinutesOfDay(localClock: string | undefined) {
  const parsed = parseLocalClock(localClock)
  return parsed ? parsed.hour * 60 + parsed.minute : null
}

/**
 * 热力图游标的落格位置：返回**小数格序号**，整数部分就是它正上方那一列的列号。
 *
 * 网格的 checkpoint 在当地 10:00–17:00 之间等间隔（每 5 分钟），所以列中心对应当地
 * 「起始钟点 + 整数倍步长」；小数部分就是对下一格的比例，交给 CSS 过渡走成滑动。
 * 超出网格范围时返回 null，调用方据此不画游标。
 */
export function checkpointColumnIndex(currentMinutes: number, range: { fromMinutes: number; toMinutes: number; stepMinutes: number }) {
  const { fromMinutes, toMinutes, stepMinutes } = range
  if (!Number.isFinite(currentMinutes) || stepMinutes <= 0 || toMinutes <= fromMinutes) return null
  if (currentMinutes < fromMinutes || currentMinutes > toMinutes) return null
  return (currentMinutes - fromMinutes) / stepMinutes
}

const BEIJING_TIME_ZONE = 'Asia/Shanghai'

/**
 * 回测 checkpoint 是目标城市当地钟点（HH:MM）；这里换算成同一瞬间的北京时间，
 * 并给出该城市相对北京的时差分钟数（正数=当地比北京早）。偏移按目标那天在该城市
 * 时区生效的规则取，因此夏令时按 checkpoint 所在日期生效。
 */
export function beijingClock(localClock: string | undefined, timeZone: string, reference: Date) {
  const parsed = parseLocalClock(localClock)
  if (!parsed) return null
  const local = zonedClockParts(timeZone, reference)
  const instant = zonedInstant(timeZone, local, parsed.hour, parsed.minute, reference)
  if (!instant) return null
  const beijing = zonedClockParts(BEIJING_TIME_ZONE, instant)
  if (!Number.isFinite(beijing.hour) || !Number.isFinite(beijing.minute)) return null
  const clock = `${String(beijing.hour).padStart(2, '0')}:${String(beijing.minute).padStart(2, '0')}`
  const dayOffset = Math.round((Date.UTC(beijing.year, beijing.month - 1, beijing.day) - Date.UTC(local.year, local.month - 1, local.day)) / 86_400_000)
  const offsetMinutes = parsed.hour * 60 + parsed.minute - (beijing.hour * 60 + beijing.minute + dayOffset * 1_440)
  return { clock, dayOffset, offsetMinutes }
}
