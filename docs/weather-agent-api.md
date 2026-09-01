先启动服务：

```bash
cd /Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/agents/weather-agent

.venv/bin/weather-agent \
  --config config/weather-agent.local.toml \
  serve
```

## 北京：是否严格超过29℃

`threshold_c: 29`代表`>29℃`，也就是ZBAA当日METAR至少需要出现一次30℃。

提交：

```bash
curl -X POST http://127.0.0.1:8088/v1/weather/tasks \
  -H 'Content-Type: application/json' \
  -d '{
    "request_id": "nextjs-zbaa-20260901-gt29",
    "station": "ZBAA",
    "threshold_c": 29
  }'
```

首次返回类似：

```json
{
  "task_id": "f7be9a50-93e3-4dc7-95cc-e13204b31176",
  "request_id": "nextjs-zbaa-20260901-gt29",
  "station": "ZBAA",
  "threshold_c": 29.0,
  "status": "QUEUED",
  "answer": null,
  "publication_status": null,
  "status_url": "/v1/weather/tasks/f7be9a50-93e3-4dc7-95cc-e13204b31176"
}
```

然后轮询：

```bash
curl http://127.0.0.1:8088/v1/weather/tasks/f7be9a50-93e3-4dc7-95cc-e13204b31176
```

最终可能返回：

```json
{
  "status": "SUCCEEDED",
  "answer": "YES",
  "publication_status": "RELEASED",
  "report": {
    "station": "ZBAA",
    "threshold_c": 29.0,
    "required_reported_temperature_c": 30,
    "answer": "YES",
    "decision_reason": "...",
    "supporting_evidence": [],
    "counter_evidence": []
  }
}
```

Next.js判断条件：

```ts
const shouldOrder =
  task.status === "SUCCEEDED" &&
  task.publication_status === "RELEASED" &&
  task.answer === "YES";
```

## 马德里：是否严格超过30℃

请求本来应该是：

```bash
curl -X POST http://127.0.0.1:8088/v1/weather/tasks \
  -H 'Content-Type: application/json' \
  -d '{
    "request_id": "nextjs-lemd-20260901-gt30",
    "station": "LEMD",
    "threshold_c": 30
  }'
```

语义是`>30℃`，要求LEMD METAR至少报出31℃。

但当前这条请求会返回：

```json
{
  "detail": {
    "code": "STATION_NOT_ONBOARDED",
    "message": "LEMD has not completed the scientific threshold workflow onboarding"
  }
}
```

原因是目前正式HTTP链只开放：

- ZBAA北京
- ZHHH武汉
- ZUUU成都
- ZUCK重庆
- SBGR圣保罗

LEMD虽然已经有METAR、TAF、NWP、Meteosat和机场策略，但仍是旧的`single_analyst`架构，还没有迁入：

```text
Investigator
→ 冻结CaseFile
→ 超过/不超过双侧研究
→ Threshold Manager
→ Python发布校验
→ YES/NO
```

所以现阶段：

| 任务 | HTTP调用 |
|---|---|
| 北京`>29℃` | 可以正式调用 |
| 马德里`>30℃` | 会明确拒绝，不能返回伪YES/NO |

成都ZUUU和重庆ZUCK均已完成Weather Agent科学阈值链接入，可以通过相同HTTP任务接口调用。

下一步如果要让马德里和北京一样调用，就是把LEMD迁入公共科学阈值链。HTTP接口本身不需要再改，迁移完成后上述马德里请求会自动可用。
