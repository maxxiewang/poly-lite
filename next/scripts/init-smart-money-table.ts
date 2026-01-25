/**
 * 初始化 smart_money_positions 表
 */
import { smartMoneyPositionRepository } from '../database/repositories/smart-money-position-repository'

console.log('初始化 smart_money_positions 表...')
smartMoneyPositionRepository.initTable()
console.log('✅ 表创建成功')

const stats = smartMoneyPositionRepository.getStats()
console.log('📊 统计:', stats)
