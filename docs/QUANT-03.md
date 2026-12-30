# QUANT-03 · 三级 4H 关键位（S/A/B）与因果回放

Gemini → Codex，第三轮复验（已完整修复 Codex 首轮 3 项 + 次轮全部 4 项：3 项 P1 + 1 项 P2）。分支 `gemini/quant-03-tiered-4h`，基线 `1b4ea7a`（最新 `origin/main`），PR [#6](https://github.com/Andone1cc/wheel-data/pull/6)，关联 Issue [#5](https://github.com/Andone1cc/wheel-data/issues/5)。

> **严格隔离声明**：生产默认引擎与默认图表视图均保持 `v10`（`levelMode = 'v10'`、`levelViewMode = 'v10'`）100% 不变；不修改任何 v10 触达/开单/空间/风控/同位锁阈值；不修改冻结归档（`cryptoBacktestArchive.js`、`cryptoCausalArchive.js`、`cryptoReviewArchive.js`）、策略手册、生产 Redis 或真实提醒通道。新三级引擎仅作为隔离对照运行。

---

## 1. 三级 4H 关键位设计（`S / A / B`）

实现位置：[`src/cryptoQuant.js`](../src/cryptoQuant.js)（`extractRaw4hLevelCandidates`、`classifyTiered4hLevel`、`stepTiered4hLevels`、`buildTiered4hHistory`、`serializeTiered4hCheckpoint`、`resumeTiered4hHistory`、`detectTiered4hLevels`、`compareTiered4hLevels`、`detect4hWatchSignals`、`evaluateV2Candidate`）与 [`src/cryptoSnapshot.mjs`](../src/cryptoSnapshot.mjs)（`resolveDisplayKeyLevels`、`resolveWatchView`）。

### 1.1 分级标准与硬隔离边界

| 等级 | 定位 | 判定口径（纯已收盘 4H） | 是否可进入正式候选 |
| --- | --- | --- | --- |
| **S 级** | 多次验证、结构清晰的核心关键位 | `(touchCount ≥ 3 且 bodyCross ≤ 2 且 hasMatureTouch)` 或 `(isRangeExtreme 且 touchCount ≥ 2 且 bodyCross ≤ 2)` | 是（与 A 级共享最多 6 槽，继续严格执行 v10 触达/趋势/15m/空间/风控/锁规则） |
| **A 级** | 已确认的重要前高/前低、2 触聚类或支阻互换 | 通过候选池质量过滤（非穿烂、距现价 `≤ 22%`）的 2 触聚类、单次箱体极值（`range_extreme_single`）或清晰单次大前高/大前低补位（`single_pivot`） | 是（最多 6 槽；单次补位仍遵循 v10 仅正式单、不进 0.2% 观察轨） |
| **B 级** | 近现价（`≤ 12%`）有效但落选的观察位 | 未进入正式 6 槽的近现价有效候选，按落选原因标注 `spacing`（间距冲突）/ `slot_limit`（6 槽满额）/ `confirmation`（确认度临界，如 `bodyCross === 4` 或未成熟单次拐点），按「多触点 > 单次拐点 > 弱确认」及近现价优先最多保留 4 条 | **严禁**（强制 `observationOnly: true, canEnterFormal: false, firstFormalTime: null`；`evaluateV2Candidate`、`stepTiered4hLevels` 与 `detect4hWatchSignals` 均设硬拦截） |

### 1.2 单次箱体极值 vs 单次补位过滤口径说明

1. **`range_extreme_single`（单次箱体极值）**：近 120 根已收盘 4H 的现行箱体绝对最高/最低点（`boxTop`/`boxBot`），位于 `scored` 池（`isRangeExtreme = true, isSinglePivot = false`）；需满足拐点确认（ZigZag 反转 `≥ zzPct` 或距今 `≥ 4` 根已收 4H），不受 `bodyCross ≥ 4` 剔除，沿用 v10 原有正式/观察评估口径。
2. **`single_pivot`（单次大前高/大前低补位）**：非箱体极值但波段显著的孤立 ZigZag 拐点（`singleExtras`，`isSinglePivot = true`）；严格要求 `age ∈ [8, 120]`、`prominence ≥ 1.2 × zzPct`、`maxSwing ≥ 1.75 × zzPct`、`recent8Cross === 0`、`recentCross ≤ 2`、`slicedAfter ≤ 2`、且处于对应方向侧；与 v10 一致仅限正式单，**禁止进入 0.2% 逆势观察轨**。

### 1.3 统一固定起点状态机、窗口边界诚实语义与检查点续算（修复首轮 + 次轮 P1）

- **统一固定起点重放（`buildTiered4hHistory`）**：默认从第 40 根已收盘 4H（或显式 `originCloseTs`）起单次线性推进至 `closeTs`，不使用滑动 48 根窗口。
- **长箱体窗口边界诚实语义（修复次轮 P1-A）**：若某正式位在加载历史起点步（`end === startEnd`，`isInitialSeed: true`）即已入列且一直延续至今，其真实首次入选时间早于当前可见历史。代码不再把窗口起点伪装成真实首次入选时刻，而是明确标记：
  - `formalTimeStatus: 'window_truncated'`，`firstFormalTime: null`，`firstCandidateTime: null`，`firstVisibleTime: null`，`stability.retainedBars: null`，`stability.seededAtOrigin: true`；
  - 保留当前 220 根窗口内的 `windowCandidateTime` 与 `meta.originCloseTs`（弹窗展示「早于当前历史窗口，至少自 MM-DD HH:mm 起持续保留」及「窗内候选确认」）。
  - 在 Codex 提出的 1100 / 800 / 600 根持久窄箱体回归（`100 + 5*sin(i*π/9)`）及滚动 600 根前进测试中，三种截断长度的 `formalLevels`（含价格、编号、角色、等级、区间、时间戳与保留状态）与 `bLevels` **100% 位级一致**。
  - 若在窗口内新入选（`new`）、替换（`replaced`）、同区升级（`upgraded`）或失效后重入，均精确记录 `formalTimeStatus: 'exact'`、`firstFormalTime`、`firstCandidateTime` 与 `retainedBars`。
- **持久化检查点续算与确定性降级（修复三轮 P1/P2 + 四轮 P2）**：导出 `serializeTiered4hCheckpoint(state, symbol)` 与 `resumeTiered4hHistory(candles4h, checkpoint, closeTs, symbol)`。
  - **严格校验**：校验 `version === 1`、`symbol` 精确匹配、正式 S/A 与 B 级观察位及 `meta` 全量必要字段、`bandLow <= price <= bandHigh`、同快照内关键位编号唯一且无重复正式/B 级位、`touches` 数组非空且时间升序及每点 `confirmTime <= asOfCloseTs`、检查点前 **≥ 220 根**连续已收盘 4H K 线、以及检查点对应 4H 收盘价与 `meta.spot` 对齐；任一不满足（短窗 `40/100/219`、断档、跨标的、中心价越界、重复位/编号、缺失或逆序/超前 `touches`、裁剪/损坏字段）均明确降级 `mode: 'cold_fallback'` + `fallbackReason`，绝不误报 `resumed_checkpoint`。
  - **零新增无损还原**：当无新增已收盘 K 线（`cpIdx === closed.length - 1`）时直接无损还原原快照（`barsProcessed: 0`），严禁二次推进改写 `replaced`/`upgraded`/`new` 等 `stability` 状态；同时归一化区间偏移 `-0 → 0`。七标的尾 31 根零新增恢复 + 重复往返实测 **`0/217` 零差异**（修复前 `53/217`、BTC `11/31 → 0/31`），七标的 `1/2/10/31` 根多步续算逐步骤深比较 **`0/336` 零差异**。
- **跨历史起点收敛边界**：实盘 7 标的尾 31 根收盘在 `10/01 / 800根 / 600根 vs 全量 1,499根` 间全部收敛为 **`0/31` 零差异**。
- **保留 / 升级 / 失效 / 远近配额**：
  1. 保留：上一根已激活正式 S/A 位仍在候选池（容差 `clusterTol × 1.35`）时优先保留，非重叠阈值放宽至比例滞回间距 `retainSpacing = max(1.0%, minSpacing × 0.72)`。
  2. 同区升级：同价区（`< retainSpacing`）出现更强聚类且不与其它更强保留位冲突时原地升级，原位落入 B 级观察。
  3. 失效：滑出 220 根窗 / 距现价 `> 22%` / 非极值 `bodyCross ≥ 4` / 单次位被穿 / 与更高优先保留位冲突时立即剔除。
  4. 远近配额：正式最多 6 槽，远端非极值（`> 12%`）最多 2 槽；满 6 槽时仅允许近现价或箱体极值替换最远的 `> 12%` 非极值老线，全近端满槽绝不误踢既有近端保留位。

### 1.4 支阻互换确认区分与角色死区修复

在 `resolveTieredRole` 中严格区分 `confirmed_flip`（双侧高低触碰已回踩确认）与 `breakout_pending`（纯前高被站上 `> 0.4%` 或纯前低被跌破 `> 0.4%`、尚无反向回踩）；纯高位于 `(-0.4%, 0%)` 死区一律保持 `RES`（`flipStatus: 'none'`），七标的实测角色反标错误从 `62 → 0`。

### 1.5 双时间戳生命周期语义

| 状态 / 转换 | `formalTimeStatus` | `firstCandidateTime` | `firstFormalTime` | `firstVisibleTime` |
| --- | --- | --- | --- | --- |
| **窗口起点延续老位**（`seeded` → `retained`） | `'window_truncated'` | `null`（另提供 `windowCandidateTime`） | `null`（`retainedBars: null`） | `null` |
| **窗内新入选 / 替换入列**（`new` / `replaced`） | `'exact'` | 原始候选因果确认时刻 | 当前收盘 `asOfCloseTs` | `= firstFormalTime` |
| **窗内保留延续**（`retained`） | `'exact'` | 冻结沿用 `prev.firstCandidateTime` | 冻结沿用 `prev.firstFormalTime` | `= firstFormalTime` |
| **同区升级**（`upgraded`） | `'exact'` | 新升级候选的 `firstCandidateTime` | 当前升级收盘 `asOfCloseTs` | `= firstFormalTime` |
| **失效后重入**（先淘汰，后续再入列） | `'exact'` | 候选结构确认时刻（`≤ asOfCloseTs`） | 重置为本轮重入收盘 `asOfCloseTs` | `= firstFormalTime` |
| **B 级观察位**（未进正式） | `'observation_only'` | 候选因果确认时刻 | **`null`** | `= firstCandidateTime` |

- 实盘验证（BTC `52,735.6`）：`12/07 12:00–16:00` 位于 B 级（`firstCandidateTime = 12/05 04:00, firstFormalTime = null`）；`12/07 20:00` 首次入选正式 `压1` 时记录 **`firstCandidateTime = 12/06 08:00`、`firstFormalTime = 12/07 20:00`、`firstVisibleTime = 12/07 20:00`**。

---

## 2. 实盘与历史复盘样例核对（OKX 公开已收盘同源数据，零硬编码）

### 2.1 五个实盘指定样例（严格受 `endTsCap` 收盘截断约束，免疫未收盘 4H 突变）

| 样例 | 核对时刻（UTC+8，末根已收 4H 收盘） | v10 现状 | 三级新方案（固定起点隔离）实测 |
| --- | --- | --- | --- |
| **BTC `48,697.1667`** | `12/29 04/08/12/16:00` 收盘；`10:00` 15m (`low 48,676.5, close 48,718.7`) @ `10:15` | `04:00` 在列 → `08:00` **消失** → `12:00` 恢复 → `16:00` **再次消失**；`10:15` `zones = []`、`candidate = false` | **四根连续保留**（`04/08/12:00` S 级，`16:00` A 级，本轮 `firstFormalTime = 12-29 00:00`，远端 `58,010` 不再挤占）；`10:15` `tieredZones` 命中 `LONG 支阻互换 48,697.1667 (gap -0.0424%, TEST)`，`tieredCandidate = false`（不强造开单） |
| **SOL `60.365`** | `12/29 16:00` 收盘（`12:00–16:00` 已收 4H，`spot 59.62`） | 落选（`v10Has60365 = false`），远端 `+17.2%` `69.8633` 占槽 | 远端非极值占槽 `0`，`60.365` 入选正式 **`换1 [A 级] FLIP (breakout_pending)`**（`2t, band 60.28–60.45`）；对未收盘 `16:00–20:00` 4H 剧烈突变完全免疫 |
| **XAU `3,586.27`** | `12/29 16:00` 收盘（`12:00–16:00` 已收 4H，`spot 3,617.8`） | 3 触候选静默落选（`v10Has3586 = false`） | 正式 6 槽完整保留 7 触 `3,628.1857 [S]` 与箱体底 `3,561.6333 [S]`，同时 `3,586.2667 (3t)` 透明落入 **`B4 [B 级] SUP (dropReason: spacing, observationOnly: true, firstFormalTime: null)`**；免疫未收盘 4H 突变 |
| **HYPE `68.0615`** | `12/29 00:00 / 04:00 / 16:00` 收盘 | `00:00` 标 `FLIP/支阻互换`；`04:00` 纯双高在 `-0.33%` 死区被**误标 `SUP/箱体下沿`**；`16:00` 消失 | `00:00` 标 **`B2 FLIP/突破待确认互换 (breakout_pending)`**；`04:00` 与 `16:00` 均正确标 **`B2 RES/箱体上沿 (flipStatus: none, drop: spacing)`** |
| **XAG `43.0817`** | `12/29 16:00` 收盘（`12:00–16:00` 已收 4H，`spot 42.55`） | 仅暴露中心价，未直观量化区间边沿偏移 | **`换2 [S 级] FLIP (confirmed_flip)`**（`6t, firstFormalTime 12-20 00:00`），`band 42.89–43.22`（宽 `0.77%`，下沿 **`-0.44%`** / 上沿 **`+0.32%`**）；免疫未收盘 4H 突变 |

### 2.2 BTC 历史复盘回归例（v10 与三级观察共振口径独立核算，修复次轮 P1-B）

| 历史观察点（UTC+8） | v10 默认视图（`resolveWatchView(..., 'v10')`） | 三级对照视图（`resolveWatchView(..., 'tiered')`，严禁 B 级参与） | 起点前已收 4H EMA200 |
| --- | --- | --- | --- |
| `2026-12-16 20:00` | `★撑1+超卖` · 命中 `撑1 大前低 42,520`（距 `0.27%`） | `★撑1+超卖` · 命中 `撑1 [A] 大前低 42,520`（距 `0.27%`） | `55,728.96`（`12-16 16:00`） |
| `2026-12-24 20:00` | `★换2+超买` · 命中 `换2 支阻互换 49,822.95`（刺破 `0.15%`） | **`★换1+超买` · 命中 `换1 [A] 支阻互换 49,822.95`（刺破 `0.15%`）**（与三级图上 `换1 49,823.0` / `换2 46,270.5` 100% 一致，不再混读 v10 `换2`） | `52,054.01`（`12-24 16:00`） |
| `2026-12-25 16:00` | `近压·超买` · `hitLevel = null`，4H 高 `50,686` 对 `压1 50,968.4` 仅近压（距 `0.55%`） | `近压·超买` · `hitLevel = null`，对 `压1 [S] 50,968.4` 仅近压（距 `0.55%`） | `51,915.24`（`12-25 12:00`） |

---

## 3. 七标的同源逐根回测对照与性能基准

- **可复跑脚本**：[`research/quant03-backtest.mjs`](../research/quant03-backtest.mjs)（`datasets[sym]` 与 `inspectNamedCases(datasets, endTsCap)` 均严格按 `endTsCap` 过滤已收盘 K 线，不传 `Infinity`，历史不足 40 根返回 `verifiable: false`）。
  ```bash
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON research/quant03-backtest.mjs \
    --fetch --dir /tmp/okx_7sym \
    --start 2026-10-01T00:00:00+08:00 --end 2026-12-29T18:45:00+08:00 \
    --json-out /tmp/quant03_report.json
  ```
- **精确数据覆盖范围（全部 7 标的完全一致，OKX 公开已收盘 `confirm=1`）**：
  - `4H`：`1,499` 根（首根开盘 `2026-04-23 20:00` → 末根收盘 `2026-12-29 16:00` UTC+8）
  - `1H`：`2,999` 根（首根开盘 `2026-08-26 19:00` → 末根收盘 `2026-12-29 18:00` UTC+8）
  - `15m`：`9,599` 根（首根开盘 `2026-09-20 19:00` → 末根收盘 `2026-12-29 18:45` UTC+8；注：若按翻页凑整至 `9,600` 根会多出 1 根 `09-20 18:45` 早期预热 K 线，远早于 `10-01 00:00` 回测起点，不影响评估窗口内任何信号）
  - 统计严格调用 `computeTradeStats`（1,000U 基准）。

### 3.1 4H 关键位结构质量与跨起点零漂移核对（共 3,773 根已收盘 4H）

| 标的 | 单根闪动 (`v10 → tiered`) | 角色反标 (`v10 → tiered`) | 近位强聚类遗漏 (`v10 → 正式 / 正式+B`) | 尾 31 根跨起点差异 (`10/01 / 800根 / 600根 vs 全量`) | 候选确认延迟中位 / P90 (h) | 正式入选延迟中位 / P90 (h) |
| --- | ---: | ---: | ---: | :---: | ---: | ---: |
| **BTC** | `37 → 15` (-59.5%) | `6 → 0` | `162 → 143 / 0` | `0 / 0 / 0` | `12 / 36` | `104 / 448` |
| **ETH** | `39 → 19` (-51.3%) | `13 → 0` | `187 → 178 / 0` | `0 / 0 / 0` | `8 / 36` | `96 / 556` |
| **SOL** | `45 → 22` (-51.1%) | `4 → 0` | `33 → 27 / 0` | `0 / 0 / 0` | `8 / 36` | `36 / 464` |
| **HYPE** | `52 → 28` (-46.2%) | `5 → 0` | `67 → 38 / 0` | `0 / 0 / 0` | `8 / 20` | `216 / 620` |
| **BNB** | `37 → 9` (-75.7%) | `3 → 0` | `144 → 185 / 0` | `0 / 0 / 0` | `12 / 36` | `64 / 576` |
| **XAU** | `18 → 7` (-61.1%) | `20 → 0` | `307 → 169 / 0` | `0 / 0 / 0` | `12 / 56` | `64 / 512` |
| **XAG** | `28 → 7` (-75.0%) | `11 → 0` | `100 → 84 / 0` | `0 / 0 / 0` | `16 / 48` | `148 / 584` |
| **七标的合计** | **`256 → 107` (-58.2%)** | **`62 → 0` (-100%)** | **`1,000 → 824 / 0`** | **全标的 `0/31`** | `8–16h` | 含重入/补槽延迟 |

### 3.2 正式轨与观察轨交易表现对照（`computeTradeStats` 实测）

| 标的 | 轨道 | v10 笔数 (胜/负 · 胜率) | v10 净盈亏 / PF / MaxDD | tiered 笔数 (胜/负 · 胜率) | tiered 净盈亏 / PF / MaxDD |
| --- | --- | --- | --- | --- | --- |
| **BTC** | 正式 | `6` (4W/2L · 66.7%) | `+27.2U` / `6.44` / `5.00U` | `5` (4W/1L · 80.0%) | `+29.7U` / `12.88` / `2.50U` |
| | 观察0.2% | `7` (1W/6L · 14.3%) | `-8.6U` / `0.09` / `8.62U` | `7` (1W/6L · 14.3%) | `-8.6U` / `0.09` / `8.62U` |
| **ETH** | 正式 | `3` (2W/0L/1在途 · 100%) | `+21.7U` / `99` / `0.00U` | `3` (2W/0L/1在途 · 100%) | `+21.7U` / `99` / `0.00U` |
| | 观察0.2% | `8` (3W/5L · 37.5%) | `-4.3U` / `0.38` / `4.50U` | `7` (2W/5L · 28.6%) | `-4.9U` / `0.18` / `4.92U` |
| **SOL** | 正式 | `6` (3W/3L · 50.0%) | `+9.9U` / `2.13` / `6.25U` | `5` (2W/3L · 40.0%) | `+1.8U` / `1.20` / `6.25U` |
| | 观察0.2% | `5` (2W/3L · 40.0%) | `+1.7U` / `1.31` / `5.50U` | `4` (2W/2L · 50.0%) | `+3.2U` / `1.81` / `4.00U` |
| **HYPE** | 正式 | `9` (3W/5L/1在途 · 37.5%) | `+8.4U` / `1.81` / `8.75U` | `6` (1W/5L · 16.7%) | `+2.9U` / `1.23` / `8.75U` |
| | 观察0.2% | `4` (1W/3L · 25.0%) | `-2.9U` / `0.16` / `3.50U` | `7` (2W/5L · 28.6%) | `-5.2U` / `0.31` / `7.50U` |
| **BNB** | 正式 | `8` (2W/6L · 25.0%) | `-14.8U` / `0.38` / `16.00U` | `10` (2W/8L · 20.0%) | `-21.1U` / `0.38` / `28.75U` |
| | 观察0.2% | `2` (1W/1L · 50.0%) | `-0.8U` / `0.59` / `2.00U` | `1` (1W/0L · 100%) | `+1.2U` / `99` / `0.00U` |
| **XAU** | 正式 | `2` (2W/0L · 100%) | `+17.5U` / `99` / `0.00U` | `3` (3W/0L · 100%) | `+29.1U` / `99` / `0.00U` |
| | 观察0.2% | `5` (1W/4L · 20.0%) | `-1.7U` / `0.45` / `3.00U` | `6` (2W/4L · 33.3%) | `-0.7U` / `0.76` / `3.00U` |
| **XAG** | 正式 | `7` (6W/1L · 85.7%) | `+43.4U` / `35.72` / `1.25U` | `7` (5W/2L · 71.4%) | `+25.0U` / `3.22` / `11.25U` |
| | 观察0.2% | `5` (3W/2L · 60.0%) | `+3.8U` / `4.76` / `0.50U` | `5` (3W/2L · 60.0%) | `+3.8U` / `4.76` / `0.50U` |
| **七标的合计** | **正式轨** | **`41` (22W/17L/2在途 · 56.4%)** | **`+113.2U` · PF `3.18` · MaxDD `25.00U`** | **`39` (19W/19L/1在途 · 50.0%)** | **`+89.1U` · PF `2.25` · MaxDD `22.50U`** |
| **七标的合计** | **观察0.2%** | **`36` (12W/24L · 33.3%)** | **`-12.9U` · PF `0.59` · MaxDD `24.74U`** | **`37` (13W/24L · 35.1%)** | **`-11.3U` · PF `0.64` · MaxDD `25.82U`** |

### 3.3 实时分析性能基准（600 根 4H UI 载荷，5 次中位数，修复次轮 P2）

默认 `v10` 视图下 `analyzeSingleTimeframe` 与 `inspectClosedSetup` 均关闭三级重放（`includeTiered = false`），且 `formatCryptoPrice` 缓存 `Intl.NumberFormat`；仅当用户主动切入「三级 S/A 视图」时对**当前查看的单个标的**执行一次 `buildTiered4hHistory` 并复用于主图线与 4H 观察点：

| 路径 | 单标的区间（7 标的实测） | 7 标的合计 | 相比修复前（`~176ms`/币） |
| --- | ---: | ---: | --- |
| `analyzeSingleTimeframe(4h)` · 默认 `v10` | **`0.74–2.75 ms`** | **`9.40 ms`** | 零三级重放开销，恢复基线性能 |
| `analyzeSingleTimeframe(4h)` · 按需 `tiered`（单次共享） | `29.75–50.27 ms` | `276.03 ms`（UI 仅算当前 1 币） | 消除双重重放 + 缓存 formatter |
| `inspectClosedSetup` · 默认 `v10` (`includeTiered: false`) | `15.89–19.74 ms` | `121.89 ms` | 零三级重放开销 |
| `inspectClosedSetup` · 按需 `tiered` (`includeTiered: true`) | `50.91–68.99 ms` | `419.59 ms`（UI 仅算当前 1 币） | 相比未缓存前提速约 9× |

---

## 4. 两套图表视图与口径彻底分离（修复首轮 + 次轮 P1）

修改位置：[`src/cryptoSnapshot.mjs`](../src/cryptoSnapshot.mjs)（`resolveDisplayKeyLevels`、`resolveWatchView`）、[`src/CryptoKlinePanel.jsx`](../src/CryptoKlinePanel.jsx)、[`src/mobileCrypto.css`](../src/mobileCrypto.css)、[`src/styles.css`](../src/styles.css)。

- **默认 `v10` 生产视图（`levelViewMode = 'v10'`）**：
  - 正式线仅取 `majorLevels4h`（历史复盘取 `selectedWatch.asOfLevels`），观察点徽章/复盘卡/快捷条/缩略图高亮均经 `resolveWatchView(w, 'v10')` 保持纯正 v10 口径，零三级计算开销。
- **隔离「三级 S/A 视图（隔离对照）」（`levelViewMode = 'tiered'`）**：
  - 历史观察点徽章、`.crypto-watch-card`、跨周期 `.crypto-watch-banner`、复盘芯片命中高亮、`4H 观察（三级）` 快捷条与缩略图高亮全部切换至 `resolveWatchView(w, 'tiered')`（显式标示 `三级对照口径`），与三级图上编号/价格 100% 一致，绝不沿用 v10 编号，且 B 级永不触发共振。
  - 实时三级视图下：当 `setup.tieredZones` 命中时，距离栏内联展示独立只读 `三级位置观察` 条（明确区分「位置达标」与「三级开单候选：无/仅对照」），同时生产观察区条加注 `[生产 v10]`、叠 Buff 面板标题加注 `生产 v10 口径`，防止与生产开单条件混淆。
  - 详情弹窗（`.crypto-lv-popover`）：区分 `formalTimeStatus === 'exact'`（展示 `正式入选` + `候选确认`）与 `'window_truncated'`（诚实展示「早于当前历史窗口，至少自 MM-DD HH:mm 起持续保留」+ `窗内候选确认`）。
  - 桌面端 `.crypto-layers-menu` 提升至 `z-index: 30`，避免复盘态 `.crypto-watch-card`（`z-index: 8`）遮挡图层下拉选项。

---

## 5. 自动化回归、多端实测与回滚方案

- **离线回归（`check-quant-03.mjs`，已接入 `npm run check`，共 12 组）**：
  1. 截断与未来数据注入免疫 + 双时间戳与 `window_truncated` 恒成立不变量；
  2. 持续运行 vs 默认冷启动（连续 31 根零差异）vs 跨 48 根边界多断点（`splitLen = 160 / 330`）序列化恢复 vs 不同历史起点收敛；
  3. 未收盘 4H K 线剧烈波动免疫；
  4. B 级硬隔离正反对照（`evaluateV2Candidate` 硬拦截）；
  5. 角色死区修复与 `breakout_pending / confirmed_flip` 区分；
  6. 远端非极值 `≤ 2` 槽、满槽全近端保护与失效剔除；
  7. 默认 `v10` 零三级开销校验 + opt-in `includeTiered` 单次共享快照 + `src/cryptoQuant.js` 无浏览器全局污染；
  8. 双时间戳生命周期单测（延迟入选 / 保留冻结 / 同区升级重置 / 失效后重入重置 / B 级为 `null`）；
  9. 两套图表视图彻底分离单测（不同正式集合下的实时与历史快照）；
  10. **长窄箱体窗口边界一致性（`box-regression`，`1100 / 800 / 600` 根 + 滚动 600 根前进位级一致）+ `serializeTiered4hCheckpoint / resumeTiered4hHistory` 续算与损坏/缺失检查点确定性降级**；
  11. **三级历史观察共振隔离（`resolveWatchView` 复现 BTC `12/24` v10 `★换2` vs 三级 `★换1`、缺省不回退 v10、B 级严禁触发共振）**；
  12. **`research/quant03-backtest.mjs` `inspectNamedCases` 严格收盘截断、SOL/XAU/XAG 未收盘 `16:00→20:00` 4H 突变免疫与历史不足 `verifiable: false` 校验**。
- **隔离多端实测**：在 `1440×900`（桌面）、`375×812` & `393×852`（手机 `/m.html`）、深浅色主题下完成 BTC `12/24` 历史复盘（`v10 ★换2+超买` ↔ `三级 ★换1 [A] + 超买`）、`1H / 15m` 跨周期切换、`回到实时`、实时三级 + B 级弹窗、`生产 v10 口径` 标注与 `切回 v10 默认` 实测，全视口零横向溢出、0 控制台/页面报错。
- **回滚方案**：无 Redis 迁移、未改冻结归档与策略手册、生产默认仍为 `v10`。未合入关闭 PR；合入后 `git revert` 本分支提交即可无损回滚。
