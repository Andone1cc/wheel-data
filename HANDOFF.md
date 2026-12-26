# 当前进度

最后更新：2026-12-26 · Gemini

## 刚完成
- **v5 引擎三大升级（15m EMA21 同侧 M/W + C 批 1H 双顶/底右肩破 21 + 暗色 1px 4H 关键位配色）+ 7 标的因果归档与线上 `v5` 回补**：
  - **规则 A — 15m 必须走出 EMA21 同侧 M顶/W底（`src/cryptoQuant.js` `evaluateV2Candidate`）**：
    - 做空：两顶 `h1/h2` 收盘均在 15m EMA21 之上，间距 `3~24` 根（≤ 6h），且两顶之间任意 K 线最低价不跌超 15m EMA21 下方 1%（`low >= ema21 * 0.99`），随后触发 K 线收破 15m EMA21；做多完全对称（两底收盘在 EMA21 之下、两底之间不涨超 EMA21 上方 1%）。不满足的杂波单统统剔除（BTC 旧 `N01/N02`、ETH 旧 `N02` 全部过滤干净）。
  - **规则 B — C 批（50%）改为 1H 双顶/底右肩收破 1H EMA21（`src/cryptoQuant.js` `is1hMTopCBatchTriggered`）**：
    - 1H 第一个单顶破 1H EMA21 不再进 C 批；必须 1H 自身走出 `doubleTop/bearRetest`（做空）或 `doubleBottom/bullRetest`（做多）且右肩（`p2.time >= entryTs - 6h`）收盘穿过 1H EMA21，等待窗由 `24h` 延长至 `48h`（仍需未触 T1 且未止损）。固定截取最近 160 根已收盘 1H K 线，确保冷/热扫描与存档分段续算完全一致。
    - 实盘效果：BTC `N01`（`12-25 21:00 SHORT`）的 C 批由 `12-25 23:00`（第一顶）后移至 `12-26 10:45`（1H M顶右肩破 21），盈亏比更优。
  - **4H 关键位暗色 1px 配色（`src/CryptoKlinePanel.jsx`）**：
    - 前高/压力（`RES`）改**暗红**、前低/支撑（`SUP`）改**暗绿**、支阻互换（`FLIP`）改**暗黄**，统一 `lineWidth: 1` 及弱化圆点，不干扰主图 K 线。
    - 同步更新 15m 图 C 批标记与底部三周期卡 A/B/C 文案，均复用 `is1hMTopCBatchTriggered`。
  - **存档升版与回补（`api/data.js` & `src/cryptoCausalArchive.js` & `AGENTS.md`）**：
    - Redis 存档键升版至 `wheel_crypto_trades_v5_<币>`（本地 `crypto_trades_v5_<币>.json`，前端缓存 `whl-crypto-live-trades-v5`，旧版 `v1/v2/v3/v4` 完整保留不覆盖）。
    - 7 标的（`BTC/ETH/SOL/HYPE/BNB/XAU/XAG`）10-01 ~ 12-20 严格因果归档按 v5 全量重跑：共 **199 笔已结**（相比 v4 的 251 笔再滤掉 52 笔非同侧杂波单），胜率 `42.7%`，合计 **`+12.82R / +109.7U`**（1kU 基准，0 笔未平），平均亏损由 `-0.59R` 压低至 **`-0.48R`**，C 批成交率 `76.3% → 52.3%`（ETH 胜率 `58.3% +4.52R`、SOL 胜率 `63.2% +5.45R`）。
  - **验证通过**：`npm run check`（原档 25 笔 + BTC 复盘案例 23 笔 + 7 标的 v5 因果归档 199 笔全部自洽 + 合成实时信号无未来函数/无重绘 + 存档平仓定格）、`npm run build`、浏览器实测 BTC 暗色 1px 4H 关键位 + `N01` 右肩 C 批 + ETH `N01–N02` 全部 0 控制台报错。

## 未验证
- 手机端手指左右滑动未实测。

## 已与手册核对
- 原版归档 T01–T25（`src/cryptoBacktestArchive.js`）未改动；BTC 支持在「严格因果 26 笔」与「复盘案例 23 笔（含 75 图）」之间一键切换；其余 6 标的展示 10–12 月 v5 严格因果归档。

## 已知小项（供后续按需微调）
- 底部 AI 卡片在个别逆势未满足状态（如 ETH 顶部胶囊提示轻仓 0.5% 而底卡显示 `0% 逆势缺4H极值+15m背离`）时，右卡仓位试算仍默认按 `effectiveRiskPct (0.5%)` 显示参考金额（不影响自动开单扫描器，仅影响底卡参考数值），后续可按用户反馈决定是否改为显示 `0U`。

## 下一步
1. 推送后确认 Vercel 自动部署成功，并触发 7 标的 `/api/crypto-trades` 回补落盘 `wheel_crypto_trades_v5_<币>`。
2. 等待用户验收 v5 暗色 4H 关键位、BTC `N01`、ETH `N01/N02` 及其余 5 标的 `N` 单。
