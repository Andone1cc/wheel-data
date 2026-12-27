# 协作约定（Gemini / Claude / 任何 AI 工具通用）

`GEMINI.md` 和 `CLAUDE.md` 都只指向本文件。规则改这里，进度写 `HANDOFF.md`。

## 开工
1. `git fetch && git status`，确认本地没有别人留下的未提交改动；有就先提交到 `wip/` 分支，不要覆盖。
2. `git pull --rebase`，读 `HANDOFF.md`。若其中写着有未合并的 `wip/` 或 `gemini/`、`claude/` 分支，先从那个分支接着做。
3. 同一时间只让一个工具改代码。

## 收工（包括额度快用完、任务没做完）
1. `npm run check && npm run build`。
2. 更新 `HANDOFF.md`：做完了什么、没做完什么、下一步、已知问题。
3. 提交并推送：做完的合进 `main`；没做完的推到 `wip/<工具>-<主题>`，并在 `HANDOFF.md` 写分支名。
   - **聊天记录和本机未提交的文件，对方看不到。只有推到 GitHub 的才算交接。**
   - 推 `main` 会触发 Vercel 线上发布，未验证的不要推。

## 命令
- `npm run dev`：http://127.0.0.1:8000 ，本地密码见 `README.md`
- `npm run check`：归档自洽、扫描无未来函数、不重绘、存档定格（约 20 秒，不联网）
- `npm run build`

## 代码地图（虚拟币 K 线）
- `src/cryptoQuant.js`：指标、叠 Buff、AI 建议、`scanLiveForwardTrades`、`buildSymbolTradeRecords`
- `src/cryptoBacktestArchive.js`：BTC 回测归档 T01–T25。历史记录，不改已有条目
- `src/CryptoKlinePanel.jsx`：图表与页面；`src/CryptoTradeCard.jsx`：开单统计条与详情卡
- `api/data.js`：全部后端接口，`/api/crypto-klines` 取 OKX → Hyperliquid → Binance

## 不能破坏的约定
- 规则原文：《多周期叠 Buff 交易策略手册》v2.0（Google 文档，链接向项目所有者索取；仓库是公开的，不要把链接写进来）。改规则先改手册，再改代码。
- 现行引擎 v9（方案 A + 0.2% 观察轨保留真实触达互换）：4H 大级别真硬位（`detectMajor4hLevels` 自适应 ZigZag + 多次触碰聚类 + 空位补充清晰未穿烂单次 4H 大前高/大前低 + 220 根/36 天回看，最多 6 条暗红/暗绿/暗黄 1px 水平线 + 600 根预热 EMA200；不认孤立 EMA21）+ 单次大前高/大前低仅限正式单（防 0.2% 接飞刀）+ 中间「支阻互换」正式单仅限 4H 顺势、逆势正式单只做前高/前低/箱体沿/EMA200、0.2% 观察轨允许记录真实触达互换 + 真实触达校验（按 15m W/M 真实极点 `①/②` 对齐画线中心价，未触达 `≤ 0.60%`、刺破收回 `≤ 0.85%`）+ 4H 同关键位全轨自适应共享锁（未触及另一 4H 水平关键位前只开 1 次）+ 4H 顺势要求现价与 EMA21 同在 EMA200 同侧 + 顺势/逆势（含 0.2% 试探单）统一严格要求 15m「EMA21 同侧真三点 W底/M顶（`①→颈线→②`，间距 4~24 根、右脚幅 ≥0.55% + 实体摆动 ≥0.35%、右脚 6 根内破 EMA21、中间不超 EMA21 1%）」并在 15m 主图直接绘出每笔开单折线与颈线虚线 + 分批入场（A 25% 15m 破 EMA21 / B 25% 15m 破颈线 / C 50% 必须由 1H 双顶/双底右肩收破 1H EMA21，第一顶破 21 不进，等待窗 48h，1H 双顶保留展示）；顺势 A 级 1.0%、顺势 B 级 0.5%、逆势双满足 0.5%、逆势缺其一按 0.2% 观察轨记录与标图（`P01`/`NP01`，图表支持 `全部 / 正式 / 逆0.2%` 一键筛选）；结构空间校验 ≥ 1.6R，固定盈亏比止盈 T1 = 1.5R（平半并推保本）、T2 = 2.0R（全平）；止损后短冷却 4h。与手册的差异见 `HANDOFF.md`。
- 扫描器只用已收盘的 15m，高周期必须经 `higherTfAsOf` 还原当时可见的 K 线（4H 保留 600 根以确保 EMA200 收敛）。
- 时间一律显示 UTC+8；开单 `ts` 是 15m K 线的开盘时间（Unix 秒）。
- 图表要简洁：价格轴只留当前价；水平线默认关闭（支持「4H 关键位」按钮一键显隐）；开单箭头只写编号，不写几 R；细节放卡片。
- 开单存档以 Redis `wheel_crypto_trades_v9_<币>` 为准（旧版 `v1`–`v8` 保留不覆盖），浏览器 `localStorage` 只是备用。改字段结构时升版本号并写迁移，**不要清空或覆盖旧存档**；`closed: true` 的单不许重算。
- `api/data.js` 通过 `import('../src/cryptoQuant.js')` 复用引擎，`cryptoQuant.js` 里不能出现浏览器专用代码。
