# QUANT-04 · 第一阶段「波段过滤器 0822 只读副图」设计与交接说明

- **关联任务**：`Refs #7`（第一阶段优先交付独立可验收的 0822 只读副图与只读增量前端入口；#7 原多周期叠 Buff 放量收回/延续离线实验保留为第二阶段，已在同分支前置提交留档）
- **开发分支**：`gemini/quant-04-shadow`（基线 `origin/main` `8f052bd`）
- **边界声明**：
  1. 仅展示用户合法授权、自有或获许可的本机导出或只读增量数据；**严禁公布或提交原始数据与私人凭证**。
  2. **不声称复刻或逆向任何私有指标算法**；页面只忠实渲染输入数据中的原始字段，严禁根据超买/超卖阈值反推或猜测「波动预警」或「顶底背离」。
  3. **严禁接入交易、开单决策、评分、仓位、回测、警报推送或生产写入**。
  4. **未改动 `api/*`、`vercel.json`、`src/cryptoQuant.js`、冻结归档或策略手册**；默认关闭，开启前对桌面端与移动端零 UI 改动、零额外网络请求。

---

## 1. 功能结构与代码位置

| 模块 | 路径 | 职责 |
| --- | --- | --- |
| 统一模型 / 解析 / 去重 / 只读客户端 | `src/waveFilter0822.js` | 统一记录结构、双同名 `Plot` CSV 解析、独立原始事件解析、严格去重、标的/来源/周期一致性隔离、因果/静态视图裁剪、同源 `GET /api/tv-events` 客户端 |
| 只读副图组件与样式 | `src/WaveFilter0822Subchart.jsx`、`src/waveFilter0822.css` | 桌面与移动端（375/393px）深浅色自适应副图：阶梯线、一/二级上下阈值、双 `Plot` 极值色柱、波动预警灰影、顶底背离多空/中性文字、本地导入、可测试增量追加、手动启用只读接口 |
| 主图可选接入 | `src/CryptoKlinePanel.jsx` | `图层 → 副图波段过滤器 0822 (只读)`，默认 `false`，保留原超买超卖副图与走势概览副图 |
| 自动化专项测试 | `check-wave-0822.mjs`（接入 `check-trades.mjs`） | 覆盖 CSV 双同名 `Plot`、禁止猜背离、未知首次可见静态隔离、统一去重、跨源/跨标的/跨周期隔离、`/api/tv-events` 契约与未连接兜底 |
| 第二阶段留档（未接入生产/UI） | `src/cryptoShadowResearch.js`、`research/quant04-shadow-replay.mjs` | #7 原多周期叠 Buff 离线实验引擎与 Binance 官方校验聚合脚本（前置提交留档，待第二阶段单独验收） |

---

## 2. CSV 映射与独立原始事件规则

### 2.1 CSV 列映射（按列下标解析，避免同名列互相覆盖）

| CSV 表头 | 内部字段 | 图形表现 |
| --- | --- | --- |
| `time`（Unix 秒/毫秒或带显式时区 ISO） | `barTime`（对齐周期的 Unix 秒） | 横轴对齐主图 K 线 |
| `背离线` | `fields.divergenceLine` | 灰色细阶梯线（Step Line，对齐 TV 视觉） |
| `超买区域` / `超卖区域` | `fields.overbought` / `fields.oversold` | 上下两条灰色实线边界 |
| `二级超买` / `二级超卖` | `fields.overbought2` / `fields.oversold2` | 极淡灰色点线边界 |
| 第 1 个 `Plot` / 第 2 个 `Plot` | `fields.plot1` / `fields.plot2` | 从超买线上沿向上生长的红柱 / 从超卖线下沿向下生长的绿柱（按列出现顺序映射，互不覆盖） |
| 独立原始列：`波动预警` / `volatility` | `kind: "volatility"` | 灰色半透明柱状阴影（仅原始列非空/非 0 触发） |
| 独立原始列：`顶底背离` / `divergence` + `背离方向` / `direction` | `kind: "divergence"` | TV 风格深灰尖角气泡：`空` / `多` / 原始短标签（如 `空1`），方向未知显示 `中性` |
| 可选：`firstSeenAt` / `receivedAt` | `firstSeenAt` / `receivedAt` | 若历史 CSV 缺失，标为 `unknown_static_history` |

### 2.2 严禁猜测与因果隔离
- 当 CSV 仅有 `背离线`、`超买区域`/`超卖区域`、`Plot` 而无独立原始事件列时，生成 `volatility = 0`、`divergence = 0`，**绝不根据阈值推断背离或波动预警**。
- 当原始背离事件方向缺失或为 `unknown` 时，一律展示为 **中性**。
- **未知首次可见时间（`firstSeenAt === null`）**：
  - 在「历史静态图」模式下可展示，同时顶部明确提示 `含 N 条未知首次可见时间记录：仅展示在历史静态图，严禁进入因果回放`。
  - 切换至「仅因果可见」模式后，所有 `causalEligible === false` 的记录会被强制剔除；有明确 `firstSeenAt` 的增量事件也严格遵守 `max(barCloseTs, firstSeenAt) <= asOf`，不得提前回填。

---

## 3. 统一数据模型、去重键与一致性约束

历史导入（CSV/JSON）、本地可测试增量追加表单/JSON、以及手动启用后的同源 `GET /api/tv-events` 共用同一份 `normalizeWave0822Record` 与 `mergeWave0822Records`：

- **统一去重键**：
  ```text
  exchange | symbol | interval | version | kind | barTime | (firstSeenAt ?? 'unknown')
  ```
- **严格一致性约束**：
  - 副图上下文锁定当前主图 `symbol` 的标的资产与当前主图周期（`5m -> 5`、`15m -> 15`、`1h -> 60`、`4h -> 240`）。
  - 任何 `baseSymbol`、`exchange`、`symbol` 或 `interval` 与当前上下文不一致的记录都会被严格隔离至 `mismatched` 计数，绝不混画到当前副图。
  - 若当前主图在线来源（如 `OKX`）与 0822 所选来源（如 `BINANCE`）不同，界面显式给出跨所提示并提供一键「对齐主图」按钮。

---

## 4. 预留给 Codex 的只读增量接口契约（`GET /api/tv-events`）

> 本 PR 严守分工：**不写后端、不改 `api/*`、不改 `vercel.json`**。以下契约供 Codex 实现 Webhook 接收端与只读查询端直接对接。

### 4.1 请求规范
- **触发时机**：默认关闭；仅当用户同时开启「副图波段过滤器 0822」**且**在面板中手动勾选「手动启用同源只读 `GET /api/tv-events`」后才发起请求（并每 30 秒只读刷新一次，支持手动点击「立即拉取一次」）。
- **路径（严格同源相对路径）**：
  ```text
  GET /api/tv-events?symbol=BTCUSDT.P&interval=15&exchange=BINANCE
  ```
  - `symbol`：大写合约名（如 `BTCUSDT.P`）
  - `interval`：周期**分钟数字**（`5`、`15`、`60`、`240`）
  - `exchange`：大写交易所标识（如 `BINANCE`、`OKX`）
- **认证**：复用现有页面私密认证（`localStorage.getItem('whl-cloud-pwd')`），请求头携带 `Authorization: Bearer <token>`，前端**绝不硬编码任何凭证**。若本地未检测到凭证，前端直接显示「未连接」，不发起无凭证请求。

### 4.2 响应规范（HTTP 200, `Content-Type: application/json`）
```json
{
  "events": [
    {
      "exchange": "BINANCE",
      "symbol": "BTCUSDT.P",
      "interval": 15,
      "version": "0822",
      "kind": "extreme",
      "direction": "unknown",
      "barTime": 1767009600,
      "firstSeenAt": 1767010505,
      "receivedAt": 1767010506,
      "value": 39.2
    }
  ]
}
```
- `kind`：`"extreme" | "volatility" | "divergence" | "sample"`
- `direction`：`"long" | "short" | "neutral" | "unknown"`（未知时前端显示中性）
- `barTime`、`firstSeenAt`、`receivedAt`：Unix **秒**（`firstSeenAt` / `receivedAt` 若未知可为 `null`，但 `firstSeenAt === null` 将被禁止进入因果视图）
- `value`：有限数值或 `null`
- **无权限 / 未配置降级**：收到 `401 / 403 / 404 / 405 / 501 / 503`、非 JSON 回退或网络异常时，前端一律优雅显示 **`未连接`** 与简明原因，不崩页、不污染图表。

---

## 5. 历史与实时数据缺口（明确限制）

1. **历史 CSV 缺少真实首次可见时间（`firstSeenAt`）**：TradingView 导出的历史 CSV 仅含柱开盘 `time` 与终态数值，无法证明某背离/预警文字是在柱内、收盘当下还是延后若干柱才固定出现，因此历史导入默认记为 `unknown_static_history`，只能用于历史静态核对，**不得进入因果回放或收益评估**。
2. **历史 CSV 与实时 Webhook 覆盖范围不连续**：实时 Webhook 只能从接收端部署启用之后开始沉淀事件（无法自动补齐历史），且可能受 TradingView 警报触发延迟、网络抖动或服务端限流导致 `firstSeenAt > barCloseTs` 或漏包；界面会逐条展示 `firstSeenAt` 与相对收盘延迟（`+Xs`），不做回填。
3. **跨交易所时间轴差异**：现行在线 K 线接口 `/api/crypto-klines` 优先拉取 OKX 永续，而用户 TradingView 图表常使用 `BINANCE:BTCUSDT.P`；两者存在微小价差与个别插针差异，跨所仅作同时间戳静态对照，不能等同于同源行情。
4. **私有指标黑盒边界**：本副图不复刻任何受邀/私有指标内部公式，仅渲染用户合法拥有的本地导出值或只读事件流；缺失的字段明确留空或标注，绝不靠规则代理冒充。

---

## 6. 验证与回滚

- **自动化检查**：`npm run check`（包含 `check-wave-0822.mjs` 全部断言与原有 v10 / QUANT-02 / QUANT-03 回归）与 `npm run build`。
- **回滚方案**：本阶段全部为增量只读前端文件与默认关闭开关，未动生产 API、Redis、`vercel.json` 或冻结归档；回滚仅需撤销本分支提交或关闭 PR 即可零副作用恢复。
