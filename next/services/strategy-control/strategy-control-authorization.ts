import type { StrategyRuntimeState } from './strategy-catalog'
import type { StrategyRuntimeConfirmationStatus } from './strategy-control-status'

/** The minimum read model required to decide whether enabling is safe. */
export type StrategyControlAuthorizationView = {
  key: string
  desiredState: StrategyRuntimeState
  runtime: {
    status: StrategyRuntimeConfirmationStatus
    effectiveState: StrategyRuntimeState | null
  }
}

/**
 * An enable command is safe only after the exact live Worker has durably
 * acknowledged the preceding paused desired state. This policy belongs on the
 * server because disabled browser controls are not an authorization boundary.
 */
export function assertSafeToEnable(
  controls: readonly StrategyControlAuthorizationView[],
  strategyKeys: readonly string[],
) {
  const byKey = new Map<string, StrategyControlAuthorizationView>(controls.map((control) => [control.key, control]))
  for (const key of strategyKeys) {
    const control = byKey.get(key)
    if (!control) throw new Error(`unknown strategy key: ${key}`)
    const safelyPaused = control.desiredState === 'paused'
      && control.runtime.status === 'confirmed'
      && control.runtime.effectiveState === 'paused'
    if (!safelyPaused) {
      throw new Error(`strategy cannot be enabled until its expected Worker confirms paused state: ${key}`)
    }
  }
}
