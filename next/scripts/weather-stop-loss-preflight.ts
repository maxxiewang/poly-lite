import { stopConfig } from '../weather-stop-loss/config'
// Configuration only; no database writes, account queries, or live orders.
const config = stopConfig()
console.error(`weather-stop-loss: ${config.enabled ? 'LIVE; best bid <= 30c; sell down to market tick; initial weather YES holdings only' : 'disabled'}`)
