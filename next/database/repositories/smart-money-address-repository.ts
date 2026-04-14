import getDatabase from '../db'

export interface SmartMoneyAddress {
  id?: number
  address: string
  label?: string
  description?: string
  is_active: boolean
  created_at?: string
  updated_at?: string
}

export class SmartMoneyAddressRepository {
  private initialized = false

  initTable() {
    if (this.initialized) return
    const db = getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS smart_money_addresses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        address TEXT NOT NULL UNIQUE,
        label TEXT,
        description TEXT,
        is_active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `)

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_smart_money_addresses_active 
      ON smart_money_addresses(is_active)
    `)
    this.initialized = true
  }

  private ensureInitialized() {
    this.initTable()
  }

  /**
   * 获取所有聪明钱地址
   */
  getAll(): SmartMoneyAddress[] {
    this.ensureInitialized()
    const db = getDatabase()
    return db.prepare('SELECT * FROM smart_money_addresses ORDER BY created_at DESC').all() as SmartMoneyAddress[]
  }

  /**
   * 获取活跃的聪明钱地址
   */
  getActive(): SmartMoneyAddress[] {
    this.ensureInitialized()
    const db = getDatabase()
    return db.prepare('SELECT * FROM smart_money_addresses WHERE is_active = 1 ORDER BY created_at DESC').all() as SmartMoneyAddress[]
  }

  /**
   * 根据ID获取地址
   */
  getById(id: number): SmartMoneyAddress | undefined {
    this.ensureInitialized()
    const db = getDatabase()
    return db.prepare('SELECT * FROM smart_money_addresses WHERE id = ?').get(id) as SmartMoneyAddress | undefined
  }

  /**
   * 根据地址获取
   */
  getByAddress(address: string): SmartMoneyAddress | undefined {
    this.ensureInitialized()
    const db = getDatabase()
    return db.prepare('SELECT * FROM smart_money_addresses WHERE address = ?').get(address) as SmartMoneyAddress | undefined
  }

  /**
   * 添加新地址
   */
  create(data: Omit<SmartMoneyAddress, 'id' | 'created_at' | 'updated_at'>): SmartMoneyAddress {
    this.ensureInitialized()
    const db = getDatabase()
    const now = new Date().toISOString()
    
    const result = db.prepare(`
      INSERT INTO smart_money_addresses (address, label, description, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(data.address, data.label || null, data.description || null, data.is_active ? 1 : 0, now, now)

    return this.getById(result.lastInsertRowid as number)!
  }

  /**
   * 更新地址
   */
  update(id: number, data: Partial<Omit<SmartMoneyAddress, 'id' | 'created_at'>>): SmartMoneyAddress | undefined {
    this.ensureInitialized()
    const db = getDatabase()
    const now = new Date().toISOString()
    
    const sets: string[] = []
    const values: any[] = []
    
    if (data.address !== undefined) {
      sets.push('address = ?')
      values.push(data.address)
    }
    if (data.label !== undefined) {
      sets.push('label = ?')
      values.push(data.label)
    }
    if (data.description !== undefined) {
      sets.push('description = ?')
      values.push(data.description)
    }
    if (data.is_active !== undefined) {
      sets.push('is_active = ?')
      values.push(data.is_active ? 1 : 0)
    }
    
    if (sets.length === 0) return this.getById(id)
    
    sets.push('updated_at = ?')
    values.push(now)
    values.push(id)
    
    db.prepare(`UPDATE smart_money_addresses SET ${sets.join(', ')} WHERE id = ?`).run(...values)
    
    return this.getById(id)
  }

  /**
   * 切换地址活跃状态
   */
  toggleActive(id: number): SmartMoneyAddress | undefined {
    this.ensureInitialized()
    const db = getDatabase()
    const address = this.getById(id)
    if (!address) return undefined
    
    const newStatus = address.is_active ? 0 : 1
    db.prepare('UPDATE smart_money_addresses SET is_active = ?, updated_at = ? WHERE id = ?')
      .run(newStatus, new Date().toISOString(), id)
    
    return this.getById(id)
  }

  /**
   * 删除地址
   */
  delete(id: number): boolean {
    this.ensureInitialized()
    const db = getDatabase()
    const result = db.prepare('DELETE FROM smart_money_addresses WHERE id = ?').run(id)
    return result.changes > 0
  }

  /**
   * 批量添加地址
   */
  batchCreate(addresses: Omit<SmartMoneyAddress, 'id' | 'created_at' | 'updated_at'>[]): number {
    this.ensureInitialized()
    const db = getDatabase()
    const now = new Date().toISOString()
    let count = 0
    
    const insert = db.transaction(() => {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO smart_money_addresses (address, label, description, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      
      for (const data of addresses) {
        const result = stmt.run(data.address, data.label || null, data.description || null, data.is_active ? 1 : 0, now, now)
        if (result.changes > 0) count++
      }
    })
    
    insert()
    return count
  }
}

export const smartMoneyAddressRepo = new SmartMoneyAddressRepository()
