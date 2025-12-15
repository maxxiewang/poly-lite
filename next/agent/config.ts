/**
 * Agent 配置
 */
export const agentConfig = {
  // LLM 配置（火山方舟 DeepSeek V3）
  llm: {
    baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
    model: process.env.ARK_MODEL_ID || '',  // 火山方舟的 endpoint ID
    apiKey: process.env.ARK_API_KEY || '',
    temperature: 0.3,
  },
  // 候选过滤条件
  filter: {
    minScore: 50,           // 最低 Smart Score
    hoursBeforeStart: 2,    // 开赛前 N 小时内
    minInvested: 100,       // 最低投入金额
  },
  // Finder 阈值
  finder: {
    minEliteCount: 2,       // 至少 N 个 ELITE/SHARP
    minConsensus: 0.7,      // 最低共识度 70%
  },
  // Veto 阈值
  veto: {
    insiderThreshold: 50000,  // 单笔超过此金额视为潜在 insider
    minConfidenceRatio: 0.7,  // 最低置信度
  },
  // Bark 推送
  bark: {
    server: process.env.BARK_SERVER || 'https://api.day.app',
    key: process.env.BARK_KEY || '',
  },
  // 去重缓存时间（小时）
  dedupeHours: 4,
}
