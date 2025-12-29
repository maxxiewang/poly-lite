/**
 * Agent 配置
 */
export const agentConfig = {
  // LLM 配置
  llm: {
    temperature: 0.3,
    // GLM-4.7 (Z.ai via OpenRouter)
    glm: {
      name: 'glm-4.7',
      baseURL: 'https://openrouter.ai/api/v1',
      model: process.env.GLM_MODEL || 'z-ai/glm-4.7',
      apiKey: process.env.OPENROUTER_API_KEY || '',
      reasoning: true,
    },
    // OpenRouter (Claude 等)
    openrouter: {
      name: process.env.OPENROUTER_MODEL_NAME || 'openrouter',
      baseURL: 'https://openrouter.ai/api/v1',
      model: process.env.OPENROUTER_MODEL || '',
      apiKey: process.env.OPENROUTER_API_KEY || '',
      reasoning: false,
    },
    // MiMO (Xiaomi) - 需要开启 reasoning 模式
    mimo: {
      name: 'mimo',
      baseURL: 'https://openrouter.ai/api/v1',
      model: process.env.MIMO_MODEL || 'xiaomi/mimo-v2-flash:free',
      apiKey: process.env.OPENROUTER_API_KEY || '',  // 复用 OpenRouter API Key
      reasoning: true,  // MiMO 需要开启 reasoning 模式
    },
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
