const axios = require('axios');
const moment = require('moment-timezone');

// ===============================
// 核心配置：奥斯汀机场 (KAUS)
// ===============================
const STATION_ID = 'KAUS';
const LAT = 30.19;
const LON = -97.67;
const TZ = 'America/Chicago';

// Polymarket 盘口档位参考
const BINS = [
  [88, 89],
  [90, 91],
  [92, 93],
  [94, 95],
  [96, 97],
  [98, 99]
];

// ===============================
// 工具函数
// ===============================

/**
 * 摄氏度转华氏度 (精确浮点)
 */
function cToF(c) {
  return (c * 9 / 5) + 32;
}

/**
 * NWS/NOAA 官方结算舍入规则：标准四舍五入 (Half-up)
 * 由于 JavaScript 内置的 Math.round() 是银行家舍入(四舍六入五成双)，此处必须重写以规避财务风险。
 * 例如: 91.5 必须舍入为 92，而不能是 91。
 */
function noaaRounding(tempF) {
  return Math.floor(tempF + 0.5);
}

/**
 * 基础指数退避重试，提升 NWS API 抖动时的容错率
 */
async function fetchWithRetry(url, params = {}, headers = {}, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await axios.get(url, { params, headers, timeout: 15000 });
      return res.data;
    } catch (e) {
      if (i === retries - 1) {
        console.log(`    [网络错误] API请求失败: ${url} | 报错: ${e.message}`);
        return null;
      }
      await new Promise(resolve => setTimeout(resolve, Math.pow(2, i) * 1000));
    }
  }
  return null;
}

// ===============================
// 数据获取与处理
// ===============================

/**
 * 获取今日所有 METAR 观测数据
 * 返回: { latestTempC, latestTime, todayMaxC }
 */
async function getMetarToday() {
  const url = `https://api.weather.gov/stations/${STATION_ID}/observations`;
  // 扩大 limit 至 150，确保覆盖恶劣天气下的密集 SPECI 报告
  const params = { limit: 150 };
  const headers = { 'User-Agent': 'WeatherQuant/4.0' };

  const data = await fetchWithRetry(url, params, headers);
  if (!data) {
    return { latestTempC: null, latestTime: null, todayMaxC: null };
  }

  const records = [];
  for (const item of data.features || []) {
    const temp = item.properties.temperature?.value;
    const timeStr = item.properties.timestamp;
    if (temp !== null && temp !== undefined && timeStr) {
      const obsTime = moment.tz(timeStr, TZ).local();
      records.push({ time: obsTime, tempC: temp });
    }
  }

  if (records.length === 0) {
    return { latestTempC: null, latestTime: null, todayMaxC: null };
  }

  // 按时间排序
  records.sort((a, b) => a.time.valueOf() - b.time.valueOf());

  // 锁定"今天"（当地时间零点起算）
  const todayStart = moment.tz(TZ).startOf('day');
  const todayRecords = records.filter(r => r.time.isSameOrAfter(todayStart));

  if (todayRecords.length === 0) {
    return { latestTempC: null, latestTime: null, todayMaxC: null };
  }

  const latestRow = todayRecords[todayRecords.length - 1];
  const todayMaxC = Math.max(...todayRecords.map(r => r.tempC));

  return {
    latestTempC: latestRow.tempC,
    latestTime: latestRow.time,
    todayMaxC
  };
}

/**
 * 获取 Open-Meteo HRRR 预报数据
 */
async function getHrrrForecast() {
  const url = 'https://api.open-meteo.com/v1/forecast';
  const params = {
    latitude: LAT,
    longitude: LON,
    hourly: 'temperature_2m,cloudcover',
    models: 'ncep_hrrr_conus',
    timezone: 'America/Chicago',
    forecast_days: 2
  };

  const data = await fetchWithRetry(url, params);
  if (!data) {
    return [];
  }

  const hourly = data.hourly || {};
  const times = hourly.time || [];
  const temps = hourly.temperature_2m || [];
  const clouds = hourly.cloudcover || [];

  return times.map((time, i) => ({
    time: moment(time),
    temperature2m: temps[i],
    cloudCover: clouds[i]
  }));
}

// ===============================
// 核心预测引擎
// ===============================

async function runAnalysis() {
  const now = moment.tz(TZ);
  console.log(`\n${'='.repeat(60)}`);
  console.log('奥斯汀(KAUS)日最高温预测引擎 (Polymarket 定制版)');
  console.log(`执行时间: ${now.format('YYYY-MM-DD HH:mm:ss z')}`);
  console.log(`${'='.repeat(60)}`);

  console.log('\n>>> 1. 数据流摄入');
  const [hrrrData, metarData] = await Promise.all([
    getHrrrForecast(),
    getMetarToday()
  ]);

  const { latestTempC: metarLatestC, latestTime: metarTime, todayMaxC: metarTodayMaxC } = metarData;

  if (hrrrData.length === 0 || metarLatestC === null) {
    console.log('    [致命错误] 核心数据流断裂，程序终止。');
    return;
  }

  // 实测极值锁定计算
  const actualTodayMaxF = cToF(metarTodayMaxC);
  console.log(`    METAR 最新观测: ${metarTime.format('HH:mm')} | ${cToF(metarLatestC).toFixed(1)}°F`);
  console.log(`    METAR 今日极值: ${actualTodayMaxF.toFixed(1)}°F (防守底线)`);

  // HRRR 当日数据提取
  const today = metarTime.clone().startOf('day');
  const todayData = hrrrData.filter(d => d.time.isSame(today, 'day'));

  if (todayData.length === 0) {
    console.log('    [错误] 模型数据缺失当日数据。');
    return;
  }

  // 定位 HRRR 预测极值
  const maxEntry = todayData.reduce((max, curr) =>
    curr.temperature2m > max.temperature2m ? curr : max
  );
  const hrrrMaxC = maxEntry.temperature2m;
  const hrrrMaxTime = maxEntry.time;
  const cloudAtMax = maxEntry.cloudCover;

  console.log(`    HRRR 预测极值: ${hrrrMaxTime.format('HH:mm')} | ${cToF(hrrrMaxC).toFixed(1)}°F`);

  console.log('\n>>> 2. 残差计算与修正');
  // 严格时间对齐：只取 <= 实测时间的过去最近模型点
  const pastData = todayData.filter(d => d.time.isSameOrBefore(metarTime));

  let hrrrBaselineC, hrrrBaselineTime;
  if (pastData.length === 0) {
    hrrrBaselineC = todayData[0].temperature2m;
    hrrrBaselineTime = todayData[0].time;
  } else {
    const baselineEntry = pastData[pastData.length - 1];
    hrrrBaselineC = baselineEntry.temperature2m;
    hrrrBaselineTime = baselineEntry.time;
  }

  // 偏差计算 (实测 - 模型)
  const biasF = cToF(metarLatestC) - cToF(hrrrBaselineC);
  console.log(`    时间对齐基准: ${hrrrBaselineTime.format('HH:mm')} 模型值 ${cToF(hrrrBaselineC).toFixed(1)}°F`);
  console.log(`    实时绝对偏差: ${biasF >= 0 ? '+' : ''}${biasF.toFixed(2)}°F`);

  // 平滑防超调算法: 截断极端偏差 (Clip)，并给予 75% 的延续权重
  // 如果实际偏差超过 3.5F，可能是瞬时强对流导致的，切断外推传播
  const cappedBiasF = Math.max(-3.5, Math.min(3.5, biasF));
  const adjustment = cappedBiasF * 0.75;
  console.log(`    防超调修正值: ${adjustment >= 0 ? '+' : ''}${adjustment.toFixed(2)}°F (阈值截断机制生效中)`);

  const calculatedMaxF = cToF(hrrrMaxC) + adjustment;
  console.log(`    理论推算极值: ${calculatedMaxF.toFixed(2)}°F`);

  console.log('\n>>> 3. 盘口结算判定');
  // 极值锁定逻辑验证
  let finalRawF;
  if (calculatedMaxF < actualTodayMaxF) {
    console.log('    [极值锁定触发] 理论推算值被击穿，预测基准强制上抬至实测极值！');
    finalRawF = actualTodayMaxF;
  } else {
    finalRawF = calculatedMaxF;
  }

  // 执行 NOAA 官方整数舍入
  const settlementF = noaaRounding(finalRawF);
  console.log(`    最终浮点基准: ${finalRawF.toFixed(2)}°F`);
  console.log(`    NOAA 结算值 : ${settlementF}°F (执行严格 Half-up 舍入)`);

  // 盘口匹配
  let matchedBin = null;
  let matchedBinStart = null;
  let matchedBinEnd = null;
  for (const [bStart, bEnd] of BINS) {
    if (bStart <= settlementF && settlementF <= bEnd) {
      matchedBin = `${bStart}-${bEnd}°F`;
      matchedBinStart = bStart;
      matchedBinEnd = bEnd;
      break;
    }
  }

  if (matchedBin) {
    console.log(`    匹配盘口档位: [ ${matchedBin} ]`);

    // 边界风险提示
    if (settlementF === matchedBinStart) {
      console.log(`    [警告] 结算值位于下边界 (${matchedBinStart}°F)，若向下波动 1°F 即导致跳档亏损。`);
    } else if (settlementF === matchedBinEnd) {
      console.log(`    [警告] 结算值位于上边界 (${matchedBinEnd}°F)，若向上波动 1°F 即导致跳档亏损。`);
    }
  } else {
    console.log(`    [警报] 计算结果 ${settlementF}°F 溢出所有预设档位。`);
  }

  console.log('\n>>> 4. 辅助环境因子');
  if (cloudAtMax > 60) {
    console.log(`    [观测] 预测峰值时段云量达 ${cloudAtMax.toFixed(0)}%，辐射加热效率可能受限。`);
  }

  const hoursToPeak = (hrrrMaxTime.valueOf() - metarTime.valueOf()) / (1000 * 3600);
  if (hoursToPeak <= 0) {
    console.log('    [观测] 物理时间已越过模型预设的热力学极值点，后续主要防范跳水。');
  }

  console.log(`\n${'='.repeat(60)}`);
}

// 执行主函数
runAnalysis().catch(e => {
  console.error('程序执行出错:', e);
  process.exit(1);
});
