'use client'

import { PCLayout } from '@/components/layout/PCLayout'

export default function AlphaScoringPage() {
  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-80px)] max-w-5xl mx-auto px-4 py-4 space-y-4">
        {/* 标题 + 核心公式 */}
        <div className="bg-white rounded-lg shadow-sm p-6">
          <h1 className="text-2xl font-bold text-gray-900 mb-4">Sports Smart Score V15</h1>
          <div className="bg-purple-50 border border-purple-200 p-3 rounded-lg font-mono text-center text-sm">
            <span className="text-purple-700 font-semibold">Smart Score</span> ={' '}
            <span className="text-purple-600">基础分</span> × <span className="text-blue-600">可信度</span> ×{' '}
            <span className="text-green-600">Gini</span> × <span className="text-orange-600">剥头皮</span> ×{' '}
            <span className="text-red-600">胜率</span>
          </div>
        </div>

        {/* 五大因子一览表 */}
        <div className="bg-white rounded-lg shadow-sm p-6">
          <h2 className="text-lg font-bold text-gray-900 mb-4">五大因子</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b-2 border-gray-200">
                  <th className="text-left py-3 px-2 font-semibold">因子</th>
                  <th className="text-left py-3 px-2 font-semibold">范围</th>
                  <th className="text-left py-3 px-2 font-semibold">解决的问题</th>
                  <th className="text-left py-3 px-2 font-semibold">计算方式</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                <tr>
                  <td className="py-3 px-2">
                    <span className="text-purple-600 font-semibold">💎 基础分</span>
                  </td>
                  <td className="py-3 px-2 font-mono">0-100</td>
                  <td className="py-3 px-2 text-gray-600">衡量盈利能力</td>
                  <td className="py-3 px-2 text-gray-500">近期PF(60分) + 历史PF(40分)</td>
                </tr>
                <tr>
                  <td className="py-3 px-2">
                    <span className="text-blue-600 font-semibold">🔒 可信度</span>
                  </td>
                  <td className="py-3 px-2 font-mono">0.3-1.0</td>
                  <td className="py-3 px-2 text-gray-600">惩罚样本太少</td>
                  <td className="py-3 px-2 text-gray-500">样本数(70%) + 投入金额(30%)</td>
                </tr>
                <tr>
                  <td className="py-3 px-2">
                    <span className="text-green-600 font-semibold">📊 Gini</span>
                  </td>
                  <td className="py-3 px-2 font-mono">0.5-1.0</td>
                  <td className="py-3 px-2 text-gray-600">惩罚靠单笔大赚</td>
                  <td className="py-3 px-2 text-gray-500">1.0 - Gini系数 × 0.5</td>
                </tr>
                <tr>
                  <td className="py-3 px-2">
                    <span className="text-orange-600 font-semibold">✂️ 剥头皮</span>
                  </td>
                  <td className="py-3 px-2 font-mono">0.3-1.0</td>
                  <td className="py-3 px-2 text-gray-600">惩罚套利/剥头皮</td>
                  <td className="py-3 px-2 text-gray-500">双重检测：套利+剥头皮</td>
                </tr>
                <tr>
                  <td className="py-3 px-2">
                    <span className="text-red-600 font-semibold">🎯 胜率</span>
                  </td>
                  <td className="py-3 px-2 font-mono">0.8-1.1</td>
                  <td className="py-3 px-2 text-gray-600">奖励高胜率，惩罚低胜率</td>
                  <td className="py-3 px-2 text-gray-500">剔除小额测试单，平方根重赏+线性触底</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* 用户评级 */}
        <div className="bg-white rounded-lg shadow-sm p-6">
          <h2 className="text-lg font-bold text-gray-900 mb-4">用户评级</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="text-center p-3 bg-red-50 rounded-lg border border-red-200">
              <div className="text-2xl mb-1">🔥</div>
              <div className="font-bold text-red-700">ELITE</div>
              <div className="text-xs text-gray-500">≥70分</div>
            </div>
            <div className="text-center p-3 bg-blue-50 rounded-lg border border-blue-200">
              <div className="text-2xl mb-1">✅</div>
              <div className="font-bold text-blue-700">SHARP</div>
              <div className="text-xs text-gray-500">55-69分</div>
            </div>
            <div className="text-center p-3 bg-green-50 rounded-lg border border-green-200">
              <div className="text-2xl mb-1">👀</div>
              <div className="font-bold text-green-700">SKILLED</div>
              <div className="text-xs text-gray-500">40-54分</div>
            </div>
            <div className="text-center p-3 bg-yellow-50 rounded-lg border border-yellow-200">
              <div className="text-2xl mb-1">⚖️</div>
              <div className="font-bold text-yellow-700">AVERAGE</div>
              <div className="text-xs text-gray-500">25-39分</div>
            </div>
            <div className="text-center p-3 bg-orange-50 rounded-lg border border-orange-200">
              <div className="text-2xl mb-1">⚠️</div>
              <div className="font-bold text-orange-700">WEAK</div>
              <div className="text-xs text-gray-500">10-24分</div>
            </div>
            <div className="text-center p-3 bg-gray-50 rounded-lg border border-gray-200">
              <div className="text-2xl mb-1">🚫</div>
              <div className="font-bold text-gray-700">INVALID</div>
              <div className="text-xs text-gray-500">&lt;10分</div>
            </div>
          </div>
        </div>

        {/* 因子详解 */}
        <div className="bg-white rounded-lg shadow-sm p-6 space-y-6">
          <h2 className="text-lg font-bold text-gray-900">因子详解</h2>

          {/* 基础分 */}
          <div className="border-l-4 border-purple-500 pl-4">
            <h3 className="font-semibold text-gray-900 mb-2">💎 基础分 (0-100)</h3>
            <p className="text-sm text-gray-600 mb-2">以盈亏比(PF)为核心，近期权重60%，历史权重40%</p>
            <div className="bg-gray-50 p-3 rounded text-xs font-mono">
              <div>近期PF = 最近50单的TOP80%重仓单盈亏比</div>
              <div>得分 = min(log₂(PF+1), 1.8) / 1.8 × 满分</div>
            </div>
            <div className="mt-2 text-xs text-gray-500">PF=1.0→24分 | PF=2.0→38分 | PF≥2.5→60分(满分)</div>
          </div>

          {/* 可信度 */}
          <div className="border-l-4 border-blue-500 pl-4">
            <h3 className="font-semibold text-gray-900 mb-2">🔒 可信度因子 (0.3-1.0)</h3>
            <p className="text-sm text-gray-600 mb-2">惩罚小样本，避免「3单赚100%」的偶然高分</p>
            <div className="bg-gray-50 p-3 rounded text-xs">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="font-semibold mb-1">样本数 (权重70%)</div>
                  <div className="text-gray-500">3单→0分 | 15单→0.58 | 50单→满分</div>
                </div>
                <div>
                  <div className="font-semibold mb-1">投入金额 (权重30%)</div>
                  <div className="text-gray-500">$100→0分 | $2K→0.48 | $50K→满分</div>
                </div>
              </div>
            </div>
            <div className="mt-2 text-xs">
              <span className="text-red-600 font-semibold">3单/$100 → 0.30</span>
              <span className="mx-2">|</span>
              <span className="text-green-600 font-semibold">50单/$50K → 1.0</span>
            </div>
          </div>

          {/* Gini */}
          <div className="border-l-4 border-green-500 pl-4">
            <h3 className="font-semibold text-gray-900 mb-2">📊 Gini因子 (0.5-1.0)</h3>
            <p className="text-sm text-gray-600 mb-2">惩罚盈利过度集中，防止靠1-2单大赚撑起高PF</p>
            <div className="bg-gray-50 p-3 rounded text-xs font-mono">Gini因子 = 1.0 - Gini系数 × 0.5</div>
            <div className="mt-2 text-xs text-gray-500">
              Gini=0(均匀)→1.0 | Gini=0.4→0.8 | Gini=0.6→0.7 | Gini=1(极端)→0.5
            </div>
          </div>

          {/* 剥头皮 */}
          <div className="border-l-4 border-orange-500 pl-4">
            <h3 className="font-semibold text-gray-900 mb-2">✂️ 剥头皮因子 (0.3-1.0)</h3>
            <p className="text-sm text-gray-600 mb-2">惩罚套利账号和高频小利润交易，无真实预测alpha</p>
            <div className="bg-gray-50 p-3 rounded text-xs space-y-2">
              <div>
                <div className="font-semibold mb-1 text-red-600">🎯 套利检测（仅NBA）：胜率 ≥ 60% 且 ROI &lt; 20%</div>
                <div className="text-gray-500">ROI=20%→1.0 | ROI=10%→0.65 | ROI=5%→0.475 | ROI≤2%→0.37</div>
              </div>
              <div>
                <div className="font-semibold mb-1 text-orange-600">✂️ 剥头皮检测：胜率 ≥ 75% 且 ROI &lt; 25%</div>
                <div className="text-gray-500">ROI=25%→1.0 | ROI=15%→0.72 | ROI=5%→0.44 | ROI≤2%→0.3</div>
              </div>
            </div>
            <div className="mt-2 text-xs text-gray-500">注：ROI = 盈利单总盈利 / 盈利单总投入</div>
          </div>

          {/* 胜率 */}
          <div className="border-l-4 border-red-500 pl-4">
            <h3 className="font-semibold text-gray-900 mb-2">🎯 胜率因子 (0.8-1.1)</h3>
            <p className="text-sm text-gray-600 mb-2">奖励高胜率，惩罚低胜率，剔除小额测试单</p>
            <div className="bg-gray-50 p-3 rounded text-xs space-y-2">
              <div>
                <div className="font-semibold mb-1 text-green-600">👑 奖励区间（55%-100%）：平方根平滑</div>
                <div className="text-gray-500">55%→1.0 | 60%→1.03 | 70%→1.06 | 80%→1.08 | 100%→1.10</div>
              </div>
              <div>
                <div className="font-semibold mb-1 text-yellow-600">📉 平庸衰减区（40%-55%）：线性下降</div>
                <div className="text-gray-500">40%→0.90 | 45%→0.93 | 50%→0.97 | 55%→1.00</div>
              </div>
              <div>
                <div className="font-semibold mb-1 text-red-600">🗑️ 噪音触底区（0%-40%）：缓和触底</div>
                <div className="text-gray-500">0%→0.80 | 10%→0.83 | 20%→0.85 | 30%→0.88 | 40%→0.90</div>
              </div>
            </div>
            <div className="mt-2 text-xs text-gray-500">注：剔除小额测试单（&lt;中位数×0.5），基于真实胜率计算</div>
          </div>
        </div>

        {/* 计算示例 */}
        <div className="bg-white rounded-lg shadow-sm p-6">
          <h2 className="text-lg font-bold text-gray-900 mb-4">计算示例</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 bg-green-50 rounded-lg border border-green-200">
              <div className="font-semibold text-green-700 mb-2">✅ 稳定巨鲸</div>
              <div className="text-xs text-gray-600 space-y-1">
                <div>基础分=71, 可信度=1.0, Gini=0.88, 剥头皮=1.0, 胜率=1.08</div>
                <div className="font-bold text-green-700 mt-2">71 × 1.0 × 0.88 × 1.0 × 1.08 = 67分</div>
              </div>
            </div>
            <div className="p-4 bg-yellow-50 rounded-lg border border-yellow-200">
              <div className="font-semibold text-yellow-700 mb-2">⚠️ 小样本高PF</div>
              <div className="text-xs text-gray-600 space-y-1">
                <div>
                  基础分=100, 可信度=<span className="text-red-600">0.33</span>, Gini=0.85, 剥头皮=1.0, 胜率=1.0
                </div>
                <div className="font-bold text-yellow-700 mt-2">100 × 0.33 × 0.85 × 1.0 × 1.0 = 28分</div>
              </div>
            </div>
            <div className="p-4 bg-red-50 rounded-lg border border-red-200">
              <div className="font-semibold text-red-700 mb-2">❌ 剥头皮套利</div>
              <div className="text-xs text-gray-600 space-y-1">
                <div>
                  基础分=100, 可信度=1.0, Gini=0.93, 剥头皮=<span className="text-red-600">0.31</span>, 胜率=1.0
                </div>
                <div className="font-bold text-red-700 mt-2">100 × 1.0 × 0.93 × 0.31 × 1.0 = 29分</div>
              </div>
            </div>
          </div>
        </div>

        {/* 套利识别 */}
        <div className="bg-white rounded-lg shadow-sm p-6">
          <h2 className="text-lg font-bold text-gray-900 mb-4">🤖 套利账号识别</h2>
          <div className="flex flex-wrap gap-3">
            <span className="px-3 py-2 bg-green-100 text-green-700 rounded-lg text-sm font-medium">
              ✅ NORMAL (0-19)
            </span>
            <span className="px-3 py-2 bg-yellow-100 text-yellow-700 rounded-lg text-sm font-medium">
              ⚠️ LOW (20-39)
            </span>
            <span className="px-3 py-2 bg-orange-100 text-orange-700 rounded-lg text-sm font-medium">
              ⚠️ MEDIUM (40-59)
            </span>
            <span className="px-3 py-2 bg-red-100 text-red-700 rounded-lg text-sm font-medium">❌ HIGH (60-79)</span>
            <span className="px-3 py-2 bg-red-200 text-red-800 rounded-lg text-sm font-medium">🚫 EXTREME (80+)</span>
          </div>
          <p className="text-xs text-gray-500 mt-3">HIGH及以上的账号会被自动过滤，避免跟单「假巨鲸」</p>
        </div>
      </div>
    </PCLayout>
  )
}
