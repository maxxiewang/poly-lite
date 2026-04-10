import { NextResponse } from 'next/server'
import {
  collectChengduWeather,
  ensureChengduWeatherTask,
  getChengduPredictionWindowLabel,
  isChengduPredictionWindow,
} from '@/services/weather-collector-service'
import { weatherCollectionTaskRepository } from '@/database/repositories/weather-collection-task-repository'

export const dynamic = 'force-dynamic'

export async function GET() {
  console.log('[weather:chengdu] API request start')
  try {
    weatherCollectionTaskRepository.ensureTables()
    const task = weatherCollectionTaskRepository.getTaskByCity('chengdu') || null

    if (!task) {
      console.warn('[weather:chengdu] API request skipped because no collection task is configured')
      return NextResponse.json({
        success: false,
        error: 'Chengdu collection task is not configured',
        collectionTask: null,
      })
    }

    if (task.enabled !== 1) {
      console.warn('[weather:chengdu] API request skipped because total switch is disabled')
      return NextResponse.json({
        success: false,
        error: '成都总开关已关闭，当前不进行预测分析',
        collectionTask: task,
      })
    }

    if (!isChengduPredictionWindow()) {
      console.log('[weather:chengdu] API request skipped because current time is outside prediction window', {
        predictionWindow: getChengduPredictionWindowLabel(),
      })
      return NextResponse.json({
        success: false,
        error: `当前不在成都预测时段（${getChengduPredictionWindowLabel()}，Asia/Shanghai），已跳过分析`,
        collectionTask: task,
      })
    }

    const payload = await collectChengduWeather()
    console.log('[weather:chengdu] API request success', {
      generatedAt: payload.generatedAt,
      metarObsTime: payload.metar.obsTime,
      bestProxy: payload.bestProxy?.proxy || null,
      geovisCount: payload.geovis.length,
      recentStoredRows: payload.recentStoredRows.length,
      taskEnabled: task?.enabled ?? null,
    })
    weatherCollectionTaskRepository.markTaskRun('chengdu', 'success', null, JSON.stringify(payload))
    const updatedTask = weatherCollectionTaskRepository.getTaskByCity('chengdu') || task
    return NextResponse.json({
      success: true,
      data: payload,
      collectionTask: updatedTask,
    })
  } catch (error) {
    console.error('[weather:chengdu] API request failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to collect Chengdu weather data',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { enabled?: boolean; intervalMinutes?: number }
    ensureChengduWeatherTask({
      enabled: body.enabled ?? true,
      intervalMinutes: body.intervalMinutes ?? 15,
      note: '成都天气升温链采集任务',
    })
    weatherCollectionTaskRepository.setTaskEnabled('chengdu', body.enabled ?? true)
    const task = weatherCollectionTaskRepository.getTaskByCity('chengdu') || null
    return NextResponse.json({
      success: true,
      task,
    })
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to update Chengdu collection task',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    )
  }
}
