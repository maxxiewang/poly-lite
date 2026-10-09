import { refreshSportsMiddleSettlements } from '../sports-middle/settlement'

refreshSportsMiddleSettlements(100)
  .then(result => process.stdout.write(`${JSON.stringify(result)}\n`))
  .catch(error => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1 })
