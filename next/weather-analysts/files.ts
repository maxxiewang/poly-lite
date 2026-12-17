import { statSync } from 'node:fs'
import path from 'node:path'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { cityDayRecord } from './record'

export const root = path.resolve(process.env.WEATHER_DSH_DIR || '../output/weather/dsh')
export const dayFile = (city: number, date: string) => path.join(root, String(city), date + '.json')

export async function atomicJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID() + '.tmp'
  await writeFile(temp, JSON.stringify(value), { mode: 0o600 })
  await rename(temp, file)
}
export async function jsonFile(file: string) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
export async function readDay(city: number, date: string) {
  const value = await jsonFile(dayFile(city, date))
  return value === null ? null : cityDayRecord.parse(value)
}

// Separate from the worker's day file so a concurrent snapshot cannot undo a manual stop.
const stopFile = (city: number, date: string) => path.join(root, 'manual-stops', String(city), date + '.json')
export function stopDsh(city: number, date: string) {
  return atomicJson(stopFile(city, date), { city, date, stoppedAt: new Date().toISOString() })
}
export function dshStopped(city: number, date: string) {
  return !!statSync(stopFile(city, date), { throwIfNoEntry: false })
}
