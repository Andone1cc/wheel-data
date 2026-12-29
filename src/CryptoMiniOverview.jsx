import React, { useEffect, useMemo, useRef } from 'react';
import { formatCryptoPrice } from './cryptoQuant.js';

const OVERVIEW_BARS = 135;

function fmtShortDate(sec) {
  if (!Number.isFinite(sec)) return '';
  const d = new Date((sec + 8 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCMonth() + 1}/${pad(d.getUTCDate())}`;
}

/**
 * 提取近 135 根 K 线内的交替波段高低点（自适应 ZigZag），用于绘制清晰的高低点结构连线
 */
function buildOverviewZigZag(bars) {
  if (!Array.isArray(bars) || bars.length < 12) return [];
  const ranges = bars.map((b) => (b.high - b.low) / Math.max(b.close, 1e-9)).sort((a, b) => a - b);
  const medRange = ranges[Math.floor(ranges.length / 2)] || 0.008;
  const revPct = Math.max(0.006, Math.min(0.032, medRange * 2.1));

  const pts = [];
  let dir = 0; // 1 = seeking high, -1 = seeking low
  let extIdx = 0;

  for (let i = 1; i < bars.length; i += 1) {
    const b = bars[i];
    if (dir === 0) {
      if (b.high >= bars[extIdx].low * (1 + revPct)) {
        pts.push({ kind: 'L', idx: extIdx, price: bars[extIdx].low });
        dir = 1;
        extIdx = i;
      } else if (b.low <= bars[extIdx].high * (1 - revPct)) {
        pts.push({ kind: 'H', idx: extIdx, price: bars[extIdx].high });
        dir = -1;
        extIdx = i;
      } else if (b.high > bars[extIdx].high) {
        extIdx = i;
      }
    } else if (dir === 1) {
      if (b.high > bars[extIdx].high) {
        extIdx = i;
      } else if (b.low <= bars[extIdx].high * (1 - revPct)) {
        pts.push({ kind: 'H', idx: extIdx, price: bars[extIdx].high });
        dir = -1;
        extIdx = i;
      }
    } else {
      if (b.low < bars[extIdx].low) {
        extIdx = i;
      } else if (b.high >= bars[extIdx].low * (1 + revPct)) {
        pts.push({ kind: 'L', idx: extIdx, price: bars[extIdx].low });
        dir = 1;
        extIdx = i;
      }
    }
  }
  if (dir !== 0) {
    pts.push({
      kind: dir === 1 ? 'H' : 'L',
      idx: extIdx,
      price: dir === 1 ? bars[extIdx].high : bars[extIdx].low,
    });
  }
  return pts;
}

/**
 * 近 135 根 K 线走势概览副图（Canvas 高清 Retina 渲染）
 * 展示：迷你 K 线 + 波段高低点连线 + 4H 关键位水平线与简短文字标注 + EMA21/EMA200 + 当前视野高亮框 + 开单圆点。
 * 点击缩略图任意位置可将主图视野平滑定位至对应区域。
 */
export default function CryptoMiniOverview({
  candles = [],
  ema21 = [],
  ema200 = [],
  timeframe = '4h',
  symbol = 'BTC',
  theme = 'dark',
  mobileMode = false,
  showEma = true,
  majorLevels4h = [],
  replayInfo = null, // { startTime, time, confirmedAt, badge }
  highlightLevelPrice = null,
  refPrice = null,
  trades = [],
  tradeTfSec = 14400,
  visibleTimeRange = null, // { fromTime, toTime }
  onSelectBarIndex = null, // (displayBarIndexFromStartOfFullDisplay) => void
  fullDisplayCount = 0,
}) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);

  const sliceData = useMemo(() => {
    if (!Array.isArray(candles) || candles.length < 10) return null;
    const count = Math.min(OVERVIEW_BARS, candles.length);
    const startOffset = candles.length - count;
    const bars = candles.slice(startOffset);
    const e21Map = new Map((ema21 || []).map((x) => [x.time, x.value]));
    const e200Map = new Map((ema200 || []).map((x) => [x.time, x.value]));

    let hi = -Infinity;
    let lo = Infinity;
    for (const b of bars) {
      if (b.high > hi) hi = b.high;
      if (b.low < lo) lo = b.low;
    }
    if (!(hi > lo)) return null;

    const rawHigh = hi;
    const rawLow = lo;
    const span = hi - lo;

    // 让临近的 EMA21 / EMA200 与 4H 关键位自然落入视野（不把极远价位硬塞进来压缩 K 线）
    for (const b of bars) {
      const v21 = e21Map.get(b.time);
      if (Number.isFinite(v21) && v21 <= rawHigh + span * 0.14 && v21 >= rawLow - span * 0.14) {
        if (v21 > hi) hi = v21;
        if (v21 < lo) lo = v21;
      }
      const v200 = e200Map.get(b.time);
      if (Number.isFinite(v200) && v200 <= rawHigh + span * 0.22 && v200 >= rawLow - span * 0.22) {
        if (v200 > hi) hi = v200;
        if (v200 < lo) lo = v200;
      }
    }
    const rolePrefix = { RES: '压', SUP: '撑', FLIP: '换' };
    const roleCounter = { RES: 0, SUP: 0, FLIP: 0 };
    const codedLevels = (Array.isArray(majorLevels4h) ? majorLevels4h : [])
      .filter((lv) => Number.isFinite(lv?.price))
      .map((lv) => {
        const role = lv.role === 'RES' || lv.role === 'SUP' ? lv.role : 'FLIP';
        roleCounter[role] += 1;
        return { ...lv, _role: role, _code: lv.code || `${rolePrefix[role]}${roleCounter[role]}` };
      });
    const visibleLevels = codedLevels.filter(
      (lv) => lv.price <= rawHigh + span * 0.14 && lv.price >= rawLow - span * 0.14
    );
    for (const lv of visibleLevels) {
      if (lv.price > hi) hi = lv.price;
      if (lv.price < lo) lo = lv.price;
    }

    const pad = Math.max((hi - lo) * 0.11, bars[bars.length - 1].close * 0.002);
    const zigzag = buildOverviewZigZag(bars);
    return {
      bars,
      count,
      startOffset,
      e21Map,
      e200Map,
      visibleLevels,
      zigzag,
      minP: lo - pad,
      maxP: hi + pad,
      rawHigh,
      rawLow,
      firstTime: bars[0].time,
      lastTime: bars[bars.length - 1].time,
      lastClose: bars[bars.length - 1].close,
    };
  }, [candles, ema21, ema200, majorLevels4h]);

  const height = mobileMode ? 138 : 156;

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas || !sliceData) return undefined;

    const draw = () => {
      const w = Math.max(240, Math.floor(wrap.clientWidth));
      const h = height;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);

      const isLight = theme === 'light';
      ctx.fillStyle = isLight ? '#ffffff' : '#0b111d';
      ctx.fillRect(0, 0, w, h);

      const padLeft = 6;
      const padRight = mobileMode ? 76 : 86;
      const padTop = 20;
      const padBot = 8;
      const plotW = Math.max(40, w - padLeft - padRight);
      const plotH = Math.max(40, h - padTop - padBot);

      const { bars, count, e21Map, e200Map, visibleLevels, zigzag, minP, maxP, rawHigh, rawLow, lastClose } = sliceData;
      const rangeP = Math.max(maxP - minP, 1e-9);
      const step = plotW / count;
      const xAt = (i) => padLeft + (i + 0.5) * step;
      const yAt = (p) => padTop + ((maxP - p) / rangeP) * plotH;

      // 1) 主图当前可见视野高亮带
      if (visibleTimeRange && Number.isFinite(visibleTimeRange.fromTime) && Number.isFinite(visibleTimeRange.toTime)) {
        let i0 = 0;
        while (i0 < count && bars[i0].time < visibleTimeRange.fromTime) i0 += 1;
        let i1 = count - 1;
        while (i1 >= 0 && bars[i1].time > visibleTimeRange.toTime) i1 -= 1;
        if (i1 >= i0) {
          const rx0 = padLeft + i0 * step;
          const rx1 = padLeft + (i1 + 1) * step;
          ctx.fillStyle = isLight ? 'rgba(245, 183, 49, 0.11)' : 'rgba(245, 183, 49, 0.08)';
          ctx.fillRect(rx0, padTop - 2, Math.max(3, rx1 - rx0), plotH + 4);
          ctx.strokeStyle = isLight ? 'rgba(217, 119, 6, 0.28)' : 'rgba(245, 183, 49, 0.26)';
          ctx.lineWidth = 1;
          ctx.strokeRect(rx0 + 0.5, padTop - 1.5, Math.max(2, rx1 - rx0 - 1), plotH + 3);
        }
      }

      // 2) 4H 关键位水平线（暗红压力 / 暗绿支撑 / 暗黄支阻互换：淡色形成区间 + 中心触发线；弱化远端与形成点）
      const roleBandColors = {
        RES: isLight ? 'rgba(220, 38, 38, 0.06)' : 'rgba(248, 113, 113, 0.07)',
        SUP: isLight ? 'rgba(5, 150, 105, 0.06)' : 'rgba(52, 211, 153, 0.07)',
        FLIP: isLight ? 'rgba(180, 83, 9, 0.06)' : 'rgba(245, 183, 49, 0.07)',
      };
      const roleLineColors = {
        RES: isLight ? 'rgba(220, 38, 38, 0.50)' : 'rgba(248, 113, 113, 0.54)',
        SUP: isLight ? 'rgba(5, 150, 105, 0.50)' : 'rgba(52, 211, 153, 0.54)',
        FLIP: isLight ? 'rgba(180, 83, 9, 0.52)' : 'rgba(245, 183, 49, 0.56)',
      };
      const roleTextColors = {
        RES: isLight ? '#b91c1c' : '#fca5a5',
        SUP: isLight ? '#047857' : '#6ee7b7',
        FLIP: isLight ? '#a16207' : '#fcd34d',
      };
      const anchorRefPrice = Number.isFinite(refPrice) && refPrice > 0 ? refPrice : lastClose;
      const aboveNearest = visibleLevels
        .filter((lv) => lv.price >= anchorRefPrice)
        .sort((a, b) => a.price - b.price)[0] || null;
      const belowNearest = visibleLevels
        .filter((lv) => lv.price < anchorRefPrice)
        .sort((a, b) => b.price - a.price)[0] || null;
      const firstBarTime = bars[0].time;
      const lastBarTime = bars[count - 1].time;
      const barStepSec = count >= 2 ? Math.max(60, bars[1].time - bars[0].time) : 14400;
      const mapTouchIdx = (pt) => {
        if (!Number.isFinite(pt?.time) || pt.time > lastBarTime || pt.time + 14400 <= firstBarTime) return -1;
        if (barStepSec >= 14400) {
          let exact = bars.findIndex((b) => b.time === pt.time);
          if (exact < 0 && pt.time >= firstBarTime) exact = bars.findIndex((b) => b.time >= pt.time);
          return exact;
        }
        let bestIdx = -1;
        let bestVal = pt.kind === 'H' ? -Infinity : Infinity;
        for (let i = 0; i < count; i += 1) {
          const b = bars[i];
          if (b.time < pt.time) continue;
          if (b.time >= pt.time + 14400) break;
          const v = pt.kind === 'H' ? b.high : b.low;
          if (pt.kind === 'H' ? v > bestVal : v < bestVal) {
            bestVal = v;
            bestIdx = i;
          }
        }
        return bestIdx;
      };

      const levelYs = [];
      const levelTouchDots = [];
      const ringStroke = isLight ? '#ffffff' : '#0b111d';
      ctx.save();
      for (const lv of visibleLevels) {
        const y = Math.round(yAt(lv.price)) + 0.5;
        if (y < padTop - 4 || y > padTop + plotH + 4) continue;
        const role = lv._role;
        const code = lv._code;
        const isHighlighted = Number.isFinite(highlightLevelPrice) && Math.abs(lv.price - highlightLevelPrice) / Math.max(lv.price, 1e-9) < 0.0005;
        const isNearest = lv === aboveNearest || lv === belowNearest;
        const distPct = anchorRefPrice > 0 ? Math.abs(lv.price - anchorRefPrice) / anchorRefPrice : 0;
        const isFar = !isHighlighted && !isNearest && distPct > 0.05;

        const touches = Array.isArray(lv.touches)
          ? [...lv.touches].filter((pt) => Number.isFinite(pt?.time)).sort((a, b) => a.time - b.time)
          : [];
        const originTs = touches.length ? touches[0].time : firstBarTime;
        let startX = padLeft;
        let originInWin = false;
        if (originTs > firstBarTime) {
          const oi = mapTouchIdx(touches[0]);
          if (oi < 0) continue;
          startX = xAt(oi);
          originInWin = true;
        }

        // 淡色形成区间（bandLow ~ bandHigh，仅供参考）
        if (Number.isFinite(lv.bandLow) && Number.isFinite(lv.bandHigh) && lv.bandHigh > lv.bandLow) {
          const yTop = Math.max(padTop, yAt(lv.bandHigh));
          const yBot = Math.min(padTop + plotH, yAt(lv.bandLow));
          if (yBot - yTop >= 1) {
            ctx.save();
            ctx.globalAlpha = isFar ? 0.4 : 1;
            ctx.fillStyle = roleBandColors[role] || roleBandColors.FLIP;
            ctx.fillRect(startX, yTop, padLeft + plotW - startX, yBot - yTop);
            ctx.restore();
          }
        }

        ctx.save();
        ctx.globalAlpha = isFar ? 0.38 : (isHighlighted ? 1 : 0.88);
        ctx.strokeStyle = roleLineColors[role];
        ctx.lineWidth = isHighlighted ? 1.5 : 1;
        ctx.setLineDash(role === 'FLIP' ? [] : [3, 3]);
        ctx.beginPath();
        ctx.moveTo(startX, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();

        if (originInWin) {
          ctx.setLineDash([]);
          ctx.strokeStyle = roleTextColors[role];
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.round(startX) + 0.5, y - 2.5);
          ctx.lineTo(Math.round(startX) + 0.5, y + 2.5);
          ctx.stroke();
        }
        ctx.restore();

        for (const pt of touches) {
          const ti = mapTouchIdx(pt);
          if (ti < 0) continue;
          const tx = xAt(ti);
          const ty = Math.max(padTop + 2, Math.min(padTop + plotH - 2, yAt(pt.price)));
          levelTouchDots.push({ tx, ty, color: roleTextColors[role], alpha: isHighlighted ? 0.95 : (isFar ? 0.25 : 0.45), r: isHighlighted ? 2.4 : 1.7 });
        }

        levelYs.push({ lv, y, code, role, isHighlighted, isNearest, isFar, distPct });
      }
      ctx.restore();

      // 3) 135 根迷你 K 线（柔和透明度让波段连线更清晰）
      const bodyW = Math.max(1.2, Math.min(4.2, step * 0.64));
      for (let i = 0; i < count; i += 1) {
        const b = bars[i];
        const up = b.close >= b.open;
        const color = up ? 'rgba(38, 166, 154, 0.82)' : 'rgba(239, 83, 80, 0.82)';
        const cx = xAt(i);
        const yH = yAt(b.high);
        const yL = yAt(b.low);
        const yO = yAt(b.open);
        const yC = yAt(b.close);

        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, yH);
        ctx.lineTo(cx, yL);
        ctx.stroke();

        const top = Math.min(yO, yC);
        const bh = Math.max(1, Math.abs(yC - yO));
        ctx.fillStyle = color;
        ctx.fillRect(cx - bodyW / 2, top, bodyW, bh);
      }

      // 3b) 4H 关键位形成点弱化圆点（仅高亮位明显，其余低对比不挡 K 线）
      if (levelTouchDots.length) {
        ctx.save();
        for (const d of levelTouchDots) {
          ctx.globalAlpha = d.alpha;
          ctx.fillStyle = d.color;
          ctx.strokeStyle = ringStroke;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.arc(d.tx, d.ty, d.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4) EMA21（浅绿）与 EMA200（鲜红）
      if (showEma) {
        const drawLine = (map, color, lw) => {
          ctx.save();
          ctx.beginPath();
          ctx.rect(padLeft, padTop - 2, plotW, plotH + 4);
          ctx.clip();
          ctx.strokeStyle = color;
          ctx.lineWidth = lw;
          ctx.beginPath();
          let started = false;
          for (let i = 0; i < count; i += 1) {
            const v = map.get(bars[i].time);
            if (!Number.isFinite(v)) {
              started = false;
              continue;
            }
            const x = xAt(i);
            const y = yAt(v);
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else {
              ctx.lineTo(x, y);
            }
          }
          ctx.stroke();
          ctx.restore();
        };
        drawLine(e21Map, isLight ? 'rgba(16, 185, 129, 0.72)' : 'rgba(110, 231, 183, 0.68)', 1.1);
        drawLine(e200Map, isLight ? 'rgba(220, 38, 38, 0.78)' : 'rgba(248, 94, 94, 0.78)', 1.25);
      }

      // 5) 波段高低点连线（ZigZag 结构折线 + 拐点小圆点）
      if (zigzag.length >= 2) {
        ctx.save();
        ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.62)' : 'rgba(226, 232, 240, 0.68)';
        ctx.lineWidth = 1.35;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        zigzag.forEach((pt, idx) => {
          const x = xAt(pt.idx);
          const y = yAt(pt.price);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();

        // 在拐点画微型红/绿圆点标识波段顶/底
        for (const pt of zigzag) {
          const x = xAt(pt.idx);
          const y = yAt(pt.price);
          ctx.fillStyle = pt.kind === 'H' ? '#f87171' : '#3dd68c';
          ctx.beginPath();
          ctx.arc(x, y, 2.0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 6) 开单小圆点（快速看清近 135 根波段上所有开单点位）
      if (Array.isArray(trades) && trades.length && tradeTfSec > 0) {
        const timeToIdx = new Map(bars.map((b, idx) => [b.time, idx]));
        for (const t of trades) {
          const barT = tradeTfSec === 14400 ? t.bar4hTime : Math.floor(t.ts / tradeTfSec) * tradeTfSec;
          const idx = timeToIdx.get(barT);
          if (idx == null) continue;
          const b = bars[idx];
          const isShort = t.side === 'SHORT';
          const cx = xAt(idx);
          const cy = isShort ? Math.max(padTop + 4, yAt(b.high) - 4) : Math.min(padTop + plotH - 4, yAt(b.low) + 4);
          const isProbe = Boolean(t.isCounterProbe);
          ctx.fillStyle = t.status === 'OPEN' || t.status === 'OPEN_T1'
            ? (isProbe ? '#a78bfa' : '#f5b731')
            : t.realizedR > 0 ? '#2dd4bf' : '#f87171';
          ctx.strokeStyle = isLight ? '#ffffff' : '#0b111d';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(cx, cy, isProbe ? 2.3 : 2.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      // 7) 当前价短虚线（仅从最后一根 K 线连至右侧轴，不穿过历史 K 线）
      const lastBar = bars[count - 1];
      const yLast = Math.round(yAt(lastClose)) + 0.5;
      const lastColor = lastBar.close >= lastBar.open ? '#26a69a' : '#ef5350';
      ctx.save();
      ctx.strokeStyle = lastColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(xAt(count - 1), yLast);
      ctx.lineTo(padLeft + plotW, yLast);
      ctx.stroke();
      ctx.restore();

      // 8) 右侧独立价格轴栏：4H 关键位短标签（上/换/下 + 价格）+ 当前价胶囊，完全在 K 线外侧零遮挡
      ctx.strokeStyle = isLight ? '#e2e8f0' : 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft + plotW + 0.5, 0);
      ctx.lineTo(padLeft + plotW + 0.5, h);
      ctx.stroke();

      const axisX = padLeft + plotW + 4;
      const axisW = padRight - 6;
      const usedAxisYs = [];

      // 先画当前价胶囊（最高优先级）
      const curPriceY = Math.max(10, Math.min(h - 10, yLast));
      usedAxisYs.push(curPriceY);
      ctx.save();
      ctx.fillStyle = lastColor;
      ctx.fillRect(axisX - 2, curPriceY - 6.5, axisW + 2, 13);
      ctx.font = '600 9.5px "IBM Plex Mono", ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(formatCryptoPrice(lastClose, symbol), axisX + 1, curPriceY + 0.5);
      ctx.restore();

      // 再按「高亮 > 最近关键位 > 距现价由近及远 > 分数」优先级放置 4H 关键位短标签，确保最近关键位优先防遮挡
      ctx.save();
      ctx.font = '600 9px "IBM Plex Mono", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const labelPrio = (item) => (item.isHighlighted ? 1000 : 0) + (item.isNearest ? 500 : 0) - (item.distPct * 100) + (item.lv.score || 0) * 0.2;
      const byPrio = [...levelYs].sort((a, b) => labelPrio(b) - labelPrio(a));
      for (const { lv, y, code, role, isFar } of byPrio) {
        let ty = Math.max(9, Math.min(h - 9, y));
        // 若与现价胶囊仅差 1~3px，向远离现价方向微移以完整露出核心关键位（如上沿 50,874）
        if (Math.abs(ty - curPriceY) < 12.5) {
          const tryAbove = curPriceY - 13;
          const tryBelow = curPriceY + 13;
          ty = ty <= curPriceY
            ? (tryAbove >= 9 ? tryAbove : tryBelow)
            : (tryBelow <= h - 9 ? tryBelow : tryAbove);
          ty = Math.max(9, Math.min(h - 9, ty));
        }
        if (Math.abs(ty - curPriceY) < 11.5) continue;
        if (usedAxisYs.some((uy) => Math.abs(uy - ty) < 11.5)) continue;
        usedAxisYs.push(ty);
        // 左侧短连接刻度线指向水平关键位
        ctx.globalAlpha = isFar ? 0.55 : 1;
        ctx.strokeStyle = roleLineColors[role] || roleLineColors.FLIP;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft + plotW, Math.round(y) + 0.5);
        ctx.lineTo(axisX - 1, Math.round(ty) + 0.5);
        ctx.stroke();

        ctx.fillStyle = roleTextColors[role] || roleTextColors.FLIP;
        const pTxt = formatCryptoPrice(lv.price, symbol).replace(/\.0+$/, '');
        ctx.fillText(`${code} ${pTxt}`, axisX, ty + 0.5);
      }
      ctx.globalAlpha = 1;

      // 若顶部/底部无关键位标签占用，则补上波段极值参考价
      const mutedText = isLight ? '#64748b' : '#94a3b8';
      ctx.fillStyle = mutedText;
      ctx.font = '500 9px "IBM Plex Mono", ui-monospace, monospace';
      if (!usedAxisYs.some((uy) => Math.abs(uy - 10) < 12)) {
        ctx.fillText(formatCryptoPrice(rawHigh, symbol).replace(/\.0+$/, ''), axisX, 10);
      }
      if (!usedAxisYs.some((uy) => Math.abs(uy - (h - 9)) < 12)) {
        ctx.fillText(formatCryptoPrice(rawLow, symbol).replace(/\.0+$/, ''), axisX, h - 9);
      }
      ctx.restore();

      ctx.restore();
    };

    draw();
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => draw());
      ro.observe(wrap);
    }
    return () => {
      if (ro) ro.disconnect();
    };
  }, [sliceData, height, theme, mobileMode, showEma, timeframe, trades, tradeTfSec, visibleTimeRange, symbol, highlightLevelPrice, refPrice]);

  if (!sliceData) return null;

  const handleClick = (e) => {
    if (!onSelectBarIndex || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const padLeft = 6;
    const padRight = mobileMode ? 76 : 86;
    const plotW = Math.max(40, rect.width - padLeft - padRight);
    const relX = e.clientX - rect.left - padLeft;
    if (relX < 0 || relX > plotW) return;
    const localIdx = Math.max(0, Math.min(sliceData.count - 1, Math.floor((relX / plotW) * sliceData.count)));
    const displayStart = Math.max(0, (fullDisplayCount || candles.length) - sliceData.count);
    onSelectBarIndex(displayStart + localIdx);
  };

  return (
    <div
      ref={wrapRef}
      className={`crypto-mini-overview${mobileMode ? ' is-mobile' : ''}${replayInfo ? ' is-replay' : ''}`}
      style={{ height }}
      onClick={handleClick}
      title="点击缩略图任意位置，将主图视野定位到对应波段"
      role="region"
      aria-label={`近 ${sliceData.count} 根 ${timeframe.toUpperCase()} K 线走势概览`}
    >
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
      <div className="crypto-mini-overview-tag">
        <b>{timeframe.toUpperCase()} 走势概览</b>
        {replayInfo ? (
          <span className="cmo-replay-pill">历史复盘 · 波段起点 {fmtShortDate(replayInfo.startTime)} 关键位</span>
        ) : (
          <span>近 {sliceData.count} 根 ({fmtShortDate(sliceData.firstTime)}–{fmtShortDate(sliceData.lastTime)})</span>
        )}
      </div>
    </div>
  );
}
