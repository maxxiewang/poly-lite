// Read-only public API diagnosis. Does not open SQLite, subscribe, sign, or submit orders.
import { stopConfig } from '../weather-stop-loss/config'
import { discoverStopPositions, DiscoveryFailure, publicDiscovery } from '../weather-stop-loss/discovery'
import { stopErrorDetails } from '../weather-stop-loss/diagnostics'
async function main() {
  const {wallet}=stopConfig()
  const selected=await discoverStopPositions(wallet,publicDiscovery,p=>console.log(JSON.stringify({event:'diagnostic_progress',...p})))
  console.log(JSON.stringify({event:'diagnostic_complete',publiclyEligiblePositions:selected.length,manualControlCheck:'not_checked_read_only_no_database',ordersSubmitted:0}))
}
main().catch(error=>{
  console.log(JSON.stringify({event:'diagnostic_failed',...(error instanceof DiscoveryFailure?{...error.context,...error.details}:stopErrorDetails(error)),ordersSubmitted:0}))
  process.exitCode=1
})
