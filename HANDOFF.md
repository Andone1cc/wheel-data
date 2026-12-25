# 当前进度

最后更新：2026-12-25 · Gemini

## 刚完成
- **修复美股股票「Wheel 净成本」计算（纳入全部买回/Roll 期权费用与历史卖股盈亏）**：
  - **原因**：原 `calcStockWheelCost` 仅扣除当前持仓对应的接货 Put 权利金与接货后卖 Call，遗漏了非接货已平仓 Put（如主动买回/Roll 平仓费用、到期归零收益）及历史卖出股票的已实现盈亏，且 `StockRow` 传入的是过滤掉股票卖出的 `usOptionClosed`，导致如 `SOXL` 显示 `$60.06/股` 而真实综合回本价应为 `$79.48/股`。
  - **改动**：`src/App.jsx` 更新 `calcStockWheelCost`、`StockRow`、`StocksTableHeader`、`StocksSummary`，改由完整 `closed` 汇总该标的**全部已平仓期权净盈亏（含买回/Roll）+ 全部历史卖股盈亏**折算真实回本价（保留无对应接货 Put 记录的手工仓位兜底，现金成本与浮盈口径不变以避免重复计算），同步修正期权策略推荐页的 Covered Call 防卖飞校准，并在股票持仓顶部增加「Wheel 综合净成本」汇总。
  - 验证通过：`npm run check`、`npm run build`，已用线上 7 只持仓美股全量对账。
- **虚拟币主图工具栏新增「↻ 刷新」按钮并同步刷新服务器开单存档**：
  - `src/CryptoKlinePanel.jsx` & `src/styles.css`：在主图工具栏 `.crypto-chart-tools`（「图层」按钮左侧）新增与「图层」同风格（30px 高、加载旋转动画）的「↻ 刷新」按钮，点击强制拉取当前币种 4H/1H/15m/5m 最新 K 线（`refresh=1`），并在 `loadSymbol(..., true)` 中并发调用 `/api/crypto-trades` 同步更新服务器开单存档与时间戳（顶部「↻ 刷新 <币种>」按钮亦同步受益）。
  - 验证通过：`npm run check`、`npm run build`。
- **v3 引擎修复（固定 `1.5R / 2.0R` 盈亏比 + 逆势双满足门槛）+ 其余 6 个标的 10–12 月严格因果前向归档 + Redis 存档升版至 `v3`**：
  - **为什么做这次修复**：全量 7 标的（2026-10-01 ~ 12-24，每币 8,391 根 15m）零未来函数逐根因果回测发现，旧版 `v2` 按结构位设 T1 时把 `T1 ≥ 2.5R`（甚至 4–6R）的单塞进 A 级导致无法推保本反亏（`-9.44R`），且逆势单仅凭 4H 极值胜率偏低（28.7%）。
  - **修复落地**：
    - `src/cryptoQuant.js`（`evaluateV2Candidate` / `buildSymbolTradeRecords`）：
      1. 止盈改为固定盈亏比 **`T1 = 1.5R`（平半 50% 并逐批推保本） / `T2 = 2.0R`（全平）**，保留结构空间校验 `structRr2 ≥ 1.6R`；
      2. 逆势单收紧为必须 **「4H 超买/超卖 + 15m 极值区强背离」双满足**才自动开 `0.5%`；
      3. 顺势清晰 A 级 `1.0%`（`clarityHits ≥ 2`）、顺势普通 B 级 `0.5%`；
      4. 非 BTC 6 个标的自动接入 `CAUSAL_ARCHIVE_BY_SYMBOL`（截止时间 `CAUSAL_ARCHIVE_CUTOFF_TS = 1797782400`，与 BTC `2026-12-20 00:00 UTC+8` 对齐；其中极个别截止前开仓但仍持仓中的单如 XAU T58 自动按最新 K 线续算，已平单永久定格）。
    - `src/cryptoCausalArchive.js`：用生产扫描器 `scanLiveForwardTrades` 逐根 15m 收盘生成全部 7 标的（`BTC / ETH / SOL / HYPE / BNB / XAU / XAG`）2026-10-01 ~ 12-20 共 **387 笔**严格因果前向归档（BTC 56 笔 + 其余 6 标的 331 笔，零未来函数、零后验），卡片带 `· 因果前向` 标签与完整 `4H/1H/15m` 精简表、`A/B/C` 分批明细。
    - `src/CryptoKlinePanel.jsx` & `src/CryptoTradeCard.jsx` & `src/styles.css`：BTC 统计条右侧新增 **`严格因果 56 / 复盘案例 23`** 分段切换开关（默认看严格因果，7 标的口径完全统一；一键切「复盘案例 23」随时查看精选案例与 75 张三周期复盘图）；非 BTC 标的隐藏该开关。
    - `api/data.js` & `AGENTS.md`：Redis 存档键升版至 `wheel_crypto_trades_v3_<币>`（本地 `crypto_trades_v3_<币>.json`，前端缓存 `whl-crypto-live-trades-v3`，旧版 `v1` / `v2` 完整保留不覆盖）；底部策略卡同步更新为「固定 1.50R 平半推保本 / 固定 2.00R 全平」和「逆势(4H极值+15m背离)」。
  - **7 标的 10–12 月严格因果全量表现（v3，10-01 ~ 12-24，397 笔已平，100% 零后验）**：
    - 合计 **`+55.23R / +412.7U`**（1,000U 基准；10,000U 基准 **`+4,127.0U`**），胜率 **`47.6%`**，7/7 标的 U 收益全部为正，单币最大回撤仅 `1.75%–3.54%`；
    - 分档：`A级 1.0%` 124 笔胜率 **`54.8%`**（`+27.50R`）、`B级 0.5%` 213 笔胜率 **`48.8%`**（`+34.52R`）、`逆势 0.5%` 60 笔（`-7.29R`）。
  - **验证通过**：`npm run check`（原档 25 笔 + BTC 复盘案例 23 笔 + 7 标的因果归档 387 笔全部固定 1.5R/2.0R 自洽 + 11 个合成实时信号无未来函数/无重绘 + 10 笔存档定格）、`npm run build`、浏览器实测 BTC 切换开关、T25 复盘图及 ETH/XAG 0 控制台报错。

## 未验证
- 手机端手指左右滑动未实测。

## 已与手册核对
- 原版归档 T01–T25（`src/cryptoBacktestArchive.js`）未改动；BTC 图表默认展示新版优化 23 笔（`src/cryptoReviewArchive.js`）；其余 6 标的展示 10–12 月严格因果前向归档（`src/cryptoCausalArchive.js`）。
- 若后续要把固定 `1.5R / 2.0R` 与逆势双满足门槛同步回写进 Google 策略手册，请先更新手册原文。

## 待决定
- 后续持续观察 7 币种线上 `v3` 实时 `N` 单实盘表现；逆势单已从 115 笔压缩到 60 笔，若实盘仍拖累净值可考虑改为仅提示不开单。

## 下一步
1. 推送后确认 Vercel 自动部署成功，并验证 7 币种 `/api/crypto-trades` 已落盘 `wheel_crypto_trades_v3_<币>`。
2. 持续追踪每日 4 次 Cron 归档结果与实盘 `N` 单表现。
