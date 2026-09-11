import type { StrategyRuntimeGate } from './strategy-runtime-gate'

export function installLiveWorkerLifecycle(input: {
  workerName: string
  gate: StrategyRuntimeGate
  stopWorker: () => void
}) {
  let terminating = false

  const shutdown = (signal: string) => {
    if (terminating) return
    terminating = true
    try { input.stopWorker() } catch (error) { console.error(`[${input.workerName}] worker stop failed`, error) }
    input.gate.stop(signal)
    console.log(`[${input.workerName}] live worker stopped (${signal})`)
    process.exit(0)
  }

  const fail = (error: unknown, source: string) => {
    if (terminating) return
    terminating = true
    const failure = error instanceof Error ? error : new Error(String(error))
    console.error(`[${input.workerName}] fatal ${source}`, failure)
    try { input.stopWorker() } catch (stopError) { console.error(`[${input.workerName}] worker stop failed`, stopError) }
    input.gate.fail(`${source}: ${failure.message}`)
    process.exit(1)
  }

  process.once('SIGINT', () => shutdown('SIGINT'))
  process.once('SIGTERM', () => shutdown('SIGTERM'))
  process.once('uncaughtException', (error) => fail(error, 'uncaughtException'))
  process.once('unhandledRejection', (error) => fail(error, 'unhandledRejection'))

  return { shutdown, fail }
}
