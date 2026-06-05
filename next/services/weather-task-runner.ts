import { weatherCollectionTaskRepository, type WeatherCollectionTask } from '@/database/repositories/weather-collection-task-repository'
import { collectGeovisData } from '@/services/geovis-collector-service'
import { collectMgmCurrent } from '@/services/mgm-collector-service'

type TaskRunSummary = {
  total: number
  due: number
  success: number
  error: number
  skipped: number
}

async function runTask(task: WeatherCollectionTask) {
  switch (task.collector_key) {
    case 'geovis_basic': {
      const config = task.config_json ? JSON.parse(task.config_json) as { geovis_area_code?: string } : {}
      if (!config.geovis_area_code) {
        throw new Error('geovis_area_code is required')
      }
      return collectGeovisData(task.city_key, config.geovis_area_code)
    }
    case 'mgm_current':
      return collectMgmCurrent(task)
    default:
      throw new Error(`Unsupported collector_key: ${task.collector_key}`)
  }
}

export async function runWeatherCollectionTasks(now = new Date()): Promise<TaskRunSummary> {
  const tasks = weatherCollectionTaskRepository.getEnabledTasks()
  const summary: TaskRunSummary = {
    total: tasks.length,
    due: 0,
    success: 0,
    error: 0,
    skipped: 0,
  }

  for (const task of tasks) {
    if (!weatherCollectionTaskRepository.isDue(task, now)) {
      summary.skipped += 1
      continue
    }

    summary.due += 1

    try {
      const result = await runTask(task)
      weatherCollectionTaskRepository.markTaskRun(task.city_key, 'success', null, JSON.stringify(result))
      summary.success += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[weather-task-runner] ${task.city_key}/${task.collector_key} failed:`, message)
      weatherCollectionTaskRepository.markTaskRun(task.city_key, 'error', message)
      summary.error += 1
    }
  }

  if (summary.total) {
    console.log(
      `[weather-task-runner] done: total=${summary.total} due=${summary.due} success=${summary.success} error=${summary.error} skipped=${summary.skipped}`,
    )
  }

  return summary
}
