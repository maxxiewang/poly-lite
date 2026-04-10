import OpenAI from 'openai'
import path from 'path'
import { readFile } from 'fs/promises'
import { z } from 'zod'
import { agentConfig } from '@/agent/config'
import { buildMunichOracleBundle, type MunichOracleBundle } from '@/services/munich-oracle-service'

const munichLlmAnalysisSchema = z.object({
  analysis_allowed: z.boolean(),
  blocking_reason: z.string(),
  chain_assessment: z.object({
    summary: z.string(),
    confidence: z.enum(['low', 'medium', 'high']),
    model_trust: z.enum(['low', 'medium', 'high']),
    time_window_status: z.enum(['optimal', 'degraded', 'expired', 'pre_window']),
    anchor_station: z.string(),
  }),
  supporting_evidence: z.array(z.string()),
  disruptive_evidence: z.array(z.string()),
  trading_bias: z.enum(['bullish', 'cautious bullish', 'neutral', 'cautious bearish', 'bearish']),
  key_invalidation: z.array(z.string()),
  reasoning_notes: z.array(z.string()),
})

export type MunichLlmAnalysis = z.infer<typeof munichLlmAnalysisSchema>

export type MunichLlmRunResult = {
  analysis: MunichLlmAnalysis
  analyzedAt: string
  modelName: string
  durationMs: number
  input: Record<string, unknown>
}

function buildMunichPromptInput(bundle: MunichOracleBundle) {
  const { neighborStates, ...otherFacts } = bundle.oracle.facts
  const { foehnSignalState, ...neighborFactStates } = neighborStates

  return {
    cityKey: bundle.oracle.cityKey,
    cityName: bundle.oracle.cityName,
    stationId: bundle.oracle.stationId,
    observationNetwork: bundle.oracle.observationNetwork,
    latestTime: bundle.oracle.latestTime,
    analysisContext: bundle.oracle.analysisContext,
    dataSufficiency: bundle.oracle.dataSufficiency,
    facts: {
      ...otherFacts,
      neighborStates: neighborFactStates,
    },
    anomalyContext: {
      foehnFacts: {
        northState: neighborStates.foehnNorthState,
        southState: neighborStates.foehnSouthState,
      },
    },
    programAnalysis: {
      foehnSignalState,
      citySpecificAnalysis: bundle.oracle.citySpecificAnalysis,
    },
    chainGroups: bundle.chainGroups,
    diagnostics: bundle.diagnostics,
  }
}

async function loadMunichPromptTemplate() {
  const promptPath = path.join(process.cwd(), '..', 'temp', 'weather', 'munich_v2_prompt.md')
  return readFile(promptPath, 'utf8')
}

function extractJsonBlock(content: string) {
  let jsonStr = content.trim()
  const fenced = jsonStr.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)
  if (fenced?.[1]) {
    jsonStr = fenced[1].trim()
  } else if (jsonStr.startsWith('```')) {
    const firstNewline = jsonStr.indexOf('\n')
    jsonStr = (firstNewline >= 0 ? jsonStr.slice(firstNewline + 1) : '').trim()
    jsonStr = jsonStr.replace(/```$/g, '').trim()
  }
  const firstBrace = jsonStr.indexOf('{')
  const lastBrace = jsonStr.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    jsonStr = jsonStr.slice(firstBrace, lastBrace + 1)
  }
  return jsonStr
}

function parseMunichLlmAnalysis(content: string) {
  const parsed = JSON.parse(extractJsonBlock(content))
  return munichLlmAnalysisSchema.parse(parsed)
}

export async function runMunichLlmAnalysis(): Promise<MunichLlmRunResult> {
  const provider = agentConfig.llm.DEEPSEEK_OFFICIAL
  if (!provider?.apiKey || !provider?.model) {
    throw new Error('DEEPSEEK_OFFICIAL LLM 未配置，请检查 DEEPSEEK_API_KEY 与模型配置')
  }

  const [bundle, promptTemplate] = await Promise.all([
    buildMunichOracleBundle(),
    loadMunichPromptTemplate(),
  ])

  const input = buildMunichPromptInput(bundle)
  const userPrompt = `${promptTemplate.trim()}\n\n请分析下面这份 Munich EDDM 升温链路事实包，并且只返回 JSON。\n\n${JSON.stringify(input, null, 2)}`
  const systemPrompt =
    'You are a careful weather-market analyst. Follow the user instructions exactly and return valid JSON only.'

  const client = new OpenAI({
    apiKey: provider.apiKey,
    baseURL: provider.baseURL,
  })

  const startedAt = Date.now()
  const requestParams: Parameters<typeof client.chat.completions.create>[0] = {
    model: provider.model,
    temperature: agentConfig.llm.temperature,
    max_tokens: 4000,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  }

  if (provider.reasoning ?? true) {
    Object.assign(requestParams, { reasoning: { enabled: true } })
  }

  const completion = (await client.chat.completions.create(
    requestParams,
  )) as OpenAI.Chat.Completions.ChatCompletion
  const response = completion.choices[0]?.message?.content || ''
  const analysis = parseMunichLlmAnalysis(response)

  return {
    analysis,
    analyzedAt: new Date().toISOString(),
    modelName: provider.name,
    durationMs: Date.now() - startedAt,
    input,
  }
}
