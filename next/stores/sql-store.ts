import { create } from 'zustand'

interface QueryResult {
  columns: string[]
  data: Record<string, unknown>[]
  total: number
  truncated: boolean
  duration: number
}

interface HistoryItem {
  sql: string
  timestamp: number
}

interface SQLStore {
  // 当前查询状态
  sql: string
  result: QueryResult | null
  error: string | null

  // 历史记录
  history: HistoryItem[]

  // Actions
  setSql: (sql: string) => void
  setResult: (result: QueryResult | null) => void
  setError: (error: string | null) => void
  addToHistory: (sql: string) => void
  clearHistory: () => void
  reset: () => void
}

const MAX_HISTORY = 20
const DEFAULT_SQL = "SELECT name FROM sqlite_master WHERE type = 'table'"

export const useSQLStore = create<SQLStore>((set) => ({
  sql: DEFAULT_SQL,
  result: null,
  error: null,
  history: [],

  setSql: (sql) => set({ sql }),

  setResult: (result) => set({ result, error: null }),

  setError: (error) => set({ error, result: null }),

  addToHistory: (sql) => set((state) => {
    const trimmedSql = sql.trim()
    if (!trimmedSql) return state

    // 去重：如果已存在相同 SQL，移到最前面
    const filtered = state.history.filter(h => h.sql.trim() !== trimmedSql)
    const newHistory = [
      { sql: trimmedSql, timestamp: Date.now() },
      ...filtered
    ].slice(0, MAX_HISTORY)

    return { history: newHistory }
  }),

  clearHistory: () => set({ history: [] }),

  reset: () => set({
    sql: DEFAULT_SQL,
    result: null,
    error: null,
  }),
}))

