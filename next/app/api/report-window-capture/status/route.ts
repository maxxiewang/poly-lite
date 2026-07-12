import { NextResponse } from 'next/server'
import { reportWindowCaptureService } from '@/services/report-window-capture/report-window-capture-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  return NextResponse.json(reportWindowCaptureService.getStatus())
}
