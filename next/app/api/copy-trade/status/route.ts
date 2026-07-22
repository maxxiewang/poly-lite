import { NextResponse } from 'next/server'
import { copyTradeRepository } from '@/database/repositories/copy-trade-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() { return NextResponse.json(copyTradeRepository.getRuntimeStatus()) }
