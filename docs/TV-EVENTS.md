# 个人副图的警报接收端

用于持有展示权限的本人查看。仅接收 BINANCE 的 BTCUSDT.P，周期为 5、15、60、240 分钟。原始数据不进 Git、客户端包、日志、交易评分、回测、归档或推送。已有账户的所有密码持有者均可读取，只有确认是私人实例后才启用。若服务向多人开放，请先隔离账户。

## 部署前

1. 在独立进程运行 `node check-tv-events.cjs`。这只验证本机模拟请求，不连接线上数据库。常规回归为 `npm run check` 与 `npm run build`。
2. 使用直连 Vercel 的生产域名。核对服务端 ACCESS_PASSWORD、UPSTASH_REDIS_REST_URL 和 UPSTASH_REDIS_REST_TOKEN 已配置，勿抄到警报中。新增服务端 TV_CHANNEL_ID，取独立随机的 16 字节小写十六进制编号，共 32 个字符。不要复用任何密码、令牌或其他凭据，不要在聊天或 PR 里粘贴。编号用于区分同一服务的不同订阅，无法赋予读取权限。预览环境和缺配置时入口返回 503。移除编号并重新部署可关闭接收端。此操作不会自动删除已经保留的数据。
3. 实际上线后验证私有 GET 有认证才可读，无登录应返回 401。页面读取为 `GET /api/tv-events?symbol=BTCUSDT.P&interval=15&exchange=BINANCE`，使用现有 Bearer 认证。只读最近 48 小时，以 UTC 日分桶并于最后写入约 32 天后过期。长历史由本人本地文件提供。只在本人启用显示时读取，断网重连用相同事件键去重。

## TradingView 端

需要已启用双重验证。选对交易所、永续合约、周期、脚本版本和输出列，在「波段过滤器 0822」分别选择「波动预警」「顶底背离」「超买/超卖」，每根 K 线收盘时一次。Webhook URL 用私人实例的 HTTPS 域名加 `/api/tv-events`，不带参数。不改变旧警报。只向本接口投递，不额外打开邮件或手机通知。按对应条件把 kind 分别设为 volatility、divergence、extreme。替换下列占位频道后使用。

```json
{"channel":"REPLACE_WITH_CHANNEL_ID","exchange":"{{exchange}}","symbol":"{{ticker}}","interval":"{{interval}}","version":"0822","kind":"volatility","barTime":"{{time}}","firedAt":"{{timenow}}"}
```

没有方向时统一显示中性，不从阈值猜顶底。离散事件不会自动补历史或每根的曲线。若获授权且指标支持按数值报警，可另行测试「背离线 > -51，每根收盘一次」这一采样条件。只有已确认第一个数值输出正是该线，且真实载荷与数据窗口逐根对齐后才可启用以下模板。若值无法解析或超出 ±50 会被拒收。不得将此模板作为已验证数据源。

```json
{"channel":"REPLACE_WITH_CHANNEL_ID","exchange":"{{exchange}}","symbol":"{{ticker}}","interval":"{{interval}}","version":"0822","kind":"sample","barTime":"{{time}}","firedAt":"{{timenow}}","value":"{{plot_0}}"}
```

## 实测要求与限制

- 仅信任直连 Vercel 的平台来源头。服务端同时校验官方出口 IPv4、频道、JSON 类型、大小、白名单和收盘时间。TradingView 没有逐条请求签名，来源 IP 不能独立证明订阅人身份。不要把它用于资金操作。轮换编号时同步更新警报。
- 核对 TradingView 警报日志的 Webhook 状态。请求体限定 2 KiB，已收盘后 180 秒内有效，写入超时 1.75 秒。每个频道版本内同一市场、周期、开盘秒与类型只保留首次到达的值。首见时间不早于实际接收，不把延迟事件画回过去。重发可得到 duplicate，失败或缺口不得自动插值。价格轴和 TV 的报警时间可能不同。
- 完整验收需要真实收盘事件、后台私有读取、前端与数据窗口的三方对比。服务端测试不覆盖这一步。验证后留存结果时隐藏频道，不能公开账号、URL 参数、私有数据或凭据。
- [TradingView Webhook 说明](https://www.tradingview.com/support/solutions/43000529348/) · [提醒变量](https://www.tradingview.com/support/solutions/43000531021/) · [Vercel 请求头](https://vercel.com/docs/headers/request-headers) · [TradingView 使用条款](https://www.tradingview.com/policies/)
