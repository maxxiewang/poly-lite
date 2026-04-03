/**
 * 调试 todayRecords 过滤
 */

import { fetchMetarData } from '@/services/weather-analysis'

async function main() {
  console.log('=== 调试 todayRecords ===\n')
  
  const now = new Date()
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  
  console.log('now:', now.toISOString())
  console.log('today (local midnight):', today.toISOString())
  console.log('today (local):', today.toString())
  console.log('')

  const result = await fetchMetarData('ZBAA', ['ZBTK', 'ZBSJ', 'ZBTJ'])
  if (result) {
    console.log('All records:')
    result.records.slice(0, 5).forEach((r, i) => {
      console.log(`  [${i}] time: ${r.time.toISOString()}, temp: ${r.tempC}`)
    })
    console.log('')
    
    const todayRecords = result.records.filter((r) => r.time >= today)
    console.log('todayRecords (after filter):')
    todayRecords.forEach((r, i) => {
      console.log(`  [${i}] time: ${r.time.toISOString()}, temp: ${r.tempC}`)
    })
    console.log('')
    
    if (todayRecords.length > 0) {
      const latest = todayRecords[todayRecords.length - 1]
      console.log('latest from todayRecords:', latest.time.toISOString(), 'temp:', latest.tempC)
      
      const dataAgeMinutes = (now.getTime() - latest.time.getTime()) / (1000 * 60)
      console.log('dataAgeMinutes:', dataAgeMinutes)
    }
  }
}

main().catch(console.error)
