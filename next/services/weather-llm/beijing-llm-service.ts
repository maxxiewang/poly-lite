import OpenAI from 'openai'
import path from 'path'
import { readFile } from 'fs/promises'
import { z } from 'zod'
import { agentConfig } from '@/agent/config'
import { buildBeijingWeatherBundle, type BeijingWeatherBundle } from '@/services/beijing-weather-service'

const beijingLlmAnalysisSchema = z.object({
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

export type BeijingLlmAnalysis = z.infer<typeof beijingLlmAnalysisSchema>

export type BeijingLlmRunResult = {
  analysis: BeijingLlmAnalysis
  analyzedAt: string
  modelName: string
  durationMs: number
  input: Record<string, unknown>
}

function buildBeijingPromptInput(bundle: BeijingWeatherBundle) {
  return {
    cityKey: bundle.oracle.cityKey,
    cityName: bundle.oracle.cityName,
    stationId: bundle.oracle.stationId,
    stationName: bundle.oracle.stationName,
    latestTime: bundle.oracle.latestTime,
    analysisContext: bundle.oracle.analysisContext,
    settlementContext: bundle.oracle.settlementContext,
    facts: bundle.oracle.facts,
    programAnalysis: {
      citySpecificAnalysis: bundle.oracle.citySpecificAnalysis,
      signalSummary: bundle.signalSummary,
    },
    chainGroups: bundle.chainGroups,
  }
}

async function loadBeijingPromptTemplate() {
  const promptPath = path.join(process.cwd(), '..', 'temp', 'weather', 'beijing_v1_prompt.md')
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

function parseBeijingLlmAnalysis(content: string) {
  const parsed = JSON.parse(extractJsonBlock(content))
  return beijingLlmAnalysisSchema.parse(parsed)
}

export async function runBeijingLlmAnalysis(): Promise<BeijingLlmRunResult> {
  const provider = agentConfig.llm.DEEPSEEK_OFFICIAL
  if (!provider?.apiKey || !provider?.model) {
    throw new Error('DEEPSEEK_OFFICIAL is not configured. Check DEEPSEEK_API_KEY and model settings.')
  }

  const [bundle, promptTemplate] = await Promise.all([
    buildBeijingWeatherBundle(),
    loadBeijingPromptTemplate(),
  ])

  const input = buildBeijingPromptInput(bundle)
  const userPrompt = `${promptTemplate.trim()}\n\nAnalyze the following Beijing ZBAA warming-chain fact bundle and return JSON only.\n\n${JSON.stringify(input, null, 2)}`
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
  const analysis = parseBeijingLlmAnalysis(response)

  return {
    analysis,
    analyzedAt: new Date().toISOString(),
    modelName: provider.name,
    durationMs: Date.now() - startedAt,
    input,
  }
}
