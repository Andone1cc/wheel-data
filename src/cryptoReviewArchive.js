// BTC 2026年10–12月「优化分批 A25/B25/C50」23 笔复盘归档（剔除不开的 T03/T13/T20 及孤立 EMA21 的 T21）
// 说明：不修改 cryptoBacktestArchive.js 中的原单 T01–T25；本文件专用于图表标注、15m A/B/C 标点与 4H/1H/15m 复盘图展示。

export const BTC_REVIEW_DROPPED_NOTES = [
  { id: 'T03', side: 'LONG', reason: '不开：两底仅隔半小时，未收回 EMA200。' },
  { id: 'T13', side: 'SHORT', reason: '不开：抢跑，T1 仅 0.95R。' },
  { id: 'T20', side: 'LONG', reason: '不开：止损放 4H 外后 T1 仅 0.83R。' },
  { id: 'T21', side: 'SHORT', reason: '不开：4H 仅碰孤立 EMA21，无硬水平结构位。' },
];

export const BTC_REVIEW_ARCHIVE_TRADES = [
  {
    "id": "T01",
    "baseId": "T01",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1790950500,
    "bar4hTime": 1790942400,
    "dt": "2026-10-02 22:15",
    "side": "SHORT",
    "regime": "4H 逆势",
    "combo": "AB+C 分批(100%)",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "箱体上沿 / 前高 86,888–87,249",
    "keyLevelPrice": 87399,
    "signals": [
      "逆势",
      "超买",
      "C批 23:45 过21",
      "1H双顶",
      "双顶",
      "RSI 59→66",
      "AB触发"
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
    "entry": 86310.0,
    "sl": 87440.0,
    "t1": 84544.0,
    "t1Label": "4H EMA21 ($84,544)",
    "t2": 83169.0,
    "t2Label": "10/01 4H前低 ($83,169)",
    "riskPct": 1.31,
    "rr1": 1.56,
    "rr2": 2.78,
    "status": "WIN_T1_BE",
    "statusLabel": "分批 T1 保本",
    "statusShort": "T1保本",
    "realizedR": 0.48,
    "singleNewR": 0.78,
    "exitTime": 1791144000,
    "exitDt": "2026-10-05 06:00",
    "exitPrice": 86310.0,
    "note": "和原单几乎同时触发，不用改。",
    "charts": {
      "4h": "/trade-charts/T01-4h.webp",
      "15m": "/trade-charts/T01-15m.webp",
      "1h": "/trade-charts/T01-1h.webp"
    },
    "origPlan": {
      "dt": "2026-10-02 22:00",
      "entry": 86351.0,
      "sl": 87460.0,
      "t1": 84544.0,
      "rr1": 1.63,
      "t2": 83169.0,
      "rr2": 2.87,
      "realizedR": 0.81
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "箱体上沿 / 前高 86,888–87,249",
        "sig": "逆势 · 超买"
      },
      {
        "tf": "1H",
        "pos": "EMA21 85,684",
        "sig": "C批 23:45 过21 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 86,378",
        "sig": "双顶 · RSI 59→66 · AB触发"
      }
    ],
    "tranches": [
      {
        "tag": "AB",
        "w": 0.5,
        "ts": 1790950500,
        "dt": "2026-10-02 22:15",
        "entry": 86310.0,
        "r": 0.78,
        "res": "T1保本"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1790955900,
        "dt": "2026-10-02 23:45",
        "entry": 85330.1,
        "r": 0.19,
        "res": "T1保本"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏多：进场价在 EMA200（80,255）上方，做空是逆势；在箱体 82,852–86,888 里",
      "tf4h": [
        {
          "title": "箱体上沿 / 前高",
          "status": "pass",
          "statusText": "成立",
          "text": "箱体上沿 / 前高 86,888–87,249（09-23 至 10-02），顶 87,179 成立 必须"
        },
        {
          "title": "超买",
          "status": "pass",
          "statusText": "成立",
          "text": "超买 近 6 根 RSI 最高 70.9（门槛 62），震荡 +30.5 成立 加分"
        },
        {
          "title": "长上影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长上影 10-02 12:00 那根 54%，随后被越过 不成立 加分"
        },
        {
          "title": "通道",
          "status": "doubt",
          "statusText": "存疑",
          "text": "通道 没有这段截图 存疑 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 85,648，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 86,605 → 87,179 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "pass",
          "statusText": "成立",
          "text": "颈线 86,378，已跌破 成立 参考"
        },
        {
          "title": "双顶",
          "status": "pass",
          "statusText": "成立",
          "text": "双顶 87,179 → 87,107，RSI 59 → 66 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 86,310，EMA21 86,417 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 49，震荡 -17 成立 参考"
        }
      ],
      "conclusion": "和原单几乎同时触发，不用改。"
    }
  },
  {
    "id": "T02",
    "baseId": "T02",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1791171000,
    "bar4hTime": 1791158400,
    "dt": "2026-10-05 11:30",
    "side": "SHORT",
    "regime": "4H 逆势",
    "combo": "A+B+C 分批(100%)",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "箱体上沿 / 前高 86,888–87,249",
    "keyLevelPrice": 87000,
    "signals": [
      "逆势",
      "超买",
      "C批 12:45 过21",
      "1H双顶",
      "双顶",
      "背离 79→73",
      "A/B触发"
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
    "entry": 86402.0,
    "sl": 87225.0,
    "t1": 83884.0,
    "t1Label": "10/03 4H前低 ($83,884)",
    "t2": 81000.0,
    "t2Label": "4H EMA200防线 ($81,000)",
    "riskPct": 0.95,
    "rr1": 3.06,
    "rr2": 6.57,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 2.93,
    "singleNewR": 4.82,
    "exitTime": 1791460800,
    "exitDt": "2026-10-08 23:30",
    "exitPrice": 81000.0,
    "note": "双顶后第一次跌破 15m 均线就进，早 11 小时。",
    "charts": {
      "4h": "/trade-charts/T02-4h.webp",
      "15m": "/trade-charts/T02-15m.webp",
      "1h": "/trade-charts/T02-1h.webp"
    },
    "origPlan": {
      "dt": "2026-10-05 22:30",
      "entry": 85767.0,
      "sl": 87190.0,
      "t1": 83884.0,
      "rr1": 1.32,
      "t2": 81000.0,
      "rr2": 3.35,
      "realizedR": 2.34
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "箱体上沿 / 前高 86,888–87,249",
        "sig": "逆势 · 超买"
      },
      {
        "tf": "1H",
        "pos": "EMA21 85,792",
        "sig": "C批 12:45 过21 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 86,158",
        "sig": "双顶 · 背离 79→73 · A/B触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1791171000,
        "dt": "2026-10-05 11:30",
        "entry": 86402.0,
        "r": 4.81,
        "res": "T2全盈"
      },
      {
        "tag": "B",
        "w": 0.25,
        "ts": 1791171900,
        "dt": "2026-10-05 11:45",
        "entry": 86092.2,
        "r": 3.22,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1791175500,
        "dt": "2026-10-05 12:45",
        "entry": 85544.0,
        "r": 1.85,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏多：进场价在 EMA200（80,913）上方，做空是逆势；在箱体 82,852–87,239 里",
      "tf4h": [
        {
          "title": "箱体上沿 / 前高",
          "status": "pass",
          "statusText": "成立",
          "text": "箱体上沿 / 前高 86,888–87,249（09-23 至 10-02），顶 86,964 成立 必须"
        },
        {
          "title": "超买",
          "status": "pass",
          "statusText": "成立",
          "text": "超买 近 6 根 RSI 最高 68.8（门槛 62），震荡 +30.2 成立 加分"
        },
        {
          "title": "长上影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长上影 10-04 20:00 那根 45%，随后被越过 不成立 加分"
        },
        {
          "title": "通道",
          "status": "doubt",
          "statusText": "存疑",
          "text": "通道 没有这段截图 存疑 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 85,718，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 85,422 → 86,946 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 86,158，还没跌破 不成立 参考"
        },
        {
          "title": "双顶",
          "status": "pass",
          "statusText": "成立",
          "text": "双顶 86,777 → 86,964，RSI 79 → 73，顶背离 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "edge",
          "statusText": "压线",
          "text": "收破 EMA21 收 86,402，EMA21 86,408，几乎贴线 压线 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 53，震荡 -6 成立 参考"
        }
      ],
      "conclusion": "双顶后第一次跌破 15m 均线就进，早 11 小时。"
    }
  },
  {
    "id": "T04",
    "baseId": "T04",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1791906300,
    "bar4hTime": 1791892800,
    "dt": "2026-10-13 23:45",
    "side": "SHORT",
    "regime": "4H 逆势",
    "combo": "A+C+B 分批(100%)",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "箱体上沿 83,499–84,178",
    "keyLevelPrice": 84166,
    "signals": [
      "逆势",
      "C批 01:45 过21",
      "1H双顶",
      "次高",
      "背离 67→57",
      "A/B触发"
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
    "entry": 83304.0,
    "sl": 84383.0,
    "t1": 81033.0,
    "t1Label": "10/13 4H前低 ($81,033)",
    "t2": 80400.0,
    "t2Label": "10/09 4H强支撑 ($80,400)",
    "riskPct": 1.3,
    "rr1": 2.1,
    "rr2": 2.69,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 1.99,
    "singleNewR": 2.4,
    "exitTime": 1792022400,
    "exitDt": "2026-10-15 10:15",
    "exitPrice": 80400.0,
    "note": "箱体上沿第一次触发就进，早 21 小时。",
    "charts": {
      "4h": "/trade-charts/T04-4h.webp",
      "15m": "/trade-charts/T04-15m.webp",
      "1h": "/trade-charts/T04-1h.webp"
    },
    "origPlan": {
      "dt": "2026-10-14 20:30",
      "entry": 82843.0,
      "sl": 84350.0,
      "t1": 81033.0,
      "rr1": 1.2,
      "t2": 80400.0,
      "rr2": 1.62,
      "realizedR": 1.41
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "箱体上沿 83,499–84,178",
        "sig": "逆势"
      },
      {
        "tf": "1H",
        "pos": "EMA21 83,269",
        "sig": "C批 01:45 过21 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 83,083",
        "sig": "次高 · 背离 67→57 · A/B触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1791906300,
        "dt": "2026-10-13 23:45",
        "entry": 83304.0,
        "r": 2.4,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1791913500,
        "dt": "2026-10-14 01:45",
        "entry": 83101.9,
        "r": 1.86,
        "res": "T2全盈"
      },
      {
        "tag": "B",
        "w": 0.25,
        "ts": 1791915300,
        "dt": "2026-10-14 02:15",
        "entry": 83082.1,
        "r": 1.82,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏多：进场价在 EMA200（81,955）上方，做空是逆势；在箱体 80,351–84,178 里",
      "tf4h": [
        {
          "title": "箱体上沿",
          "status": "pass",
          "statusText": "成立",
          "text": "箱体上沿 83,499–84,178（10-09 至 10-13），顶 84,123 成立 必须"
        },
        {
          "title": "超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "超买 近 6 根 RSI 最高 55.1（门槛 62），震荡 +17.7 不成立 加分"
        },
        {
          "title": "长上影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长上影 近 6 根没有 不成立 加分"
        },
        {
          "title": "通道",
          "status": "doubt",
          "statusText": "存疑",
          "text": "通道 只有红带，红带 82,800–83,530，中性 存疑 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内没有 不成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 83,214，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "pass",
          "statusText": "成立",
          "text": "高点降低 84,123 → 83,688 成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 83,083，还没跌破 不成立 参考"
        },
        {
          "title": "次高",
          "status": "pass",
          "statusText": "成立",
          "text": "次高 84,123 → 83,800，RSI 67 → 57 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 83,304，EMA21 83,442 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 46，震荡 -10 成立 参考"
        }
      ],
      "conclusion": "箱体上沿第一次触发就进，早 21 小时。"
    }
  },
  {
    "id": "T05",
    "baseId": "T05",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1792179000,
    "bar4hTime": 1792166400,
    "dt": "2026-10-17 03:30",
    "side": "LONG",
    "regime": "4H 逆势",
    "combo": "A+B+C 分批(100%)",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "箱体下沿 80,351–80,961",
    "keyLevelPrice": 81964,
    "signals": [
      "逆势",
      "C批 15:45 过21",
      "1H双底",
      "双底",
      "背离 27→40",
      "A/B触发"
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
    "entry": 81569.0,
    "sl": 80546.0,
    "t1": 83600.0,
    "t1Label": "10/14 1H前高 ($83,600)",
    "t2": 84150.0,
    "t2Label": "10/14 4H箱体上沿 ($84,150)",
    "riskPct": 1.25,
    "rr1": 1.99,
    "rr2": 2.52,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 1.88,
    "singleNewR": 2.26,
    "exitTime": 1792584000,
    "exitDt": "2026-10-21 22:15",
    "exitPrice": 84150.0,
    "note": "原位置不开（止损放 4H 外后 T1 只有约 0.5R）；等到箱体下沿双底再进，扭亏。",
    "charts": {
      "4h": "/trade-charts/T05-4h.webp",
      "15m": "/trade-charts/T05-15m.webp",
      "1h": "/trade-charts/T05-1h.webp"
    },
    "origPlan": {
      "dt": "2026-10-16 18:45",
      "entry": 82215.0,
      "sl": 81480.0,
      "t1": 83600.0,
      "rr1": 1.89,
      "t2": 84150.0,
      "rr2": 2.63,
      "realizedR": -1.0
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "箱体下沿 80,351–80,961",
        "sig": "逆势"
      },
      {
        "tf": "1H",
        "pos": "EMA21 81,821",
        "sig": "C批 15:45 过21 · 1H双底"
      },
      {
        "tf": "15m",
        "pos": "颈线 81,772",
        "sig": "双底 · 背离 27→40 · A/B触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1792179000,
        "dt": "2026-10-17 03:30",
        "entry": 81569.0,
        "r": 2.25,
        "res": "T2全盈"
      },
      {
        "tag": "B",
        "w": 0.25,
        "ts": 1792188900,
        "dt": "2026-10-17 06:15",
        "entry": 81787.6,
        "r": 1.68,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1792223100,
        "dt": "2026-10-17 15:45",
        "entry": 81740.2,
        "r": 1.79,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（82,013）下方，做多是逆势；在箱体 79,725–84,178 里",
      "tf4h": [
        {
          "title": "箱体下沿",
          "status": "pass",
          "statusText": "成立",
          "text": "箱体下沿 80,351–80,961（10-09 至 10-14），底 80,789、80,884 成立 必须"
        },
        {
          "title": "超卖",
          "status": "fail",
          "statusText": "不成立",
          "text": "超卖 近 6 根 RSI 最低 41.4（门槛 38），震荡 -11.8 不成立 加分"
        },
        {
          "title": "长下影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长下影 10-16 00:00 那根 62%，随后被越过 不成立 加分"
        },
        {
          "title": "通道",
          "status": "fail",
          "statusText": "不成立",
          "text": "通道 只有红带，红带 82,490–83,240，反向 不成立 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内没有 不成立 观察"
        },
        {
          "title": "第三方超卖",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超卖 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 81,811，还没站上 不成立 参考"
        },
        {
          "title": "低点抬高",
          "status": "fail",
          "statusText": "不成立",
          "text": "低点抬高 81,822 → 80,789 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 81,772，还没站上 不成立 参考"
        },
        {
          "title": "双底",
          "status": "pass",
          "statusText": "成立",
          "text": "双底 80,789 → 80,884，RSI 27 → 40 成立 必须"
        },
        {
          "title": "站上 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "站上 EMA21 收 81,569，EMA21 81,483 成立 必须"
        },
        {
          "title": "没追在超买",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超买 RSI 50，震荡 +12 成立 参考"
        }
      ],
      "conclusion": "原位置不开（止损放 4H 外后 T1 只有约 0.5R）；等到箱体下沿双底再进，扭亏。"
    }
  },
  {
    "id": "T06",
    "baseId": "T06",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1792610100,
    "bar4hTime": 1792598400,
    "dt": "2026-10-22 03:15",
    "side": "SHORT",
    "regime": "4H 逆势",
    "combo": "AB+C 分批(100%)",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "前高 84,348",
    "keyLevelPrice": 84900,
    "signals": [
      "逆势",
      "超买",
      "C批 09:45 过21",
      "1H双顶",
      "双顶",
      "RSI 72→69",
      "AB触发"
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
    "entry": 84300.0,
    "sl": 85131.0,
    "t1": 82740.0,
    "t1Label": "4H EMA21 ($82,740)",
    "t2": 80400.0,
    "t2Label": "10/09 4H箱体下沿 ($80,400)",
    "riskPct": 0.99,
    "rr1": 1.88,
    "rr2": 4.7,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 2.19,
    "singleNewR": 3.29,
    "exitTime": 1792843200,
    "exitDt": "2026-10-24 22:15",
    "exitPrice": 80400.0,
    "note": "早 3 小时进，但进得更低，少赚。",
    "charts": {
      "4h": "/trade-charts/T06-4h.webp",
      "15m": "/trade-charts/T06-15m.webp",
      "1h": "/trade-charts/T06-1h.webp"
    },
    "origPlan": {
      "dt": "2026-10-22 06:30",
      "entry": 84536.0,
      "sl": 85120.0,
      "t1": 82740.0,
      "rr1": 3.08,
      "t2": 80400.0,
      "rr2": 7.09,
      "realizedR": 5.08
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "前高 84,348",
        "sig": "逆势 · 超买"
      },
      {
        "tf": "1H",
        "pos": "EMA21 83,695",
        "sig": "C批 09:45 过21 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 84,347",
        "sig": "双顶 · RSI 72→69 · AB触发"
      }
    ],
    "tranches": [
      {
        "tag": "AB",
        "w": 0.5,
        "ts": 1792610100,
        "dt": "2026-10-22 03:15",
        "entry": 84300.0,
        "r": 3.29,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1792633500,
        "dt": "2026-10-22 09:45",
        "entry": 83415.6,
        "r": 1.08,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏多：进场价在 EMA200（82,040）上方，做空是逆势；没有有效箱体",
      "tf4h": [
        {
          "title": "前高",
          "status": "edge",
          "statusText": "压线",
          "text": "前高 84,348（10-12），顶 84,876，高出 0.6% 压线 必须"
        },
        {
          "title": "超买",
          "status": "pass",
          "statusText": "成立",
          "text": "超买 近 6 根 RSI 最高 68.9（门槛 62），震荡 +31.0 成立 加分"
        },
        {
          "title": "长上影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长上影 10-21 00:00 那根 55%，随后被越过 不成立 加分"
        },
        {
          "title": "通道",
          "status": "pass",
          "statusText": "成立",
          "text": "通道 上红下绿，红带 83,800–84,540、绿带 81,380–82,120，同向 成立 观察"
        },
        {
          "title": "指标标签",
          "status": "pass",
          "statusText": "成立",
          "text": "指标标签 24 小时内同向：▼ 成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "pass",
          "statusText": "成立",
          "text": "第三方超买 24 小时内有 成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 83,573，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 83,671 → 84,869 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "pass",
          "statusText": "成立",
          "text": "颈线 84,347，已跌破 成立 参考"
        },
        {
          "title": "双顶",
          "status": "pass",
          "statusText": "成立",
          "text": "双顶 84,876 → 84,834，RSI 72 → 69，顶背离 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 84,300，EMA21 84,368 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 51，震荡 -10 成立 参考"
        }
      ],
      "conclusion": "早 3 小时进，但进得更低，少赚。"
    }
  },
  {
    "id": "T07",
    "baseId": "T07",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1792988100,
    "bar4hTime": 1792987200,
    "dt": "2026-10-26 12:15",
    "side": "LONG",
    "regime": "4H 逆势",
    "combo": "A+B+C 分批(100%)",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "箱体下沿 79,168–79,725",
    "keyLevelPrice": 79220,
    "signals": [
      "逆势",
      "超卖",
      "C批 17:45 过21",
      "1H双底",
      "双底",
      "RSI 34→34",
      "A/B触发"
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
    "entry": 79891.0,
    "sl": 79085.0,
    "t1": 81800.0,
    "t1Label": "4H EMA200 ($81,814)",
    "t2": 83440.0,
    "t2Label": "10/20 4H前高 ($83,440)",
    "riskPct": 1.01,
    "rr1": 2.37,
    "rr2": 4.4,
    "status": "WIN_T1_BE",
    "statusLabel": "分批 T1 保本",
    "statusShort": "T1保本",
    "realizedR": 0.75,
    "singleNewR": 1.18,
    "exitTime": 1793232000,
    "exitDt": "2026-10-29 10:00",
    "exitPrice": 79891.0,
    "note": "箱体下沿双底就进，早 5 小时。",
    "charts": {
      "4h": "/trade-charts/T07-4h.webp",
      "15m": "/trade-charts/T07-15m.webp",
      "1h": "/trade-charts/T07-1h.webp"
    },
    "origPlan": {
      "dt": "2026-10-26 17:15",
      "entry": 80525.0,
      "sl": 79150.0,
      "t1": 81800.0,
      "rr1": 0.93,
      "t2": 83440.0,
      "rr2": 2.12,
      "realizedR": 0.46
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "箱体下沿 79,168–79,725",
        "sig": "逆势 · 超卖"
      },
      {
        "tf": "1H",
        "pos": "EMA21 80,273",
        "sig": "C批 17:45 过21 · 1H双底"
      },
      {
        "tf": "15m",
        "pos": "颈线 79,919",
        "sig": "双底 · RSI 34→34 · A/B触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1792988100,
        "dt": "2026-10-26 12:15",
        "entry": 79891.0,
        "r": 1.18,
        "res": "T1保本"
      },
      {
        "tag": "B",
        "w": 0.25,
        "ts": 1792989000,
        "dt": "2026-10-26 12:30",
        "entry": 80006.7,
        "r": 0.97,
        "res": "T1保本"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1793007900,
        "dt": "2026-10-26 17:45",
        "entry": 80543.0,
        "r": 0.43,
        "res": "T1保本"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（81,847）下方，做多是逆势；在箱体 79,168–84,876 里",
      "tf4h": [
        {
          "title": "箱体下沿",
          "status": "pass",
          "statusText": "成立",
          "text": "箱体下沿 79,168–79,725（10-12 至 10-24），底 79,323 成立 必须"
        },
        {
          "title": "超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "超卖 近 6 根 RSI 最低 31.7（门槛 38），震荡 -26.9 成立 加分"
        },
        {
          "title": "长下影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长下影 10-25 16:00 那根 79%，随后被越过 不成立 加分"
        },
        {
          "title": "通道",
          "status": "fail",
          "statusText": "不成立",
          "text": "通道 只有红带，红带 81,770–82,500，反向 不成立 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内没有 不成立 观察"
        },
        {
          "title": "第三方超卖",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超卖 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 80,250，还没站上 不成立 参考"
        },
        {
          "title": "低点抬高",
          "status": "pass",
          "statusText": "成立",
          "text": "低点抬高 80,074 → 80,210 成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 79,919，还没站上 不成立 参考"
        },
        {
          "title": "双底",
          "status": "pass",
          "statusText": "成立",
          "text": "双底 79,372 → 79,323，RSI 34 → 34 成立 必须"
        },
        {
          "title": "站上 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "站上 EMA21 收 79,891，EMA21 79,852 成立 必须"
        },
        {
          "title": "没追在超买",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超买 RSI 49，震荡 +4 成立 参考"
        }
      ],
      "conclusion": "箱体下沿双底就进，早 5 小时。"
    }
  },
  {
    "id": "T08①",
    "baseId": "T08",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1793165400,
    "bar4hTime": 1793160000,
    "dt": "2026-10-28 13:30",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "AB 分批(50%)",
    "riskAcctPct": 1.0,
    "sizingTag": "A级 1.0%",
    "keyLevelLabel": "箱体上沿 81,279–82,011",
    "keyLevelPrice": 81640,
    "signals": [
      "顺势",
      "叠EMA200",
      "长影线",
      "C批未触发",
      "1H双顶",
      "双顶",
      "背离 81→62",
      "AB触发"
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
    "entry": 80922.0,
    "sl": 81523.0,
    "t1": 79220.0,
    "t1Label": "10/24 4H前低 ($79,220)",
    "t2": 76800.0,
    "t2Label": "跌破箱体等幅延伸 ($76,800)",
    "riskPct": 0.74,
    "rr1": 2.83,
    "rr2": 6.86,
    "status": "LOSS_SL",
    "statusLabel": "止损（仅成交50%）",
    "statusShort": "止损",
    "realizedR": -0.5,
    "singleNewR": -1.0,
    "exitTime": 1793174400,
    "exitDt": "2026-10-28 16:30",
    "exitPrice": 81523.0,
    "note": "先止损一次，再触发时进，赚回来。",
    "charts": {
      "4h": "/trade-charts/T08-4h.webp",
      "15m": "/trade-charts/T08-15m.webp",
      "1h": "/trade-charts/T08-1h.webp"
    },
    "origPlan": {
      "dt": "2026-10-29 08:15",
      "entry": 81220.0,
      "sl": 82020.0,
      "t1": 79220.0,
      "rr1": 2.5,
      "t2": 76800.0,
      "rr2": 5.52,
      "realizedR": 4.01
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "箱体上沿 81,279–82,011",
        "sig": "顺势 · 叠EMA200 · 长影线"
      },
      {
        "tf": "1H",
        "pos": "EMA21 80,677",
        "sig": "C批未触发 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 81,347",
        "sig": "双顶 · 背离 81→62 · AB触发"
      }
    ],
    "tranches": [
      {
        "tag": "AB",
        "w": 0.5,
        "ts": 1793165400,
        "dt": "2026-10-28 13:30",
        "entry": 80922.0,
        "r": -1.0,
        "res": "止损"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（81,664）下方，做空是顺势；在箱体 79,168–82,011 里",
      "tf4h": [
        {
          "title": "箱体上沿",
          "status": "pass",
          "statusText": "成立",
          "text": "箱体上沿 81,279–82,011（10-23 至 10-28），顶 81,791 成立 必须"
        },
        {
          "title": "EMA200",
          "status": "pass",
          "statusText": "成立",
          "text": "EMA200 81,664，插破后收回 成立 加分"
        },
        {
          "title": "超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "超买 近 6 根 RSI 最高 58.5（门槛 62），震荡 +21.8 不成立 加分"
        },
        {
          "title": "长上影",
          "status": "pass",
          "statusText": "成立",
          "text": "长上影 10-28 16:00 那根 67%，影线清楚 成立 加分"
        },
        {
          "title": "通道",
          "status": "pass",
          "statusText": "成立",
          "text": "通道 只有红带，红带 81,770–82,500，同向 成立 观察"
        },
        {
          "title": "指标标签",
          "status": "pass",
          "statusText": "成立",
          "text": "指标标签 24 小时内同向：顺势空 成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 80,934，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 81,177 → 81,791 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "pass",
          "statusText": "成立",
          "text": "颈线 81,347，已跌破 成立 参考"
        },
        {
          "title": "双顶",
          "status": "pass",
          "statusText": "成立",
          "text": "双顶 81,791 → 81,565，RSI 81 → 62 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 81,294，EMA21 81,319 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 51，震荡 -17 成立 参考"
        }
      ],
      "conclusion": "先止损一次，再触发时进，赚回来。"
    }
  },
  {
    "id": "T08②",
    "baseId": "T08",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1793188800,
    "bar4hTime": 1793188800,
    "dt": "2026-10-28 20:00",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "AB+C 分批(100%)",
    "riskAcctPct": 1.0,
    "sizingTag": "A级 1.0%",
    "keyLevelLabel": "箱体上沿 81,279–82,011",
    "keyLevelPrice": 81640,
    "signals": [
      "顺势",
      "叠EMA200",
      "长影线",
      "C批 20:45 过21",
      "1H双顶",
      "双顶",
      "背离 81→62",
      "AB触发"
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
    "entry": 81294.0,
    "sl": 82037.0,
    "t1": 79220.0,
    "t1Label": "10/24 4H前低 ($79,220)",
    "t2": 76800.0,
    "t2Label": "跌破箱体等幅延伸 ($76,800)",
    "riskPct": 0.91,
    "rr1": 2.79,
    "rr2": 6.05,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 3.26,
    "singleNewR": 4.42,
    "exitTime": 1793318400,
    "exitDt": "2026-10-30 08:30",
    "exitPrice": 76800.0,
    "note": "先止损一次，再触发时进，赚回来。",
    "charts": {
      "4h": "/trade-charts/T08-4h.webp",
      "15m": "/trade-charts/T08-15m.webp",
      "1h": "/trade-charts/T08-1h.webp"
    },
    "origPlan": {
      "dt": "2026-10-29 08:15",
      "entry": 81220.0,
      "sl": 82020.0,
      "t1": 79220.0,
      "rr1": 2.5,
      "t2": 76800.0,
      "rr2": 5.52,
      "realizedR": 4.01
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "箱体上沿 81,279–82,011",
        "sig": "顺势 · 叠EMA200 · 长影线"
      },
      {
        "tf": "1H",
        "pos": "EMA21 80,941",
        "sig": "C批 20:45 过21 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 81,347",
        "sig": "双顶 · 背离 81→62 · AB触发"
      }
    ],
    "tranches": [
      {
        "tag": "AB",
        "w": 0.5,
        "ts": 1793188800,
        "dt": "2026-10-28 20:00",
        "entry": 81294.0,
        "r": 4.42,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1793191500,
        "dt": "2026-10-28 20:45",
        "entry": 80741.9,
        "r": 2.11,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（81,664）下方，做空是顺势；在箱体 79,168–82,011 里",
      "tf4h": [
        {
          "title": "箱体上沿",
          "status": "pass",
          "statusText": "成立",
          "text": "箱体上沿 81,279–82,011（10-23 至 10-28），顶 81,791 成立 必须"
        },
        {
          "title": "EMA200",
          "status": "pass",
          "statusText": "成立",
          "text": "EMA200 81,664，插破后收回 成立 加分"
        },
        {
          "title": "超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "超买 近 6 根 RSI 最高 58.5（门槛 62），震荡 +21.8 不成立 加分"
        },
        {
          "title": "长上影",
          "status": "pass",
          "statusText": "成立",
          "text": "长上影 10-28 16:00 那根 67%，影线清楚 成立 加分"
        },
        {
          "title": "通道",
          "status": "pass",
          "statusText": "成立",
          "text": "通道 只有红带，红带 81,770–82,500，同向 成立 观察"
        },
        {
          "title": "指标标签",
          "status": "pass",
          "statusText": "成立",
          "text": "指标标签 24 小时内同向：顺势空 成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 80,934，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 81,177 → 81,791 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "pass",
          "statusText": "成立",
          "text": "颈线 81,347，已跌破 成立 参考"
        },
        {
          "title": "双顶",
          "status": "pass",
          "statusText": "成立",
          "text": "双顶 81,791 → 81,565，RSI 81 → 62 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 81,294，EMA21 81,319 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 51，震荡 -17 成立 参考"
        }
      ],
      "conclusion": "先止损一次，再触发时进，赚回来。"
    }
  },
  {
    "id": "T09",
    "baseId": "T09",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1793400300,
    "bar4hTime": 1793390400,
    "dt": "2026-10-31 06:45",
    "side": "LONG",
    "regime": "4H 逆势",
    "combo": "A+B+C 分批(100%)",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "前低 76,472",
    "keyLevelPrice": 76265,
    "signals": [
      "逆势",
      "超卖",
      "C批 17:45 过21",
      "1H双底",
      "次低",
      "背离 31→39",
      "A/B触发"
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
    "entry": 76931.0,
    "sl": 76031.0,
    "t1": 78800.0,
    "t1Label": "10/30 4H前高 ($78,802)",
    "t2": 80400.0,
    "t2Label": "4H跌破支阻互换 ($80,400)",
    "riskPct": 1.17,
    "rr1": 2.08,
    "rr2": 3.85,
    "status": "WIN_T1_BE",
    "statusLabel": "分批 T1 保本",
    "statusShort": "T1保本",
    "realizedR": 0.7,
    "singleNewR": 1.04,
    "exitTime": 1793635200,
    "exitDt": "2026-11-03 01:45",
    "exitPrice": 76931.0,
    "note": "回踩前低双底就进，早 14 小时。",
    "charts": {
      "4h": "/trade-charts/T09-4h.webp",
      "15m": "/trade-charts/T09-15m.webp",
      "1h": "/trade-charts/T09-1h.webp"
    },
    "origPlan": {
      "dt": "2026-10-31 20:30",
      "entry": 77528.0,
      "sl": 76100.0,
      "t1": 78800.0,
      "rr1": 0.89,
      "t2": 80400.0,
      "rr2": 2.01,
      "realizedR": 0.45
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "前低 76,472",
        "sig": "逆势 · 超卖"
      },
      {
        "tf": "1H",
        "pos": "EMA21 77,559",
        "sig": "C批 17:45 过21 · 1H双底"
      },
      {
        "tf": "15m",
        "pos": "颈线 77,106",
        "sig": "次低 · 背离 31→39 · A/B触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1793400300,
        "dt": "2026-10-31 06:45",
        "entry": 76931.0,
        "r": 1.04,
        "res": "T1保本"
      },
      {
        "tag": "B",
        "w": 0.25,
        "ts": 1793402100,
        "dt": "2026-10-31 07:15",
        "entry": 77122.8,
        "r": 0.77,
        "res": "T1保本"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1793439900,
        "dt": "2026-10-31 17:45",
        "entry": 77421.1,
        "r": 0.5,
        "res": "T1保本"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（81,363）下方，做多是逆势；没有有效箱体",
      "tf4h": [
        {
          "title": "前低",
          "status": "pass",
          "statusText": "成立",
          "text": "前低 76,472（10-30），底 76,281、76,565 成立 必须"
        },
        {
          "title": "超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "超卖 近 6 根 RSI 最低 32.3（门槛 38），震荡 -30.3 成立 加分"
        },
        {
          "title": "长下影",
          "status": "doubt",
          "statusText": "存疑",
          "text": "长下影 10-31 00:00 那根 44%，收盘没回到另一半 存疑 加分"
        },
        {
          "title": "通道",
          "status": "fail",
          "statusText": "不成立",
          "text": "通道 只有红带，红带 79,160–79,900，反向 不成立 观察"
        },
        {
          "title": "指标标签",
          "status": "pass",
          "statusText": "成立",
          "text": "指标标签 24 小时内同向：▲ 成立 观察"
        },
        {
          "title": "第三方超卖",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超卖 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 77,597，还没站上 不成立 参考"
        },
        {
          "title": "低点抬高",
          "status": "fail",
          "statusText": "不成立",
          "text": "低点抬高 76,545 → 76,281 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 77,106，还没站上 不成立 参考"
        },
        {
          "title": "次低",
          "status": "pass",
          "statusText": "成立",
          "text": "次低 76,281 → 76,565，RSI 31 → 39 成立 必须"
        },
        {
          "title": "站上 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "站上 EMA21 收 76,931，EMA21 76,892 成立 必须"
        },
        {
          "title": "没追在超买",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超买 RSI 50，震荡 +11 成立 参考"
        }
      ],
      "conclusion": "回踩前低双底就进，早 14 小时。"
    }
  },
  {
    "id": "T10",
    "baseId": "T10",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1793822400,
    "bar4hTime": 1793822400,
    "dt": "2026-11-05 04:00",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "AB+C 分批(100%)",
    "riskAcctPct": 1.0,
    "sizingTag": "A级 1.0%",
    "keyLevelLabel": "EMA200 80,428",
    "keyLevelPrice": 80434,
    "signals": [
      "顺势",
      "超买",
      "长影线",
      "C批 20:45 过21",
      "次高",
      "背离 79→69",
      "AB触发"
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
    "entry": 79952.0,
    "sl": 81444.0,
    "t1": 77600.0,
    "t1Label": "11/02 4H前低 ($77,600)",
    "t2": 75735.0,
    "t2Label": "11/04 4H前低 ($75,735)",
    "riskPct": 1.87,
    "rr1": 1.58,
    "rr2": 2.83,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 1.95,
    "singleNewR": 2.2,
    "exitTime": 1793880000,
    "exitDt": "2026-11-05 23:45",
    "exitPrice": 75735.0,
    "note": "早 8 小时进，价格更差，少赚。",
    "charts": {
      "4h": "/trade-charts/T10-4h.webp",
      "15m": "/trade-charts/T10-15m.webp",
      "1h": "/trade-charts/T10-1h.webp"
    },
    "origPlan": {
      "dt": "2026-11-05 11:45",
      "entry": 80550.0,
      "sl": 81420.0,
      "t1": 77600.0,
      "rr1": 3.39,
      "t2": 75735.0,
      "rr2": 5.53,
      "realizedR": 4.46
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "EMA200 80,428",
        "sig": "顺势 · 超买 · 长影线"
      },
      {
        "tf": "1H",
        "pos": "EMA21 78,987",
        "sig": "C批 20:45 过21"
      },
      {
        "tf": "15m",
        "pos": "颈线 80,155",
        "sig": "次高 · 背离 79→69 · AB触发"
      }
    ],
    "tranches": [
      {
        "tag": "AB",
        "w": 0.5,
        "ts": 1793822400,
        "dt": "2026-11-05 04:00",
        "entry": 79952.0,
        "r": 2.2,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1793882700,
        "dt": "2026-11-05 20:45",
        "entry": 79670.9,
        "r": 1.69,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（80,428）下方，做空是顺势；没有有效箱体",
      "tf4h": [
        {
          "title": "EMA200",
          "status": "pass",
          "statusText": "成立",
          "text": "EMA200 80,428，插破到 81,161 后收回 成立 必须"
        },
        {
          "title": "旧箱体上沿",
          "status": "pass",
          "statusText": "成立",
          "text": "旧箱体上沿 81,008–81,768（10-24 至 10-29） 成立 加分"
        },
        {
          "title": "超买",
          "status": "pass",
          "statusText": "成立",
          "text": "超买 近 6 根 RSI 最高 66.6（门槛 62），震荡 +25.8 成立 加分"
        },
        {
          "title": "长上影",
          "status": "pass",
          "statusText": "成立",
          "text": "长上影 11-05 00:00 那根 54%，影线清楚 成立 加分"
        },
        {
          "title": "通道",
          "status": "fail",
          "statusText": "不成立",
          "text": "通道 只有绿带，绿带 77,680–78,420，反向 不成立 观察"
        },
        {
          "title": "指标标签",
          "status": "pass",
          "statusText": "成立",
          "text": "指标标签 24 小时内同向：区间回落、▼ 成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 78,841，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 78,688 → 81,161 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "pass",
          "statusText": "成立",
          "text": "颈线 80,155，已跌破 成立 参考"
        },
        {
          "title": "次高",
          "status": "pass",
          "statusText": "成立",
          "text": "次高 81,161 → 80,687，RSI 79 → 69 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 79,952，EMA21 80,059 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 51，震荡 -17 成立 参考"
        }
      ],
      "conclusion": "早 8 小时进，价格更差，少赚。"
    }
  },
  {
    "id": "T11①",
    "baseId": "T11",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1793932200,
    "bar4hTime": 1793923200,
    "dt": "2026-11-06 10:30",
    "side": "LONG",
    "regime": "4H 逆势",
    "combo": "A 分批(25%)",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "箱体下沿 75,511–76,260",
    "keyLevelPrice": 75200,
    "signals": [
      "逆势",
      "超卖",
      "长影线",
      "C批未触发",
      "1H双底",
      "次低",
      "背离 28→45",
      "A触发"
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
    "entry": 76148.0,
    "sl": 74918.0,
    "t1": 77500.0,
    "t1Label": "4H EMA21 ($77,619)",
    "t2": 79500.0,
    "t2Label": "4H支阻互换 ($79,500)",
    "riskPct": 1.62,
    "rr1": 1.1,
    "rr2": 2.73,
    "status": "LOSS_SL",
    "statusLabel": "止损（仅成交25%）",
    "statusShort": "止损",
    "realizedR": -0.25,
    "singleNewR": -1.0,
    "exitTime": 1793966400,
    "exitDt": "2026-11-06 23:00",
    "exitPrice": 74918.0,
    "note": "两次都止损：下跌趋势里抄底。",
    "charts": {
      "4h": "/trade-charts/T11-4h.webp",
      "15m": "/trade-charts/T11-15m.webp",
      "1h": "/trade-charts/T11-1h.webp"
    },
    "origPlan": {
      "dt": "2026-11-06 17:45",
      "entry": 76178.0,
      "sl": 75010.0,
      "t1": 77500.0,
      "rr1": 1.13,
      "t2": 79500.0,
      "rr2": 2.85,
      "realizedR": -1.0
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "箱体下沿 75,511–76,260",
        "sig": "逆势 · 超卖 · 长影线"
      },
      {
        "tf": "1H",
        "pos": "EMA21 77,315",
        "sig": "C批未触发 · 1H双底"
      },
      {
        "tf": "15m",
        "pos": "颈线 76,373",
        "sig": "次低 · 背离 28→45 · A触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1793932200,
        "dt": "2026-11-06 10:30",
        "entry": 76148.0,
        "r": -1.0,
        "res": "止损"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（80,301）下方，做多是逆势；在箱体 75,511–81,787 里",
      "tf4h": [
        {
          "title": "箱体下沿",
          "status": "pass",
          "statusText": "成立",
          "text": "箱体下沿 75,511–76,260（10-28 至 11-05），底 75,166、75,860 成立 必须"
        },
        {
          "title": "超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "超卖 近 6 根 RSI 最低 36.4（门槛 38），震荡 -26.8 成立 加分"
        },
        {
          "title": "长下影",
          "status": "pass",
          "statusText": "成立",
          "text": "长下影 11-06 04:00 那根 74%，影线清楚 成立 加分"
        },
        {
          "title": "通道",
          "status": "fail",
          "statusText": "不成立",
          "text": "通道 只有红带，红带 78,060–78,840，反向 不成立 观察"
        },
        {
          "title": "指标标签",
          "status": "pass",
          "statusText": "成立",
          "text": "指标标签 24 小时内同向：▲ 成立 观察"
        },
        {
          "title": "第三方超卖",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超卖 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 77,394，还没站上 不成立 参考"
        },
        {
          "title": "低点抬高",
          "status": "fail",
          "statusText": "不成立",
          "text": "低点抬高 75,550 → 75,166 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 76,373，还没站上 不成立 参考"
        },
        {
          "title": "次低",
          "status": "pass",
          "statusText": "成立",
          "text": "次低 75,166 → 75,860，RSI 28 → 45 成立 必须"
        },
        {
          "title": "站上 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "站上 EMA21 收 76,148，EMA21 76,121 成立 必须"
        },
        {
          "title": "没追在超买",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超买 RSI 48，震荡 +11 成立 参考"
        }
      ],
      "conclusion": "两次都止损：下跌趋势里抄底。"
    }
  },
  {
    "id": "T11②",
    "baseId": "T11",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1793984400,
    "bar4hTime": 1793980800,
    "dt": "2026-11-07 01:00",
    "side": "LONG",
    "regime": "4H 逆势",
    "combo": "A+C 分批(75%)",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "箱体下沿 75,511–76,260",
    "keyLevelPrice": 75200,
    "signals": [
      "逆势",
      "超卖",
      "长影线",
      "C批 13:45 过21",
      "1H双底",
      "次低",
      "背离 28→45",
      "A触发"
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
    "entry": 75968.0,
    "sl": 74576.0,
    "t1": 77500.0,
    "t1Label": "4H EMA21 ($77,619)",
    "t2": 79500.0,
    "t2Label": "4H支阻互换 ($79,500)",
    "riskPct": 1.83,
    "rr1": 1.1,
    "rr2": 2.54,
    "status": "LOSS_SL",
    "statusLabel": "止损（仅成交75%）",
    "statusShort": "止损",
    "realizedR": -0.75,
    "singleNewR": -1.0,
    "exitTime": 1794168000,
    "exitDt": "2026-11-09 05:45",
    "exitPrice": 74576.0,
    "note": "两次都止损：下跌趋势里抄底。",
    "charts": {
      "4h": "/trade-charts/T11-4h.webp",
      "15m": "/trade-charts/T11-15m.webp",
      "1h": "/trade-charts/T11-1h.webp"
    },
    "origPlan": {
      "dt": "2026-11-06 17:45",
      "entry": 76178.0,
      "sl": 75010.0,
      "t1": 77500.0,
      "rr1": 1.13,
      "t2": 79500.0,
      "rr2": 2.85,
      "realizedR": -1.0
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "箱体下沿 75,511–76,260",
        "sig": "逆势 · 超卖 · 长影线"
      },
      {
        "tf": "1H",
        "pos": "EMA21 76,217",
        "sig": "C批 13:45 过21 · 1H双底"
      },
      {
        "tf": "15m",
        "pos": "颈线 76,373",
        "sig": "次低 · 背离 28→45 · A触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1793984400,
        "dt": "2026-11-07 01:00",
        "entry": 75968.0,
        "r": -1.0,
        "res": "止损"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1794030300,
        "dt": "2026-11-07 13:45",
        "entry": 76034.6,
        "r": -1.0,
        "res": "止损"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（80,301）下方，做多是逆势；在箱体 75,511–81,787 里",
      "tf4h": [
        {
          "title": "箱体下沿",
          "status": "pass",
          "statusText": "成立",
          "text": "箱体下沿 75,511–76,260（10-28 至 11-05），底 75,166、75,860 成立 必须"
        },
        {
          "title": "超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "超卖 近 6 根 RSI 最低 36.4（门槛 38），震荡 -26.8 成立 加分"
        },
        {
          "title": "长下影",
          "status": "pass",
          "statusText": "成立",
          "text": "长下影 11-06 04:00 那根 74%，影线清楚 成立 加分"
        },
        {
          "title": "通道",
          "status": "fail",
          "statusText": "不成立",
          "text": "通道 只有红带，红带 78,060–78,840，反向 不成立 观察"
        },
        {
          "title": "指标标签",
          "status": "pass",
          "statusText": "成立",
          "text": "指标标签 24 小时内同向：▲ 成立 观察"
        },
        {
          "title": "第三方超卖",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超卖 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 77,394，还没站上 不成立 参考"
        },
        {
          "title": "低点抬高",
          "status": "fail",
          "statusText": "不成立",
          "text": "低点抬高 75,550 → 75,166 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 76,373，还没站上 不成立 参考"
        },
        {
          "title": "次低",
          "status": "pass",
          "statusText": "成立",
          "text": "次低 75,166 → 75,860，RSI 28 → 45 成立 必须"
        },
        {
          "title": "站上 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "站上 EMA21 收 76,148，EMA21 76,121 成立 必须"
        },
        {
          "title": "没追在超买",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超买 RSI 48，震荡 +11 成立 参考"
        }
      ],
      "conclusion": "两次都止损：下跌趋势里抄底。"
    }
  },
  {
    "id": "T12",
    "baseId": "T12",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1793997000,
    "bar4hTime": 1793995200,
    "dt": "2026-11-07 04:30",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "A+C 分批(75%)",
    "riskAcctPct": 0.5,
    "sizingTag": "B级 0.5%",
    "keyLevelLabel": "旧箱体下沿（支撑变压力） 76,260–76,472",
    "keyLevelPrice": 76251,
    "signals": [
      "顺势",
      "C批 04:30 过21",
      "1H双顶",
      "次高",
      "RSI 64→51",
      "A触发"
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
    "entry": 75785.0,
    "sl": 76629.0,
    "t1": 74888.0,
    "t1Label": "11/06 4H前低 ($74,888)",
    "t2": 73500.0,
    "t2Label": "箱体破位等幅延伸 ($73,500)",
    "riskPct": 1.11,
    "rr1": 1.06,
    "rr2": 2.71,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 1.42,
    "singleNewR": 1.89,
    "exitTime": 1794168000,
    "exitDt": "2026-11-09 05:45",
    "exitPrice": 73500.0,
    "note": "早 13 个半小时进，价格更差，少赚。",
    "charts": {
      "4h": "/trade-charts/T12-4h.webp",
      "15m": "/trade-charts/T12-15m.webp",
      "1h": "/trade-charts/T12-1h.webp"
    },
    "origPlan": {
      "dt": "2026-11-07 18:00",
      "entry": 76041.0,
      "sl": 76450.0,
      "t1": 74888.0,
      "rr1": 2.82,
      "t2": 73500.0,
      "rr2": 6.21,
      "realizedR": 4.52
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "旧箱体下沿（支撑变压力） 76,260–76,472",
        "sig": "顺势"
      },
      {
        "tf": "1H",
        "pos": "EMA21 76,127",
        "sig": "C批 04:30 过21 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 74,800",
        "sig": "次高 · RSI 64→51 · A触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1793997000,
        "dt": "2026-11-07 04:30",
        "entry": 75785.0,
        "r": 1.89,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1793997000,
        "dt": "2026-11-07 04:30",
        "entry": 75785.0,
        "r": 1.89,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（80,084）下方，做空是顺势；在箱体 75,253–81,787 里",
      "tf4h": [
        {
          "title": "旧箱体下沿（支撑变压力）",
          "status": "pass",
          "statusText": "成立",
          "text": "旧箱体下沿（支撑变压力） 76,260–76,472（10-28 至 11-04），顶 76,354 成立 必须"
        },
        {
          "title": "超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "超买 近 6 根 RSI 最高 39.6（门槛 62），震荡 -21.5 不成立 加分"
        },
        {
          "title": "长上影",
          "status": "doubt",
          "statusText": "存疑",
          "text": "长上影 11-06 08:00 那根 52%，整根振幅偏小 存疑 加分"
        },
        {
          "title": "通道",
          "status": "pass",
          "statusText": "成立",
          "text": "通道 只有红带，红带 77,570–78,310，同向 成立 观察"
        },
        {
          "title": "指标标签",
          "status": "pass",
          "statusText": "成立",
          "text": "指标标签 24 小时内同向：反弹 成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "1H EMA21 76,118，已收盘跌破 成立 参考"
        },
        {
          "title": "高点降低",
          "status": "pass",
          "statusText": "成立",
          "text": "高点降低 76,354 → 76,102 成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 74,800，还没跌破 不成立 参考"
        },
        {
          "title": "次高",
          "status": "pass",
          "statusText": "成立",
          "text": "次高 76,354 → 75,977，RSI 64 → 51 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "edge",
          "statusText": "压线",
          "text": "收破 EMA21 收 75,785，EMA21 75,787，几乎贴线 压线 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 50，震荡 -1 成立 参考"
        }
      ],
      "conclusion": "早 13 个半小时进，价格更差，少赚。"
    }
  },
  {
    "id": "T14",
    "baseId": "T14",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1794434400,
    "bar4hTime": 1794427200,
    "dt": "2026-11-12 06:00",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "A+B+C 分批(100%)",
    "riskAcctPct": 1.0,
    "sizingTag": "A级 1.0%",
    "keyLevelLabel": "前低（支撑变压力） 74,800",
    "keyLevelPrice": 74599,
    "signals": [
      "顺势",
      "叠EMA21",
      "C批 06:45 过21",
      "1H双顶",
      "双顶",
      "背离 69→54",
      "A/B触发"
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
    "entry": 74368.0,
    "sl": 75013.0,
    "t1": 72727.0,
    "t1Label": "11/11 4H前低 ($72,727)",
    "t2": 68500.0,
    "t2Label": "趋势延伸/8月前低上方 ($68,500)",
    "riskPct": 0.87,
    "rr1": 2.54,
    "rr2": 9.09,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 3.95,
    "singleNewR": 5.82,
    "exitTime": 1794542400,
    "exitDt": "2026-11-13 13:00",
    "exitPrice": 68500.0,
    "note": "同一个位置，早半小时进。",
    "charts": {
      "4h": "/trade-charts/T14-4h.webp",
      "15m": "/trade-charts/T14-15m.webp",
      "1h": "/trade-charts/T14-1h.webp"
    },
    "origPlan": {
      "dt": "2026-11-12 06:30",
      "entry": 74088.0,
      "sl": 75010.0,
      "t1": 72727.0,
      "rr1": 1.48,
      "t2": 68500.0,
      "rr2": 6.06,
      "realizedR": 3.77
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "前低（支撑变压力） 74,800",
        "sig": "顺势 · 叠EMA21"
      },
      {
        "tf": "1H",
        "pos": "EMA21 74,111",
        "sig": "C批 06:45 过21 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 74,154",
        "sig": "双顶 · 背离 69→54 · A/B触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1794434400,
        "dt": "2026-11-12 06:00",
        "entry": 74368.0,
        "r": 5.82,
        "res": "T2全盈"
      },
      {
        "tag": "B",
        "w": 0.25,
        "ts": 1794436200,
        "dt": "2026-11-12 06:30",
        "entry": 74087.9,
        "r": 3.76,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1794437100,
        "dt": "2026-11-12 06:45",
        "entry": 73943.3,
        "r": 3.11,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（78,735）下方，做空是顺势；在箱体 72,688–76,192 里",
      "tf4h": [
        {
          "title": "前低（支撑变压力）",
          "status": "pass",
          "statusText": "成立",
          "text": "前低（支撑变压力） 74,800（11-06），顶 74,789 成立 必须"
        },
        {
          "title": "EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "EMA21 74,583，插破后收回 成立 加分"
        },
        {
          "title": "超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "超买 近 6 根 RSI 最高 45.5（门槛 62），震荡 +0.3 不成立 加分"
        },
        {
          "title": "长上影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长上影 11-11 20:00 那根 44%，随后被越过 不成立 加分"
        },
        {
          "title": "通道",
          "status": "pass",
          "statusText": "成立",
          "text": "通道 只有红带，红带 75,120–75,850，同向 成立 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内没有 不成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 74,094，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 74,143 → 74,747 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 74,154，还没跌破 不成立 参考"
        },
        {
          "title": "双顶",
          "status": "pass",
          "statusText": "成立",
          "text": "双顶 74,750 → 74,789，RSI 69 → 54，顶背离 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 74,368，EMA21 74,403 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 51，震荡 -6 成立 参考"
        }
      ],
      "conclusion": "同一个位置，早半小时进。"
    }
  },
  {
    "id": "T15",
    "baseId": "T15",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1794872700,
    "bar4hTime": 1794859200,
    "dt": "2026-11-17 07:45",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "A+C+B 分批(100%)",
    "riskAcctPct": 0.5,
    "sizingTag": "B级 0.5%",
    "keyLevelLabel": "前高 66,123",
    "keyLevelPrice": 66134,
    "signals": [
      "顺势",
      "叠EMA21",
      "长影线",
      "C批 07:45 过21",
      "1H双顶",
      "双顶",
      "RSI 66→65",
      "A/B触发"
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
    "entry": 64846.0,
    "sl": 65852.0,
    "t1": 62000.0,
    "t1Label": "11/15 4H前低 ($62,000)",
    "t2": 59000.0,
    "t2Label": "箱体破位延伸 ($59,000)",
    "riskPct": 1.55,
    "rr1": 2.83,
    "rr2": 5.81,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 3.68,
    "singleNewR": 4.32,
    "exitTime": 1795190400,
    "exitDt": "2026-11-21 00:00",
    "exitPrice": 59000.0,
    "note": "原位置附近没有关键位，不开；等反抽到前高附近再进，扭亏。",
    "charts": {
      "4h": "/trade-charts/T15-4h.webp",
      "15m": "/trade-charts/T15-15m.webp",
      "1h": "/trade-charts/T15-1h.webp"
    },
    "origPlan": {
      "dt": "2026-11-16 20:00",
      "entry": 64050.0,
      "sl": 65260.0,
      "t1": 62000.0,
      "rr1": 1.69,
      "t2": 59000.0,
      "rr2": 4.17,
      "realizedR": -1.0
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "前高 66,123",
        "sig": "顺势 · 叠EMA21 · 长影线"
      },
      {
        "tf": "1H",
        "pos": "EMA21 64,905",
        "sig": "C批 07:45 过21 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 64,067",
        "sig": "双顶 · RSI 66→65 · A/B触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1794872700,
        "dt": "2026-11-17 07:45",
        "entry": 64846.0,
        "r": 4.32,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1794872700,
        "dt": "2026-11-17 07:45",
        "entry": 64846.0,
        "r": 4.32,
        "res": "T2全盈"
      },
      {
        "tag": "B",
        "w": 0.25,
        "ts": 1794932100,
        "dt": "2026-11-18 00:15",
        "entry": 63903.1,
        "r": 1.75,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（75,814）下方，做空是顺势；没有有效箱体",
      "tf4h": [
        {
          "title": "前高",
          "status": "edge",
          "statusText": "压线",
          "text": "前高 66,123（11-15），反抽到 65,647，差 0.7% 压线 必须"
        },
        {
          "title": "超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "超买 近 6 根 RSI 最高 35.7（门槛 62），震荡 -7.5 不成立 加分"
        },
        {
          "title": "长上影",
          "status": "pass",
          "statusText": "成立",
          "text": "长上影 11-16 20:00 那根 69%，影线清楚 成立 加分"
        },
        {
          "title": "通道",
          "status": "pass",
          "statusText": "成立",
          "text": "通道 只有红带，红带 65,920–66,740，同向 成立 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内没有 不成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "edge",
          "statusText": "压线",
          "text": "1H EMA21 64,875，现价刚跌破，还没收盘 压线 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 64,767 → 65,647 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 64,067，还没跌破 不成立 参考"
        },
        {
          "title": "双顶",
          "status": "pass",
          "statusText": "成立",
          "text": "双顶 65,647 → 65,501，RSI 66 → 65 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 64,846，EMA21 65,097 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 44，震荡 -20 成立 参考"
        }
      ],
      "conclusion": "原位置附近没有关键位，不开；等反抽到前高附近再进，扭亏。"
    }
  },
  {
    "id": "T16",
    "baseId": "T16",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1795095000,
    "bar4hTime": 1795089600,
    "dt": "2026-11-19 21:30",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "A+B+C 分批(100%)",
    "riskAcctPct": 0.5,
    "sizingTag": "B级 0.5%",
    "keyLevelLabel": "旧箱体下沿（支撑变压力） 63,877–64,224",
    "keyLevelPrice": 64310,
    "signals": [
      "顺势",
      "叠EMA21",
      "C批 22:45 过21",
      "1H双顶",
      "双顶",
      "RSI 63→58",
      "A/B触发"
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
    "entry": 63671.0,
    "sl": 64559.0,
    "t1": 62000.0,
    "t1Label": "11/15 4H前低 ($62,000)",
    "t2": 58300.0,
    "t2Label": "$65.7k–$62k箱体等幅延伸 ($58,300)",
    "riskPct": 1.39,
    "rr1": 1.88,
    "rr2": 6.04,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 3.54,
    "singleNewR": 3.96,
    "exitTime": 1795190400,
    "exitDt": "2026-11-21 02:45",
    "exitPrice": 58300.0,
    "note": "早 1 小时进，结果差不多。",
    "charts": {
      "4h": "/trade-charts/T16-4h.webp",
      "15m": "/trade-charts/T16-15m.webp",
      "1h": "/trade-charts/T16-1h.webp"
    },
    "origPlan": {
      "dt": "2026-11-19 22:45",
      "entry": 63558.0,
      "sl": 64350.0,
      "t1": 62000.0,
      "rr1": 1.97,
      "t2": 58300.0,
      "rr2": 6.64,
      "realizedR": 4.3
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "旧箱体下沿（支撑变压力） 63,877–64,224",
        "sig": "顺势 · 叠EMA21"
      },
      {
        "tf": "1H",
        "pos": "EMA21 63,610",
        "sig": "C批 22:45 过21 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 63,559",
        "sig": "双顶 · RSI 63→58 · A/B触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1795095000,
        "dt": "2026-11-19 21:30",
        "entry": 63671.0,
        "r": 3.97,
        "res": "T2全盈"
      },
      {
        "tag": "B",
        "w": 0.25,
        "ts": 1795099500,
        "dt": "2026-11-19 22:45",
        "entry": 63558.0,
        "r": 3.4,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1795099500,
        "dt": "2026-11-19 22:45",
        "entry": 63558.0,
        "r": 3.4,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（74,077）下方，做空是顺势；在箱体 61,931–66,123 里",
      "tf4h": [
        {
          "title": "旧箱体下沿（支撑变压力）",
          "status": "pass",
          "statusText": "成立",
          "text": "旧箱体下沿（支撑变压力） 63,877–64,224（11-15 至 11-17），顶 64,055 成立 必须"
        },
        {
          "title": "超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "超买 近 6 根 RSI 最高 42.5（门槛 62），震荡 -3.2 不成立 加分"
        },
        {
          "title": "长上影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长上影 近 6 根没有 不成立 加分"
        },
        {
          "title": "通道",
          "status": "pass",
          "statusText": "成立",
          "text": "通道 只有红带，红带 65,360–66,220，同向 成立 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内没有 不成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 63,537，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 63,278 → 64,055 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 63,559，还没跌破 不成立 参考"
        },
        {
          "title": "双顶",
          "status": "pass",
          "statusText": "成立",
          "text": "双顶 64,055 → 63,948，RSI 63 → 58 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 63,671，EMA21 63,732 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 49，震荡 -12 成立 参考"
        }
      ],
      "conclusion": "早 1 小时进，结果差不多。"
    }
  },
  {
    "id": "T17",
    "baseId": "T17",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1795452300,
    "bar4hTime": 1795449600,
    "dt": "2026-11-24 00:45",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "AB+C 分批(100%)",
    "riskAcctPct": 0.5,
    "sizingTag": "B级 0.5%",
    "keyLevelLabel": "旧箱体下沿（支撑变压力） 63,300–63,877",
    "keyLevelPrice": 64600,
    "signals": [
      "顺势",
      "C批 01:45 过21",
      "次高",
      "背离 81→64",
      "AB触发"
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
    "entry": 62158.0,
    "sl": 64764.0,
    "t1": 58768.0,
    "t1Label": "11/22 4H前低 ($58,768)",
    "t2": 55134.0,
    "t2Label": "11/21 4H大前低 ($55,134)",
    "riskPct": 4.19,
    "rr1": 1.3,
    "rr2": 2.7,
    "status": "WIN_T1_BE",
    "statusLabel": "分批 T1 保本",
    "statusShort": "T1保本",
    "realizedR": 0.56,
    "singleNewR": 0.65,
    "exitTime": 1795766400,
    "exitDt": "2026-11-27 16:15",
    "exitPrice": 62158.0,
    "note": "早 7 小时进，但止损要放很远，少赚。",
    "charts": {
      "4h": "/trade-charts/T17-4h.webp",
      "15m": "/trade-charts/T17-15m.webp",
      "1h": "/trade-charts/T17-1h.webp"
    },
    "origPlan": {
      "dt": "2026-11-24 07:30",
      "entry": 61179.0,
      "sl": 62250.0,
      "t1": 58768.0,
      "rr1": 2.25,
      "t2": 55134.0,
      "rr2": 5.64,
      "realizedR": 1.13
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "旧箱体下沿（支撑变压力） 63,300–63,877",
        "sig": "顺势"
      },
      {
        "tf": "1H",
        "pos": "EMA21 61,710",
        "sig": "C批 01:45 过21"
      },
      {
        "tf": "15m",
        "pos": "颈线 62,586",
        "sig": "次高 · 背离 81→64 · AB触发"
      }
    ],
    "tranches": [
      {
        "tag": "AB",
        "w": 0.5,
        "ts": 1795452300,
        "dt": "2026-11-24 00:45",
        "entry": 62158.0,
        "r": 0.65,
        "res": "T1保本"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1795455900,
        "dt": "2026-11-24 01:45",
        "entry": 61670.9,
        "r": 0.47,
        "res": "T1保本"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（71,074）下方，做空是顺势；没有有效箱体",
      "tf4h": [
        {
          "title": "旧箱体下沿（支撑变压力）",
          "status": "pass",
          "statusText": "成立",
          "text": "旧箱体下沿（支撑变压力） 63,300–63,877（11-15 至 11-17），冲到 64,546 后收回 成立 必须"
        },
        {
          "title": "超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "超买 近 6 根 RSI 最高 59.6（门槛 62），震荡 +18.3 不成立 加分"
        },
        {
          "title": "长上影",
          "status": "doubt",
          "statusText": "存疑",
          "text": "长上影 11-23 20:00 那根 48%，收盘没回到另一半 存疑 加分"
        },
        {
          "title": "通道",
          "status": "fail",
          "statusText": "不成立",
          "text": "通道 只有绿带，绿带 59,370–60,250，反向 不成立 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内没有 不成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 61,623，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 61,862 → 64,546 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "pass",
          "statusText": "成立",
          "text": "颈线 62,586，已跌破 成立 参考"
        },
        {
          "title": "次高",
          "status": "pass",
          "statusText": "成立",
          "text": "次高 64,546 → 63,629，RSI 81 → 64 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 62,158，EMA21 62,459 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 48，震荡 -9 成立 参考"
        }
      ],
      "conclusion": "早 7 小时进，但止损要放很远，少赚。"
    }
  },
  {
    "id": "T18",
    "baseId": "T18",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1795765500,
    "bar4hTime": 1795752000,
    "dt": "2026-11-27 15:45",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "AB 分批(50%)",
    "riskAcctPct": 1.0,
    "sizingTag": "A级 1.0%",
    "keyLevelLabel": "旧箱体下沿（支撑变压力） 61,931–62,009",
    "keyLevelPrice": 62234,
    "signals": [
      "顺势",
      "C批未触发",
      "1H双顶",
      "双顶",
      "背离 72→66",
      "AB触发"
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
    "entry": 61487.0,
    "sl": 62177.0,
    "t1": 59922.0,
    "t1Label": "11/26 4H前低 ($59,922)",
    "t2": 57300.0,
    "t2Label": "11/25 4H前低 ($57,300)",
    "riskPct": 1.12,
    "rr1": 2.27,
    "rr2": 6.07,
    "status": "LOSS_SL",
    "statusLabel": "止损（仅成交50%）",
    "statusShort": "止损",
    "realizedR": -0.5,
    "singleNewR": 4.17,
    "exitTime": 1795766400,
    "exitDt": "2026-11-27 16:15",
    "exitPrice": 62177.0,
    "note": "第一次触发就进，早 4 个半小时。",
    "charts": {
      "4h": "/trade-charts/T18-4h.webp",
      "15m": "/trade-charts/T18-15m.webp",
      "1h": "/trade-charts/T18-1h.webp"
    },
    "origPlan": {
      "dt": "2026-11-27 20:15",
      "entry": 61578.0,
      "sl": 62420.0,
      "t1": 59922.0,
      "rr1": 1.97,
      "t2": 57300.0,
      "rr2": 5.08,
      "realizedR": 3.53
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "旧箱体下沿（支撑变压力） 61,931–62,009",
        "sig": "顺势"
      },
      {
        "tf": "1H",
        "pos": "EMA21 61,019",
        "sig": "C批未触发 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 61,599",
        "sig": "双顶 · 背离 72→66 · AB触发"
      }
    ],
    "tranches": [
      {
        "tag": "AB",
        "w": 0.5,
        "ts": 1795765500,
        "dt": "2026-11-27 15:45",
        "entry": 61487.0,
        "r": -1.0,
        "res": "止损"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（69,007）下方，做空是顺势；没有有效箱体",
      "tf4h": [
        {
          "title": "旧箱体下沿（支撑变压力）",
          "status": "pass",
          "statusText": "成立",
          "text": "旧箱体下沿（支撑变压力） 61,931–62,009（11-15 至 11-19），顶 61,991 成立 必须"
        },
        {
          "title": "超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "超买 近 6 根 RSI 最高 57.9（门槛 62），震荡 +21.8 不成立 加分"
        },
        {
          "title": "长上影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长上影 11-26 16:00 那根 59%，随后被越过 不成立 加分"
        },
        {
          "title": "通道",
          "status": "fail",
          "statusText": "不成立",
          "text": "通道 只有绿带，绿带 59,370–60,250，反向 不成立 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内没有 不成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 60,923，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 60,965 → 61,848 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "pass",
          "statusText": "成立",
          "text": "颈线 61,599，已跌破 成立 参考"
        },
        {
          "title": "双顶",
          "status": "pass",
          "statusText": "成立",
          "text": "双顶 61,991 → 61,874，RSI 72 → 66 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 61,487，EMA21 61,518 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 52，震荡 -12 成立 参考"
        }
      ],
      "conclusion": "第一次触发就进，早 4 个半小时。"
    }
  },
  {
    "id": "T19",
    "baseId": "T19",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1796131800,
    "bar4hTime": 1796126400,
    "dt": "2026-12-01 21:30",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "AB+C 分批(100%)",
    "riskAcctPct": 1.0,
    "sizingTag": "A级 1.0%",
    "keyLevelLabel": "前高 61,620",
    "keyLevelPrice": 61500,
    "signals": [
      "顺势",
      "C批 04:45 过21",
      "1H双顶",
      "双顶",
      "背离 72→62",
      "AB触发"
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
    "entry": 60877.0,
    "sl": 61670.0,
    "t1": 57873.0,
    "t1Label": "12/01 4H前低 ($57,873)",
    "t2": 55134.0,
    "t2Label": "11/21 4H大前低 ($55,134)",
    "riskPct": 1.3,
    "rr1": 3.79,
    "rr2": 7.25,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 4.44,
    "singleNewR": 5.52,
    "exitTime": 1796284800,
    "exitDt": "2026-12-03 17:30",
    "exitPrice": 55134.0,
    "note": "前高双顶就进，早 7 小时。",
    "charts": {
      "4h": "/trade-charts/T19-4h.webp",
      "15m": "/trade-charts/T19-15m.webp",
      "1h": "/trade-charts/T19-1h.webp"
    },
    "origPlan": {
      "dt": "2026-12-02 04:45",
      "entry": 60484.0,
      "sl": 61680.0,
      "t1": 57873.0,
      "rr1": 2.18,
      "t2": 55134.0,
      "rr2": 4.47,
      "realizedR": 3.33
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "前高 61,620",
        "sig": "顺势"
      },
      {
        "tf": "1H",
        "pos": "EMA21 60,343",
        "sig": "C批 04:45 过21 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 61,126",
        "sig": "双顶 · 背离 72→62 · AB触发"
      }
    ],
    "tranches": [
      {
        "tag": "AB",
        "w": 0.5,
        "ts": 1796131800,
        "dt": "2026-12-01 21:30",
        "entry": 60877.0,
        "r": 5.52,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1796157900,
        "dt": "2026-12-02 04:45",
        "entry": 60484.1,
        "r": 3.36,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（66,912）下方，做空是顺势；没有有效箱体",
      "tf4h": [
        {
          "title": "前高",
          "status": "pass",
          "statusText": "成立",
          "text": "前高 61,620（11-26），顶 61,485 成立 必须"
        },
        {
          "title": "超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "超买 近 6 根 RSI 最高 59.4（门槛 62），震荡 +23.9 不成立 加分"
        },
        {
          "title": "长上影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长上影 近 6 根没有 不成立 加分"
        },
        {
          "title": "通道",
          "status": "fail",
          "statusText": "不成立",
          "text": "通道 只有绿带，绿带 59,370–60,250，反向 不成立 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内反向：▲、顺势多 不成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 60,284，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 60,730 → 61,468 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "pass",
          "statusText": "成立",
          "text": "颈线 61,126，已跌破 成立 参考"
        },
        {
          "title": "双顶",
          "status": "pass",
          "statusText": "成立",
          "text": "双顶 61,485 → 61,385，RSI 72 → 62 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 60,877，EMA21 61,020 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 47，震荡 -18 成立 参考"
        }
      ],
      "conclusion": "前高双顶就进，早 7 小时。"
    }
  },
  {
    "id": "T22",
    "baseId": "T22",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1796843700,
    "bar4hTime": 1796832000,
    "dt": "2026-12-10 03:15",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "AB+C 分批(100%)",
    "riskAcctPct": 0.5,
    "sizingTag": "B级 0.5%",
    "keyLevelLabel": "前低（支撑变压力） 50,810",
    "keyLevelPrice": 50847,
    "signals": [
      "顺势",
      "C批 09:45 过21",
      "双顶",
      "背离 81→70",
      "AB触发"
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
    "entry": 49635.0,
    "sl": 51225.0,
    "t1": 47500.0,
    "t1Label": "4H EMA21回踩位 ($47,500)",
    "t2": 46201.0,
    "t2Label": "12/09 4H前低 ($46,201)",
    "riskPct": 3.2,
    "rr1": 1.34,
    "rr2": 2.16,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 1.29,
    "singleNewR": 1.75,
    "exitTime": 1796990400,
    "exitDt": "2026-12-11 22:30",
    "exitPrice": 46201.0,
    "note": "第一次触发就进，早 6 小时。",
    "charts": {
      "4h": "/trade-charts/T22-4h.webp",
      "15m": "/trade-charts/T22-15m.webp",
      "1h": "/trade-charts/T22-1h.webp"
    },
    "origPlan": {
      "dt": "2026-12-10 09:15",
      "entry": 49532.0,
      "sl": 51260.0,
      "t1": 47500.0,
      "rr1": 1.18,
      "t2": 46201.0,
      "rr2": 1.93,
      "realizedR": 1.55
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "前低（支撑变压力） 50,810",
        "sig": "顺势"
      },
      {
        "tf": "1H",
        "pos": "EMA21 49,153",
        "sig": "C批 09:45 过21"
      },
      {
        "tf": "15m",
        "pos": "颈线 50,356",
        "sig": "双顶 · 背离 81→70 · AB触发"
      }
    ],
    "tranches": [
      {
        "tag": "AB",
        "w": 0.5,
        "ts": 1796843700,
        "dt": "2026-12-10 03:15",
        "entry": 49635.0,
        "r": 1.75,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1796867100,
        "dt": "2026-12-10 09:45",
        "entry": 48840.8,
        "r": 0.83,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（60,247）下方，做空是顺势；没有有效箱体",
      "tf4h": [
        {
          "title": "前低（支撑变压力）",
          "status": "pass",
          "statusText": "成立",
          "text": "前低（支撑变压力） 50,810（12-03），顶 51,072、51,015 成立 必须"
        },
        {
          "title": "超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "超买 近 6 根 RSI 最高 61.7（门槛 62），震荡 +26.0 不成立 加分"
        },
        {
          "title": "长上影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长上影 12-09 16:00 那根 54%，随后被越过 不成立 加分"
        },
        {
          "title": "通道",
          "status": "pass",
          "statusText": "成立",
          "text": "通道 上红下绿，红带 50,400–51,470、绿带 45,720–46,810，同向 成立 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内没有 不成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 49,081，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 47,810 → 51,072 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "pass",
          "statusText": "成立",
          "text": "颈线 50,356，已跌破 成立 参考"
        },
        {
          "title": "双顶",
          "status": "pass",
          "statusText": "成立",
          "text": "双顶 51,072 → 51,015，RSI 81 → 70 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 49,635，EMA21 50,345 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 40，震荡 -26 成立 参考"
        }
      ],
      "conclusion": "第一次触发就进，早 6 小时。"
    }
  },
  {
    "id": "T23",
    "baseId": "T23",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1797152400,
    "bar4hTime": 1797148800,
    "dt": "2026-12-13 17:00",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "A+B+C 分批(100%)",
    "riskAcctPct": 1.0,
    "sizingTag": "A级 1.0%",
    "keyLevelLabel": "前高 48,747",
    "keyLevelPrice": 48764,
    "signals": [
      "顺势",
      "超买",
      "C批 18:45 过21",
      "1H双顶",
      "双顶",
      "背离 76→71",
      "A/B触发"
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
    "entry": 48231.0,
    "sl": 48880.0,
    "t1": 45650.0,
    "t1Label": "12/11 4H前低 ($45,650)",
    "t2": 42550.0,
    "t2Label": "箱体等幅延伸/12/06支撑 ($42,550)",
    "riskPct": 1.35,
    "rr1": 3.98,
    "rr2": 8.75,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 4.26,
    "singleNewR": 6.36,
    "exitTime": 1797436800,
    "exitDt": "2026-12-17 00:30",
    "exitPrice": 42550.0,
    "note": "前高双顶就进，早 1 小时。",
    "charts": {
      "4h": "/trade-charts/T23-4h.webp",
      "15m": "/trade-charts/T23-15m.webp",
      "1h": "/trade-charts/T23-1h.webp"
    },
    "origPlan": {
      "dt": "2026-12-13 18:15",
      "entry": 47816.0,
      "sl": 48920.0,
      "t1": 45650.0,
      "rr1": 1.96,
      "t2": 42550.0,
      "rr2": 4.77,
      "realizedR": 3.37
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "前高 48,747",
        "sig": "顺势 · 超买"
      },
      {
        "tf": "1H",
        "pos": "EMA21 47,988",
        "sig": "C批 18:45 过21 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 48,096",
        "sig": "双顶 · 背离 76→71 · A/B触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1797152400,
        "dt": "2026-12-13 17:00",
        "entry": 48231.0,
        "r": 6.37,
        "res": "T2全盈"
      },
      {
        "tag": "B",
        "w": 0.25,
        "ts": 1797156000,
        "dt": "2026-12-13 18:00",
        "entry": 48054.6,
        "r": 4.79,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1797158700,
        "dt": "2026-12-13 18:45",
        "entry": 47667.7,
        "r": 2.94,
        "res": "T2全盈"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（57,771）下方，做空是顺势；没有有效箱体",
      "tf4h": [
        {
          "title": "前高",
          "status": "pass",
          "statusText": "成立",
          "text": "前高 48,747（12-07），顶 48,712 成立 必须"
        },
        {
          "title": "超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "超买 近 6 根 RSI 最高 57.2（门槛 62），震荡 +24.2 不成立 加分"
        },
        {
          "title": "长上影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长上影 12-13 04:00 那根 52%，随后被越过 不成立 加分"
        },
        {
          "title": "通道",
          "status": "doubt",
          "statusText": "存疑",
          "text": "通道 上红下绿，红带 50,400–51,470、绿带 45,720–46,810，中性 存疑 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内没有 不成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "pass",
          "statusText": "成立",
          "text": "第三方超买 24 小时内有 成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 47,968，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 48,168 → 48,734 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 48,096，还没跌破 不成立 参考"
        },
        {
          "title": "双顶",
          "status": "pass",
          "statusText": "成立",
          "text": "双顶 48,712 → 48,660，RSI 76 → 71 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 48,231，EMA21 48,334 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 48，震荡 -16 成立 参考"
        }
      ],
      "conclusion": "前高双顶就进，早 1 小时。"
    }
  },
  {
    "id": "T24",
    "baseId": "T24",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1797447600,
    "bar4hTime": 1797436800,
    "dt": "2026-12-17 03:00",
    "side": "LONG",
    "regime": "4H 逆势",
    "combo": "AB+C 分批(100%)",
    "riskAcctPct": 0.5,
    "sizingTag": "逆势 0.5%",
    "keyLevelLabel": "12-06 起涨区 42,000–42,520",
    "keyLevelPrice": 42512,
    "signals": [
      "逆势",
      "超卖",
      "C批 05:45 过21",
      "1H双底",
      "双底",
      "背离 24→31",
      "AB触发"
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
    "entry": 43381.0,
    "sl": 42339.0,
    "t1": 46185.0,
    "t1Label": "12/15 4H前高 ($46,185)",
    "t2": 48748.0,
    "t2Label": "12/13 4H箱体上沿 ($48,748)",
    "riskPct": 2.4,
    "rr1": 2.69,
    "rr2": 5.15,
    "status": "WIN_T2",
    "statusLabel": "分批 T2 全盈",
    "statusShort": "T2全盈",
    "realizedR": 2.3,
    "singleNewR": 3.92,
    "exitTime": 1797969600,
    "exitDt": "2026-12-23 06:00",
    "exitPrice": 48748.0,
    "note": "双底后不等 1H 就进，早 2 小时。",
    "charts": {
      "4h": "/trade-charts/T24-4h.webp",
      "15m": "/trade-charts/T24-15m.webp",
      "1h": "/trade-charts/T24-1h.webp"
    },
    "origPlan": {
      "dt": "2026-12-17 05:15",
      "entry": 43959.0,
      "sl": 42350.0,
      "t1": 46185.0,
      "rr1": 1.38,
      "t2": 48748.0,
      "rr2": 2.98,
      "realizedR": 0.69
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "12-06 起涨区 42,000–42,520",
        "sig": "逆势 · 超卖"
      },
      {
        "tf": "1H",
        "pos": "EMA21 43,921",
        "sig": "C批 05:45 过21 · 1H双底"
      },
      {
        "tf": "15m",
        "pos": "颈线 43,125",
        "sig": "双底 · 背离 24→31 · AB触发"
      }
    ],
    "tranches": [
      {
        "tag": "AB",
        "w": 0.5,
        "ts": 1797447600,
        "dt": "2026-12-17 03:00",
        "entry": 43381.0,
        "r": 3.92,
        "res": "T2全盈"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1797457500,
        "dt": "2026-12-17 05:45",
        "entry": 43960.4,
        "r": 0.69,
        "res": "T1保本"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（55,600）下方，做多是逆势；没有有效箱体",
      "tf4h": [
        {
          "title": "12-06 起涨区",
          "status": "edge",
          "statusText": "压线",
          "text": "12-06 起涨区 42,000–42,520，底 42,466；不是前低，前低在 40,762 压线 必须"
        },
        {
          "title": "超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "超卖 近 6 根 RSI 最低 29.7（门槛 38），震荡 -33.7 成立 加分"
        },
        {
          "title": "长下影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长下影 12-16 12:00 那根 49%，随后被越过 不成立 加分"
        },
        {
          "title": "通道",
          "status": "fail",
          "statusText": "不成立",
          "text": "通道 只有红带，红带 46,469–47,500，反向 不成立 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内没有 不成立 观察"
        },
        {
          "title": "第三方超卖",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超卖 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 43,936，还没站上 不成立 参考"
        },
        {
          "title": "低点抬高",
          "status": "fail",
          "statusText": "不成立",
          "text": "低点抬高 44,100 → 43,366 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "pass",
          "statusText": "成立",
          "text": "颈线 43,125，已站上 成立 参考"
        },
        {
          "title": "双底",
          "status": "pass",
          "statusText": "成立",
          "text": "双底 42,516 → 42,466，RSI 24 → 31，底背离 成立 必须"
        },
        {
          "title": "站上 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "站上 EMA21 收 43,381，EMA21 43,106 成立 必须"
        },
        {
          "title": "没追在超买",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超买 RSI 55，震荡 +16 成立 参考"
        }
      ],
      "conclusion": "双底后不等 1H 就进，早 2 小时。"
    }
  },
  {
    "id": "T25",
    "baseId": "T25",
    "symbol": "BTC",
    "source": "REVIEW",
    "ts": 1797675300,
    "bar4hTime": 1797667200,
    "dt": "2026-12-19 18:15",
    "side": "SHORT",
    "regime": "4H 顺势",
    "combo": "A+B+C 分批(100%)",
    "riskAcctPct": 1.0,
    "sizingTag": "A级 1.0%",
    "keyLevelLabel": "旧箱体下沿（支撑变压力） 47,364–47,407",
    "keyLevelPrice": 47478,
    "signals": [
      "顺势",
      "超买",
      "C批 10:45 过21",
      "1H双顶",
      "次高",
      "背离 67→52",
      "A/B触发"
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
    "entry": 46981.0,
    "sl": 47612.0,
    "t1": 45883.0,
    "t1Label": "4H EMA21 ($45,883)",
    "t2": 43826.0,
    "t2Label": "12/18 4H前低 ($43,826)",
    "riskPct": 1.34,
    "rr1": 1.74,
    "rr2": 5.0,
    "status": "WIN_T1_BE",
    "statusLabel": "分批 T1 保本",
    "statusShort": "T1保本",
    "realizedR": 0.55,
    "singleNewR": 0.87,
    "exitTime": 1797782400,
    "exitDt": "2026-12-21 02:45",
    "exitPrice": 46981.0,
    "note": "改成第一次触发就进，比上次复核的 08:00 早 14 小时，少赚 0.18R。",
    "charts": {
      "4h": "/trade-charts/T25-4h.webp",
      "15m": "/trade-charts/T25-15m.webp",
      "1h": "/trade-charts/T25-1h.webp"
    },
    "origPlan": {
      "dt": "2026-12-20 02:00",
      "entry": 46741.0,
      "sl": 47620.0,
      "t1": 45883.0,
      "rr1": 0.98,
      "t2": 43826.0,
      "rr2": 3.32,
      "realizedR": 0.49
    },
    "tfTable": [
      {
        "tf": "4H",
        "pos": "旧箱体下沿（支撑变压力） 47,364–47,407",
        "sig": "顺势 · 超买"
      },
      {
        "tf": "1H",
        "pos": "EMA21 46,402",
        "sig": "C批 10:45 过21 · 1H双顶"
      },
      {
        "tf": "15m",
        "pos": "颈线 46,833",
        "sig": "次高 · 背离 67→52 · A/B触发"
      }
    ],
    "tranches": [
      {
        "tag": "A",
        "w": 0.25,
        "ts": 1797675300,
        "dt": "2026-12-19 18:15",
        "entry": 46981.0,
        "r": 0.87,
        "res": "T1保本"
      },
      {
        "tag": "B",
        "w": 0.25,
        "ts": 1797700500,
        "dt": "2026-12-20 01:15",
        "entry": 46768.4,
        "r": 0.52,
        "res": "T1保本"
      },
      {
        "tag": "C",
        "w": 0.5,
        "ts": 1797734700,
        "dt": "2026-12-20 10:45",
        "entry": 46647.3,
        "r": 0.4,
        "res": "T1保本"
      }
    ],
    "review": {
      "tf4hSummary": "大方向偏空：进场价在 EMA200（54,084）下方，做空是顺势；没有有效箱体",
      "tf4h": [
        {
          "title": "旧箱体下沿（支撑变压力）",
          "status": "pass",
          "statusText": "成立",
          "text": "旧箱体下沿（支撑变压力） 47,364–47,407（12-12 至 12-14），顶 47,470 成立 必须"
        },
        {
          "title": "超买",
          "status": "edge",
          "statusText": "压线",
          "text": "超买 近 6 根 RSI 最高 62.0（门槛 62），震荡 +27.5 压线 加分"
        },
        {
          "title": "长上影",
          "status": "fail",
          "statusText": "不成立",
          "text": "长上影 12-19 04:00 那根 58%，随后被越过 不成立 加分"
        },
        {
          "title": "通道",
          "status": "pass",
          "statusText": "成立",
          "text": "通道 只有红带，红带 46,469–47,500，同向 成立 观察"
        },
        {
          "title": "指标标签",
          "status": "fail",
          "statusText": "不成立",
          "text": "指标标签 24 小时内没有 不成立 观察"
        },
        {
          "title": "第三方超买",
          "status": "fail",
          "statusText": "不成立",
          "text": "第三方超买 24 小时内没有 不成立 观察"
        }
      ],
      "tf1h": [
        {
          "title": "1H EMA21",
          "status": "fail",
          "statusText": "不成立",
          "text": "1H EMA21 46,328，还没跌破 不成立 参考"
        },
        {
          "title": "高点降低",
          "status": "fail",
          "statusText": "不成立",
          "text": "高点降低 47,273 → 47,470 不成立 参考"
        }
      ],
      "tf15m": [
        {
          "title": "颈线",
          "status": "fail",
          "statusText": "不成立",
          "text": "颈线 46,833，还没跌破 不成立 参考"
        },
        {
          "title": "次高",
          "status": "pass",
          "statusText": "成立",
          "text": "次高 47,470 → 47,077，RSI 67 → 52 成立 必须"
        },
        {
          "title": "收破 EMA21",
          "status": "pass",
          "statusText": "成立",
          "text": "收破 EMA21 收 46,981，EMA21 46,997 成立 必须"
        },
        {
          "title": "没追在超卖",
          "status": "pass",
          "statusText": "成立",
          "text": "没追在超卖 RSI 52，震荡 -9 成立 参考"
        }
      ],
      "conclusion": "改成第一次触发就进，比上次复核的 08:00 早 14 小时，少赚 0.18R。"
    }
  }
];
