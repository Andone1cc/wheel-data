# 当前进度

最后更新：2026-12-31 · Gemini

## 进行中：QUANT-04（PR #9，分支 `gemini/quant-04-shadow`，已合并最新 `origin/main` `c467b8e`，`Refs #7`，已完成二轮返工与「稀疏历史 Plot + Webhook 实时增量」重建，待复验）
- **第一阶段（PR #9 纯净交付）：「波段过滤器 0822 只读副图」**
  - 完成 Codex PR #9 首轮 7 项、二轮 3 项返工，以及按 PR #9 真实稀疏 Plot 格式（`time_utc8,plot1,plot2`）重建的「历史静态极值 → Webhook 实时增量」无缝衔接链路：
    1. **稀疏历史 Plot（`time_utc8,plot1,plot2` 多周期块）+ Webhook 实时增量重建 & 极简无缝副图替位**：`src/waveFilter0822.js` 新增 `parseUtc8DateTimeStrict`（仅显式 `time_utc8` 表头启用 UTC+8 解析，普通 `time` 列仍严格拒收无时区时间）、`parseWave0822MultiBlockCsv`（一键粘贴单周期或 `15m/1H/4H` 多段 CSV）、`versionUnverified` 缺省版本提醒与 `seam` 衔接摘要；`src/CryptoKlinePanel.jsx` 保持 `showWave0822` 默认关闭（未开启零变化、保留原副图），开启 `图层 → 副图波段过滤器 0822 (替换副图)` 时自动隐藏内置超买超卖副图并将 0822 无缝贴合挂载于 `.crypto-chart-stage` 正下方原副图位置（关闭即恢复原副图）；`src/WaveFilter0822Subchart.jsx` 与 `src/waveFilter0822.css` 重做为极简单行 30px 顶栏（仅展示 `0822`、实时状态点、内联悬浮读数、`静态/因果` 切与 `数据` 抽屉开关，零多余说明文字）、柔和渐变极值柱+实色圆角帽、右侧彩色胶囊当前值与仅本机浏览器 `localStorage` 持久化；离线内存对 PR #9 评论全部 159 条真实 Plot（`15m 117 / 1H 38 / 4H 4`）实测 **100% 零拒收** 解析、零插值、零猜背离且与后续 Webhook 实时事件无缝衔接（原始私有数据未写入仓库）。
    2. **二轮 P1 #1（多周期 API `sourceByTf` 透传与端到端回归）**：`api/data.js` 只读 `/api/crypto-klines` 逐周期返回实际 `sourceByTf`（前端升 `snapshot=3` 避开旧 CDN 缓存），并在 `check-wave-0822.mjs` 新增真实 `api/data.js` 处理器（`15m/1h/4h` 全 OKX 与 `4h/1h=OKX, 15m=Binance Spot` 混合回退）→ `mergeKlines` → `resolveActiveChartProvenance` → 0822 副图全链路集成测试；
    3. **二轮 P1 #2（`mergeKlines` 跨源切换丢弃旧前缀）**：`src/cryptoSnapshot.mjs` 新增 `canonicalKlineSourceIdentity`，仅在同一交易所+同市场类型+同合约（或双方无元数据）时保留已收盘旧前缀，跨源（OKX 永续 → Binance 现货）或跨市场（OKX 永续 → OKX 现货）切换时强制丢弃旧前缀；
    4. **二轮联调边界（#8 `BINANCE BTCUSDT.P` vs 主图行情源）**：已合入 `origin/main` `c467b8e`（含 Codex #8 `server/tvEvents.cjs`）；实测 `https://fapi.binance.com/fapi/v1/klines` 返回 CloudFront `HTTP/2 451`，主图保持 OKX 永续优先 + Binance 现货回退，严格同源隔离绝不冒充永续。
  - **严格守边界**：**未改 `vercel.json`、`server/tvEvents.cjs`、`src/cryptoQuant.js`、冻结归档、策略手册或生产提醒**；`api/data.js` 仅追加 3 行只读 `sourceByTf` 元数据；原始私有数据未进 Git。详见 [docs/QUANT-04.md](docs/QUANT-04.md) 与 13 组专项回归 [`check-wave-0822.mjs`](check-wave-0822.mjs)。
- **第二阶段（已拆离至独立分支 `wip/gemini-quant-04-stage2`，已从 PR #9 移出）**：#7 原多周期叠 Buff 离线实验留档，待第一阶段验收后另行评估并严格隔离外部 TV 数据入口。

## 最新改动（`main`，继 PR #6 `4e51259` 合入后）
- **默认开启图表「三级 S/A 视图」、调小压力支撑字号并新增文字标注开关（`src/CryptoKlinePanel.jsx` / `src/CryptoMiniOverview.jsx`）**：按用户要求将图表默认展示层 `levelViewMode` 设为 `'tiered'`（进页即展示 S/A 级关键位、距离栏等级标与三级 4H 观察，B 级观察位仍默认关闭可在「图层」一键叠加，取消勾选「三级 S/A 视图」可随时切回 v10 图层）；移除副图下方 `.crypto-nb-tiered-banner` 蓝条；调小压力/支撑文字与价格数字字号（主图 `10px → 8.5px`、形成点 `9px → 8px`、走势概览右轴 `9px → 8px`），并在「图层」新增 **`关键位文字标注`** 开关（`showKeyLevelLabels`，**默认关闭**，开启后才在主图右侧绘制文字/价格胶囊，关闭时主图只保留淡色区间与水平中心线且点按线体仍可弹详情）。**生产开单引擎、交易存档、手机推送与叠 Buff 判定仍 100% 保持 `v10` 不变**。

## QUANT-03（PR #6 已合入 `main` `4e51259`，关联 Issue #5）
- **版本与隔离边界**：生产默认引擎与默认图表视图均保持 **`v10`**（`levelMode = 'v10'`、`levelViewMode = 'v10'`）100% 不变，未修改 v10 触达/开单/空间/风控/同位锁阈值、未修改冻结归档与策略手册、未写生产 Redis 或触发真实提醒。新三级 4H 关键位引擎（`S / A / B`）严格作为隔离对照实现，详见 [docs/QUANT-03.md](docs/QUANT-03.md) 与可复跑脚本 [`research/quant03-backtest.mjs`](research/quant03-backtest.mjs)。
- **核心改动（已完成 Codex 首轮至四轮全部问题闭环）**：
  - `src/cryptoQuant.js`：
    - 统一固定起点线性重放器 `buildTiered4hHistory`，起点延续老位诚实标 `formalTimeStatus: 'window_truncated'`（1100/800/600 根与滚动 600 根推进 **100% 位级一致**）；`serializeTiered4hCheckpoint` / `resumeTiered4hHistory` 严格校验 `≥ 220` 根连续已收盘 4H、标的匹配、收盘价对齐、正式/B 级/`meta` 完整字段、`bandLow <= price <= bandHigh`、编号唯一与无重复位、以及 `touches` 非空/时间升序/`confirmTime <= asOfCloseTs`（全部损坏反例在零新增与续算 1 根下均明确降级 `cold_fallback` + `fallbackReason` 且与冷启动一致），合法检查点零新增直接无损还原（七标的 **`0/217`** 零差异、多步续算 **`0/336`** 零差异）。
    - `detect4hWatchSignals` 独立计算三级 `tieredWatch`（严格基于 `asOfTieredLevels`，严禁 B 级参与），BTC `12/24 20:00` v10 保持 `★换2+超买`、三级准确输出 `★换1+超买`（与三级图上 `换1 49,823.0` / `换2 46,270.5` 一致）。
    - 默认 `v10` 路径（`includeTiered = false`）零三级重放开销，开启三级时单次构建 `buildTiered4hHistory` 共享给主图与观察点；`formatCryptoPrice` 缓存 `Intl.NumberFormat`。实测 600 根 4H UI 载荷下 `analyzeSingleTimeframe` 默认 v10 降至 **`0.74–2.75 ms`/币（7 币共 `9.40 ms`）**，`inspectClosedSetup` 默认 v10 降至 **`15.89–19.74 ms`/币**。
  - `src/cryptoSnapshot.mjs` / `src/CryptoKlinePanel.jsx` / `src/mobileCrypto.css` / `src/styles.css`：
    - 新增 `resolveWatchView(watch, mode)` 与 `resolveDisplayKeyLevels` 彻底隔离两套视图及历史观察共振；实时三级视图内联独立只读 `三级位置观察` 条（区分位置达标与三级开单候选），并对生产观察区条加注 `[生产 v10]`、叠 Buff 面板加注 `生产 v10 口径`；`.crypto-lv-popover` 诚实展示 `window_truncated` 状态；桌面端 `.crypto-layers-menu` 提至 `z-index: 30` 防止复盘卡遮挡下拉选项。
  - `research/quant03-backtest.mjs`：`datasets[sym]` 仅存 `endTsCap` 截断后的已收盘数据，导出 `inspectNamedCases(datasets, endTsCap)` 对全部样例严格按 `min(target, endTsCap)` 过滤已收盘 K 线（杜绝 `Infinity` 与未收盘 `16:00→20:00` 4H 突变泄漏，历史不足 40 根显式返回 `verifiable: false`），并记录每周期精确首尾开收盘时间与根数（`4H 1,499` / `1H 2,999` / `15m 9,599`）。
- **七标的同源逐根实测（BTC/ETH/SOL/HYPE/BNB/XAU/XAG，OKX 公开已收盘 `2026-10-01 → 12-29 18:45` UTC+8）**：
  - 4H 结构质量：单根闪动 `256 → 107`（**-58.2%**）、角色反标错误 `62 → 0`（**-100%**）、近现价（`≤3%`）强多触点遗漏 `1,000 → 正式 824 / 正式+B 级 0`（**-100% 盲区**）、跨起点漂移 **全标的 `0/31`**。
  - 交易收益对照（严格 `computeTradeStats`）：七标的正式轨 v10 `41单 +113.2U PF 3.18 MaxDD 25.00U` vs tiered `39单 +89.1U PF 2.25 MaxDD 22.50U`；观察轨 v10 `-12.9U PF 0.59` vs tiered `-11.3U PF 0.64`。
- **测试与验证**：[`check-quant-03.mjs`](check-quant-03.mjs) 扩充至 **12 组离线回归**（含长窄箱体 `1100/800/600` 与滚动前进、检查点续算与降级、`resolveWatchView` 分歧与 B 级禁止共振、`inspectNamedCases` 未收盘 4H 突变免疫、默认 v10 零三级开销）并接入 `npm run check`；通过 `npm run check && npm run build` 及本地隔离多端（桌面 `1440×900`、手机 `375×812 / 393×852`、深浅色、BTC `12/24` v10↔三级复盘联动、`1H/15m` 切回实时、B 级开关、0 溢出 / 0 控制台报错）实测。
- **已知不足**：
  1. 三级引擎直接替代正式开单路径时，在震荡下跌品种（BNB）与同位锁早触发（XAG）上引入额外止损，正式净利低于 v10，因此当前**不应切为生产默认**，仅作隔离对照与独立三级观察视图。
  2. 2026Q4 样本仅 3 个月且未计手续费/滑点/资金费，后续若评估正式切换需补充更长样本外验证。
- **回滚方案**：未做任何 Redis 迁移、未改冻结归档与策略手册、生产默认仍为 `v10`；未合入前关闭 PR 即可，合入后 `git revert` 本分支提交即可无损回滚。

## 最新改动（`main`，继 PR #4 `7ac064d` 合入后）
- **精简图表下方中段展示（`src/CryptoKlinePanel.jsx`）**：按用户截图反馈，移除实时距离栏底部的「淡色形成区间仅供参考…」静态脚注、「稳定对照保留（仅对照）」胶囊及「稳定对照观察（隔离）」紫色条，减少手机与桌面中段占位（点按关键位详情浮层仍保留形成区间仅供参考提示；`cryptoQuant.js` 内 `stableLevels / stableZones` 隔离对照与回测脚本均保持不变）。

## QUANT-02（PR #4 已合入 `main` `7ac064d`）
- 基于 PR #3 合入后的最新 `origin/main`（`187de7d`）沿用 `gemini/quant-02-4h` 分支完成 Codex 首轮评审全部 5 项返工修复（未写生产 Redis、未改冻结归档与策略手册），详见 [docs/QUANT-02.md](docs/QUANT-02.md)、[`research/quant02-backtest.mjs`](research/quant02-backtest.mjs) 与 `check-quant-02.mjs`。
- **4H 关键位稳定性对照（严格隔离）**：因果滞回状态机 `stepStable4hLevels` / `detectStableMajor4hLevels` 严格限定满 6 槽仅替换 `>12%` 远端非极值老线（全近端不替换）；`minSpacing` 上下限文档已与代码 `1.4%–3.2%` 对齐；2026-10-01 至 12-29 14:15 BTC 同源逐根复跑 4H 单根闪烁 `37 → 23`（-37.8%），所有轨道 PF 严格由 `computeTradeStats` 计算（观察轨 `0.88U / 9.50U = PF 0.09`），12/29 `48,697.17` 与 `10:00` 15m 核对一致。生产默认 `levelMode = 'v10'` 100% 不变。
- **历史观察复盘联动与隔离**：`asOfEma200` 改为 `startTime` 前最后一根已收 4H EMA200（`time + 14400 <= startTime`），缺历史返回 `null` 绝不回退实时；原极值柱 EMA200 共振另标极值时间不改原信号；复盘态隐藏实时观察区与计划线，并在下方实时 Buff/分批卡加「实时隔离」提示防止混读；「回到最新」与「回到实时」统一清空复盘与待跳转并同步主图/缩略图/距离栏。
- **三口径距离统一与独立点击**：抽出 `computeKeyLevelDistances` + `formatKeyLevelExtDist` 供距离栏与点按详情浮层共用（近 6 根内有效 W/M 取双脚最深极点，否则回退末根已收 15m）；主图点击/悬浮分发与 `chartTrades.length` 解耦，关闭开单记录或无交易时点击关键位仍可用。
- **验证与回滚**：通过 `npm ci && npm run check && npm run build`，完成 `1440 / 375 / 393px`、深浅色、关开单点击关键位、跨周期与两种返回实测；无 Redis 迁移，回滚仅需撤销本分支提交。

## 前次进度 · Codex（PR #3 已合入 `main` `187de7d`）
- 本轮针对 ea3d721 上的收盘边界、徽章、宽档和分页评审，详见 docs/QUANT-01.md 与 check-snapshot.mjs。
- 逆势试探继续按原逻辑存档、模拟和锁定，默认不显示，手机持仓和新交易提醒仅含正式单。已有警报仍可查询。首批减半仅对照展示，不更改实际信号或正式风险。
- 使用 npm ci、npm run check、npm run build。独立回测位于 research/btc-replay-2026q4。

## 前次进度 · Gemini

## 刚完成
- **修复 A 股期权链实时行情超时回退为历史缓存问题（`src/cnOptionDirect.js`、`src/App.jsx`、`api/data.js`、`vercel.json`、`server.js`）**：
  - 根因：原 Vercel `hkg1` 机房访问国内期权源（新浪/上交所/深交所/中金所）大面积超时，切至 `hnd1`（东京）后 **`MO`（中证1000期权）** 后端实时通道（`stock.finance.sina.com.cn`）立即恢复 100% 实时且虚拟币 OKX 保持高速，但 `hq.sinajs.cn`（返回 403）与 `yunhq.sse.com.cn:32042`（超时）仍拦截云端 AWS IP，导致 `588000` / `510500` 服务端静默回退到旧的 Redis 快照。
  - 浏览器直连实时 JSONP（`src/cnOptionDirect.js` + CSP `script-src` 放行 `https://yunhq.sse.com.cn:32042` 与 `https://stock.finance.sina.com.cn`）：
    - **`588000`（科创50ETF）与 `510500`（中证500ETF）** 实时模式优先走浏览器直连上交所官方 JSONP，并补全 `bidpx1,askpx1,volume,open_interest` 字段（同步补全服务端 `fetchSseOfficialChain`），秒级直出含买卖一档、成交量、持仓量、实时标的价、实时基准指数（异常时自动兜底 `/api/cn-options?indexOnly=1`）及本地 Black-Scholes IV/Delta 的真实时期权链；若浏览器直连受限则自动回退后端。
    - **`MO`（中证1000股指期权）** 优先走已恢复实时的 `hnd1` 后端，若偶发 `stale` 则自动切换浏览器直连新浪中金所 JSONP。
  - 前端单标的期权链头部明确区分 **`● 实时`**（绿标）与 **`历史缓存（实时源超时）`**（琥珀警示标，悬浮显示 `upstreamErrors`），不再把旧缓存伪装成实时数据；注：`159922`（深交所中证500ETF）因深交所无 JSONP 公开接口且拦截海外 IP，超时回退时将以琥珀标明确提示。
- **v10 升级：收窄 4H 关键位真实触达范围 + 限制右脚抬高追单（`src/cryptoQuant.js`、`src/cryptoCausalArchive.js`、`api/data.js`、`src/CryptoKlinePanel.jsx`、`AGENTS.md`）**：
  - 按用户选定的「收窄 A」收紧真实触达校验：15m W/M 最深极点 `patExt` 距 4H 画线中心价未触达从 `≤ 0.60%` 收窄至 **`≤ 0.35%`**、刺破收回从 `≤ 0.85%` 收窄至 **`≤ 0.65%`**，并新增第二脚（右脚 `②`）距画线约束 **`p2Shortfall ≤ 0.80%`**，清掉左脚触线后右脚抬高悬空追单（如 BTC `NP01` 右脚 `+1.18%` / 入场 `+2.04%`）及未触线悬空单（如 BTC `NP02` 差 `+0.39%` / 右脚 `+0.86%`、XAG `N01` 差 `+0.59%`）。
  - 7 标的 10–12 月严格因果全量重算（v10）：正式单 **`38` 单（胜率 `57.9%`，`+114.2U`，PF `3.34`）**，较 v9.1（`50单 44.0% +62.7U PF 1.65`）净利接近翻倍、PF 翻倍（其中 BTC `6单 66.7% +27.2U PF 6.44`、ETH `100% +18.4U`、SOL `50.0% +9.9U`、HYPE `+10.1U`、XAU `100% +17.5U`、XAG `85.7% +43.4U`）；0.2% 观察轨 `34` 单（`-15.7U`）；合计 `72` 单 **`+98.4U`（PF `2.23`）**。
  - Redis 开单存档升级为 `wheel_crypto_trades_v10_<币>`（完整保留 `v1–v9` 历史键绝不覆盖），本地缓存升为 `whl-crypto-live-trades-v10`，并回补全部 7 标的实盘。
- **4H 交互式观察点标注 + 点击一键切 1H / 15m 观察（`src/cryptoQuant.js`、`src/CryptoKlinePanel.jsx`、`src/CryptoMiniOverview.jsx`、`src/mobileCrypto.css`）**：
  - 在 `src/cryptoQuant.js` 新增纯因果检测 `detect4hWatchSignals`（不改动现有自动开单引擎与存档），扫描近 220 根 4H 内全部超买/超卖波段并分为两类：
    1. **关键位 + 4H 超买/超卖共振（`★压1+超买` / `★换2+超卖` / `★撑2+超卖` / `★EMA200+...`）**：4H 超买/超卖波段同时触及已形成的老 4H 关键位或 4H EMA200（观察区容差：未触达 ≤ 1.00%、刺破收回 ≤ 1.20%），4H 主图用**高对比实框徽章**醒目标出。
    2. **纯 4H 超买/超卖（`超卖` / `超买`）**：4H 已进入超买/超卖极值区但尚未遇到前高/前低/关键位，4H 主图用**虚框徽章**标出并在浮卡内提示距最近前高/前低还差多少 `%`。
  - **点击交互与跨周期联动**：
    - 在 4H 主图直接点击任意观察徽章（或点击图表下方 `4H 观察` 横滑快捷条）弹出详情浮卡，显示 UTC+8 时间、4H 极值、RSI/震荡值、命中关键位距离及 **`切到 1H 观察 →` / `切到 15m 观察 →`** 按钮。
    - 切入 `1H` / `15m` 后自动定位到该 4H 信号对应的精确时间窗口，用淡色半透明垂直高亮带标出该 4H 时段，并附顶部轻量切换条（`1H / 15m / 返回4H / ×`），可在三个周期之间一键无缝来回观察；`图层` 菜单支持随时显隐「4H 观察点(超买超卖)」。
- **4H 关键位默认常驻 + 最早形成点向右射线 + 形成高低点标注（`src/CryptoKlinePanel.jsx`、`src/CryptoMiniOverview.jsx`、`AGENTS.md`）**：
  - 主图 `showKeyLevels` 默认开启（仍可点「4H 关键位」按钮一键显隐），即使小时间窗口暂无入场信号也能在 4H/1H/15m/5m 直接看到所有 4H 大级别真关键位。
  - 将原先贯穿全历史的高亮水平线升级为 Lightweight Charts 原生 Canvas Primitive **「起点向右射线」**：每条线严格从该关键位最早形成触碰点（`touches[0]`）向右延伸至右缘，并在起点画竖刻、**不向左侧画任何形成前的历史延长线**（小周期自动定位到对应 4H 区间内精确极值 K 线，向左滚动回到形成前自动隐藏，不压缩 Y 轴、不污染价格轴）。
  - 全周期统一按价格由高到低编号（`压1/压2` 暗红虚线、`换1/换2` 暗黄实线、`撑1/撑2` 暗绿虚线），在每一个构成该关键位的形成点位画带描边锚点圆点 + 极值到水平线的短虚连接线，并在对应 K 线上标注 `压1①`/`压1②`/`换1①`/`撑1①`（自动替换同柱普通 `HH/HL/LH/LL` 并避让开单箭头），射线右端空白区贴合显示防叠字短标签 `压1 50,874`。
  - 135 根走势概览副图（`src/CryptoMiniOverview.jsx`）同步改为最早形成点向右画线、K 线上方叠加形成点锚点圆点、右侧价格轴栏编号与主图 100% 一致（`压1/换1/撑1 + 价格`）。
- **v9.1 升级（方案 A + 0.2% 观察轨保留真实触达互换 + 修复 4H 远期老线占槽位 Bug，`src/cryptoQuant.js`、`src/cryptoCausalArchive.js`、`src/CryptoKlinePanel.jsx`、`api/data.js`）**：
  - **4H 关键位补单次「大前高/大前低」+ 远期槽位替换修复**：`detectMajor4hLevels` 补充成熟（8~120 根）、波段显著、近 8 根未穿且累计实体穿过 ≤ 2 次的清晰单次 4H `大前高`/`大前低`（`isSinglePivot: true`，开单仅限正式单防 0.2% 接飞刀）；若 6 个槽位已满，允许距现价 `≤ 12%` 的近期清晰前高/前低替换掉距现价 `> 12%` 的远期非极值老线（不挤掉近处多次确认位）。成功补回 BTC **`12-13 16:45` 回踩 `12-07` 大前高 `48,747.2`（`T06 A级 1.0% WIN_T2 +1.01R`）** 与 **`12-17 02:45` 回踩 `12-06` 大前低 `42,520`（`T07 逆势 0.5% WIN_T2 +0.88R`）**。
  - **真实触达校验（杜绝悬空抢跑与深破废位）**：以本次 15m W/M 真实极点 `patExt` 直接对齐 4H 画线中心价 `lv.price`，要求未触达 `shortfall ≤ 0.60%` 且刺破收回 `pierce ≤ 0.85%`（清掉 `BTC N01` 差 1.15%、`BTC NP01` 差 0.83%、`ETH N01` 差 0.76%、`HYPE N01` 差 0.90% 等悬空单；同时止损纳入 `patExt`）。
  - **中间「支阻互换」分流**：正式单（1.0%/0.5%）的 `支阻互换` 仅限 4H 顺势，逆势正式单只做前高/前低/箱体沿/EMA200；0.2% 逆势观察轨允许记录真实触达 `支阻互换` 的 15m W/M 案例（例如 BTC `12-23 20:00` 真正踩到 `46,270.5` 后的 `12-24 06:00` W 底）。
  - **4H 同一关键位全轨自适应共享锁**：任意开单后按近 60 根已收盘 4H 振幅自适应锁定当前关键位区域（`sameZoneTol = clamp(1.4×medRange4, 1.8%, 3.2%)`），仅当价格实际离开并触及另一条不同的 4H 水平关键位（距锁定位 `≥ clamp(2.0×medRange4, 2.4%, 5.0%)`）才自动解锁；交易落盘 `levelUnlockSep` 字段，冷扫描与增量存档扫描 100% 等价不重绘。
  - 7 标的 10–12 月严格因果归档重算（v9.1）：正式单 `50` 单（胜率 `44.0%`，**`+62.7U`**，PF 升至 **`1.65`**，其中 BTC `7单 +15.3U PF 2.36` 含 `12-13 A级 WIN_T2` 与 `12-17 LL WIN_T2`、ETH `100% +18.4U`、SOL `+9.4U PF 2.07`、HYPE `+13.4U`、XAU `66.7% +12.5U`）；逆势 0.2% 观察轨 `50` 单（`-22.6U`）；合计 `100` 单（**`+40.1U`**，PF `1.28`）。
  - Redis 开单存档沿用 `wheel_crypto_trades_v9_<币>`（完整保留 `v1–v8` 及已落盘单据不覆盖），本地缓存为 `whl-crypto-live-trades-v9`。
- **v7 升级：顺势与逆势（含 0.2%）统一严格要求真 15m 三点 W底/M顶并在 15m 图直接绘出形态折线与标注（`src/cryptoQuant.js`、`src/cryptoCausalArchive.js`、`src/CryptoKlinePanel.jsx`、`api/data.js`）**：
  - 剔除无颈线的横盘 `次低HL / 次高LH` 兜底；强制所有开单（正式单 + 逆势 0.2%）必须走出真三点 `W底` / `M顶`（`①→颈线→②`，间距 4~24 根、右脚回踩/反弹幅 ≥0.55%、实体摆动 ≥0.35%、右脚 6 根内突破/跌破 15m EMA21、中间不超 EMA21 1%），成功过滤 BTC `12-26 16:00` 横盘假底并精准捕获 `12-26 18:45` 真大 W底（`48,702 → 49,293 → 48,610 → 49,360`）。
  - 每笔开单保存因果 `pattern15m: { kind, p1, mid, p2 }` 坐标，15m 主图直接为窗口内每笔开单绘出 `W① → 颈线 → W② → 入场` / `M① → 颈线 → M② → 入场` 折线（正式单实线青/橙、逆势 0.2% 淡紫虚线）与颈线点虚线及文字标注。
  - 7 标的 10–12 月严格因果归档重算（v7）：正式单 `90` 单（胜率 `41.1%`，`+56.4U`，其中 BTC `+19.0U`、ETH `58.3% +27.0U`、SOL `55.6% +14.2U`、XAU `77.8% +40.4U`）；逆势 0.2% `92` 单（胜率升至 `38.5%`，回撤减半至 `-16.8U`，其中 SOL 逆0.2% `50% +6.9U`）；合计 `182` 单（`+39.6U`）。
  - Redis 开单存档升级为 `wheel_crypto_trades_v7_<币>`（完整保留 `v1–v6` 不覆盖），本地缓存升为 `whl-crypto-live-trades-v7`。
  - 注：曾试探升级 `v8`（`c5fdd61`，加入对称度/防追远/1H滞后过滤），因过滤掉过多开单已按用户要求完整回滚至 `v7`（`wheel_crypto_trades_v7_<币>` 完好无损）。
- **v6 升级：逆势未双满足单按 0.2% 独立轨道记录与图表标注（`src/cryptoQuant.js`、`src/cryptoCausalArchive.js`、`src/CryptoKlinePanel.jsx`、`src/CryptoTradeCard.jsx`、`src/CryptoMiniOverview.jsx`、`api/data.js`）**：
  - 引擎新增**独立冷却轨道**记录原被过滤的逆势单（满足 4H 硬位 + 15m EMA21 同侧 M/W + 空间 ≥ 1.6R，仅缺 4H 极值或 15m 强背离），按 **0.2%（1,000U 基准 = 2U/R）** 完整跑 A25/B25/C50 与 1.5R/2.0R 模拟，绝不干扰原有顺势 1.0%/0.5% 与逆势双满足 0.5% 正式单冷却与触发。
  - 编号区分：历史归档试探单 `P01..`、实盘试探单 `NP01..`（在途持仓紫色圆点/标签 `#a78bfa`，卡片写明具体缺项如 `缺4H极值` / `缺15m背离`）；图表下方统计栏新增一键 **`全部 / 正式 / 逆0.2%`** 筛选（联动主图箭头、135 根概览副图、胜率/盈亏统计与全部记录表），实时三周期仓位卡同步支持 `0.2%` 试探仓计算。
  - 7 标的 10–12 月严格因果归档重算结果：正式单 `198` 单（胜率 `42.4%`，`+105.8U`）；逆势 0.2% 试探单 `164` 单（胜率 `33.7%`，`-35.9U`，其中 HYPE 47.4% `+0.6U`、XAU 21.6% `-19.1U`）；合计 `362` 单（胜率 `38.5%`，`+69.9U`）。
  - Redis 开单存档升级为 `wheel_crypto_trades_v6_<币>`（完整保留 `v1–v5` 历史键不覆盖），本地缓存升为 `whl-crypto-live-trades-v6`。
- **修复手机端切币偶发 `Load failed` 拉取失败 & 移动端 K 线加速兜底（`api/data.js`、`src/CryptoKlinePanel.jsx`）**：
  - 后端 `/api/crypto-klines` 支持按周期指定条数（`limits=4h:800,1h:420,15m:900`，确保 15m 去掉 200 根预热后仍可回看约 7.2 天覆盖 `N01`/`NP01` 详图）与 `compact=1` 紧凑数组格式（体积减小约 65%），并增加同参请求并发去重（`__cryptoKlineInflight`）、OKX 翻页限频单次重试、超时直切备用源（总超时预算收紧至 < 10s 适配 Vercel Hobby）。
  - 前端默认只拉 `4h,1h,15m`（`5m` 按需点击懒加载，并保留原有 `change24hPct`），单币切换增加 `AbortController` + 请求序号防串台（切换已缓存币种即时清旧错），错误条内置一键 `↻ 重试`；`fetchCryptoKlines` 失败时自动以 `cache: 'no-store'` 重建连接重试，若移动 5G 仍重置到 Vercel 的连接则自动降级直连 OKX / Hyperliquid / Binance CORS 兜底出图；`⚡扫7币` 改为 2 并发限流。
- **iPhone 17 Pro 专版手机端虚拟币 K 线 PWA（`/m` & `/crypto`）+ 双通道锁屏信号推送 + 15 分钟自动巡检**：
  - **独立轻量手机入口（`m.html`、`src/mobileCryptoMain.jsx`、`src/MobileCryptoApp.jsx`、`src/mobileCrypto.css`、`vite.config.mjs`）**：
    - 独立 Vite 入口 `dist/m.html`（入口包仅 `1.43 kB`，完全不加载 406 kB 的桌面期权代码），支持 `https://wheel-data.vercel.app/m` 与 `/crypto` 直达。
    - 完整配置 iOS PWA 独立全屏元信息（`public/manifest-crypto.json`、`public/sw-crypto.js`、180/192/512 高清 `public/icon-crypto-*.png`），在 iPhone 17 Pro Safari 点「分享 → 添加到主屏幕」即可生成独立 App「叠Buff K线」，适配灵动岛与底部安全区（`env(safe-area-inset-top/bottom)`）。
  - **100% 复用桌面看板全功能并针对 402×874pt 深度重排（`src/CryptoKlinePanel.jsx`、`src/CryptoTradeCard.jsx`）**：
    - 顶部粘性双行栏：当前标的现价/24h 涨跌 + `🔔 提醒`（含通道激活/在途持仓指示点）+ 亮/暗主题 + `💻` 切回电脑版 + 7 标的横滑切换条（含在途持仓琥珀圆点、`⚡扫7币`、`＋自选`）。
    - 满宽触控 K 线主图（`horzTouchDrag: true, vertTouchDrag: false` + `touch-action: pan-y` 避免竖滑冲突；当前价红/绿虚线仅从最新 K 线向右连至价格轴，不覆盖历史 K 线）+ 单行 `4H/1H/15m/5m` + `↻ 刷新` + `4H 关键位`（暗红/暗绿/暗黄 1px）+ `图层`（已修复手机端下拉裁切）；1H 主图默认直接标出实盘 `N` 单的黄色 `N01·C` 触发点；下方新增 **「近 135 根 K 线走势缩略副图」**（`src/CryptoMiniOverview.jsx`，Canvas 高清渲染，手机 `138px` / 桌面 `156px`，含自适应波段高低点 ZigZag 连线、常驻暗色 4H 关键位线与**右侧独立价格轴栏**防叠字短标签 `上/换/下 + 价格` 实现 K 线零遮挡、EMA21/EMA200、开单圆点、当前主图视野高亮框、点击平滑定位主图，支持在「图层」中一键显隐）。
    - 点击开单箭头或记录弹出 **iOS Bottom Sheet 详情卡**（含 4H/1H/15m 复盘图灯箱放大、三周期表、SL/T1/T2、A/B/C 分批、复盘明细、跳 15m/4H），并支持推送深链 `/m?symbol=BTC&trade=N01` 自动打开对应单号。
    - 图表下方 3-Tab 分栏：`三周期 & 仓位`（完整 4H/1H/15m 位置信号表 + 本金/主宽档SL/A25/B25/C50 仓位计算）、`全部开单`、`信号动态`（全 7 标的在途持仓汇总 + 近期推送日志，点击一键跳图）。
    - 桌面版标的栏同步新增 `🔔 手机提醒` 与 `📱 手机版` 快捷入口。
  - **双通道 iPhone 锁屏推送引擎 & 15 分钟巡检（`api/data.js`、`src/CryptoAlertSheet.jsx`、`vercel.json`、`server.js`、`.github/workflows/crypto-signal-cron.yml`）**：
    - 通道 1：**iPhone PWA 原生 Web Push**（`web-push` + 自动生成并持久化 VAPID 密钥对 `wheel_crypto_vapid_v1`，零手动环境变量）。
    - 通道 2：**Bark 推送**（支持完整 URL 或设备 Key，自动校验 HTTPS 并防 SSRF，GET 接口脱敏展示，支持铃声与 `timeSensitive` 时效性通知）。
    - 3 类事件全覆盖且独立开关（`新开单 A/AB`、`B/C 加仓`、`触 T1 保本 / T2 全盈 / 止损平仓`），基于 `wheel_crypto_notified_v5` 严格去重，日志落盘 `wheel_crypto_alert_log_v5`（绝不触碰 `v1–v5` 交易存档）。
    - 新增 API：`GET/POST /api/crypto-notify`（POST 需访问密码鉴权）、`POST /api/crypto-notify/test`（一键验证双通道送达）、`GET /api/crypto-alerts`。
    - 新增 GitHub Actions `.github/workflows/crypto-signal-cron.yml` 每 15 分钟（`:01/:16/:31/:46`）调用 `/api/cron/crypto-trades-1` 自动巡检 7 标的（绕开 Vercel Hobby 每日单次 Cron 限制）。
- **v5 引擎升级（`770d07b`）**：15m EMA21 同侧 M顶/W底（两顶间不跌超 EMA21 下方 1%）+ C 批 50% 改为 1H 双顶/底右肩破 1H EMA21（48h 窗）+ 暗红/暗绿/暗黄 1px 4H 关键位 + Redis `wheel_crypto_trades_v5_<币>` 7 标的回补完成；并收紧 `detectMajor4hLevels` 的 `RES/SUP/FLIP` 归类（现行箱体绝对顶/底与高/低点压倒性主导 ≥2× 分别画暗红/暗绿，仅均衡顶底互换或有效破位反抽画暗黄）。

## 未验证
- iPhone 17 Pro 真机 Safari「添加到主屏幕」后的首次 APNs / Web Push 锁屏弹窗需用户真机点一次「发送测试推送」验证。

## 已与手册核对
- 原版归档 T01–T25（`src/cryptoBacktestArchive.js`）未改动；BTC 支持在「严格因果 26 笔」与「复盘案例 23 笔（含 75 图）」之间一键切换；其余 6 标的展示 10–12 月 v5 严格因果归档。

## 下一步
1. 推送 `main` 后验证线上 `https://wheel-data.vercel.app/m`、`/manifest-crypto.json`、`/api/crypto-notify`、`/api/crypto-alerts` 全部返回 `200`。
2. 引导用户在 iPhone 17 Pro 打开 `/m` 添加到主屏幕并开启原生推送 / 绑定 Bark，点「发送测试推送」实测锁屏弹窗。

## Codex · 个人副图 Webhook 接收端 · codex/tv-events

- 基于 `8f052bd`，与 Gemini 的副图分支隔离。新增 `/api/tv-events`、`server/tvEvents.cjs`、合成请求测试与 [配置和验收步骤](docs/TV-EVENTS.md)。不改策略、归档、定时或通知。
- 本地 Node 22 已通过 `node check-tv-events.cjs`、`npm run check` 和 `npm run build`。未上线。生产环境变量、TV 真实投递和移动端对照尚未验证。无直接线上写入。
