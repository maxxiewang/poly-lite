/**
 * 测试持仓方向解析
 */
import { getDirection, getDirectionDisplay } from '../utils/direction-parser'

console.log('=== 持仓方向解析测试 ===\n')

// 测试用例
const testCases = [
  {
    name: 'Over/Under类型 - Under',
    question: 'O/U 234.5 - Under',
    eventTitle: 'Trail Blazers vs. Rockets (2025-11-15)',
    expected: 'Under'
  },
  {
    name: 'Over/Under类型 - Over',
    question: 'O/U 234.5 - Over',
    eventTitle: 'Trail Blazers vs. Rockets (2025-11-15)',
    expected: 'Over'
  },
  {
    name: '球队对战 - Thunder',
    question: 'Thunder',
    eventTitle: 'Thunder vs. Clippers (2025-11-15)',
    expected: 'Thunder'
  },
  {
    name: '球队对战 - Clippers',
    question: 'Clippers',
    eventTitle: 'Thunder vs. Clippers (2025-11-15)',
    expected: 'Clippers'
  },
  {
    name: '球队对战 - Thunder - Yes',
    question: 'Thunder vs. Clippers - Thunder - Yes',
    eventTitle: 'Thunder vs. Clippers (2025-11-15)',
    expected: 'Thunder - Yes'
  },
  {
    name: '球队对战 - Clippers - No',
    question: 'Thunder vs. Clippers - Clippers - No',
    eventTitle: 'Thunder vs. Clippers (2025-11-15)',
    expected: 'Clippers - No'
  },
  {
    name: 'Match Winner格式',
    question: 'Match Winner - Thunder',
    eventTitle: 'Thunder vs. Clippers (2025-11-15)',
    expected: 'Thunder'
  },
  {
    name: '空question',
    question: '',
    eventTitle: 'Thunder vs. Clippers (2025-11-15)',
    expected: 'N/A'
  },
  {
    name: '包含under的球队名 - Thunder',
    question: 'Thunder',
    eventTitle: 'Thunder vs. Clippers (2025-11-15)',
    expected: 'Thunder'
  },
  {
    name: '包含over的球队名 - Overbrook',
    question: 'Overbrook',
    eventTitle: 'Overbrook vs. Clippers (2025-11-15)',
    expected: 'Overbrook'
  },
  {
    name: 'O/U格式 - Under',
    question: 'O/U 234.5 - Under',
    eventTitle: 'Thunder vs. Clippers (2025-11-15)',
    expected: 'Under'
  },
  {
    name: 'O/U格式 - Over',
    question: 'O/U 234.5 - Over',
    eventTitle: 'Thunder vs. Clippers (2025-11-15)',
    expected: 'Over'
  },
  {
    name: '网球比赛 - 带赛事名称前缀 - Tomljanovic',
    question: 'Ajla Tomljanovic',
    eventTitle: 'Mubadala Abu Dhabi Open: Ajla Tomljanovic vs Leylah Fernandez',
    expected: 'Ajla Tomljanovic'
  },
  {
    name: '网球比赛 - 带赛事名称前缀 - Fernandez',
    question: 'Leylah Fernandez',
    eventTitle: 'Mubadala Abu Dhabi Open: Ajla Tomljanovic vs Leylah Fernandez',
    expected: 'Leylah Fernandez'
  },
  {
    name: '网球比赛 - 带赛事名称前缀 - Match Winner格式',
    question: 'Match Winner - Ajla Tomljanovic',
    eventTitle: 'Mubadala Abu Dhabi Open: Ajla Tomljanovic vs Leylah Fernandez',
    expected: 'Ajla Tomljanovic'
  },
  {
    name: '网球比赛 - 姓氏模糊匹配 - Tomljanovic',
    question: 'Tomljanovic',
    eventTitle: 'Mubadala Abu Dhabi Open: Ajla Tomljanovic vs Leylah Fernandez',
    expected: 'Ajla Tomljanovic'
  },
  {
    name: '网球比赛 - 带赛事名称前缀 - Yes/No格式',
    question: 'Mubadala Abu Dhabi Open: Ajla Tomljanovic vs Leylah Fernandez - Ajla Tomljanovic - Yes',
    eventTitle: 'Mubadala Abu Dhabi Open: Ajla Tomljanovic vs Leylah Fernandez',
    expected: 'Ajla Tomljanovic - Yes'
  }
]

let passCount = 0
let failCount = 0

for (const testCase of testCases) {
  const result = getDirection(testCase.question, testCase.eventTitle)
  const display = getDirectionDisplay(testCase.question, testCase.eventTitle)
  const passed = result === testCase.expected

  if (passed) {
    passCount++
    console.log(`✅ ${testCase.name}`)
  } else {
    failCount++
    console.log(`❌ ${testCase.name}`)
    console.log(`   Question: "${testCase.question}"`)
    console.log(`   Expected: "${testCase.expected}"`)
    console.log(`   Got: "${result}"`)
    console.log(`   Display: "${display}"`)
  }
  console.log()
}

console.log(`=== 测试结果 ===`)
console.log(`通过: ${passCount}/${testCases.length}`)
console.log(`失败: ${failCount}/${testCases.length}`)
