# 机场最高温模型实时推理

当前生产候选包括 ZBAA、ZSPD `standard_07_15_v1`、LEMD
`standard_07_19_v1`、SBGR、FACT、ZSQD `standard_07_17_v1`，以及
ZGGG、SAEZ、ZHHH、ZUUU、ZUCK `standard_07_18_v1`，以及 RKSI
`standard_07_20_v1` 与 RKPK `standard_07_20_v1`，ZGSZ、RPLL、LLBG、MMMX
`standard_07_18_v1`，以及 UUWW `standard_07_23_v1`。计算由两个常驻进程完成：

1. Python推理服务负责原始METAR/TAF清洗、24小时因果特征构造和模型推理。
2. Next.js Worker负责轮询新报文、识别触发原因、调用推理服务并将每次结果写入SQLite。

## 触发类型

`weather_model_inferences.trigger_type` 取值：

- `METAR_NEW`
- `SPECI_NEW`
- `METAR_COR`
- `SPECI_COR`
- `METAR_HISTORY_REPAIRED`
- `TAF_NEW`
- `TAF_AMD`
- `TAF_COR`
- `TAF_CNL`
- `MANUAL`

完全相同的报文以内容SHA-256去重。相同观测身份但内容哈希变化时，保存为新版本，
`weather_model_metar_observations.supersedes_id` 指向被修订的版本，并再次触发推理。

## METAR缺报自动修复

实时METAR以 AviationWeather 为主源。Worker在推理前按照与模型一致的规则检查最近
24个小时：每个整点都必须能找到不超过90分钟的有效温度报文。发现缺口、主源返回空，
或者主源请求失败时，才按需查询 IEM ASOS 备用源，并将真实历史报文补入同一张
`weather_model_metar_observations` 表。

补齐成功后立即以 `METAR_HISTORY_REPAIRED` 再推理一次；补齐后仍不完整则继续记为
`skipped`，不会用插值或中位数伪造温度输入。每个机场的IEM失败重试有15分钟冷却，
避免备用源异常时被每分钟轮询。

## 启动Python服务

在 `ml` 目录运行：

```bash
.venv/bin/python -m zbaa_tmax.inference_server \
  --registry configs/inference_registry.local.json \
  --host 127.0.0.1 \
  --port 8081
```

跨服务器部署时应设置同一个密钥：

```bash
export WEATHER_MODEL_INFERENCE_API_KEY='replace-with-a-long-random-secret'
```

健康检查：

```bash
curl http://127.0.0.1:8081/healthz
```

## 启动Next.js Worker

环境变量：

```bash
WEATHER_MODEL_INFERENCE_URL=http://127.0.0.1:8081
WEATHER_MODEL_INFERENCE_API_KEY=replace-with-a-long-random-secret
WEATHER_MODEL_STATIONS=ZBAA,ZSPD,LEMD,SBGR,ZGGG,FACT,SAEZ,ZSQD,ZHHH,ZUUU,ZUCK,RKSI,RKPK,ZGSZ,RPLL,UUWW,LLBG,MMMX
WEATHER_MODEL_VERSIONS={"ZBAA":"standard_07_15_v1","ZSPD":"standard_07_15_v1","LEMD":"standard_07_19_v1","SBGR":"standard_07_17_v1","ZGGG":"standard_07_18_v1","FACT":"standard_07_17_v1","SAEZ":"standard_07_18_v1","ZSQD":"standard_07_17_v1","ZHHH":"standard_07_18_v1","ZUUU":"standard_07_18_v1","ZUCK":"standard_07_18_v1","RKSI":"standard_07_20_v1","RKPK":"standard_07_20_v1","ZGSZ":"standard_07_18_v1","RPLL":"standard_07_18_v1","UUWW":"standard_07_23_v1","LLBG":"standard_07_18_v1","MMMX":"standard_07_18_v1"}
WEATHER_MODEL_POLL_INTERVAL_MS=60000
WEATHER_MODEL_COLLECT_TAF=true
```

在 `next` 目录运行：

```bash
npm run weather-model-inference
```

## 落表语义

推理请求先以 `pending` 写入 `weather_model_inferences`，HTTP调用结束后更新为：

- `succeeded`：成功得到最高温预测；
- `skipped`：当地小时不受模型支持或24小时实况不足；
- `failed`：解析、网络或模型服务异常。

表中同时保存触发类型、源报文ID与哈希、模型版本、特征版本、TAF快照、METAR快照、
浮点预测、市场取整值、当日实况最高温、耗时、错误和请求/响应JSON。

每个机场的当地可用时次由其模型包 manifest 决定；超出该机场时次窗口的触发仍会被审计为 `skipped`，不会产生温度预测。
