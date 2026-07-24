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
    CCAPI_GEMINI_31_PRO_PREVIEW: {
      name: 'CCAPI_GEMINI_31_PRO_PREVIEW',
      // 决策实验可能包含长推理；CCAPI Direct 路由用于长任务，避免标准入口的 Cloudflare 读超时。
      baseURL: 'https://api-direct.ccapi.us/v1',
      model: 'gemini-3.1-pro-preview',
      apiKey: process.env.CC_GEMINI_API_KEY,
      reasoning: false,
    },
    CCAPI_GPT_56_SOL: {
      name: 'CCAPI_GPT_56_SOL',
      baseURL: 'https://api-direct.ccapi.us/v1',
      model: 'gpt-5.6-sol',
      apiKey: process.env.CC_OPENAI_API_KEY,
      reasoning: false,
    },
    CCAPI_CLAUDE_OPUS_46_HIGH: {
      name: 'CCAPI_CLAUDE_OPUS_46_HIGH',
      baseURL: 'https://api-direct.ccapi.us/v1',
      model: 'claude-opus-4-8-high',
      apiKey: process.env.CC_CLAUDE_API_KEY,
      reasoning: false,
    },
    CCAPI_GROK_45: {
      name: 'CCAPI_GROK_45',
      baseURL: 'https://api-direct.ccapi.us/v1',
      model: 'grok-4.5',
      apiKey: process.env.CC_GROK_API_KEY,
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
