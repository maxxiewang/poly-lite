import { strategyRuntimeControlRepository as repository } from '@/database/repositories/strategy-runtime-control-repository'
import { RETIRED_HOLD_KEYS } from '@/services/strategy-control/strategy-catalog'

/** Called only by the replacement live launcher after its control gate starts.
 * A failed audited retirement aborts startup; it never enables the new key.
 */
export function retirePreviousHold(asset: 'BTC' | 'ETH') {
  const strategyKey = RETIRED_HOLD_KEYS[asset]
  if (!repository.listForKeys([strategyKey]).length) return
  repository.setState({
    strategyKey, state: 'paused', changedBy: 'opposite-hold-launcher',
    reason: 'User retired same-direction hold; replacement uses a new paused opposite-hold strategy key',
  })
}
