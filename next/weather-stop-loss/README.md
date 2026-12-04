# DSH 天气 YES 持仓止损

PM2 继续运行单实例 weather-stop-loss。worker 每分钟重新发现当前钱包已开放的最高温 YES 持仓，跳过手工接管资产。完整持仓查询失败时保留清单，已提交订单继续对账。设置 WEATHER_STOP_LOSS_ENABLED=false 会停用 worker。DSH 使用 DEEPSEEK_API_KEY 和 WEATHER_DSH_MODEL。

持仓卖一 ≤65¢ 并在至少 5 秒后得到第二次新鲜 REST 报价确认时，建立持久化复核记录。缺少卖一或 REST 数据陈旧不会触线。入通道后即使反弹也按预约复核。模型可选择等待 1–1440 分钟，并可预约更新的同市场站点 METAR 提前唤醒。天气面板没有对应市场时，模型收到天气证据缺口，定时预约仍生效。分析失败保留预约并退避。委托权限仅由执行器持有。

EXIT 按决定落盘后读取的可卖余额乘以 WEATHER_STOP_LOSS_EXIT_PERCENT（默认 50，可设置为 80），向下取至 0.01 份并锁定一次目标。程序只撤账本中可识别的入场 GTD，外部挂单会阻止卖出。每次 SELL FAK 的最低价取该次新鲜买一，成交可能不足。仅按对应订单已确认的终态成交份数扣减余量。剩余低于最小委托量时留待核对；提交状态不明时禁止重发。执行完毕后保留 done，剩余持仓不会因持续低价再开通道。完整发现确认仓位消失后，后续新持仓可重新纳入。

查看 /api/weather-stop-loss 的 health、positions、review 和 events。review.due 为毫秒时间戳；target 为固定退出目标；exiting 或 reconciling 的 remainingShares 为目标未成交余量。旧账本直接沿用，旧单据先对账；没有新 DSH 退出目标的旧退出流程不会继续发单。请勿删除有未知订单的账本。
