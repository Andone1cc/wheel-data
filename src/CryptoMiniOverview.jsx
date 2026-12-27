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
 * 紧凑型近 135 根 K 线走势缩略副图（Canvas 高清 Retina 渲染）
 * 目的：手机/桌面放大看局部 K 线时，一眼看清近 100-150 根大波段趋势、EMA21/EMA200 与当前视野位置。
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
  showKeyLevels = false,
  majorLevels4h = [],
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

    // 让 EMA21 尽量落入视野，EMA200 仅在合理距离内参与纵轴延展，防止极端远距压缩 K 线
    const span = hi - lo;
    for (const b of bars) {
      const v21 = e21Map.get(b.time);
      if (Number.isFinite(v21) && v21 <= hi + span * 0.15 && v21 >= lo - span * 0.15) {
        if (v21 > hi) hi = v21;
        if (v21 < lo) lo = v21;
      }
      const v200 = e200Map.get(b.time);
      if (Number.isFinite(v200) && v200 <= hi + span * 0.25 && v200 >= lo - span * 0.25) {
        if (v200 > hi) hi = v200;
        if (v200 < lo) lo = v200;
      }
    }

    const pad = Math.max((hi - lo) * 0.1, bars[bars.length - 1].close * 0.002);
    return {
      bars,
      count,
      startOffset,
      e21Map,
      e200Map,
      minP: lo - pad,
      maxP: hi + pad,
      rawHigh: Math.max(...bars.map((b) => b.high)),
      rawLow: Math.min(...bars.map((b) => b.low)),
      firstTime: bars[0].time,
      lastTime: bars[bars.length - 1].time,
      lastClose: bars[bars.length - 1].close,
    };
  }, [candles, ema21, ema200]);

  const height = mobileMode ? 94 : 106;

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
      const padRight = mobileMode ? 52 : 60;
      const padTop = 18;
      const padBot = 6;
      const plotW = Math.max(40, w - padLeft - padRight);
      const plotH = Math.max(30, h - padTop - padBot);

      const { bars, count, e21Map, e200Map, minP, maxP, rawHigh, rawLow, lastClose } = sliceData;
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
          ctx.fillStyle = isLight ? 'rgba(245, 183, 49, 0.13)' : 'rgba(245, 183, 49, 0.10)';
          ctx.fillRect(rx0, padTop - 2, Math.max(3, rx1 - rx0), plotH + 4);
          ctx.strokeStyle = isLight ? 'rgba(217, 119, 6, 0.32)' : 'rgba(245, 183, 49, 0.30)';
          ctx.lineWidth = 1;
          ctx.strokeRect(rx0 + 0.5, padTop - 1.5, Math.max(2, rx1 - rx0 - 1), plotH + 3);
        }
      }

      // 2) 若开启「4H 关键位」且当前在 4H，叠加暗色 1px 水平参考线
      if (showKeyLevels && timeframe === '4h' && Array.isArray(majorLevels4h)) {
        const roleColors = {
          RES: isLight ? 'rgba(220, 38, 38, 0.32)' : 'rgba(248, 113, 113, 0.35)',
          SUP: isLight ? 'rgba(5, 150, 105, 0.32)' : 'rgba(52, 211, 153, 0.35)',
          FLIP: isLight ? 'rgba(180, 83, 9, 0.34)' : 'rgba(245, 183, 49, 0.36)',
        };
        ctx.save();
        for (const lv of majorLevels4h) {
          if (!Number.isFinite(lv.price) || lv.price < minP || lv.price > maxP) continue;
          const y = Math.round(yAt(lv.price)) + 0.5;
          ctx.strokeStyle = roleColors[lv.role] || roleColors.FLIP;
          ctx.lineWidth = 1;
          ctx.setLineDash(lv.role === 'FLIP' ? [] : [3, 3]);
          ctx.beginPath();
          ctx.moveTo(padLeft, y);
          ctx.lineTo(padLeft + plotW, y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 3) 135 根迷你 K 线（影线 + 实体）
      const bodyW = Math.max(1.2, Math.min(4.2, step * 0.66));
      for (let i = 0; i < count; i += 1) {
        const b = bars[i];
        const up = b.close >= b.open;
        const color = up ? '#26a69a' : '#ef5350';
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
        drawLine(e21Map, isLight ? '#10b981' : '#6ee7b7', 1.15);
        drawLine(e200Map, isLight ? '#dc2626' : '#f85e5e', 1.25);
      }

      // 5) 开单小圆点（快速看清近 135 根波段上所有开单点位）
      if (Array.isArray(trades) && trades.length && tradeTfSec > 0) {
        const timeToIdx = new Map(bars.map((b, idx) => [b.time, idx]));
        for (const t of trades) {
          const barT = tradeTfSec === 14400 ? t.bar4hTime : Math.floor(t.ts / tradeTfSec) * tradeTfSec;
          const idx = timeToIdx.get(barT);
          if (idx == null) continue;
          const b = bars[idx];
          const isShort = t.side === 'SHORT';
          const cx = xAt(idx);
          const cy = isShort ? Math.max(padTop + 3, yAt(b.high) - 3) : Math.min(padTop + plotH - 3, yAt(b.low) + 3);
          ctx.fillStyle = t.status === 'OPEN' || t.status === 'OPEN_T1'
            ? '#f5b731'
            : t.realizedR > 0 ? '#2dd4bf' : '#f87171';
          ctx.beginPath();
          ctx.arc(cx, cy, 2.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 6) 最新价水平虚线 + 右侧高低/现价刻度
      const yLast = Math.round(yAt(lastClose)) + 0.5;
      ctx.save();
      ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.25)' : 'rgba(226, 232, 240, 0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, yLast);
      ctx.lineTo(padLeft + plotW, yLast);
      ctx.stroke();
      ctx.restore();

      // 右侧分隔线与精简价格标签
      ctx.strokeStyle = isLight ? '#e2e8f0' : 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft + plotW + 0.5, 0);
      ctx.lineTo(padLeft + plotW + 0.5, h);
      ctx.stroke();

      ctx.font = '500 9.5px "IBM Plex Mono", ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const axisX = padLeft + plotW + 5;
      const mutedText = isLight ? '#64748b' : '#94a3b8';
      ctx.fillStyle = mutedText;
      ctx.fillText(formatCryptoPrice(rawHigh, symbol), axisX, padTop + 4);
      ctx.fillText(formatCryptoPrice(rawLow, symbol), axisX, padTop + plotH - 4);

      // 现价胶囊（仅在不与高低点重叠时绘制，防叠字）
      const clampLastY = Math.max(padTop + 15, Math.min(padTop + plotH - 15, yLast));
      ctx.fillStyle = isLight ? '#0f172a' : '#e2e8f0';
      ctx.fillText(formatCryptoPrice(lastClose, symbol), axisX, clampLastY);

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
  }, [sliceData, height, theme, mobileMode, showEma, showKeyLevels, timeframe, majorLevels4h, trades, tradeTfSec, visibleTimeRange, symbol]);

  if (!sliceData) return null;

  const handleClick = (e) => {
    if (!onSelectBarIndex || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const padLeft = 6;
    const padRight = mobileMode ? 52 : 60;
    const plotW = Math.max(40, rect.width - padLeft - padRight);
    const relX = e.clientX - rect.left - padLeft;
    if (relX < 0 || relX > plotW) return;
    const localIdx = Math.max(0, Math.min(sliceData.count - 1, Math.floor((relX / plotW) * sliceData.count)));
    // 映射到主图完整显示数组里的逻辑索引
    const displayStart = Math.max(0, (fullDisplayCount || candles.length) - sliceData.count);
    onSelectBarIndex(displayStart + localIdx);
  };

  return (
    <div
      ref={wrapRef}
      className={`crypto-mini-overview${mobileMode ? ' is-mobile' : ''}`}
      style={{ height }}
      onClick={handleClick}
      title="点击缩略图任意位置，将主图视野定位到对应波段"
      role="region"
      aria-label={`近 ${sliceData.count} 根 ${timeframe.toUpperCase()} K 线走势概览`}
    >
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
      <div className="crypto-mini-overview-tag">
        <b>{timeframe.toUpperCase()} 走势概览</b>
        <span>近 {sliceData.count} 根 ({fmtShortDate(sliceData.firstTime)}–{fmtShortDate(sliceData.lastTime)})</span>
      </div>
    </div>
  );
}
