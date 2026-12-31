# QUANT-04 · 第一阶段「波段过滤器 0822 只读副图」设计与交接说明

- **关联任务**：`Refs #7`（本 PR 纯净交付第一阶段「波段过滤器 0822 只读副图」与只读增量前端入口；#7 原第二阶段多周期叠 Buff 离线实验已拆至独立分支 `wip/gemini-quant-04-stage2`，不纳入本 PR 验收）
- **开发分支**：`gemini/quant-04-shadow`（已合并最新 `origin/main` `c467b8e`，含 #8 `/api/tv-events` 接收端）
- **边界声明**：
  1. 仅展示用户合法授权、自有或获许可的私有历史或只读增量数据；**严禁将原始私有数据提交到公开 Git 或打入客户端 JS 包**。
  2. **不声称复刻或逆向任何私有指标算法**；页面只忠实渲染输入数据中的原始字段，严禁根据超买/超卖阈值反推或猜测「波动预警」或「顶底背离」。
  3. **严禁接入交易、开单决策、评分、仓位、回测、警报推送或交易存档写入**。
  4. **未改动 `server/tvEvents.cjs`、`src/cryptoQuant.js`、冻结归档或策略手册**；`api/data.js` 仅新增只读 `/api/crypto-klines` `sourceByTf` 元数据与受 `ACCESS_PASSWORD` 鉴权保护的隔离接口 `/api/tv-history`（独立 Redis 键 `wheel_tv_display_history_v1:0822:<exchange>:<symbol>`，`Cache-Control: private, no-store`）。

---

## 1. 功能结构与代码位置

| 模块 | 路径 | 职责 |
| --- | --- | --- |
| 统一模型 / 解析 / 去重与修正 / 来源核验 / 只读客户端 | `src/waveFilter0822.js` | 统一记录结构、双同名 `Plot` / 命名 `plot1,plot2`、显式 `time_utc8` 与多周期（`15m/1H/4H`）块解析、`version` 校验与缺省版本 `versionUnverified` 标注、纯 OHLC 拦截、完全重复 vs 内容修正分离保留、逐周期来源与市场类型硬校验、复盘因果锁与实时双时钟、历史静态 → Webhook 实时衔接摘要（`seam`）、阈值缺口分段、同源 `GET /api/tv-events` 与私有 `GET/POST /api/tv-history` 客户端 |
| 只读副图组件与样式 | `src/WaveFilter0822Subchart.jsx`、`src/waveFilter0822.css` | 桌面与移动端（375/393px）深浅色自适应副图，**直接替换主图下方内置副图（零开关、零配置）**：自动加载私有云历史 `/api/tv-history` 并每 30 秒自动轮询 `/api/tv-events`（切周期/切回前台立即同步）；与主图共用横坐标、复盘强制因果锁、移动端未登录单行内联密码解锁 |
| 主图只读来源透传与归并隔离 | `api/data.js`、`vercel.json`、`src/cryptoSnapshot.mjs`、`src/CryptoKlinePanel.jsx` | `/api/crypto-klines` 逐周期返回 `sourceByTf`；`/api/tv-history` 提供 `ACCESS_PASSWORD` 鉴权私有历史存储；`mergeKlines` 跨源/跨市场切换强制丢弃旧前缀；`CryptoKlinePanel` 永久挂载 `WaveFilter0822Subchart` 替换内置副图并同步主图视野、十字线与复盘截止时点 |
| 自动化专项测试 | `check-wave-0822.mjs`（接入 `check-trades.mjs`） | 14 组离线与端到端断言（全部使用合成数据，原始私有数据绝不进 Git），覆盖双同名 `Plot`、禁止猜背离、复盘强制因果锁、主副图视野切片、逐周期来源与现货/永续阻断、实时双时钟、CSV 版本与纯 OHLC 拒收、修正冲突保留、阈值缺口断开、`mergeKlines` 跨源丢弃旧前缀、真实 `api/data.js` `/api/crypto-klines` 与私有 `/api/tv-history` 鉴权读写全链路、以及稀疏历史 Plot 与 Webhook 实时增量无缝衔接 |

---

## 2. CSV 映射与独立原始事件规则

### 2.1 CSV 列映射（按列下标解析，避免同名列互相覆盖）

| CSV 表头 | 内部字段 | 图形表现 |
| --- | --- | --- |
| `time`（Unix 秒/毫秒或带显式时区 ISO）或 `time_utc8`（显式 UTC+8 `YYYY-MM-DD HH:mm[:ss]`） | `barTime`（对齐周期的 Unix 秒） | 按 `timeToCoordinate(barTime)` 与主图 K 线逐根对齐（普通 `time` 列仍严格拒收无时区歧义时间） |
| `version`（显式存在时强制校验；缺失时标 `versionUnverified` 提醒核实） | `version` / `versionUnverified` | 显式列仅允许 `0822`，冲突（如 `0112`）或为空整行拒收并注明行号；无 `version` 列（如稀疏 Plot 导出）提示人工核实为 0822 |
| `背离线`（可选，稀疏模式可省略） | `fields.divergenceLine` | 灰色细阶梯线（Step Line，遇空值断开，绝不插值） |
| `超买区域` / `超卖区域`（可选，稀疏模式可省略） | `fields.overbought` / `fields.oversold` | 上下两条灰色实线边界（仅在有值连续段绘制，遇缺口断开、不补首尾；缺省时不虚构阈值线） |
| `二级超买` / `二级超卖` | `fields.overbought2` / `fields.oversold2` | 极淡灰色点线边界（同样按连续段绘制、遇缺口断开） |
| 第 1 个 `Plot` / `plot1` 与第 2 个 `Plot` / `plot2` | `fields.plot1` / `fields.plot2` | 有阈值列时从上下边界向外生长；稀疏极值模式对称锁 `±50` 纵轴并画 `0` 轴淡柱+实色红/绿外端极值帽，严禁将双 Plot 误认为背离方向 |
| 独立原始列：`波动预警` / `volatility` | `kind: "volatility"` | 灰色半透明柱状阴影（仅原始列非空/非 0 触发） |
| 独立原始列：`顶底背离` / `divergence` + `背离方向` / `direction` | `kind: "divergence"` | TV 风格深灰尖角气泡：`空` / `多` / 原始短标签（如 `空1`），方向未知显示 `中性` |
| Webhook 实时 `extreme`（`value` 数值或 `null`） | `kind: "extreme"` | 正值画红极值柱、负值画绿极值柱并加蓝点标识实时来源；`value=null` 画 0 轴中性琥珀菱形 `极`（绝不猜超买/超卖或背离方向） |
| 可选：`firstSeenAt` / `receivedAt` | `firstSeenAt` / `receivedAt` | 若历史 CSV 缺失，标为 `unknown_static_history` |

### 2.2 严禁猜测、纯 OHLC 拦截与复盘/实时双时钟因果隔离
- **纯 OHLC 文件拒收**：表头若不含任何 0822 指标/事件列（如纯 `time,open,high,low,close,volume`），直接拒收，绝不生成空指标样本。
- **严禁猜测**：仅有 `背离线`、`超买/超卖`、`Plot`（含 `time_utc8,plot1,plot2` 稀疏表）而无独立原始事件列时，生成 `volatility = 0`、`divergence = 0`；方向未知一律显示 **中性**。
- **历史静态 Plot 与 Webhook 实时无缝衔接**：本机导入的多周期（`15m/1H/4H`）历史稀疏 Plot 仅保存在用户浏览器 `localStorage`（绝不进 Git 或客户端包、不上传服务端）；后续新数据经手动启用 `GET /api/tv-events` 实时增量并入同一模型与去重键，中间缺口绝不插值，界面以衔接芯片与蓝点清晰区分「历史静态 Plot」与「Webhook 实时增量」。
- **主图复盘期间强制因果锁**：当主图进入历史观察复盘（存在 `replayCutoffTs`）时，副图强制按 `replayCutoffTs` 过滤图形、计数、悬浮读数和明细，自动剔除未知 `firstSeenAt`（含历史静态 Plot）、未收盘及 `firstSeenAt > replayCutoffTs` 的迟到记录与未来修正；切换周期保持复盘时点，点击「回到实时」恢复实时模式。
- **实时双时钟独立校验**：实时「仅因果可见」模式将「实时可见时钟 `liveNowTs`」与「末根已收盘时刻 `lastClosedBarCloseTs`」分开校验——已收盘柱在收盘后收到的事件（`barCloseTs <= lastClosedBarCloseTs` 且 `firstSeenAt <= liveNowTs`）立即正常显示；未收盘柱、未来 `firstSeenAt` 迟到事件仍被拦截；断线重连补收后在实时模式按真实 `firstSeenAt` 展示，而在早于 `firstSeenAt` 的历史复盘中仍不可见。

---

## 3. 统一数据模型、去重与修正冲突、逐周期来源硬阻断

历史导入（CSV/JSON）、本地可测试增量追加表单/JSON、以及手动启用后的同源 `GET /api/tv-events` 共用同一份 `normalizeWave0822Record` 与 `mergeWave0822Records`：

- **区分完全重复与内容修正**：
  - 同槽位（`exchange|symbol|interval|version|kind|barTime`）+ 同 `firstSeenAt` + 同内容签名 -> 记为完全重复（`duplicates++`），幂等忽略；
  - 同槽位但内容不同（例如背离线 `42 → 35`）-> 记为内容修正（`revisions++`），**保留旧记录不变**，追加带明确修正可见时间 `revisionSeenAt` 与 `previousValue` 的新版本；修正前的复盘视图仍稳定返回旧值 `42`，修正后返回新值 `35` 并展示修正审计信息。
- **四维来源核验与硬阻断**：
  - `/api/crypto-klines` 现已逐周期返回真实 `sourceByTf`（前端升至 `snapshot=3` 防止复用无 `sourceByTf` 的旧 CDN 缓存）；`mergeKlines` 仅在同一交易所 + 同一市场类型 + 同一合约时保留已收盘旧前缀，跨源（OKX 永续 → Binance 现货）或跨市场（OKX 永续 → OKX 现货）切换时一律丢弃旧前缀，杜绝旧 K 线被贴上新来源标签。
  - 通过 `resolveActiveChartProvenance` 核验当前周期的 **实际交易所 + 完整合约 + 市场类型（`perp` / `spot`）+ 周期**（多周期载荷若缺少 `sourceByTf` 仅含汇总 `source`，严禁猜测；Binance `/api/v3/klines` 现货回退严格识别为 `spot`，绝不与永续 `BTCUSDT.P` 混配）。
  - 来源无法确认或任一维度不一致时，立即 **停止叠加**（`overlayBlocked = true`，匹配数归零、画布停画并明示原因与一键对齐主图入口）。

---

## 4. 与 #8（`GET /api/tv-events`）的只读对接与联调边界

> 本 PR 严守分工：**不写 Webhook 后端逻辑、不改 `server/tvEvents.cjs`、不改 `vercel.json`**（`api/data.js` 仅在只读 `/api/crypto-klines` 补充逐周期 `sourceByTf` 元数据）。`gemini/quant-04-shadow` 已合并包含 #8 的 `origin/main`（`c467b8e`）。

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
      "interval": "15",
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

### 4.3 与 #8 的实测联调边界（重要）
- **#8 接收范围**：`server/tvEvents.cjs` 当前仅接收 `exchange=BINANCE`、`symbol=BTCUSDT.P`、`interval ∈ {5, 15, 60, 240}`。
- **主图实际行情源**：`/api/crypto-klines` 优先拉取 **OKX 永续（`BTC-USDT-SWAP`）**，失败时按 Hyperliquid → Binance **现货**（`data-api.binance.vision/api/v3/klines`）回退；经实测 `https://fapi.binance.com/fapi/v1/klines` 在云端返回 CloudFront **`HTTP/2 451`** 区域限制，无法直接作为 Vercel 服务端主图行情源。
- **严格隔离结论**：
  - 当主图为 `OKX Swap (BTC-USDT-SWAP)` 时，同源 OKX 永续本地 CSV/JSON 与本地增量记录在 `15m / 1h / 4h` 全部通过逐周期 `sourceByTf` 校验并正常叠加；
  - 若拉取 #8 的 `BINANCE BTCUSDT.P` 事件，或主图某周期回退为 Binance 现货（`Binance (BTCUSDT)`），副图会**严格停止叠加**并明确展示原因，**绝不把 OKX 永续或 Binance 现货冒充为 Binance 永续**；
  - 后续若需真正同源联调实时 Webhook，有两条合规路径：（a）后端在可控网络环境接入可核验的 Binance UM 永续主图源，或（b）在 #8 接收端扩展同源 `OKX BTC-USDT-SWAP`（需另行评审，不在本 PR 擅自放开）。

---

## 5. 历史与实时数据缺口（明确限制）

1. **历史 CSV 缺少真实首次可见时间（`firstSeenAt`）**：TradingView 导出的历史 CSV 仅含柱开盘 `time` 与终态数值，无法证明某背离/预警文字是在柱内、收盘当下还是延后若干柱才固定出现，因此历史导入默认记为 `unknown_static_history`，只能用于历史静态核对，**不得进入因果回放或收益评估**。
2. **历史 CSV 与实时 Webhook 覆盖范围不连续**：实时 Webhook 只能从接收端部署启用之后开始沉淀事件（无法自动补齐历史），且可能受 TradingView 警报触发延迟、网络抖动或服务端限流导致 `firstSeenAt > barCloseTs` 或漏包；界面会逐条展示 `firstSeenAt` 与相对收盘延迟（`+Xs`），不做回填。
3. **跨交易所时间轴差异**：现行在线 K 线接口 `/api/crypto-klines` 优先拉取 OKX 永续，而用户 TradingView 图表常使用 `BINANCE:BTCUSDT.P`（且 `fapi.binance.com` 受 HTTP 451 区域限制）；两者存在微小价差与个别插针差异，严禁混叠，跨所来源一律阻断叠加。
4. **私有指标黑盒边界**：本副图不复刻任何受邀/私有指标内部公式，仅渲染用户合法拥有的本地导出值或只读事件流；缺失的字段明确留空或标注，绝不靠规则代理冒充。

---

## 6. 验证与回滚

- **自动化检查**：`npm run check`（包含 `check-wave-0822.mjs` 全部 13 组断言与原有 v10 / QUANT-02 / QUANT-03 回归）、`node check-tv-events.cjs`（#8 接收端与读取端契约回归）与 `npm run build`。
- **回滚方案**：本阶段全部为增量只读前端文件、默认关闭开关与 `/api/crypto-klines` 3 行只读 `sourceByTf` 响应元数据，未动生产写入、Redis、`vercel.json`、`server/tvEvents.cjs` 或冻结归档；回滚仅需撤销本分支提交或关闭 PR 即可零副作用恢复。
