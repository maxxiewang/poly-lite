/**
 * H-Score Leaderboard API 测试脚本
 * agent_id: 584
 * 获取前50名高质量交易员
 */

const fs = require('fs');
const path = require('path');

// API 配置
const BASE_URL = 'https://narrative.agent.heisenberg.so';
const API_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0b2tlbl90eXBlIjoiYWNjZXNzIiwiZXhwIjoxNzc5NDE5OTc4LCJpYXQiOjE3NzQyMzU5NzgsImp0aSI6IjZlNTg0YmU2MDMwYzQzZTI4ZGI3NTdmNTNmNTNjMTU2IiwidXNlcl9pZCI6NzMyLCJzY29wZSI6ImxhdW5jaHBhZDphZ2VudC1yZWFkLHJldHJpZXZlcjplY2hvLWdlbmVyYXRpb24scmV0cmlldmVyOmZlYXR1cmUtZXh0cmFjdGlvbix1c2VyOnJlYWQscmV0cmlldmVyOmFnZW50LW9wdGlvbi1yZXRyaWV2YWwsbGF1bmNocGFkOmFnZW50LWNyZWF0aW9uLGxhdW5jaHBhZDphZ2VudC11cGRhdGUsdXNlcjp3cml0ZSxyZXRyaWV2ZXI6c2VtYW50aWMtcmV0cmlldmFsLGxhdW5jaHBhZDplY2hvLXN0eWxlLWNyZWF0aW9uIiwidG9rZW5fbmFtZSI6ImJhc2VfbG9naW4ifQ.iSaZ_4_XKn1Pi8z8nH83vqS03tXgkeHrk1zzjT-vQZM';

// 请求体
const requestBody = {
  agent_id: 584,
  params: {
    min_win_rate_15d: "0.45",
    max_win_rate_15d: "0.92",
    min_roi_15d: "0",
    min_pnl_15d: "1000",
    min_total_trades_15d: "20",
    max_total_trades_15d: "5000",
    sort_by: "roi"
  },
  pagination: {
    limit: 50,
    offset: 0
  },
  formatter_config: {
    format_type: "raw"
  }
};

async function fetchHScoreLeaderboard() {
  console.log('正在调用 H-Score Leaderboard API...');
  console.log('请求参数:', JSON.stringify(requestBody, null, 2));
  console.log('');

  try {
    const response = await fetch(`${BASE_URL}/api/v2/semantic/retrieve/parameterized`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${API_KEY}`
      },
      body: JSON.stringify(requestBody)
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();

    // 保存原始响应
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outputDir = path.join(__dirname, '..', 'api_responses');
    const outputFile = path.join(outputDir, `hscore-leaderboard-${timestamp}.json`);

    // 确保目录存在
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    fs.writeFileSync(outputFile, JSON.stringify(data, null, 2));
    console.log(`✅ 数据已保存到: ${outputFile}`);
    console.log('');

    // 解析并展示数据
    parseAndDisplay(data);

    return data;
  } catch (error) {
    console.error('❌ 请求失败:', error.message);
    throw error;
  }
}

function parseAndDisplay(data) {
  console.log('=== H-Score Leaderboard 数据解析 ===\n');

  if (!data || !data.items) {
    console.log('返回数据结构:', JSON.stringify(data, null, 2).substring(0, 500));
    return;
  }

  const items = data.items;
  console.log(`共返回 ${items.length} 条记录\n`);

  // 显示表头
  console.log('排名 | 钱包地址 | 15天ROI | 胜率 | 盈亏(USD) | 交易次数 | H-Score');
  console.log('-'.repeat(120));

  items.forEach((item, index) => {
    const wallet = item.wallet || item.wallet_address || item.proxy_wallet || 'N/A';
    const roi = item.roi_15d || item.roi || 'N/A';
    const winRate = item.win_rate_15d || item.win_rate || 'N/A';
    const pnl = item.pnl_15d || item.pnl || 'N/A';
    const trades = item.total_trades_15d || item.trade_count || 'N/A';
    const hScore = item.h_score || item.score || 'N/A';

    const roiStr = typeof roi === 'number' ? `${(roi * 100).toFixed(2)}%` : roi;
    const winRateStr = typeof winRate === 'number' ? `${(winRate * 100).toFixed(2)}%` : winRate;
    const pnlStr = typeof pnl === 'number' ? `$${pnl.toLocaleString()}` : pnl;

    console.log(
      `${(index + 1).toString().padStart(2)} | ` +
      `${wallet.substring(0, 20).padEnd(20)} | ` +
      `${roiStr.padEnd(8)} | ` +
      `${winRateStr.padEnd(6)} | ` +
      `${pnlStr.padEnd(12)} | ` +
      `${trades.toString().padEnd(8)} | ` +
      `${hScore}`
    );
  });

  console.log('\n=== 原始字段分析 ===');
  if (items.length > 0) {
    const firstItem = items[0];
    console.log('第一条记录的所有字段:');
    Object.keys(firstItem).forEach(key => {
      const value = firstItem[key];
      const displayValue = typeof value === 'object'
        ? JSON.stringify(value).substring(0, 50)
        : String(value).substring(0, 50);
      console.log(`  ${key}: ${displayValue}`);
    });
  }
}

// 执行
fetchHScoreLeaderboard().catch(console.error);
