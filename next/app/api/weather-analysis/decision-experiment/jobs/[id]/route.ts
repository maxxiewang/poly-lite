import { NextResponse } from 'next/server'

import { decisionExperimentJobRepository } from '@/database/repositories/decision-experiment-job-repository'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const job = decisionExperimentJobRepository.getById(params.id)
    if (!job) return NextResponse.json({ success: false, error: '未找到实验任务' }, { status: 404 })
    let result: unknown = null
    if (job.resultJson) {
      try { result = JSON.parse(job.resultJson) } catch { return NextResponse.json({ success: false, error: '实验任务结果损坏' }, { status: 500 }) }
    }
    return NextResponse.json({ success: true, job: { ...job, requestJson: undefined, resultJson: undefined, result } })
  } catch (error) {
    console.error('[weather-analysis][decision-experiment][job] failed', error)
    return NextResponse.json({ success: false, error: 'Unable to load decision experiment job', detail: error instanceof Error ? error.message : 'Unknown error' }, { status: 500 })
  }
}
