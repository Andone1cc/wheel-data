# 当前进度

最后更新：2026-12-24 · Gemini

## 刚完成
- **图表改标「新版」24 笔优化入场点 + 点击标记查看 4H / 1H / 15m 复盘图**（经用户确认：仅将 75 张 WebP 复盘图放进 `public/trade-charts/` 随 Vercel 上线，不提交原始回测目录、不改 `src/cryptoBacktestArchive.js`、不改实时扫描引擎和策略手册）：
  - `src/cryptoReviewArchive.js`：从 Claude 逐单复盘 `review.html` 提取「新版」24 笔优化入场归档（T01–T25 中去掉不开的 T03/T13/T20，T08/T11 各拆为 ①② 两笔，20 胜 4 负 +57.62R），24/24 已核对全部落在真实 OKX 4H K 线内；原归档 `src/cryptoBacktestArchive.js` 原样保留不动。
  - `public/trade-charts/`：提取 75 张高清 WebP 复盘图（T01–T25 各 4H / 1H / 15m，总计约 2.83 MB）；`server.js` 补齐 `.webp` MIME 类型。
  - `src/CryptoTradeCard.jsx` & `src/styles.css`：点击图上开单标记后，详情卡内嵌 `4H / 1H / 15m` 复盘图切换与「三图大图」全屏灯箱（支持三图同屏、单图放大、`Esc`/方向键切换），同时展示「原单 vs 新版」对比表与可展开的五段复盘明细（4H/1H/15m/结论）。
  - `src/cryptoQuant.js`：`buildSymbolTradeRecords` 新增可选 `options.archiveTrades`，图表传入新版 24 笔归档，实时扫描器和服务端 Redis 存档完全不受影响。
  - `check-trades.mjs`：新增新版 24 笔数值自洽 + 75 张 WebP 复盘图文件存在性校验。
- **修复 IC / IM 股指期货看板偶发 `signal timed out`**：`api/data.js` 去掉 `/api/cn-futures` 实时期货与历史日线的串行超时叠加（东财单合约快照与新浪并发兜底、历史日线全并发 + Redis 兜底 6.5s 总预算、单源超时收紧至 2.8s–3s）；`src/CnFuturesBasisPanel.jsx` 超时放宽到 22s 并增加 1 次静默重试和错误条「立即重试」按钮。
- **之前已完成**：1H/15m 同步标注开单点 + 「看 15m 入场 →」/「← 回 4H」跨周期跳转、逐根 15m 扫描与 `swingBlockUntil` 修复、服务器 Redis 开单存档（`/api/crypto-trades` + 每日 4 次 Cron）。
- **验证通过**：`npm run check`、`npm run build`、桌面端浏览器实测（新版 24 笔 + 实时单标注、卡片 4H/1H/15m 切图、三图同屏灯箱、单图放大、五段复盘展开，0 控制台报错）。

## 未验证
- 手机端手指左右滑动未实测。

## 已与手册核对
- T01–T25 的时间、方向、进场、SL、T1、T2、Buff 数、R 值与手册 5.1 表全部一致。
- 手册的空间要求是「T1 ≥ 1.5R 或 T2 ≥ 1.6R」，25 笔都满足；「距 T1 < 1R」的红线只针对加仓，不影响 T07/T09/T21/T25。
- 风险档位**已定**：震荡/逆势用 0.5%，看板累计按此计算；手册表里 11 笔写的是 1.0%，所以手册的 +444.0U 比看板多，以看板为准。

## 待决定
- 实时引擎对新单要求 T1 ≥ 1R，比手册严格。
- Gemini 更早一次会话在用户 Mac 本地 `wheel-data-main` 留下的未提交改动已被本次实现完全覆盖，确认无需保留后可清理。

## 下一步
1. 观察 Vercel 项目 → Cron Jobs 的每日 4 次定时执行记录（或看统计条的「已存档」时间），确认无人访问时也按时更新。
2. 积累一段时间实时单后，评估修复后扫描器的信号质量。
