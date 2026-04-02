import { NextRequest, NextResponse } from 'next/server'
import { smartMoneyAddressRepo } from '@/database/repositories/smart-money-address-repository'

// 初始化表
smartMoneyAddressRepo.initTable()

/**
 * GET /api/smart-money-addresses
 * 获取所有聪明钱地址
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const activeOnly = searchParams.get('active') === 'true'
    
    const addresses = activeOnly 
      ? smartMoneyAddressRepo.getActive()
      : smartMoneyAddressRepo.getAll()
    
    return NextResponse.json({ 
      success: true, 
      data: addresses,
      count: addresses.length 
    })
  } catch (error) {
    console.error('获取聪明钱地址失败:', error)
    return NextResponse.json(
      { success: false, error: '获取失败' },
      { status: 500 }
    )
  }
}

/**
 * POST /api/smart-money-addresses
 * 添加新地址
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { address, label, description, is_active = true } = body
    
    if (!address || typeof address !== 'string') {
      return NextResponse.json(
        { success: false, error: '地址不能为空' },
        { status: 400 }
      )
    }
    
    // 检查地址是否已存在
    const existing = smartMoneyAddressRepo.getByAddress(address)
    if (existing) {
      return NextResponse.json(
        { success: false, error: '该地址已存在' },
        { status: 409 }
      )
    }
    
    const newAddress = smartMoneyAddressRepo.create({
      address: address.trim(),
      label: label?.trim(),
      description: description?.trim(),
      is_active,
    })
    
    return NextResponse.json({ 
      success: true, 
      data: newAddress 
    })
  } catch (error) {
    console.error('添加聪明钱地址失败:', error)
    return NextResponse.json(
      { success: false, error: '添加失败' },
      { status: 500 }
    )
  }
}

/**
 * PUT /api/smart-money-addresses
 * 批量添加地址
 */
export async function PUT(request: NextRequest) {
  try {
    const body = await request.json()
    const { addresses } = body
    
    if (!Array.isArray(addresses) || addresses.length === 0) {
      return NextResponse.json(
        { success: false, error: '地址列表不能为空' },
        { status: 400 }
      )
    }
    
    const validAddresses = addresses
      .filter((addr: any) => typeof addr === 'string' && addr.trim())
      .map((addr: string) => ({
        address: addr.trim(),
        is_active: true,
      }))
    
    const count = smartMoneyAddressRepo.batchCreate(validAddresses)
    
    return NextResponse.json({ 
      success: true, 
      data: { inserted: count, total: validAddresses.length }
    })
  } catch (error) {
    console.error('批量添加聪明钱地址失败:', error)
    return NextResponse.json(
      { success: false, error: '批量添加失败' },
      { status: 500 }
    )
  }
}
