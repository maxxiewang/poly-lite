/**
 * Agent 配置
 */
export const agentConfig = {
  // LLM 配置
  llm: {
    temperature: 0.3,
    DEEPSEEK_OFFICIAL: {
      name: 'DEEPSEEK_OFFICIAL',
      baseURL: 'https://api.deepseek.com',
      model: 'deepseek-v4-pro',
      apiKey: process.env.DEEPSEEK_API_KEY,
      reasoning: false,
    },
    CCAPI_GEMINI_FLASH_LITE: {
      name: 'CCAPI_GEMINI_FLASH_LITE',
      baseURL: 'https://ccapi.us/v1',
      model: 'gemini-3.1-flash-lite',
      apiKey: process.env.CC_API_KEY,
      reasoning: false,
    },
    // DeepSeek_V3: {
    //   name: 'DeepSeek_V3',
    //   baseURL: 'https://api.siliconflow.cn/v1',
    //   model: 'Pro/deepseek-ai/DeepSeek-V3.2',
    //   apiKey: process.env.SILICONFLOW_API_KEY,
    //   reasoning: true,
    // },
    // MIMO_V1: {
    //   name: 'MiMo_V1',
    //   baseURL: 'https://openrouter.ai/api/v1',
    //   model: 'xiaomi/mimo-v2-flash:free',
    //   apiKey: process.env.OPENROUTER_API_KEY,  // 复用 OpenRouter API Key
    //   reasoning: true,
    // },
    MINIMAX: {
      name: 'MINIMAX',
      baseURL: 'https://openrouter.ai/api/v1',
      model: 'nvidia/nemotron-3-super-120b-a12b:free',
      apiKey: process.env.OPENROUTER_API_KEY,
      reasoning: true,
    },
    // mimo: {
    //   name: 'MiMo',
    //   baseURL: 'https://openrouter.ai/api/v1',
    //   model: 'xiaomi/mimo-v2-flash:free',
    //   apiKey: process.env.OPENROUTER_API_KEY,  // 复用 OpenRouter API Key
    //   reasoning: true,
    // },
  },
  // 候选过滤条件
  filter: {
    minScore: 20,           // 最低 Smart Score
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
    key: process.env.BARK_KEY,
  },
  // 去重缓存时间（小时）
  dedupeHours: 4,
}
