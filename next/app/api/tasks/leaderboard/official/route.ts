import { NextResponse } from 'next/server'
import {
  getOfficialTasksWithStatus,
  getTaskById,
  collectOfficialLeaderboard,
} from '@/services/official-leaderboard-service'

// GET: 获取官方排行榜任务列表和状态
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const category = searchParams.get('category')
  
  let tasks = getOfficialTasksWithStatus()
  
  // 如果指定了 category，只返回该类别的任务
  if (category) {
    tasks = tasks.filter((t: any) => t.category === category)
  }
  
  return NextResponse.json({ tasks })
}

// POST: 执行官方 API 采集任务
export async function POST(request: Request) {
  const { taskId } = await request.json()
  const task = getTaskById(taskId)

  if (!task) {
    return NextResponse.json({ error: '任务不存在' }, { status: 400 })
  }

  const result = await collectOfficialLeaderboard(task.timePeriod, task.category)

  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    task: result.taskName,
    count: result.count,
  })
}
