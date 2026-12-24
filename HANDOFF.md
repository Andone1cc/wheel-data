# 当前进度

最后更新：2026-12-24 · Gemini

## 刚完成
- **实时前向扫描引擎升级至 v2（按新规则重跑全币种 `N01..`）+ Redis 存档升版至 `v2`**：
  - `src/cryptoQuant.js`：
    - `evaluateV2Candidate` + `scanLiveForwardTrades` 全面切换至 v2 规则：4H 仅认 4 类硬位置（前高/前低、支阻互换、箱体上/下沿、EMA200，剔除孤立 4H EMA21）；15m 结构（M顶/W底/次高LH/次低HL）+ A 批（25%，15m 收盘破 EMA21）触发；顺势 A 级清晰 `1.0%`、顺势 B 级 `0.5%`、逆势需 4H 超买/超卖极值自动 `0.5%`（无需人工确认）；止损放近 6 根已收盘 4H 与 15m 极点外侧 +0.3%，要求 T1 ≥ 1R、T2 ≥ 1.6R；保留 1H 双顶/双底展示。
    - `simulateTradeOutcome` 支持 v2 分批撮合与存档定格（A 25% / B 25% 15m 破颈线 / C 50% 1H 收破 1H EMA21，24h 补批窗口，触 T1 后各批次分别减半推保本，同棒先触 SL 优先，`closed: true` 永久定格），同时兼容旧版单笔记录；扫描循环内置严格等价的 15m EMA21 穿过因果剪枝，提速约 8 倍。
    - 每笔实时 `N` 单直接输出 `tfTable`（`4H / 1H / 15m` 位置与信号精简表）和 `tranches`（A/B/C 分批明细），点击卡片可直接跳 `看 15m A/B/C →`。
  - `api/data.js` & `src/CryptoKlinePanel.jsx` & `AGENTS.md`：
    - Redis 存档键升级为 `wheel_crypto_trades_v2_<币>`（本地文件 `crypto_trades_v2_<币>.json`，前端缓存 `whl-crypto-live-trades-v2`），**旧版 `v1` 存档完整保留不覆盖**。
    - 顺手修复 `src/CryptoKlinePanel.jsx` 底部三周期卡与 `cryptoQuant.js` 中 `wick4.wickRatio` 误写成 `wick4.wickPct` 导致的 `长上影 undefined%`。
  - **2026-12-24 实盘重跑（OKX 永续近 900 根 15m）**：
    - `BTC`：1 笔 `N01`（`12-22 19:45 SHORT B级 0.5%`，4H 支阻互换 45,610.7 + 叠EMA21 + 15m M顶背离 73→61，A25+C50 成交、B 未破颈线，止损 `-0.75R`；过滤掉了旧版 v1 的 2 笔止损单）
    - `ETH`：1 笔（`+0.39R` T1保本）；`SOL`：2 笔（`-1.50R`）；`HYPE`：3 笔（`-0.20R`，1 笔持仓中）；`BNB`：4 笔（`-1.60R`）；`XAU`：6 笔（`+0.40R`，3 笔持仓中）；`XAG`：4 笔（`+1.36R`，1 笔持仓中）。
- **验证通过**：`npm run check`（归档 25 笔 + 新版优化 23 笔 + 75 张图 + 13 个合成实时信号无未来函数/无重绘 + 11 笔存档稳定）、`npm run build`、桌面端浏览器实测 BTC `N01` 与 XAU `N01..N06` 4H/15m 图与卡片 0 控制台报错。

## 未验证
- 手机端手指左右滑动未实测。

## 已与手册核对
- 原版归档 T01–T25 保留不动；新版优化归档 `src/cryptoReviewArchive.js`（23 笔 A25/B25/C50）与实时引擎 v2 规则保持统一。
- 风险档位**已定**：顺势 A 级清晰 1.0%，顺势 B 级 0.5%，逆势带 4H 极值自动 0.5%。

## 待决定
- 实时引擎对新单要求 T1 ≥ 1R 且 T2 ≥ 1.6R。
- 观察新 `v2` 引擎线上运行 1–2 周后的 `N` 单质量，再决定是否微调 A 级清晰度门槛或 4H 支阻互换容差。

## 下一步
1. 推送后触发 Vercel 自动部署，确认 `/api/crypto-trades?symbol=BTC` 及各核心币种自动落盘 `wheel_crypto_trades_v2_<币>`。
2. 观察 Vercel Cron Jobs 每日 4 次定时归档执行情况与统计条「已存档」时间戳。
