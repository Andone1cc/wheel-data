/* ═══════════════════════════════════════════════════════
 * BTC 2026年10月–12月 严格因果复盘验证归档（T01–T25）
 * 按 v2.0 分情况控仓校准：顺势 1.0% / 震荡与逆势 0.5%
 * 后续新 K 线由 cryptoQuant.js 实时扫描引擎自动续标并持久化
 * ═══════════════════════════════════════════════════════ */

export const BTC_ARCHIVE_CUTOFF_TS = 1797782400;

export const BTC_VERIFIED_ARCHIVE_TRADES = [
  {
    "id": "T01",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1790949600,
    "bar4hTime": 1790942400,
    "dt": "2026-10-02 22:00",
    "side": "SHORT",
    "regime": "高位震荡",
    "combo": "4H左侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "震荡 0.5%",
    "keyLevelLabel": "9/22 4H前高压力 $87,399",
    "keyLevelPrice": 87399.0,
    "signals": [
      "4H 高位震荡",
      "4H RSI 71.1",
      "4H 上影 56%",
      "1H 右侧确认",
      "15m 次高 LH",
      "15m 破EMA21"
    ],
    "buffScore": 7,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "9/22 4H前高压力 $87,399"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 71.1 / OSC +30.8"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 56%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "结构确认 1H EMA21(85684)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.63R / T2=2.87R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m 次高 LH ($87,238 → $87,150) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(86459)"
      }
    ],
    "entry": 86350.9,
    "sl": 87460.0,
    "t1": 84544.0,
    "t1Label": "4H EMA21 ($84,544)",
    "t2": 83169.0,
    "t2Label": "10/01 4H前低 ($83,169)",
    "riskPct": 1.28,
    "rr1": 1.63,
    "rr2": 2.87,
    "t1Time": 1790956800,
    "exitTime": 1791144000,
    "exitDt": "2026-10-05 06:15",
    "exitPrice": 86350.9,
    "status": "WIN_T1_BE",
    "statusLabel": "T1止盈50% + 推保本出",
    "statusShort": "T1保本",
    "realizedR": 0.81,
    "note": "10月初首笔 7/7 满 Buff 空单：4H 精准触及 9/22 前高 $87,399 且 RSI 达 71.1 超买，12:00 现 56% 长上影；15m 次高破 EMA21 触发后 2 小时击穿 T1 ($84,544)，最低下探 $83,884 后回抽至成本保本离场。"
  },
  {
    "id": "T02",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1791210600,
    "bar4hTime": 1791201600,
    "dt": "2026-10-05 22:30",
    "side": "SHORT",
    "regime": "高位震荡",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "震荡 0.5%",
    "keyLevelLabel": "4H双顶压力区 $86,994–$87,238",
    "keyLevelPrice": 87000.0,
    "signals": [
      "4H 高位震荡",
      "4H RSI 69.0",
      "4H 上影 49%",
      "1H 右侧确认",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 7,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H双顶压力区 $86,994–$87,238"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 69.0 / OSC +30.5"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 49%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(85984)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.32R / T2=3.35R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($86,994 → $86,272 · 顶背离) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(86125)"
      }
    ],
    "entry": 85767.1,
    "sl": 87190.0,
    "t1": 83884.0,
    "t1Label": "10/03 4H前低 ($83,884)",
    "t2": 81000.0,
    "t2Label": "4H EMA200防线 ($81,000)",
    "riskPct": 1.66,
    "rr1": 1.32,
    "rr2": 3.35,
    "t1Time": 1791331200,
    "exitTime": 1791460800,
    "exitDt": "2026-10-08 23:30",
    "exitPrice": 81000.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 2.34,
    "note": "7/7 满 Buff 经典高位空单！10/06 $85.9k 二次反抽因距 T1 盈亏比 < 1 严格按 Notion 红线拒绝加仓；原单顺畅砸穿 T1 与 T2 4H EMA200 至 $80,400。"
  },
  {
    "id": "T03",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1791484200,
    "bar4hTime": 1791475200,
    "dt": "2026-10-09 02:30",
    "side": "LONG",
    "regime": "高位震荡",
    "combo": "4H左侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "震荡 0.5%",
    "keyLevelLabel": "4H EMA200 ($81,504)",
    "keyLevelPrice": 81504.0,
    "signals": [
      "4H 高位震荡",
      "4H RSI 21.7",
      "4H 下影 61%",
      "15m 次低 HL",
      "15m 上EMA21"
    ],
    "buffScore": 6,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H EMA200 ($81,504)"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 21.7 / OSC -40.4"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "下影 61%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": false,
        "detail": "结构确认 1H EMA21(82446)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.33R / T2=2.16R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m 次低 HL ($80,400 → $80,536) + 影线站上 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "站上 15m EMA21(81466)"
      }
    ],
    "entry": 81520.3,
    "sl": 80190.0,
    "t1": 83288.0,
    "t1Label": "10/08 1H前高 ($83,288)",
    "t2": 84390.0,
    "t2Label": "10/07 4H前高 ($84,390)",
    "riskPct": 1.63,
    "rr1": 1.33,
    "rr2": 2.16,
    "t1Time": 1791532800,
    "exitTime": 1791849600,
    "exitDt": "2026-10-13 08:00",
    "exitPrice": 81520.3,
    "status": "WIN_T1_BE",
    "statusLabel": "T1止盈50% + 推保本出",
    "statusShort": "T1保本",
    "realizedR": 0.66,
    "note": "对应 Notion 确认案例「10-09 BTC 多 81.2k」：4H 急跌扫 $80,400 后拉回 EMA200 之上，RSI=21.7/OSC=-40.4 极端超卖，15m 走出次低+潜在底部站上 EMA21，精准吃满 T1 ($83,288) 后 10/12 最高摸 $84,362（距 T2 仅差 $28）随后回落保本离场。"
  },
  {
    "id": "T04",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1791981000,
    "bar4hTime": 1791979200,
    "dt": "2026-10-14 20:30",
    "side": "SHORT",
    "regime": "高位震荡",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "震荡 0.5%",
    "keyLevelLabel": "4H区间前高 $84,147–$84,362",
    "keyLevelPrice": 84166.0,
    "signals": [
      "4H 高位震荡",
      "4H 上影 60%",
      "1H 右侧确认",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 6,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H区间前高 $84,147–$84,362"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": false,
        "detail": "RSI 53.9 / OSC +15.1"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 60%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(83430)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.20R / T2=1.62R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($84,147 → $83,942 · 顶背离) 大阴破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(83461)"
      }
    ],
    "entry": 82842.9,
    "sl": 84350.0,
    "t1": 81033.0,
    "t1Label": "10/13 4H前低 ($81,033)",
    "t2": 80400.0,
    "t2Label": "10/09 4H强支撑 ($80,400)",
    "riskPct": 1.82,
    "rr1": 1.2,
    "rr2": 1.62,
    "t1Time": 1792022400,
    "exitTime": 1792022400,
    "exitDt": "2026-10-15 10:15",
    "exitPrice": 80400.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 1.41,
    "note": "10/12–10/14 三次上攻 $84.1k–$84.4k 均留长上影受阻（16:00 4H 上影 50%），20:30 15m 大阴吞没同时跌破 15m/1H EMA21，10/15 晚直破 $80.4k 吃满双目标（低点 $79,775）。"
  },
  {
    "id": "T05",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1792147500,
    "bar4hTime": 1792137600,
    "dt": "2026-10-16 18:45",
    "side": "LONG",
    "regime": "高位震荡",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "震荡 0.5%",
    "keyLevelLabel": "4H EMA200 ($81,964)",
    "keyLevelPrice": 81964.0,
    "signals": [
      "4H 高位震荡",
      "4H RSI 36.4",
      "4H 下影 63%",
      "1H 右侧确认",
      "15m W底",
      "15m 上EMA21"
    ],
    "buffScore": 7,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H EMA200 ($81,964)"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 36.4 / OSC -22.6"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "下影 63%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "站上 1H EMA21(82090)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.89R / T2=2.63R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m W底 ($81,691 → $81,842 · 抬高底) 站上 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "站上 15m EMA21(82159)"
      }
    ],
    "entry": 82214.8,
    "sl": 81480.0,
    "t1": 83600.0,
    "t1Label": "10/14 1H前高 ($83,600)",
    "t2": 84150.0,
    "t2Label": "10/14 4H箱体上沿 ($84,150)",
    "riskPct": 0.89,
    "rr1": 1.89,
    "rr2": 2.63,
    "t1Time": null,
    "exitTime": 1792152000,
    "exitDt": "2026-10-16 23:15",
    "exitPrice": 81480.0,
    "status": "LOSS_SL",
    "statusLabel": "触发止损 (SL)",
    "statusShort": "止损",
    "realizedR": -1.0,
    "note": "【真实止损复盘】7/7 满 Buff 共振，开单后 30 分钟冲至 $82,928 (+1.0R)，但 20:00 突发放量长阴击穿 $81,480 止损 (-1.0R = -10U)。复盘教训：处于震荡箱体中轴而非下沿极值区时，假突破扫损概率升高，窄止损严格执行锁死小亏。"
  },
  {
    "id": "T06",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1792621800,
    "bar4hTime": 1792612800,
    "dt": "2026-10-22 06:30",
    "side": "SHORT",
    "regime": "震荡转空",
    "combo": "4H左侧 + 15m右侧",
    "riskAcctPct": 1.0,
    "sizingTag": "顺势 1.0%",
    "keyLevelLabel": "4H前高压力带 $84,362–$84,900",
    "keyLevelPrice": 84900.0,
    "signals": [
      "4H 震荡转空",
      "4H RSI 68.8",
      "4H 上影 50%",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 6,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H前高压力带 $84,362–$84,900"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 68.8 / OSC +31.0"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 50%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": false,
        "detail": "结构确认 1H EMA21(83882)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=3.08R / T2=7.09R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($84,888 → $84,856) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(84598)"
      }
    ],
    "entry": 84536.5,
    "sl": 85120.0,
    "t1": 82740.0,
    "t1Label": "4H EMA21 ($82,740)",
    "t2": 80400.0,
    "t2Label": "10/09 4H箱体下沿 ($80,400)",
    "riskPct": 0.69,
    "rr1": 3.08,
    "rr2": 7.09,
    "t1Time": 1792627200,
    "exitTime": 1792843200,
    "exitDt": "2026-10-24 22:15",
    "exitPrice": 80400.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 5.08,
    "note": "10月盈亏比之王！4H RSI=68.8/OSC=+31.0 超买 + 双长上影 (50%/46%)，仅 0.69% 止损博取 7R 暴跌至 $79,220；10/23 $81.6k 反抽 EMA200 因原单已达 T1，严格遵守 Notion 规则拒绝中途加仓。"
  },
  {
    "id": "T07",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1793006100,
    "bar4hTime": 1793001600,
    "dt": "2026-10-26 17:15",
    "side": "LONG",
    "regime": "震荡筑底",
    "combo": "4H左侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "10/24 4H前低支撑 $79,220",
    "keyLevelPrice": 79220.0,
    "signals": [
      "4H 震荡筑底",
      "4H RSI 31.7",
      "4H 下影 79%",
      "1H 右侧确认",
      "15m W底",
      "15m 上EMA21"
    ],
    "buffScore": 7,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "10/24 4H前低支撑 $79,220"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 31.7 / OSC -27.1"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "下影 79%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "站上 1H EMA21(80238)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=0.93R / T2=2.12R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m W底 ($79,378 → $79,669 · 抬高底) 站上 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "站上 15m EMA21(80126)"
      }
    ],
    "entry": 80525.1,
    "sl": 79150.0,
    "t1": 81800.0,
    "t1Label": "4H EMA200 ($81,814)",
    "t2": 83440.0,
    "t2Label": "10/20 4H前高 ($83,440)",
    "riskPct": 1.71,
    "rr1": 0.93,
    "rr2": 2.12,
    "t1Time": 1793174400,
    "exitTime": 1793188800,
    "exitDt": "2026-10-28 21:45",
    "exitPrice": 80525.1,
    "status": "WIN_T1_BE",
    "statusLabel": "T1止盈50% + 推保本出",
    "statusShort": "T1保本",
    "realizedR": 0.46,
    "note": "震荡行情到 T1 坚决锁利典范！4H 二踩 $79.2k–$79.4k 前低支撑且 RSI=31.7 超卖，10/28 精准触及 4H EMA200 ($81,820) 兑现 T1 减仓 50%，随后遇阻回落至成本保本出局。"
  },
  {
    "id": "T08",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1793232900,
    "bar4hTime": 1793232000,
    "dt": "2026-10-29 08:15",
    "side": "SHORT",
    "regime": "震荡转空",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 1.0,
    "sizingTag": "顺势 1.0%",
    "keyLevelLabel": "4H EMA200压制 ($81,640)",
    "keyLevelPrice": 81640.0,
    "signals": [
      "4H 震荡转空",
      "4H 上影 67%",
      "1H 右侧确认",
      "15m 次高 LH",
      "15m 破EMA21"
    ],
    "buffScore": 6,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H EMA200压制 ($81,640)"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": false,
        "detail": "RSI 58.6 / OSC +22.4"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 67%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "结构确认 1H EMA21(81052)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=2.50R / T2=5.52R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m 次高 LH ($81,798 → $81,452 → $81,376) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(81234)"
      }
    ],
    "entry": 81219.6,
    "sl": 82020.0,
    "t1": 79220.0,
    "t1Label": "10/24 4H前低 ($79,220)",
    "t2": 76800.0,
    "t2Label": "跌破箱体等幅延伸 ($76,800)",
    "riskPct": 0.99,
    "rr1": 2.5,
    "rr2": 5.52,
    "t1Time": 1793304000,
    "exitTime": 1793318400,
    "exitDt": "2026-10-30 08:30",
    "exitPrice": 76800.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 4.01,
    "note": "直接对应 Notion 核心规则校准案例「10-29 05:45 BTC 空 81.4k」：证明 4H EMA200 关键位本身即算 4H 层到位（即使 4H 无超买/背离）。05:45 走出次高 $81.4k、08:15 破 15m EMA21 确认，止损放 10/28 4H 前高 $81,820 外侧 ($82,020)，抗住 10/30 00:00 反抽 $81,970 后瀑布直击 T1/T2 达 $76,265！"
  },
  {
    "id": "T09",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1793449800,
    "bar4hTime": 1793448000,
    "dt": "2026-10-31 20:30",
    "side": "LONG",
    "regime": "下跌中继反弹",
    "combo": "4H左侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "10/30–31 4H急跌双底 $76,265–$76,519",
    "keyLevelPrice": 76265.0,
    "signals": [
      "4H 下跌中继反弹",
      "4H RSI 32.2",
      "4H 下影 51%",
      "1H 右侧确认",
      "15m W底",
      "15m 上EMA21"
    ],
    "buffScore": 7,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "10/30–31 4H急跌双底 $76,265–$76,519"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 32.2 / OSC -29.1"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "下影 51%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "站上 1H EMA21(77414)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=0.89R / T2=2.01R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m W底 ($77,065 → $77,223 · 底背离) 站上 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "站上 15m EMA21(77434)"
      }
    ],
    "entry": 77528.3,
    "sl": 76100.0,
    "t1": 78800.0,
    "t1Label": "10/30 4H前高 ($78,802)",
    "t2": 80400.0,
    "t2Label": "4H跌破支阻互换 ($80,400)",
    "riskPct": 1.84,
    "rr1": 0.89,
    "rr2": 2.01,
    "t1Time": 1793577600,
    "exitTime": 1793620800,
    "exitDt": "2026-11-02 23:45",
    "exitPrice": 77528.3,
    "status": "WIN_T1_BE",
    "statusLabel": "T1止盈50% + 推保本出",
    "statusShort": "T1保本",
    "realizedR": 0.45,
    "note": "0.5% (5U) 轻仓逆势修复单：4H 急跌出 RSI=32.2 超卖与 84%/45% 双长下影，严守「等二测不破+1H站上21」原则，11/02 精准触及 $78,866 兑现 T1 后回落保本出局。"
  },
  {
    "id": "T10",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1793850300,
    "bar4hTime": 1793836800,
    "dt": "2026-11-05 11:45",
    "side": "SHORT",
    "regime": "下跌趋势",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 1.0,
    "sizingTag": "顺势 1.0%",
    "keyLevelLabel": "4H EMA200 ($80,434) + $80k支阻互换",
    "keyLevelPrice": 80434.0,
    "signals": [
      "4H 下跌趋势",
      "4H RSI 66.6",
      "4H 上影 56%",
      "1H 右侧确认",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 7,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H EMA200 ($80,434) + $80k支阻互换"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 66.6 / OSC +27.7"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 56%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "结构确认 1H EMA21(79751)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=3.39R / T2=5.53R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($80,960 → $80,914 · 顶背离) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(80591)"
      }
    ],
    "entry": 80550.0,
    "sl": 81420.0,
    "t1": 77600.0,
    "t1Label": "11/02 4H前低 ($77,600)",
    "t2": 75735.0,
    "t2Label": "11/04 4H前低 ($75,735)",
    "riskPct": 1.08,
    "rr1": 3.39,
    "rr2": 5.53,
    "t1Time": 1793880000,
    "exitTime": 1793880000,
    "exitDt": "2026-11-05 23:45",
    "exitPrice": 75735.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 4.46,
    "note": "全季最教科书级 7/7 满 Buff 顺势空单！4H 下跌结构反抽 EMA200 + 前箱体下沿支阻互换带，RSI=66.6 超买叠加连续三根长上影 (56%/45%/55%)，1.08% 窄止损捕获主跌浪，24 小时内直穿 T1/T2 并暴跌至 $62,000！"
  },
  {
    "id": "T11",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1793958300,
    "bar4hTime": 1793952000,
    "dt": "2026-11-06 17:45",
    "side": "LONG",
    "regime": "下跌趋势",
    "combo": "4H左侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "11/06 4H前低 $75,200 支撑",
    "keyLevelPrice": 75200.0,
    "signals": [
      "4H 下跌趋势",
      "4H RSI 35.4",
      "4H 下影 74%",
      "1H 右侧确认",
      "15m W底",
      "15m 上EMA21"
    ],
    "buffScore": 7,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "11/06 4H前低 $75,200 支撑"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 35.4 / OSC -28.2"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "下影 74%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "结构确认 1H EMA21(76580)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.13R / T2=2.85R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m W底 ($75,360 → $75,301 · 底背离) 站上 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "站上 15m EMA21(75844)"
      }
    ],
    "entry": 76177.5,
    "sl": 75010.0,
    "t1": 77500.0,
    "t1Label": "4H EMA21 ($77,619)",
    "t2": 79500.0,
    "t2Label": "4H支阻互换 ($79,500)",
    "riskPct": 1.53,
    "rr1": 1.13,
    "rr2": 2.85,
    "t1Time": null,
    "exitTime": 1793966400,
    "exitDt": "2026-11-06 23:00",
    "exitPrice": 75010.0,
    "status": "LOSS_SL",
    "statusLabel": "触发止损 (SL)",
    "statusShort": "止损",
    "realizedR": -1.0,
    "note": "【真实止损复盘】虽命中 6/7 Buff，但 1H 仍被 EMA21 ($76,580) 压制且大周期刚确立强空头趋势；按规则降档至 0.5% (5U) 试探，3 小时后即下探 $74,888 扫损 (-0.5R = -5U)，再次证明顺大势的极端重要性。"
  },
  {
    "id": "T12",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1794045600,
    "bar4hTime": 1794038400,
    "dt": "2026-11-07 18:00",
    "side": "SHORT",
    "regime": "下跌趋势",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 1.0,
    "sizingTag": "顺势 1.0%",
    "keyLevelLabel": "4H EMA21压制 ($76,887) + $76.2k前压",
    "keyLevelPrice": 76251.0,
    "signals": [
      "4H 下跌趋势",
      "4H 上影 66%",
      "1H 右侧确认",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 6,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H EMA21压制 ($76,887) + $76.2k前压"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": false,
        "detail": "RSI 40.5 / OSC -19.1"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 66%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(76050)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=2.82R / T2=6.21R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($76,218 → $76,251) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(76063)"
      }
    ],
    "entry": 76041.1,
    "sl": 76450.0,
    "t1": 74888.0,
    "t1Label": "11/06 4H前低 ($74,888)",
    "t2": 73500.0,
    "t2Label": "箱体破位等幅延伸 ($73,500)",
    "riskPct": 0.54,
    "rr1": 2.82,
    "rr2": 6.21,
    "t1Time": 1794168000,
    "exitTime": 1794168000,
    "exitDt": "2026-11-09 05:45",
    "exitPrice": 73500.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 4.52,
    "note": "6/7 Buff 顺势中继空单！仅 0.54% 超紧凑结构止损，11/09 凌晨一根大阴线直接打穿 T1 ($74,888) 与 T2 ($73,500) 达 $72,727，单笔净赚 +4.52R (+45.2U)！"
  },
  {
    "id": "T13",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1794402900,
    "bar4hTime": 1794398400,
    "dt": "2026-11-11 21:15",
    "side": "SHORT",
    "regime": "下跌趋势",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 1.0,
    "sizingTag": "顺势 1.0%",
    "keyLevelLabel": "4H EMA21动态阻力 ($74,618)",
    "keyLevelPrice": 74618.0,
    "signals": [
      "4H 下跌趋势",
      "1H 右侧确认",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 5,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H EMA21动态阻力 ($74,618)"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": false,
        "detail": "RSI 41.7 / OSC -7.2"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": false,
        "detail": "近6根无显著长影"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(73888)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=2.31R / T2=6.83R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($74,180 → $74,150 · 顶背离) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(73910)"
      }
    ],
    "entry": 73867.3,
    "sl": 74360.0,
    "t1": 72727.0,
    "t1Label": "11/11 4H前低 ($72,727)",
    "t2": 70500.0,
    "t2Label": "下跌波段延伸 ($70,500)",
    "riskPct": 0.67,
    "rr1": 2.31,
    "rr2": 6.83,
    "t1Time": null,
    "exitTime": 1794398400,
    "exitDt": "2026-11-11 23:30",
    "exitPrice": 74360.0,
    "status": "LOSS_SL",
    "statusLabel": "触发止损 (SL)",
    "statusShort": "止损",
    "realizedR": -1.0,
    "note": "【真实止损复盘】5/7 Buff 顺势抢先开空，但 4H 尚未真正摸到 EMA21 ($74,618) 且无 4H 长上影确认；23:30 价格二次向上测试 EMA21 至 $74,779 扫掉 0.67% 窄止损 (-1.0R = -10U)。被扫后耐心等 9 小时即迎来 T14 大肉二次信号！"
  },
  {
    "id": "T14",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1794436200,
    "bar4hTime": 1794427200,
    "dt": "2026-11-12 06:30",
    "side": "SHORT",
    "regime": "下跌趋势",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 1.0,
    "sizingTag": "顺势 1.0%",
    "keyLevelLabel": "4H EMA21精准触碰 ($74,599)",
    "keyLevelPrice": 74599.0,
    "signals": [
      "4H 下跌趋势",
      "1H 右侧确认",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 5,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H EMA21精准触碰 ($74,599)"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": false,
        "detail": "RSI 45.6 / OSC +0.4"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": false,
        "detail": "近6根无显著长影"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(74128)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.48R / T2=6.06R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($74,779 → $74,803 · 顶背离) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(74396)"
      }
    ],
    "entry": 74087.9,
    "sl": 75010.0,
    "t1": 72727.0,
    "t1Label": "11/11 4H前低 ($72,727)",
    "t2": 68500.0,
    "t2Label": "趋势延伸/8月前低上方 ($68,500)",
    "riskPct": 1.24,
    "rr1": 1.48,
    "rr2": 6.06,
    "t1Time": 1794484800,
    "exitTime": 1794542400,
    "exitDt": "2026-11-13 13:00",
    "exitPrice": 68500.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 3.77,
    "note": "被 T13 扫损后的教科书级二次入场！等价格真正摸到 4H EMA21 ($74,599) 并收出 43% 长上影，15m M顶顶背离与 1H 双双破 EMA21，1.24% 止损吃下主跌瀑布直奔 $62,000（最大浮盈超 13R）！"
  },
  {
    "id": "T15",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1794830400,
    "bar4hTime": 1794830400,
    "dt": "2026-11-16 20:00",
    "side": "SHORT",
    "regime": "下跌趋势",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 1.0,
    "sizingTag": "顺势 1.0%",
    "keyLevelLabel": "11/15 4H前高压力 $66,134 / EMA21压制",
    "keyLevelPrice": 66134.0,
    "signals": [
      "4H 下跌趋势",
      "1H 右侧确认",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 5,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "11/15 4H前高压力 $66,134 / EMA21压制"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": false,
        "detail": "RSI 33.6 / OSC -13.5"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": false,
        "detail": "近6根无显著长影"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(64796)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.69R / T2=4.17R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($65,074 → $64,794 · 顶背离) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(64529)"
      }
    ],
    "entry": 64049.9,
    "sl": 65260.0,
    "t1": 62000.0,
    "t1Label": "11/15 4H前低 ($62,000)",
    "t2": 59000.0,
    "t2Label": "箱体破位延伸 ($59,000)",
    "riskPct": 1.89,
    "rr1": 1.69,
    "rr2": 4.17,
    "t1Time": null,
    "exitTime": 1794830400,
    "exitDt": "2026-11-16 22:30",
    "exitPrice": 65260.0,
    "status": "LOSS_SL",
    "statusLabel": "触发止损 (SL)",
    "statusShort": "止损",
    "realizedR": -1.0,
    "note": "【真实止损复盘】急跌至 $62k 后的宽幅震荡洗盘期，11/16 20:00 虽 5/7 Buff 齐全，但次日凌晨二次上冲 $65,535 扫掉 15m 窄止损 (-1.0R = -10U)。教训：剧烈恐慌跌后的首次反抽锯齿大，需预留结构缓冲或等 4H 走出明确 LH。"
  },
  {
    "id": "T16",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1795099500,
    "bar4hTime": 1795089600,
    "dt": "2026-11-19 22:45",
    "side": "SHORT",
    "regime": "下跌趋势",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 1.0,
    "sizingTag": "顺势 1.0%",
    "keyLevelLabel": "4H EMA21 ($64,310) + 4H LH压力",
    "keyLevelPrice": 64310.0,
    "signals": [
      "4H 下跌趋势",
      "1H 右侧确认",
      "15m 平顶 M顶",
      "15m 破EMA21"
    ],
    "buffScore": 5,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H EMA21 ($64,310) + 4H LH压力"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": false,
        "detail": "RSI 42.6 / OSC -3.1"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": false,
        "detail": "近6根无显著长影"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(63605)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.97R / T2=6.64R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m 平顶 M顶 ($64,085 → $64,079) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(63798)"
      }
    ],
    "entry": 63558.0,
    "sl": 64350.0,
    "t1": 62000.0,
    "t1Label": "11/15 4H前低 ($62,000)",
    "t2": 58300.0,
    "t2Label": "$65.7k–$62k箱体等幅延伸 ($58,300)",
    "riskPct": 1.25,
    "rr1": 1.97,
    "rr2": 6.64,
    "t1Time": 1795118400,
    "exitTime": 1795190400,
    "exitDt": "2026-11-21 02:45",
    "exitPrice": 58300.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 4.3,
    "note": "高胜率顺势主跌浪！4H 连续走出下降高点 ($66.1k → $65.4k → $64.1k) 紧贴 EMA21 压制，15m 平顶二测不过 + 1H/15m 同步跌破 EMA21，1.25% 止损吃下 $63.5k → $55.1k 瀑布暴跌！"
  },
  {
    "id": "T17",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1795476600,
    "bar4hTime": 1795464000,
    "dt": "2026-11-24 07:30",
    "side": "SHORT",
    "regime": "下跌趋势",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 1.0,
    "sizingTag": "顺势 1.0%",
    "keyLevelLabel": "11/15–19 4H支阻互换带 $62k–$64.6k",
    "keyLevelPrice": 64600.0,
    "signals": [
      "4H 下跌趋势",
      "4H 上影 59%",
      "1H 右侧确认",
      "15m 次高 LH",
      "15m 破EMA21"
    ],
    "buffScore": 6,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "11/15–19 4H支阻互换带 $62k–$64.6k"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": false,
        "detail": "RSI 59.6 / OSC +18.4"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 59%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(61550)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=2.25R / T2=5.64R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m 次高 LH ($61,463 → $61,398) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(61422)"
      }
    ],
    "entry": 61179.0,
    "sl": 62250.0,
    "t1": 58768.0,
    "t1Label": "11/22 4H前低 ($58,768)",
    "t2": 55134.0,
    "t2Label": "11/21 4H大前低 ($55,134)",
    "riskPct": 1.75,
    "rr1": 2.25,
    "rr2": 5.64,
    "t1Time": 1795579200,
    "exitTime": 1795651200,
    "exitDt": "2026-11-26 08:15",
    "exitPrice": 61179.0,
    "status": "WIN_T1_BE",
    "statusLabel": "T1止盈50% + 推保本出",
    "statusShort": "T1保本",
    "realizedR": 1.13,
    "note": "严格无前瞻因果复盘：11/23 反抽前期密集成交带留 48%/61% 双长上影，入场后 11/25 精准击穿 T1 ($58,768) 兑现 50% 利润并推保本；因下方大目标 T2 设为 11/21 历史前低 $55,134，价格在 $57,300 企稳反抽，尾仓在成本位保本离场（实得 +1.12R）。"
  },
  {
    "id": "T18",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1795781700,
    "bar4hTime": 1795780800,
    "dt": "2026-11-27 20:15",
    "side": "SHORT",
    "regime": "下跌中继震荡",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 1.0,
    "sizingTag": "顺势 1.0%",
    "keyLevelLabel": "4H下降LH压力区 $62,234",
    "keyLevelPrice": 62234.0,
    "signals": [
      "4H 下跌中继震荡",
      "4H 上影 72%",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 5,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H下降LH压力区 $62,234"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": false,
        "detail": "RSI 59.6 / OSC +24.1"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 72%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": false,
        "detail": "结构确认 1H EMA21(61225)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.97R / T2=5.08R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($62,234 → $61,833 · 顶背离) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(61649)"
      }
    ],
    "entry": 61578.5,
    "sl": 62420.0,
    "t1": 59922.0,
    "t1Label": "11/26 4H前低 ($59,922)",
    "t2": 57300.0,
    "t2Label": "11/25 4H前低 ($57,300)",
    "riskPct": 1.37,
    "rr1": 1.97,
    "rr2": 5.08,
    "t1Time": 1795780800,
    "exitTime": 1796270400,
    "exitDt": "2026-12-03 13:45",
    "exitPrice": 57300.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 3.53,
    "note": "4H 连续两根长上影 (53% / 72%) 死压 $62.2k，15m M顶顶背离触发后仅 2.5 小时便砸至 $58,788 兑现 T1 (+1.97R) 并推保本；12/01 反抽最高仅 $61,500（未触及保本线 $61,578.5），随后 12/03 瀑布直接击穿 T2 ($57,300) 全盈收官！"
  },
  {
    "id": "T19",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1796157900,
    "bar4hTime": 1796155200,
    "dt": "2026-12-02 04:45",
    "side": "SHORT",
    "regime": "下跌趋势",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 1.0,
    "sizingTag": "顺势 1.0%",
    "keyLevelLabel": "4H箱体上沿LH压力 $61,500",
    "keyLevelPrice": 61500.0,
    "signals": [
      "4H 下跌趋势",
      "1H 右侧确认",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 5,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H箱体上沿LH压力 $61,500"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": false,
        "detail": "RSI 59.3 / OSC +24.0"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": false,
        "detail": "近6根无显著长影"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(60526)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=2.18R / T2=4.47R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($61,323 → $60,979 · 顶背离) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(60677)"
      }
    ],
    "entry": 60484.1,
    "sl": 61680.0,
    "t1": 57873.0,
    "t1Label": "12/01 4H前低 ($57,873)",
    "t2": 55134.0,
    "t2Label": "11/21 4H大前低 ($55,134)",
    "riskPct": 1.98,
    "rr1": 2.18,
    "rr2": 4.47,
    "t1Time": 1796270400,
    "exitTime": 1796284800,
    "exitDt": "2026-12-03 17:30",
    "exitPrice": 55134.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 3.33,
    "note": "12月核爆主跌浪起爆点！4H 三重下降高点 ($64.6k → $62.2k → $61.5k) 压制完毕，1H/15m 同步跌破 EMA21 + M顶顶背离，72 小时内势如破竹击穿 T1 与 T2 并直泻至 $40,787（最大浮盈 16.5R）！"
  },
  {
    "id": "T20",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1796516100,
    "bar4hTime": 1796515200,
    "dt": "2026-12-06 08:15",
    "side": "LONG",
    "regime": "超跌反转修复",
    "combo": "4H左侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "12/05 4H年度大底 $40,787–$41,541",
    "keyLevelPrice": 40787.0,
    "signals": [
      "4H 超跌反转修复",
      "4H RSI 19.9",
      "1H 右侧确认",
      "15m W底",
      "15m 上EMA21"
    ],
    "buffScore": 6,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "12/05 4H年度大底 $40,787–$41,541"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 19.9 / OSC -38.8"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": false,
        "detail": "近6根无显著长影"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "结构确认 1H EMA21(44072)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.52R / T2=4.01R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m W底 ($42,000 → $42,543 · 抬高底) 站上 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "站上 15m EMA21(43261)"
      }
    ],
    "entry": 43275.1,
    "sl": 41850.0,
    "t1": 45437.0,
    "t1Label": "12/05 4H前高 ($45,437)",
    "t2": 48990.0,
    "t2Label": "12/05 4H起跌位/EMA21 ($48,990)",
    "riskPct": 3.29,
    "rr1": 1.52,
    "rr2": 4.01,
    "t1Time": 1796558400,
    "exitTime": 1796803200,
    "exitDt": "2026-12-09 18:15",
    "exitPrice": 48990.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 2.76,
    "note": "12月最漂亮超跌多单！严守「急跌第一波不接飞刀」铁律，等 12/05 两次长下影 (53%/47%) 与 4H RSI=19.9 极值释放完毕，12/06 08:15 15m 走出抬高 W底站上 EMA21；12/07 兑现 T1 ($45,437)，12/09 晚拉升突破 T2 ($48,990) 直冲 $51,100！"
  },
  {
    "id": "T21",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1796688900,
    "bar4hTime": 1796688000,
    "dt": "2026-12-08 08:15",
    "side": "SHORT",
    "regime": "底部宽幅震荡",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "震荡 0.5%",
    "keyLevelLabel": "4H EMA21 ($47,662) + $48.7k前压",
    "keyLevelPrice": 47662.0,
    "signals": [
      "4H 底部宽幅震荡",
      "4H 上影 59%",
      "1H 右侧确认",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 6,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H EMA21 ($47,662) + $48.7k前压"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": false,
        "detail": "RSI 46.5 / OSC +14.4"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 59%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(47302)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=0.90R / T2=3.05R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($48,272 → $48,086) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(47615)"
      }
    ],
    "entry": 47169.8,
    "sl": 48400.0,
    "t1": 46058.0,
    "t1Label": "12/07 4H前低 ($46,058)",
    "t2": 43420.0,
    "t2Label": "12/06 4H前低 ($43,420)",
    "riskPct": 2.61,
    "rr1": 0.9,
    "rr2": 3.05,
    "t1Time": null,
    "exitTime": 1796788800,
    "exitDt": "2026-12-09 15:00",
    "exitPrice": 48400.0,
    "status": "LOSS_SL",
    "statusLabel": "触发止损 (SL)",
    "statusShort": "止损",
    "realizedR": -1.0,
    "note": "【真实止损复盘】4H 三连长上影 (59%/55%/56%) + 6/7 Buff，入场后 12/09 00:00 最低下探 $46,201（距 T1 $46,058 仅差 0.3% 未触及），随后 12/09 晚放量暴力拉升触发止损 (-1.0R = -10U)。心得：底部超跌修复初期反弹动能猛，逼近前低未破时可提前减仓或推保本。"
  },
  {
    "id": "T22",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1796865300,
    "bar4hTime": 1796860800,
    "dt": "2026-12-10 09:15",
    "side": "SHORT",
    "regime": "下跌趋势反抽",
    "combo": "4H左侧 + 15m右侧",
    "riskAcctPct": 1.0,
    "sizingTag": "顺势 1.0%",
    "keyLevelLabel": "12/03 4H平台支阻互换 $50,847",
    "keyLevelPrice": 50847.0,
    "signals": [
      "4H 下跌趋势反抽",
      "4H RSI 61.7",
      "4H 上影 53%",
      "1H 右侧确认",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 7,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "12/03 4H平台支阻互换 $50,847"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 61.7 / OSC +26.2"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 53%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(49540)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.18R / T2=1.93R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($51,046 → $50,641 · 顶背离) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(50052)"
      }
    ],
    "entry": 49531.6,
    "sl": 51260.0,
    "t1": 47500.0,
    "t1Label": "4H EMA21回踩位 ($47,500)",
    "t2": 46201.0,
    "t2Label": "12/09 4H前低 ($46,201)",
    "riskPct": 3.49,
    "rr1": 1.18,
    "rr2": 1.93,
    "t1Time": 1796904000,
    "exitTime": 1796990400,
    "exitDt": "2026-12-11 22:30",
    "exitPrice": 46201.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 1.55,
    "note": "教科书大级别支阻互换做空！12/10 精准反抽至 12/03 暴跌中继低点 $50,847（高点 $51,100），15m M顶顶背离且 1H 同步跌破 EMA21，12/11 晚顺畅打穿 T1 与 T2 至 $45,650！"
  },
  {
    "id": "T23",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1797156900,
    "bar4hTime": 1797148800,
    "dt": "2026-12-13 18:15",
    "side": "SHORT",
    "regime": "低位箱体震荡",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "震荡 0.5%",
    "keyLevelLabel": "12/07–13 4H双顶压力 $48,748–$48,764",
    "keyLevelPrice": 48764.0,
    "signals": [
      "4H 低位箱体震荡",
      "4H 上影 51%",
      "1H 右侧确认",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 6,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "12/07–13 4H双顶压力 $48,748–$48,764"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": false,
        "detail": "RSI 57.2 / OSC +24.2"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 51%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(48011)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.96R / T2=4.77R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($48,748 → $48,693) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(48252)"
      }
    ],
    "entry": 47815.9,
    "sl": 48920.0,
    "t1": 45650.0,
    "t1Label": "12/11 4H前低 ($45,650)",
    "t2": 42550.0,
    "t2Label": "箱体等幅延伸/12/06支撑 ($42,550)",
    "riskPct": 2.31,
    "rr1": 1.96,
    "rr2": 4.77,
    "t1Time": 1797278400,
    "exitTime": 1797436800,
    "exitDt": "2026-12-17 00:30",
    "exitPrice": 42550.0,
    "status": "WIN_T2",
    "statusLabel": "双目标全盈 (T1+T2)",
    "statusShort": "T2全盈",
    "realizedR": 3.37,
    "note": "近乎完美的 4H 等高双顶压制（12/07 $48,764 vs 12/13 $48,748），1H 与 15m 共振跌破 EMA21，12/15 跌穿 T1 ($45,650)，12/17 凌晨精准打穿 T2 ($42,550，低点 $42,512) 全盈落袋！"
  },
  {
    "id": "T24",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1797455700,
    "bar4hTime": 1797451200,
    "dt": "2026-12-17 05:15",
    "side": "LONG",
    "regime": "低位箱体震荡",
    "combo": "4H左侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "震荡 0.5%",
    "keyLevelLabel": "12/06 4H底部需求区 $42,000–$42,543",
    "keyLevelPrice": 42512.0,
    "signals": [
      "4H 低位箱体震荡",
      "4H RSI 29.7",
      "1H 右侧确认",
      "15m 平底 W底",
      "15m 上EMA21"
    ],
    "buffScore": 6,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "12/06 4H底部需求区 $42,000–$42,543"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 29.7 / OSC -33.8"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": false,
        "detail": "近6根无显著长影"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "站上 1H EMA21(43931)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=1.38R / T2=2.98R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m 平底 W底 ($42,546 → $42,512 · 底背离) 站上 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "站上 15m EMA21(43537)"
      }
    ],
    "entry": 43959.2,
    "sl": 42350.0,
    "t1": 46185.0,
    "t1Label": "12/15 4H前高 ($46,185)",
    "t2": 48748.0,
    "t2Label": "12/13 4H箱体上沿 ($48,748)",
    "riskPct": 3.66,
    "rr1": 1.38,
    "rr2": 2.98,
    "t1Time": 1797508800,
    "exitTime": 1797595200,
    "exitDt": "2026-12-18 21:15",
    "exitPrice": 43959.2,
    "status": "WIN_T1_BE",
    "statusLabel": "T1止盈50% + 推保本出",
    "statusShort": "T1保本",
    "realizedR": 0.69,
    "note": "12月中旬高胜率底部多单！4H RSI=29.7/OSC=-33.8 超卖回踩需求区，15m 二测仅微破左底 0.08% 且实体稳收其上+底背离，12/18 凌晨冲至 $46,497 精准兑现 T1 (+1.38R)，随后回落至成本保本出局。"
  },
  {
    "id": "T25",
    "symbol": "BTC",
    "source": "ARCHIVE",
    "ts": 1797703200,
    "bar4hTime": 1797696000,
    "dt": "2026-12-20 02:00",
    "side": "SHORT",
    "regime": "低位箱体震荡",
    "combo": "4H右侧 + 15m右侧",
    "riskAcctPct": 0.5,
    "sizingTag": "震荡 0.5%",
    "keyLevelLabel": "4H箱体上沿压力 $47,478",
    "keyLevelPrice": 47478.0,
    "signals": [
      "4H 低位箱体震荡",
      "4H RSI 62.0",
      "4H 上影 59%",
      "1H 右侧确认",
      "15m M顶",
      "15m 破EMA21"
    ],
    "buffScore": 7,
    "buffTotal": 7,
    "buffs": [
      {
        "tf": "4H",
        "name": "位置",
        "hit": true,
        "detail": "4H箱体上沿压力 $47,478"
      },
      {
        "tf": "4H",
        "name": "极值",
        "hit": true,
        "detail": "RSI 62.0 / OSC +27.6"
      },
      {
        "tf": "4H",
        "name": "影线",
        "hit": true,
        "detail": "上影 59%"
      },
      {
        "tf": "1H",
        "name": "右侧",
        "hit": true,
        "detail": "跌破 1H EMA21(46784)"
      },
      {
        "tf": "1H",
        "name": "空间",
        "hit": true,
        "detail": "T1=0.98R / T2=3.32R"
      },
      {
        "tf": "15m",
        "name": "形态",
        "hit": true,
        "detail": "15m M顶 ($47,478 → $47,454) 破 EMA21"
      },
      {
        "tf": "15m",
        "name": "均线",
        "hit": true,
        "detail": "跌破 15m EMA21(47087)"
      }
    ],
    "entry": 46740.9,
    "sl": 47620.0,
    "t1": 45883.0,
    "t1Label": "4H EMA21 ($45,883)",
    "t2": 43826.0,
    "t2Label": "12/18 4H前低 ($43,826)",
    "riskPct": 1.88,
    "rr1": 0.98,
    "rr2": 3.32,
    "t1Time": 1797768000,
    "exitTime": 1797782400,
    "exitDt": "2026-12-21 00:45",
    "exitPrice": 46740.9,
    "status": "WIN_T1_BE",
    "statusLabel": "T1止盈50% + 推保本出",
    "statusShort": "T1保本",
    "realizedR": 0.49,
    "note": "收官 7/7 满 Buff 箱体空单！4H RSI=62.0 超买叠加 49% 长上影，12/20 20:00 精准打到 T1 4H EMA21 ($45,883) 锁利 50% 并推保本；12/21 00:00 反抽 $47,000 触发尾仓保本离场（随后 12/21 04:45 在 $46,591 再度给出 15m M顶二次空单机会并跌至 $44,464）。"
  }
];
