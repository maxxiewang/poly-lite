import { cities } from '@/app/weatherlist/cities'
import { decisionExperimentJobRepository } from '@/database/repositories/decision-experiment-job-repository'
import { runWeatherDecisionExperiment, type WeatherDecisionExperimentInput, type WeatherDecisionModelKey, type WeatherDecisionPromptKey } from '@/services/weather-analysis/weather-market-decision-service'

export type StoredDecisionExperimentRequest = {
  cityId: number
  input: WeatherDecisionExperimentInput
  modelKeys: WeatherDecisionModelKey[]
  promptKeys: WeatherDecisionPromptKey[]
}

export async function executeDecisionExperimentJob(jobId: string) {
  if (!decisionExperimentJobRepository.claim(jobId)) return
  const job = decisionExperimentJobRepository.getById(jobId)
  if (!job) return
  try {
    const request = JSON.parse(job.requestJson) as StoredDecisionExperimentRequest
    const city = cities.find((entry) => entry.id === request.cityId)
    if (!city) throw new Error('未找到任务对应的城市')
    const result = await runWeatherDecisionExperiment(city, request.input, request.modelKeys, request.promptKeys, jobId)
    decisionExperimentJobRepository.complete(jobId, JSON.stringify(result))
  } catch (error) {
    decisionExperimentJobRepository.fail(jobId, error instanceof Error ? error.message : String(error))
  }
}
