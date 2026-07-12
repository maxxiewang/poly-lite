import { NextRequest, NextResponse } from 'next/server'
import { reportWindowCaptureRepository } from '@/database/repositories/report-window-capture-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ success: false, error: '无效录制编号' }, { status: 400 })
  const session = reportWindowCaptureRepository.getSession(id)
  if (!session) return NextResponse.json({ success: false, error: '录制不存在' }, { status: 404 })
  return NextResponse.json({ success: true, session, events: reportWindowCaptureRepository.listEvents(id) })
}
