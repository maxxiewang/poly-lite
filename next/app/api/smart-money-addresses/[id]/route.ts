import { NextRequest, NextResponse } from 'next/server'
import { smartMoneyAddressRepo } from '@/database/repositories/smart-money-address-repository'

/**
 * PATCH /api/smart-money-addresses/[id]
 * 更新地址信息
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const id = parseInt(params.id)
    if (isNaN(id)) {
      return NextResponse.json(
        { success: false, error: '无效的ID' },
        { status: 400 }
      )
    }

    const body = await request.json()
    const { address, label, description, is_active } = body

    const existing = smartMoneyAddressRepo.getById(id)
    if (!existing) {
      return NextResponse.json(
        { success: false, error: '地址不存在' },
        { status: 404 }
      )
    }

    // 如果更新地址，检查是否与其他地址冲突
    if (address && address !== existing.address) {
      const duplicate = smartMoneyAddressRepo.getByAddress(address)
      if (duplicate && duplicate.id !== id) {
        return NextResponse.json(
          { success: false, error: '该地址已存在' },
          { status: 409 }
        )
      }
    }

    const updated = smartMoneyAddressRepo.update(id, {
      address: address?.trim(),
      label: label?.trim(),
      description: description?.trim(),
      is_active,
    })

    return NextResponse.json({
      success: true,
      data: updated
    })
  } catch (error) {
    console.error('更新聪明钱地址失败:', error)
    return NextResponse.json(
      { success: false, error: '更新失败' },
      { status: 500 }
    )
  }
}

/**
 * POST /api/smart-money-addresses/[id]/toggle
 * 切换地址活跃状态
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const id = parseInt(params.id)
    if (isNaN(id)) {
      return NextResponse.json(
        { success: false, error: '无效的ID' },
        { status: 400 }
      )
    }

    const { action } = await request.json()

    if (action === 'toggle') {
      const updated = smartMoneyAddressRepo.toggleActive(id)
      if (!updated) {
        return NextResponse.json(
          { success: false, error: '地址不存在' },
          { status: 404 }
        )
      }

      return NextResponse.json({
        success: true,
        data: updated
      })
    }

    return NextResponse.json(
      { success: false, error: '无效的操作' },
      { status: 400 }
    )
  } catch (error) {
    console.error('切换聪明钱地址状态失败:', error)
    return NextResponse.json(
      { success: false, error: '操作失败' },
      { status: 500 }
    )
  }
}

/**
 * DELETE /api/smart-money-addresses/[id]
 * 删除地址
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const id = parseInt(params.id)
    if (isNaN(id)) {
      return NextResponse.json(
        { success: false, error: '无效的ID' },
        { status: 400 }
      )
    }

    const existing = smartMoneyAddressRepo.getById(id)
    if (!existing) {
      return NextResponse.json(
        { success: false, error: '地址不存在' },
        { status: 404 }
      )
    }

    const deleted = smartMoneyAddressRepo.delete(id)

    return NextResponse.json({
      success: deleted,
      message: deleted ? '删除成功' : '删除失败'
    })
  } catch (error) {
    console.error('删除聪明钱地址失败:', error)
    return NextResponse.json(
      { success: false, error: '删除失败' },
      { status: 500 }
    )
  }
}
