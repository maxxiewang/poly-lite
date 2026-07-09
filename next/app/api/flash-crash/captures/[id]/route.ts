import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST() {
  return NextResponse.json(
    {
      success: false,
      error: 'Flash trade capture has been disabled',
    },
    { status: 410 },
  )
}
