/**
 * Agent Zod Schemas
 * 新架构：TOP30 为主 + 雷达辅助
 */
import { z } from 'zod'

// 候选比赛数据结构
export const candidateEventSchema = z.object({
  event_id: z.string(),
  title: z.string(),
  enddate: z.string(),
  tags: z.string(),
  volume: z.number(),
  sport_type: z.string().nullable(),
})
export type CandidateEvent = z.infer<typeof candidateEventSchema>

// TOP20 持仓者数据
export const top20HolderSchema = z.object({
  rank: z.number(),
  trader_name: z.string(),
  direction: z.string(),           // 持仓方向（球队/Over/Under等）
  invested_usd: z.number(),        // 投入金额
  current_value: z.number(),       // 当前持仓价值（排序依据）
  roi: z.number(),                 // 当前 ROI（正=市场顺，负=市场逆）
  smart_score: z.number().nullable(),
  smart_level: z.string().nullable(),
})
export type Top20Holder = z.infer<typeof top20HolderSchema>

// TOP20 数据（主要数据源）
export const top20DataSchema = z.object({
  holders: z.array(top20HolderSchema),
  // TOP3 统计
  top3: z.array(top20HolderSchema),
  top3AvgRoi: z.number(),
  // 大师级玩家（score >= 65）
  masterHolders: z.array(top20HolderSchema),
  masterCount: z.number(),
  // 职业群体（50 <= score < 65）
  proHolders: z.array(top20HolderSchema),
  proCount: z.number(),
  // 普通玩家（score < 50）
  normalHolders: z.array(top20HolderSchema),
  normalCount: z.number(),
})
export type Top20Data = z.infer<typeof top20DataSchema>

// 雷达信号数据（辅助数据源）
export const radarSignalSchema = z.object({
  trader_name: z.string(),
  direction: z.string(),
  invested_usd: z.number(),
  current_value: z.number(),       // 当前持仓价值
  confidence_ratio: z.number().nullable(),
  smart_score: z.number(),
  smart_level: z.string(),
})
export type RadarSignal = z.infer<typeof radarSignalSchema>

export const radarDataSchema = z.object({
  hasSignal: z.boolean(),
  signals: z.array(radarSignalSchema),
  signalCount: z.number(),
})
export type RadarData = z.infer<typeof radarDataSchema>

// 聪明钱持仓数据（V2 Prompt 专用）
export const smartMoneyPositionSchema = z.object({
  trader_name: z.string(),
  direction: z.string(),
  current_value: z.number(),
  smart_score: z.number(),
  confidence_ratio: z.number().nullable(),
})
export type SmartMoneyPosition = z.infer<typeof smartMoneyPositionSchema>

export const smartMoneyDataSchema = z.object({
  positions: z.array(smartMoneyPositionSchema),
  count: z.number(),
})
export type SmartMoneyData = z.infer<typeof smartMoneyDataSchema>

// 聪明钱信号（第一层验证）
export const smartMoneySignalSchema = z.object({
  hasSignal: z.boolean(),
  signalStrength: z.enum(['strong', 'medium', 'weak', 'none']),
  dominantDirection: z.string().nullable(),
  consensusRatio: z.number(),
  count: z.number(),
  marketType: z.enum(['Moneyline', 'Total', 'Spread', 'Mixed']),
})
export type SmartMoneySignal = z.infer<typeof smartMoneySignalSchema>

// 大户情绪（第二层验证）
export const bigPlayerSentimentSchema = z.object({
  hasSentiment: z.boolean(),
  dominantDirection: z.string().nullable(),
  consensusRatio: z.number(),
  count: z.number(),
  marketType: z.enum(['Moneyline', 'Total', 'Spread', 'Mixed']),
  top10: z.array(top20HolderSchema),
})
export type BigPlayerSentiment = z.infer<typeof bigPlayerSentimentSchema>

// TOP认定（第三层验证）
export const topValidationSchema = z.object({
  hasValidation: z.boolean(),
  consistentCount: z.number(),
  direction: z.string().nullable(),
})
export type TopValidation = z.infer<typeof topValidationSchema>

// 比赛分析数据（喂给 LLM）
export const eventAnalysisDataSchema = z.object({
  event: z.object({
    event_id: z.string(),
    title: z.string(),
    time: z.string(),
    sport_type: z.string(),
  }),
  smartMoneySignal: smartMoneySignalSchema,
  bigPlayerSentiment: bigPlayerSentimentSchema,
  topValidation: topValidationSchema,
})
export type EventAnalysisData = z.infer<typeof eventAnalysisDataSchema>

// LLM 分析结果
export const analysisResultSchema = z.object({
  recommend: z.boolean().describe('是否推荐 (true=BET, false=SKIP)'),
  direction: z.string().nullable().describe('推荐方向 (Team A 或 Over 等)，SKIP 时可为 null'),
  confidence: z.number().min(0).max(100).nullable().transform(v => v ?? 0).describe('置信度 0-100，null 时默认为 0'),
  market_type: z.string().nullable().describe('市场类型 (Moneyline/Spread/Total)'),
  analysis_summary: z.string().describe('简述 TOP3 分布及 Smart 群体倾向'),
  risk_warning: z.string().nullable().describe('风险点（如大户抗单、雷达背离），无则为 null'),
})
export type AnalysisResult = z.infer<typeof analysisResultSchema>

export const priceInfoSchema = z.object({
  question: z.string().optional(),
  outcomes: z.array(z.string()).optional(),
  prices: z.array(z.number()).optional(),
})

export type PriceInfo = z.infer<typeof priceInfoSchema>

export const recommendationSchema = z.object({
  event_id: z.string(),
  event_title: z.string(),
  volume: z.number().optional(),
  start_time: z.string().nullable().optional(),
  direction: z.string(),
  market_type: z.string(),
  confidence: z.number(),
  analysis_summary: z.string(),
  risk_warning: z.string().nullable(),
  price_info: priceInfoSchema.optional(),
})
export type Recommendation = z.infer<typeof recommendationSchema>
