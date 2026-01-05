/**
 * Agent 配置
 */
export const agentConfig = {
  // LLM 配置
  llm: {
    temperature: 0.3,
    R1_V1: {
      name: 'R1_V1',
      baseURL: 'https://api.siliconflow.cn/v1',
      model: 'Pro/deepseek-ai/DeepSeek-V3.2',
      apiKey: process.env.SILICONFLOW_API_KEY,
      reasoning: true,
    },
    R1_32B_V1: {
      name: 'R1_32B_V1',
      baseURL: 'https://api.siliconflow.cn/v1',
      model: 'deepseek-ai/DeepSeek-R1-Distill-Qwen-32B',
      apiKey: process.env.SILICONFLOW_API_KEY,
      reasoning: true,
    },
    R1_V2: {
      name: 'R1_V2',
      baseURL: 'https://api.siliconflow.cn/v1',
      model: 'Pro/deepseek-ai/DeepSeek-V3.2',
      apiKey: process.env.SILICONFLOW_API_KEY,
      reasoning: true,
    },
    R1_32B_V2: {
      name: 'R1_32B_V2',
      baseURL: 'https://api.siliconflow.cn/v1',
      model: 'deepseek-ai/DeepSeek-R1-Distill-Qwen-32B',
      apiKey: process.env.SILICONFLOW_API_KEY,
      reasoning: true,  // 有些模型开启 reasoning 模式
    },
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
