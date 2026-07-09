import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function disabledResponse() {
  return NextResponse.json(
    {
      success: false,
      error: 'CLOB capture has been disabled',
    },
    { status: 410 },
  )
}

export async function GET() {
  return disabledResponse()
}

export async function POST() {
  return disabledResponse()
}
