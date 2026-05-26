/**
 * 批量任务统一日志工具
 * 保持简单，统一格式，方便排查问题
 */

export type LogLevel = 'OK' | 'FAIL' | 'WARN' | 'SKIP' | 'RETRY' | 'INFO'
export type Icon = '✓' | '✗' | '⚠' | '-' | '↻' | '·'

const LEVEL_ICONS: Record<LogLevel, Icon> = {
  OK: '✓',
  FAIL: '✗',
  WARN: '⚠',
  SKIP: '-',
  RETRY: '↻',
  INFO: '·',
}

// 生成 runId (6位时间戳+2位随机)
export function generateRunId(): string {
  return Date.now().toString().slice(-6) + Math.random().toString(36).slice(2, 4)
}

// 获取当前时间 HH:mm:ss.ms
export function getTimestamp(): string {
  return new Date().toISOString().slice(11, 23)
}

/**
 * 创建任务日志器
 * @param taskName 任务名 (如: AUTO-COLLECT, EVENT-SYNC)
 * @param runId 执行ID，不传则自动生成
 */
export function createLogger(taskName: string, runId?: string) {
  const _runId = runId || generateRunId()
  const prefix = `[${taskName}:${_runId}]`

  /**
   * 详细日志 (用于主流程节点)
   * 格式: [TASK:runId] HH:mm:ss.ms PHASE ICON LEVEL | msg key=value
   */
  function log(phase: string, level: LogLevel, msg: string, extra?: Record<string, any>) {
    const ts = getTimestamp()
    const icon = LEVEL_ICONS[level]
    const extraStr = extra
      ? ' | ' + Object.entries(extra)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${k}=${v}`)
          .join(' ')
      : ''
    console.log(`${prefix} ${ts} ${phase.padEnd(8)} ${icon} ${level.padEnd(5)} | ${msg}${extraStr}`)
  }

  /**
   * 简洁日志 (用于简单信息)
   * 格式: [TASK:runId] HH:mm:ss | msg
   */
  function info(msg: string) {
    console.log(`${prefix} ${getTimestamp()} | ${msg}`)
  }

  /**
   * 进度日志 (用于批量操作)
   * 格式: [current/total] icon identifier result (duration)
   */
  function progress(
    current: number,
    total: number,
    identifier: string,
    success: boolean,
    result: string,
    durationMs: number
  ) {
    const icon = success ? '✓' : '✗'
    const shortId = identifier.slice(0, 10)
    const duration = durationMs >= 1000 ? `${(durationMs / 1000).toFixed(1)}s` : `${durationMs}ms`
    console.log(`[${current}/${total}] ${icon} ${shortId}... ${result} (${duration})`)
  }

  /**
   * 错误日志 (用于异常详情)
   * 格式: [TASK:id] LEVEL: error | details
   */
  function error(identifier: string, err: string, details?: string) {
    const detailStr = details ? ` | ${details}` : ''
    console.error(`${prefix}:${identifier.slice(0, 10)} ERROR: ${err}${detailStr}`)
  }

  /**
   * 任务开始标记（单行紧凑格式）
   * 格式: [TASK:runId] HH:mm:ss.ms ▶ START | msg
   */
  function start(msg?: string) {
    const cst = new Date().toLocaleString('zh-CN', { 
      timeZone: 'Asia/Shanghai', 
      hour12: false,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
    const info = msg ? ` | ${msg}` : ''
    console.log(`${prefix} ${getTimestamp()} ▶ START | 北京 ${cst}${info}`)
  }

  /**
   * 任务结束标记
   * 格式: [TASK:runId] HH:mm:ss.ms ▶ DONE | 耗时 Xs
   */
  function done(durationMs?: number) {
    const durationStr = durationMs ? ` | 耗时 ${(durationMs / 1000).toFixed(1)}s` : ''
    console.log(`${prefix} ${getTimestamp()} ▶ DONE${durationStr}`)
  }

  /**
   * 【已废弃】分隔线占用屏幕太多，请使用 start() 替代
   */
  function divider(title?: string) {
    const line = '-'.repeat(40)
    if (title) {
      console.log(`${prefix} ${line}`)
      console.log(`${prefix} ${title}`)
    } else {
      console.log(`${prefix} ${line}`)
    }
  }

  /**
   * 汇总统计
   */
  function summary(stats: Record<string, number | string>) {
    const parts = Object.entries(stats).map(([k, v]) => `${k}=${v}`)
    console.log(`${prefix} ${getTimestamp()} | SUMMARY | ${parts.join(', ')}`)
  }

  return {
    runId: _runId,
    log,
    info,
    progress,
    error,
    start,
    done,
    divider,  // 保留兼容旧代码
    summary,
  }
}

// 兼容旧代码的快捷函数
export const batchLogger = {
  create: createLogger,
  generateRunId,
  getTimestamp,
}
