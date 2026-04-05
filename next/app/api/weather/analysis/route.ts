import { NextRequest, NextResponse } from 'next/server'
import { execFile } from 'child_process'
import { promisify } from 'util'
import path from 'path'

export const dynamic = 'force-dynamic'

const execFileAsync = promisify(execFile)

interface PythonOutput {
  stationId: string
  latestTemp: number
  latestTime: string
  actualMax: number
  wuMax: number
  ecmwfBaseline: number | null
  ecmwfMax: number | null
  ecmwfMaxTime: string | null
  ecmwfBias: number
  ironBottom: number
  ironTop: number
  predictedMax: number
  settlementCenter: number
  bracketLow: number
  bracketHigh: number
  safetyMargin: number
  riskLevel: 'RED' | 'YELLOW' | 'GREEN'
  riskMessage: string
  tradingStatus: 'VETO' | 'LOCKED' | 'OBSERVATION' | 'WARNING' | 'CLEAR'
  tradingInstruction: string
  solarAltitude: number
  sentinelMessage: string
  dataStale: boolean
  dataAgeMinutes: number
  fallbackUsed: boolean
  fallbackSource?: string
  recentMetars: Array<{ time: string; temp: number; raw: string }>
  stationReadings: Array<{ icao: string; temp: number; source: string }>
}

/**
 * 调用 Python 脚本获取气象分析数据
 */
async function runPythonScript(station: string): Promise<PythonOutput | null> {
  try {
    const scriptPath = path.join(process.cwd(), '..', 'temp', 'weather', `${station}.py`)
    const { stdout } = await execFileAsync('python3', [scriptPath, '--json'], {
      timeout: 30000,
      cwd: process.cwd(),
    })

    // 解析 Python 脚本的 JSON 输出
    const lines = stdout.trim().split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim()
      if (line.startsWith('{') && line.endsWith('}')) {
        try {
          return JSON.parse(line) as PythonOutput
        } catch {
          continue
        }
      }
    }

    console.error('[WeatherAnalysis] 无法解析 Python 输出:', stdout)
    return null
  } catch (error) {
    console.error('[WeatherAnalysis] Python 脚本执行失败:', error)
    return null
  }
}

/**
 * GET /api/weather/analysis
 * 获取气象分析数据（通过调用 Python 脚本）
 *
 * Query 参数:
 * - station: 站点代码 (chengdu, beijing)
 *
 * 示例:
 * /api/weather/analysis?station=chengdu
 * /api/weather/analysis?station=beijing
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const stationParam = searchParams.get('station') || 'chengdu'

    // 映射站点名称到 Python 脚本名（不包含 .py 扩展名）
    const stationMap: Record<string, string> = {
      'CHENGDU': 'chengdu_v3',
      'ZUUU': 'chengdu_v3',
      'CHENGDU_ZUUU': 'chengdu_v3',
      'BEIJING': 'beijing_v3',
      'ZBAA': 'beijing_v3',
      'MADRID': 'madrid',
      'LEMD': 'madrid',
    }

    const scriptName = stationMap[stationParam.toUpperCase()]
    if (!scriptName) {
      return NextResponse.json(
        {
          error: '不支持的站点代码',
          supportedStations: ['chengdu', 'beijing', 'madrid', 'ZUUU', 'ZBAA', 'LEMD'],
        },
        { status: 400 }
      )
    }

    const result = await runPythonScript(scriptName)

    if (!result) {
      return NextResponse.json(
        { error: '无法获取气象数据' },
        { status: 503 }
      )
    }

    return NextResponse.json({
      success: true,
      data: result,
    })
  } catch (error) {
    console.error('[WeatherAnalysis API] 错误:', error)
    return NextResponse.json(
      { error: '服务器内部错误' },
      { status: 500 }
    )
  }
}
