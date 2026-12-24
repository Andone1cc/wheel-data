import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const DEFAULT_CLOUD_URL = 'https://wheel-data.vercel.app';
const PRODUCT_ORDER = ['IM', 'IC', 'IF', 'IH'];
const ROLE_LABELS = ['当月', '下月', '下季', '隔季'];

function getApiBase() {
  if (typeof window === 'undefined') return DEFAULT_CLOUD_URL;
  const host = window.location?.hostname || '';
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.vercel.app')) return '';
  try {
    return localStorage.getItem('whl-cloud-url') || DEFAULT_CLOUD_URL;
  } catch {
    return DEFAULT_CLOUD_URL;
  }
}

const fmt = (v, d = 2) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const fmtPct = (v, d = 2, plus = true) => (v == null || !Number.isFinite(Number(v)) ? '—' : `${plus && Number(v) > 0 ? '+' : ''}${Number(v).toFixed(d)}%`);
const fmtWan = (cny) => (cny == null || !Number.isFinite(Number(cny)) ? '—' : `¥${(Number(cny) / 10000).toFixed(1)}万`);

function percentileTone(pct) {
  if (pct == null) return { label: '—', color: 'var(--dim)', bg: 'rgba(148,163,184,0.12)' };
  if (pct >= 70) return { label: `${pct}% 分位 · 贴水偏厚`, color: '#3dd68c', bg: 'rgba(61,214,140,0.14)' };
  if (pct >= 40) return { label: `${pct}% 分位 · 中性适中`, color: '#f5b731', bg: 'rgba(245,183,49,0.14)' };
  return { label: `${pct}% 分位 · 贴水偏薄`, color: '#94a3b8', bg: 'rgba(148,163,184,0.12)' };
}

/* ── 期限结构曲线 SVG（当月 → 下月 → 下季 → 隔季） ── */
function TermStructureChart({ products, activeCode, metric, showAll4, theme }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const codes = showAll4 ? PRODUCT_ORDER : ['IM', 'IC'];
  const isLight = theme === 'light';

  const seriesList = useMemo(() => {
    return codes
      .map((code) => {
        const p = products?.[code];
        if (!p?.contracts?.length) return null;
        const vals = p.contracts.map((c) => {
          if (metric === 'annual') return c.annualDiscountPct;
          if (metric === 'basisPct') return c.basisPct;
          return c.basis;
        });
        return { code, name: p.name, color: p.color, contracts: p.contracts, vals };
      })
      .filter(Boolean);
  }, [products, codes, metric]);

  const allVals = seriesList.flatMap((s) => s.vals.filter((v) => Number.isFinite(v)));
  if (!allVals.length) {
    return <div className="fut-chart-empty">暂无期限结构数据</div>;
  }

  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const pad = Math.max((rawMax - rawMin) * 0.22, metric === 'basis' ? 25 : 1.2);
  const minY = metric === 'annual' ? Math.min(0, rawMin - pad * 0.6) : rawMin - pad;
  const maxY = metric === 'annual' ? Math.max(12, rawMax + pad) : Math.max(0, rawMax + pad * 0.6);

  const W = 540;
  const H = 250;
  const M = { top: 24, right: 26, bottom: 38, left: 50 };
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;

  const xOf = (i) => M.left + (i / 3) * plotW;
  const yOf = (v) => M.top + ((maxY - v) / Math.max(1e-6, maxY - minY)) * plotH;

  const yTicks = 4;
  const gridColor = isLight ? 'rgba(148,163,184,0.22)' : 'rgba(148,163,184,0.10)';
  const labelColor = isLight ? '#64748b' : '#94a3b8';

  const activeContracts = products?.[activeCode]?.contracts || seriesList[0]?.contracts || [];

  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} className="fut-svg-chart" onMouseLeave={() => setHoverIdx(null)}>
        {/* 横向网格线 */}
        {Array.from({ length: yTicks + 1 }).map((_, idx) => {
          const val = maxY - (idx / yTicks) * (maxY - minY);
          const y = yOf(val);
          return (
            <g key={idx}>
              <line x1={M.left} y1={y} x2={W - M.right} y2={y} stroke={gridColor} strokeDasharray="3 3" />
              <text x={M.left - 8} y={y + 3.5} textAnchor="end" fontSize="10" fill={labelColor} fontFamily="IBM Plex Mono, monospace">
                {metric === 'basis' ? val.toFixed(0) : `${val.toFixed(1)}%`}
              </text>
            </g>
          );
        })}

        {/* 10% 高性价比参考线（年化贴水模式） */}
        {metric === 'annual' && maxY >= 10 && minY <= 10 && (
          <g>
            <line x1={M.left} y1={yOf(10)} x2={W - M.right} y2={yOf(10)} stroke="rgba(61,214,140,0.45)" strokeDasharray="4 4" />
            <text x={W - M.right} y={yOf(10) - 4} textAnchor="end" fontSize="9.5" fill="#3dd68c" fontFamily="IBM Plex Mono, monospace">
              10% 强贴水线
            </text>
          </g>
        )}

        {/* 悬停竖线 */}
        {hoverIdx != null && (
          <line x1={xOf(hoverIdx)} y1={M.top} x2={xOf(hoverIdx)} y2={H - M.bottom} stroke="rgba(245,183,49,0.45)" strokeWidth="1" strokeDasharray="3 3" />
        )}

        {/* 各品种曲线 */}
        {seriesList.map((s) => {
          const pts = s.vals
            .map((v, i) => (Number.isFinite(v) ? `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}` : null))
            .filter(Boolean)
            .join(' ');
          const isFocus = s.code === activeCode || (!showAll4 && (s.code === 'IM' || s.code === 'IC'));
          return (
            <g key={s.code}>
              <polyline
                fill="none"
                stroke={s.color}
                strokeWidth={s.code === activeCode ? 2.6 : isFocus ? 2 : 1.4}
                strokeOpacity={isFocus ? 0.95 : 0.55}
                points={pts}
              />
              {s.vals.map((v, i) => {
                if (!Number.isFinite(v)) return null;
                const cx = xOf(i);
                const cy = yOf(v);
                const isHov = hoverIdx === i;
                const labelOffset = s.code === 'IM' ? -9 : s.code === 'IC' ? 14 : -9;
                return (
                  <g key={i}>
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isHov ? 5.2 : s.code === activeCode ? 4 : 3.2}
                      fill={s.color}
                      stroke={isLight ? '#fff' : '#0b111d'}
                      strokeWidth="1.5"
                    />
                    {(s.code === 'IM' || s.code === 'IC' || isHov) && (
                      <text
                        x={cx}
                        y={cy + labelOffset}
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight={s.code === activeCode ? '700' : '500'}
                        fill={s.color}
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        {metric === 'basis' ? v.toFixed(0) : `${v.toFixed(1)}%`}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* X 轴月份标签 + 透明热区 */}
        {ROLE_LABELS.map((role, i) => {
          const c = activeContracts[i];
          const x = xOf(i);
          return (
            <g key={role}>
              <text x={x} y={H - 18} textAnchor="middle" fontSize="10.5" fontWeight="600" fill={hoverIdx === i ? '#f5b731' : labelColor}>
                {role}
              </text>
              {c && (
                <text x={x} y={H - 5} textAnchor="middle" fontSize="9.5" fill={labelColor} fontFamily="IBM Plex Mono, monospace">
                  {c.month.slice(2)} ({c.dte}d)
                </text>
              )}
              <rect
                x={x - plotW / 6}
                y={M.top}
                width={plotW / 3}
                height={plotH + 30}
                fill="transparent"
                style={{ cursor: 'crosshair' }}
                onMouseEnter={() => setHoverIdx(i)}
              />
            </g>
          );
        })}
      </svg>

      {/* 底部图例 / 悬浮读数 */}
      <div className="fut-chart-foot">
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          {seriesList.map((s) => {
            const idx = hoverIdx ?? 3;
            const c = s.contracts[idx];
            return (
              <span key={s.code} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                <span style={{ width: 9, height: 9, borderRadius: 99, background: s.color, display: 'inline-block' }} />
                <strong style={{ color: 'var(--ink)' }}>{s.code}</strong>
                {c && (
                  <span style={{ color: 'var(--dim)', fontFamily: 'IBM Plex Mono, monospace' }}>
                    {c.role} {metric === 'basis' ? `${fmt(c.basis, 1)}点` : metric === 'basisPct' ? fmtPct(c.basisPct, 2) : `${fmt(c.annualDiscountPct, 2)}%`}
                  </span>
                )}
              </span>
            );
          })}
        </div>
        <span style={{ fontSize: 10.5, color: 'var(--faint)' }}>
          {hoverIdx != null ? `查看 ${ROLE_LABELS[hoverIdx]} 合约` : '默认显示隔季读数 · 悬停查看各月'}
        </span>
      </div>
    </div>
  );
}

/* ── 历史年化贴水走势图 SVG（近 106 日下季 / 47 日隔季） ── */
function BasisHistoryChart({ products, activeCode, roleKey, comparePair, theme }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const isLight = theme === 'light';

  const primaryProd = products?.[activeCode];
  const primaryHist = primaryProd?.history?.[roleKey] || [];
  const secondaryCode = comparePair ? (activeCode === 'IM' ? 'IC' : 'IM') : null;
  const secondaryProd = secondaryCode ? products?.[secondaryCode] : null;
  const secondaryMap = useMemo(() => {
    const m = new Map();
    (secondaryProd?.history?.[roleKey] || []).forEach((pt) => m.set(pt.date, pt));
    return m;
  }, [secondaryProd, roleKey]);

  const stats = primaryProd?.stats?.[roleKey] || null;

  if (primaryHist.length < 2) {
    return <div className="fut-chart-empty">暂无历史贴水曲线数据</div>;
  }

  const allVals = [
    ...primaryHist.map((x) => x.annualDiscountPct),
    ...(comparePair ? primaryHist.map((x) => secondaryMap.get(x.date)?.annualDiscountPct) : []),
  ].filter((v) => Number.isFinite(v));

  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const pad = Math.max((rawMax - rawMin) * 0.16, 1.0);
  const minY = Math.floor((rawMin - pad) * 2) / 2;
  const maxY = Math.ceil((rawMax + pad) * 2) / 2;

  const W = 540;
  const H = 250;
  const M = { top: 20, right: 20, bottom: 32, left: 46 };
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;
  const n = primaryHist.length;

  const xOf = (i) => M.left + (i / Math.max(1, n - 1)) * plotW;
  const yOf = (v) => M.top + ((maxY - v) / Math.max(1e-6, maxY - minY)) * plotH;

  const primaryPoints = primaryHist.map((pt, i) => `${xOf(i).toFixed(1)},${yOf(pt.annualDiscountPct).toFixed(1)}`).join(' ');
  const areaPath = `M ${xOf(0).toFixed(1)},${(H - M.bottom).toFixed(1)} L ${primaryHist
    .map((pt, i) => `${xOf(i).toFixed(1)},${yOf(pt.annualDiscountPct).toFixed(1)}`)
    .join(' L ')} L ${xOf(n - 1).toFixed(1)},${(H - M.bottom).toFixed(1)} Z`;

  const secondaryPoints = comparePair
    ? primaryHist
        .map((pt, i) => {
          const sp = secondaryMap.get(pt.date);
          return sp && Number.isFinite(sp.annualDiscountPct) ? `${xOf(i).toFixed(1)},${yOf(sp.annualDiscountPct).toFixed(1)}` : null;
        })
        .filter(Boolean)
        .join(' ')
    : '';

  const gridColor = isLight ? 'rgba(148,163,184,0.22)' : 'rgba(148,163,184,0.10)';
  const labelColor = isLight ? '#64748b' : '#94a3b8';

  const curIdx = hoverIdx != null ? Math.min(n - 1, Math.max(0, hoverIdx)) : n - 1;
  const curPt = primaryHist[curIdx];
  const curSec = secondaryCode ? secondaryMap.get(curPt.date) : null;

  const handleMouseMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const ratio = (relX - M.left) / Math.max(1, plotW);
    const idx = Math.round(ratio * (n - 1));
    setHoverIdx(Math.max(0, Math.min(n - 1, idx)));
  };

  const xLabelIndices = [0, Math.floor(n * 0.33), Math.floor(n * 0.66), n - 1];

  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="fut-svg-chart"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
        style={{ cursor: 'crosshair' }}
      >
        <defs>
          <linearGradient id={`futArea-${activeCode}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={primaryProd.color} stopOpacity="0.26" />
            <stop offset="100%" stopColor={primaryProd.color} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Y 轴网格 */}
        {[0, 1, 2, 3, 4].map((idx) => {
          const val = maxY - (idx / 4) * (maxY - minY);
          const y = yOf(val);
          return (
            <g key={idx}>
              <line x1={M.left} y1={y} x2={W - M.right} y2={y} stroke={gridColor} strokeDasharray="3 3" />
              <text x={M.left - 7} y={y + 3.5} textAnchor="end" fontSize="10" fill={labelColor} fontFamily="IBM Plex Mono, monospace">
                {val.toFixed(1)}%
              </text>
            </g>
          );
        })}

        {/* 中位数参考虚线 */}
        {stats && Number.isFinite(stats.median) && (
          <g>
            <line x1={M.left} y1={yOf(stats.median)} x2={W - M.right} y2={yOf(stats.median)} stroke="rgba(148,163,184,0.48)" strokeDasharray="4 4" />
            <text x={W - M.right} y={yOf(stats.median) - 4} textAnchor="end" fontSize="9.5" fill={labelColor} fontFamily="IBM Plex Mono, monospace">
              中位 {stats.median.toFixed(1)}%
            </text>
          </g>
        )}

        {/* 主面积与曲线 */}
        <path d={areaPath} fill={`url(#futArea-${activeCode})`} />
        {comparePair && secondaryPoints && (
          <polyline fill="none" stroke={secondaryProd.color} strokeWidth="1.5" strokeDasharray="4 3" strokeOpacity="0.78" points={secondaryPoints} />
        )}
        <polyline fill="none" stroke={primaryProd.color} strokeWidth="2.2" points={primaryPoints} />

        {/* 悬停十字线与圆点 */}
        <line x1={xOf(curIdx)} y1={M.top} x2={xOf(curIdx)} y2={H - M.bottom} stroke="rgba(245,183,49,0.45)" strokeWidth="1" strokeDasharray="3 3" />
        <circle cx={xOf(curIdx)} cy={yOf(curPt.annualDiscountPct)} r="4.5" fill={primaryProd.color} stroke={isLight ? '#fff' : '#0b111d'} strokeWidth="1.5" />
        {curSec && Number.isFinite(curSec.annualDiscountPct) && (
          <circle cx={xOf(curIdx)} cy={yOf(curSec.annualDiscountPct)} r="3.5" fill={secondaryProd.color} stroke={isLight ? '#fff' : '#0b111d'} strokeWidth="1.5" />
        )}

        {/* X 轴日期 */}
        {xLabelIndices.map((idx) => (
          <text key={idx} x={xOf(idx)} y={H - 10} textAnchor={idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle'} fontSize="9.5" fill={labelColor} fontFamily="IBM Plex Mono, monospace">
            {primaryHist[idx]?.date?.slice(5)}
          </text>
        ))}
      </svg>

      {/* 悬停读数条 */}
      <div className="fut-chart-foot">
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11.5 }}>
          <span style={{ color: 'var(--ink)', fontWeight: 600 }}>{curPt.date}{curPt.live ? ' (实时)' : ''}</span>
          <span style={{ color: primaryProd.color, fontWeight: 700 }}>
            {activeCode} {fmt(curPt.annualDiscountPct, 2)}% ({fmt(curPt.basis, 1)}点)
          </span>
          {curSec && (
            <span style={{ color: secondaryProd.color }}>
              {secondaryCode} {fmt(curSec.annualDiscountPct, 2)}%
            </span>
          )}
          <span style={{ color: 'var(--faint)' }}>
            现货 {fmt(curPt.spot, 1)} / 期货 {fmt(curPt.futures, 1)}
          </span>
        </div>
        {stats && (
          <span style={{ fontSize: 10.5, color: 'var(--faint)', fontFamily: 'IBM Plex Mono, monospace' }}>
            区间 {stats.min}%–{stats.max}% · {stats.count}日
          </span>
        )}
      </div>
    </div>
  );
}

/* ── 现货指数日线 K 线趋势与关键位标注（中证 1000 / 中证 500 入场位置判断） ── */
function IndexKlineTrendCard({ prod, rangeBars, onChangeRange, theme }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const [showKeyLevels, setShowKeyLevels] = useState(true);
  const [showStructure, setShowStructure] = useState(true);
  const isLight = theme === 'light';

  const calc = useMemo(() => {
    const all = prod?.spotKlines || [];
    if (all.length < 5) return null;

    // 基于完整 ~460 日序列计算 EMA21 / EMA200（与虚拟币看板完全同款口径，避免切窗失真）
    const calcEma = (period) => {
      const out = new Array(all.length).fill(null);
      const k = 2 / (period + 1);
      let prev = null;
      for (let i = 0; i < all.length; i += 1) {
        const c = all[i].c;
        if (i < period - 1) continue;
        if (prev == null) {
          let sum = 0;
          for (let j = i - period + 1; j <= i; j += 1) sum += all[j].c;
          prev = sum / period;
        } else {
          prev = c * k + prev * (1 - k);
        }
        out[i] = prev;
      }
      return out;
    };
    const ema21All = calcEma(21);
    const ema200All = calcEma(200);

    // 近 1 年（最多近 250 个交易日）高低点分位与回撤
    const yearSlice = all.slice(Math.max(0, all.length - 250));
    let yearHigh = -Infinity;
    let yearLow = Infinity;
    for (const b of yearSlice) {
      if (b.h > yearHigh) yearHigh = b.h;
      if (b.l < yearLow) yearLow = b.l;
    }
    const lastIdx = all.length - 1;
    const lastClose = all[lastIdx].c;
    const posPct = yearHigh > yearLow ? Math.round(((lastClose - yearLow) / (yearHigh - yearLow)) * 100) : 50;
    const drawdownPct = yearHigh > 0 ? ((lastClose - yearHigh) / yearHigh) * 100 : 0;
    const ema21Now = ema21All[lastIdx];
    const ema200Now = ema200All[lastIdx];
    const aboveEma21 = ema21Now != null && lastClose >= ema21Now;
    const aboveEma200 = ema200Now != null && lastClose >= ema200Now;
    const distEma21Pct = ema21Now ? ((lastClose - ema21Now) / ema21Now) * 100 : 0;

    // 切当前可见窗口
    const sliceStart = Math.max(0, all.length - rangeBars);
    const bars = all.slice(sliceStart);
    const ema21 = ema21All.slice(sliceStart);
    const ema200 = ema200All.slice(sliceStart);
    const n = bars.length;

    // 识别摆动高低点（自适应窗口，避免密密麻麻）
    const lb = n <= 70 ? 3 : n <= 130 ? 5 : 8;
    const swingHighs = [];
    const swingLows = [];
    for (let i = lb; i < n - lb; i += 1) {
      let isH = true;
      let isL = true;
      for (let j = i - lb; j <= i + lb; j += 1) {
        if (j === i) continue;
        if (bars[j].h >= bars[i].h) isH = false;
        if (bars[j].l <= bars[i].l) isL = false;
        if (!isH && !isL) break;
      }
      if (isH) swingHighs.push({ idx: i, price: bars[i].h, d: bars[i].d, kind: 'H' });
      if (isL) swingLows.push({ idx: i, price: bars[i].l, d: bars[i].d, kind: 'L' });
    }

    // 交替整理 HH / HL / LH / LL 结构链（控制最小间隔，保证画面清爽）
    const rawSwings = [...swingHighs, ...swingLows].sort((a, b) => a.idx - b.idx);
    const pivots = [];
    for (const s of rawSwings) {
      const prev = pivots[pivots.length - 1];
      if (!prev) {
        pivots.push({ ...s });
      } else if (prev.kind === s.kind) {
        if ((s.kind === 'H' && s.price > prev.price) || (s.kind === 'L' && s.price < prev.price)) {
          pivots[pivots.length - 1] = { ...s };
        }
      } else {
        pivots.push({ ...s });
      }
    }
    let lastH = null;
    let lastL = null;
    const structPivots = pivots.map((p) => {
      let tag = '';
      if (p.kind === 'H') {
        if (lastH != null) tag = p.price >= lastH ? 'HH' : 'LH';
        lastH = p.price;
      } else {
        if (lastL != null) tag = p.price >= lastL ? 'HL' : 'LL';
        lastL = p.price;
      }
      return { ...p, tag };
    });

    // 1. 窗口「前高」「前低」（优先取摆动极值，无则回退窗口极值 K 线）
    let prevHigh = swingHighs.reduce((best, s) => (!best || s.price > best.price ? s : best), null);
    let prevLow = swingLows.reduce((best, s) => (!best || s.price < best.price ? s : best), null);
    let visMaxBar = { idx: 0, price: bars[0].h, d: bars[0].d };
    let visMinBar = { idx: 0, price: bars[0].l, d: bars[0].d };
    for (let i = 0; i < n; i += 1) {
      if (bars[i].h > visMaxBar.price) visMaxBar = { idx: i, price: bars[i].h, d: bars[i].d };
      if (bars[i].l < visMinBar.price) visMinBar = { idx: i, price: bars[i].l, d: bars[i].d };
    }
    if (!prevHigh || visMaxBar.price > prevHigh.price * 1.005) prevHigh = visMaxBar;
    if (!prevLow || visMinBar.price < prevLow.price * 0.995) prevLow = visMinBar;

    // 2. 近期关键压力（现价上方最近摆动高点或跌破位）& 近期关键支撑（现价下方最近摆动低点或突破回踩位）
    const srCandidates = [...swingHighs, ...swingLows];
    const aboveCands = srCandidates
      .filter((c) => c.price >= lastClose * 1.008)
      .sort((a, b) => a.price - b.price);
    const belowCands = srCandidates
      .filter((c) => c.price <= lastClose * 0.992)
      .sort((a, b) => b.price - a.price);

    // 若窗口内未找到下方支撑，回退近 1 年更早的摆动低点/年低
    let nearestRes = aboveCands[0] || null;
    let nearestSup = belowCands[0] || null;
    if (!nearestRes && prevHigh.price > lastClose * 1.005) nearestRes = prevHigh;
    if (!nearestSup && prevLow.price < lastClose * 0.995) nearestSup = prevLow;

    // 合并过近的水平位（间距 < 1.5% 自动合并标签，绝不叠字）
    const levels = [];
    const resCloseToHigh = nearestRes && Math.abs(nearestRes.price - prevHigh.price) / prevHigh.price < 0.015;
    const supCloseToLow = nearestSup && Math.abs(nearestSup.price - prevLow.price) / prevLow.price < 0.015;

    levels.push({
      id: 'prevHigh',
      label: resCloseToHigh ? '前高/压力' : '前高',
      price: prevHigh.price,
      startIdx: prevHigh.idx,
      color: '#fb7185',
      dash: '5 3',
      strong: true,
    });
    if (nearestRes && !resCloseToHigh) {
      levels.push({
        id: 'res',
        label: '压力',
        price: nearestRes.price,
        startIdx: nearestRes.idx,
        color: '#f59e0b',
        dash: '3 3',
        strong: false,
      });
    }
    if (nearestSup && !supCloseToLow) {
      levels.push({
        id: 'sup',
        label: '支撑',
        price: nearestSup.price,
        startIdx: nearestSup.idx,
        color: '#38bdf8',
        dash: '3 3',
        strong: false,
      });
    }
    levels.push({
      id: 'prevLow',
      label: supCloseToLow ? '前低/支撑' : '前低',
      price: prevLow.price,
      startIdx: prevLow.idx,
      color: '#34d399',
      dash: '5 3',
      strong: true,
    });

    const distResPct = nearestRes ? ((nearestRes.price - lastClose) / lastClose) * 100 : null;
    const distSupPct = nearestSup ? ((nearestSup.price - lastClose) / lastClose) * 100 : null;

    // 综合位置标签（近 1 年分位 + EMA21/EMA200 站位）
    let badge;
    if (posPct <= 35) {
      badge = aboveEma21
        ? { label: `低位 ${posPct}%分位 · 站上EMA21`, hint: '低位右侧企稳 · 滚贴水高胜率区', color: '#3dd68c', bg: 'rgba(61,214,140,0.15)' }
        : { label: `低位 ${posPct}%分位 · 回撤区`, hint: '近1年偏低区 · 适合贴近支撑左侧分批吃贴水', color: '#3dd68c', bg: 'rgba(61,214,140,0.15)' };
    } else if (posPct <= 70) {
      badge = aboveEma21
        ? { label: `中枢 ${posPct}%分位 · 多头趋势`, hint: aboveEma200 ? '站上EMA21/200 · 顺势滚远月' : '站上EMA21 · 偏强震荡', color: '#f5b731', bg: 'rgba(245,183,49,0.15)' }
        : { label: `中枢 ${posPct}%分位 · EMA21下方`, hint: '回踩整理 · 等靠近下方支撑或贴水走阔接', color: '#f5b731', bg: 'rgba(245,183,49,0.15)' };
    } else {
      badge = {
        label: `偏高 ${posPct}%分位${distEma21Pct >= 5 ? ' · 偏离EMA21' : ''}`,
        hint: '近1年高位接近压力区 · 勿追高，等回踩再建仓',
        color: '#f87171',
        bg: 'rgba(248,113,113,0.15)',
      };
    }

    return {
      bars,
      ema21,
      ema200,
      structPivots,
      levels,
      prevHigh,
      prevLow,
      nearestRes,
      nearestSup,
      distResPct,
      distSupPct,
      yearHigh,
      yearLow,
      yearDays: yearSlice.length,
      posPct,
      drawdownPct,
      ema21Now,
      ema200Now,
      badge,
    };
  }, [prod, rangeBars]);

  if (!prod || !calc) {
    return (
      <div className="glass-card opt-section-card">
        <div className="fut-chart-empty">暂无 {prod?.name || ''} 指数日线 K 线数据</div>
      </div>
    );
  }

  const {
    bars, ema21, ema200, structPivots, levels,
    prevHigh, prevLow, nearestRes, nearestSup, distResPct, distSupPct,
    drawdownPct, badge,
  } = calc;
  const n = bars.length;

  // 仅基于可见 K 线 + 关键水平位缩放纵轴，不让远处的 EMA200 挤压蜡烛高度
  let visHigh = -Infinity;
  let visLow = Infinity;
  for (let i = 0; i < n; i += 1) {
    if (bars[i].h > visHigh) visHigh = bars[i].h;
    if (bars[i].l < visLow) visLow = bars[i].l;
  }
  const pad = Math.max((visHigh - visLow) * 0.1, 20);
  const maxY = visHigh + pad;
  const minY = visLow - pad;

  const W = 568;
  const H = 268;
  const M = { top: 18, right: 94, bottom: 28, left: 46 };
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;

  const step = plotW / Math.max(1, n);
  const xOf = (i) => M.left + (i + 0.5) * step;
  const yOf = (v) => M.top + ((maxY - v) / Math.max(1e-6, maxY - minY)) * plotH;
  const bodyW = Math.max(1.4, Math.min(7, step * 0.66));

  const gridColor = isLight ? 'rgba(148,163,184,0.22)' : 'rgba(148,163,184,0.10)';
  const labelColor = isLight ? '#64748b' : '#94a3b8';
  const ema21Color = isLight ? '#16a34a' : '#6ee7b7';
  const ema200Color = isLight ? '#dc2626' : '#f85e5e';
  const clipId = `fut-kclip-${prod.code}`;

  const makeLinePts = (arr) =>
    arr
      .map((v, i) => (Number.isFinite(v) ? `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}` : null))
      .filter(Boolean)
      .join(' ');

  // 右侧关键位标签防重叠排版（最小垂直间距 15px）
  const placedLevels = (() => {
    const items = levels
      .map((lv) => ({ ...lv, rawY: yOf(lv.price), labelY: yOf(lv.price) }))
      .sort((a, b) => a.rawY - b.rawY);
    const minGap = 15;
    for (let i = 1; i < items.length; i += 1) {
      if (items[i].labelY - items[i - 1].labelY < minGap) {
        items[i].labelY = items[i - 1].labelY + minGap;
      }
    }
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const maxAllow = H - M.bottom - 5 - (items.length - 1 - i) * minGap;
      if (items[i].labelY > maxAllow) items[i].labelY = maxAllow;
      if (i > 0 && items[i].labelY - items[i - 1].labelY < minGap) {
        items[i - 1].labelY = Math.max(M.top + 6, items[i].labelY - minGap);
      }
    }
    return items;
  })();

  const curIdx = hoverIdx != null ? Math.min(n - 1, Math.max(0, hoverIdx)) : n - 1;
  const curBar = bars[curIdx];
  const prevClose = curIdx > 0 ? bars[curIdx - 1].c : curBar.o;
  const curChgPct = prevClose > 0 ? ((curBar.c - prevClose) / prevClose) * 100 : 0;

  const handleMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const ratio = (relX - M.left) / plotW;
    const idx = Math.floor(ratio * n);
    if (idx >= 0 && idx < n) setHoverIdx(idx);
  };

  const xTicks = [0, Math.floor((n - 1) / 3), Math.floor(((n - 1) * 2) / 3), n - 1].filter(
    (v, i, a) => a.indexOf(v) === i
  );
  const lastClose = bars[n - 1].c;
  const q2 = prod.contracts?.find((c) => c.roleKey === 'q2');
  const recentStructTags = structPivots.filter((p) => p.tag).slice(-5);

  return (
    <div className="glass-card opt-section-card">
      <div className="opt-section-head" style={{ marginBottom: 8 }}>
        <div>
          <div className="opt-section-title">
            <span className="opt-section-bar" style={{ background: prod.color }} />
            <span>{prod.name}（{prod.indexCode} · {prod.code} 现货）关键位趋势</span>
            <span className="fut-pct-pill" style={{ background: badge.bg, color: badge.color }}>
              {badge.label}
            </span>
          </div>
          <div className="opt-section-desc">
            {badge.hint}
            {q2?.annualDiscountPct != null && (
              <>
                {' · '}远月 {q2.code} 贴水 <b style={{ color: '#3dd68c' }}>{fmt(q2.annualDiscountPct, 2)}%</b>
              </>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          {[
            [60, '60日'],
            [120, '120日'],
            [250, '近1年'],
          ].map(([len, txt]) => (
            <button
              key={len}
              type="button"
              onClick={() => onChangeRange(len)}
              className={`crypto-chip${rangeBars === len ? ' active' : ''}`}
            >
              {txt}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowKeyLevels((v) => !v)}
            className={`crypto-chip${showKeyLevels ? ' active' : ''}`}
          >
            支撑/压力
          </button>
          <button
            type="button"
            onClick={() => setShowStructure((v) => !v)}
            className={`crypto-chip${showStructure ? ' active' : ''}`}
          >
            HH/HL
          </button>
        </div>
      </div>

      {/* 关键位速览条：压力 / 支撑 / 前高前低 / EMA21 & EMA200 */}
      <div className="fut-kline-meta">
        <span>
          现价 <strong style={{ color: 'var(--ink)' }}>{fmt(prod.spot?.price ?? lastClose, 1)}</strong>
          <b style={{ marginLeft: 5, color: drawdownPct <= -10 ? '#3dd68c' : '#f5b731' }}>
            (年回撤 {drawdownPct.toFixed(1)}%)
          </b>
        </span>
        {nearestRes && (
          <span style={{ color: '#f59e0b' }}>
            压力 <b>{fmt(nearestRes.price, 0)}</b>
            {distResPct != null && <span style={{ opacity: 0.85 }}> (+{distResPct.toFixed(1)}%)</span>}
          </span>
        )}
        {nearestSup && (
          <span style={{ color: '#38bdf8' }}>
            支撑 <b>{fmt(nearestSup.price, 0)}</b>
            {distSupPct != null && <span style={{ opacity: 0.85 }}> ({distSupPct.toFixed(1)}%)</span>}
          </span>
        )}
        <span style={{ color: 'var(--dim)' }}>
          前高 <b style={{ color: '#fb7185' }}>{fmt(prevHigh.price, 0)}</b> / 前低 <b style={{ color: '#34d399' }}>{fmt(prevLow.price, 0)}</b>
        </span>
        <span style={{ display: 'inline-flex', gap: 7 }}>
          <span style={{ color: ema21Color }}>EMA21</span>
          <span style={{ color: ema200Color }}>EMA200</span>
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="fut-svg-chart"
        onMouseMove={handleMove}
        onMouseLeave={() => setHoverIdx(null)}
        style={{ cursor: 'crosshair' }}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={M.left} y={M.top} width={plotW} height={plotH} />
          </clipPath>
        </defs>

        {/* 横向价格网格 */}
        {Array.from({ length: 5 }).map((_, idx) => {
          const val = maxY - (idx / 4) * (maxY - minY);
          const y = yOf(val);
          return (
            <g key={idx}>
              <line x1={M.left} y1={y} x2={W - M.right} y2={y} stroke={gridColor} strokeDasharray="3 3" />
              <text x={M.left - 6} y={y + 3.5} textAnchor="end" fontSize="9.5" fill={labelColor} fontFamily="IBM Plex Mono, monospace">
                {val.toFixed(0)}
              </text>
            </g>
          );
        })}

        {/* 裁剪区：暗色结构折线 + K 线蜡烛 + EMA21/EMA200 + 关键位水平射线 */}
        <g clipPath={`url(#${clipId})`}>
          {/* 低调暗色 HH/HL 结构折线（与虚拟币看板同款柔和风格） */}
          {showStructure && structPivots.length >= 2 && (
            <polyline
              fill="none"
              stroke={isLight ? 'rgba(100,116,139,0.28)' : 'rgba(148,163,184,0.22)'}
              strokeWidth="1"
              strokeDasharray="2 3"
              points={structPivots.map((p) => `${xOf(p.idx).toFixed(1)},${yOf(p.price).toFixed(1)}`).join(' ')}
            />
          )}

          {/* 关键位水平射线：从对应极值 K 线向右延伸 */}
          {showKeyLevels &&
            placedLevels.map((lv) => (
              <g key={lv.id}>
                <line
                  x1={xOf(lv.startIdx)}
                  y1={lv.rawY}
                  x2={W - M.right}
                  y2={lv.rawY}
                  stroke={lv.color}
                  strokeWidth={lv.strong ? 1.15 : 1}
                  strokeOpacity={lv.strong ? 0.72 : 0.62}
                  strokeDasharray={lv.dash}
                />
                <circle cx={xOf(lv.startIdx)} cy={lv.rawY} r="2.6" fill={lv.color} fillOpacity="0.9" />
              </g>
            ))}

          {/* 当前价位水平参考线 */}
          <line
            x1={M.left}
            y1={yOf(lastClose)}
            x2={W - M.right}
            y2={yOf(lastClose)}
            stroke={`${prod.color}55`}
            strokeWidth="0.9"
            strokeDasharray="2 3"
          />

          {/* K 线蜡烛（A 股红涨绿跌） */}
          {bars.map((b, i) => {
            const cx = xOf(i);
            const up = b.c >= b.o;
            const color = up ? '#f87171' : '#3dd68c';
            const yTop = yOf(Math.max(b.o, b.c));
            const yBot = yOf(Math.min(b.o, b.c));
            const h = Math.max(1.1, yBot - yTop);
            return (
              <g key={b.d}>
                <line x1={cx} y1={yOf(b.h)} x2={cx} y2={yOf(b.l)} stroke={color} strokeWidth="1" strokeOpacity="0.88" />
                <rect x={cx - bodyW / 2} y={yTop} width={bodyW} height={h} fill={color} fillOpacity={up ? 0.88 : 0.92} rx="0.5" />
              </g>
            );
          })}

          {/* EMA21（浅绿）& EMA200（红色），不挤压纵轴 */}
          <polyline fill="none" stroke={ema200Color} strokeWidth="1.45" strokeOpacity="0.88" points={makeLinePts(ema200)} />
          <polyline fill="none" stroke={ema21Color} strokeWidth="1.5" strokeOpacity="0.95" points={makeLinePts(ema21)} />

          {/* 近期关键 HH / HL / LH / LL 微标注 */}
          {showStructure &&
            recentStructTags.map((p) => {
              const isHigh = p.kind === 'H';
              const y = isHigh ? Math.max(M.top + 9, yOf(p.price) - 5) : Math.min(H - M.bottom - 3, yOf(p.price) + 10);
              const isBull = p.tag === 'HH' || p.tag === 'HL';
              return (
                <text
                  key={`${p.idx}-${p.tag}`}
                  x={xOf(p.idx)}
                  y={y}
                  textAnchor="middle"
                  fontSize="8.5"
                  fontWeight="600"
                  fill={isBull ? 'rgba(52,211,153,0.78)' : 'rgba(251,113,133,0.78)'}
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {p.tag}
                </text>
              );
            })}
        </g>

        {/* 右侧关键位防重叠胶囊标签 */}
        {showKeyLevels &&
          placedLevels.map((lv) => (
            <g key={`lbl-${lv.id}`}>
              <line
                x1={W - M.right}
                y1={lv.rawY}
                x2={W - M.right + 4}
                y2={lv.labelY}
                stroke={lv.color}
                strokeOpacity="0.55"
                strokeWidth="0.9"
              />
              <rect
                x={W - M.right + 4}
                y={lv.labelY - 7}
                width={M.right - 6}
                height="14"
                rx="3.5"
                fill={isLight ? 'rgba(255,255,255,0.92)' : 'rgba(13,20,33,0.9)'}
                stroke={lv.color}
                strokeOpacity="0.55"
                strokeWidth="0.8"
              />
              <text
                x={W - M.right + 8}
                y={lv.labelY + 3}
                fontSize="8.5"
                fontWeight="600"
                fill={lv.color}
                fontFamily="IBM Plex Mono, monospace"
              >
                {lv.label} {Math.round(lv.price)}
              </text>
            </g>
          ))}

        {/* 悬停十字线 */}
        {hoverIdx != null && (
          <g>
            <line x1={xOf(curIdx)} y1={M.top} x2={xOf(curIdx)} y2={H - M.bottom} stroke="rgba(245,183,49,0.5)" strokeWidth="1" strokeDasharray="3 3" />
            <line x1={M.left} y1={yOf(curBar.c)} x2={W - M.right} y2={yOf(curBar.c)} stroke="rgba(245,183,49,0.3)" strokeWidth="1" strokeDasharray="3 3" />
            <circle cx={xOf(curIdx)} cy={yOf(curBar.c)} r="3.5" fill={curBar.c >= curBar.o ? '#f87171' : '#3dd68c'} stroke={isLight ? '#fff' : '#0b111d'} strokeWidth="1.2" />
          </g>
        )}

        {/* X 轴日期 */}
        {xTicks.map((idx) => (
          <text
            key={idx}
            x={xOf(idx)}
            y={H - 9}
            textAnchor={idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle'}
            fontSize="9.5"
            fill={labelColor}
            fontFamily="IBM Plex Mono, monospace"
          >
            {bars[idx]?.d?.slice(2)}
          </text>
        ))}
      </svg>

      {/* 底部悬停 OHLC & EMA21/200 读数 */}
      <div className="fut-chart-foot">
        <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap', alignItems: 'center', fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 }}>
          <strong style={{ color: 'var(--ink)' }}>{curBar.d}</strong>
          <span style={{ color: curChgPct >= 0 ? '#f87171' : '#3dd68c', fontWeight: 700 }}>
            收 {fmt(curBar.c, 1)} ({fmtPct(curChgPct, 2)})
          </span>
          <span style={{ color: 'var(--dim)' }}>
            开 {fmt(curBar.o, 1)} · 高 {fmt(curBar.h, 1)} · 低 {fmt(curBar.l, 1)}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 9, fontSize: 10.5, fontFamily: 'IBM Plex Mono, monospace' }}>
          {ema21[curIdx] != null && <span style={{ color: ema21Color }}>EMA21 {fmt(ema21[curIdx], 0)}</span>}
          {ema200[curIdx] != null && <span style={{ color: ema200Color }}>EMA200 {fmt(ema200[curIdx], 0)}</span>}
        </div>
      </div>
    </div>
  );
}

export default function CnFuturesBasisPanel({ active = true, theme = 'dark' }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeCode, setActiveCode] = useState('IM'); // IM | IC | IF | IH
  const [termMetric, setTermMetric] = useState('annual'); // annual | basisPct | basis
  const [showAll4Term, setShowAll4Term] = useState(false);
  const [histRole, setHistRole] = useState('q1'); // q1 (106d) | q2 (47d)
  const [compareImIc, setCompareImIc] = useState(true);
  const [klineRange, setKlineRange] = useState(120); // 60 | 120 | 250 日线窗口

  // 滚贴水 vs 卖 Put 计算器参数
  const [calcCode, setCalcCode] = useState('IM');
  const [calcRole, setCalcRole] = useState('q2'); // q2 隔季 | q1 下季
  const [calcLots, setCalcLots] = useState(1);
  const [cashYieldPct, setCashYieldPct] = useState(1.8);
  const [putAnnualPct, setPutAnnualPct] = useState(10.0);

  // 已持有期货合约配置（用于 AI 滚仓/移仓诊断，自动持久化到本地）
  const [heldCfg, setHeldCfg] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('whl-cn-futures-held-v1') || 'null');
      if (saved && PRODUCT_ORDER.includes(saved.code)) return saved;
    } catch {}
    return { code: 'IM', roleKey: 'q1', lots: 1 };
  });

  const updateHeldCfg = (patch) => {
    setHeldCfg((prev) => {
      const next = { ...prev, ...patch };
      try { localStorage.setItem('whl-cn-futures-held-v1', JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const autoLoadedRef = useRef(false);

  const loadData = useCallback(async (force = false) => {
    setLoading(true);
    setError('');
    try {
      const base = getApiBase();
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const res = await fetch(`${base}/api/cn-futures${force && attempt === 0 ? '?refresh=1' : ''}`, {
            cache: force ? 'no-store' : 'default',
            signal: AbortSignal.timeout(22000),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok || !json?.products) throw new Error(json?.error || `HTTP ${res.status}`);
          setData(json);
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
        }
      }
      if (lastErr) throw lastErr;
    } catch (e) {
      setError(`股指期货贴水数据拉取失败：${e.message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active || autoLoadedRef.current) return;
    autoLoadedRef.current = true;
    loadData(false);
  }, [active, loadData]);

  const activeProd = data?.products?.[activeCode] || null;
  const calcProd = data?.products?.[calcCode] || null;
  const calcContract = calcProd?.contracts?.find((c) => c.roleKey === calcRole) || calcProd?.contracts?.[3] || null;

  // ── AI 建仓与品种优选建议引擎（精简为首要/次要推荐，贴水阈值按 IM/IC 实盘常态校准） ──
  const entryAdvice = useMemo(() => {
    if (!data?.products) return null;
    const candidates = ['IM', 'IC']
      .map((code) => {
        const p = data.products[code];
        if (!p?.contracts?.length) return null;
        const q2 = p.contracts.find((c) => c.roleKey === 'q2');
        const q1 = p.contracts.find((c) => c.roleKey === 'q1');
        if (!q2?.last) return null;
        const stQ2 = p.stats?.q2;
        const stQ1 = p.stats?.q1;
        const ann = q2.annualDiscountPct ?? 0;
        const pct = stQ2?.percentile ?? stQ1?.percentile ?? 50;
        const totalAlpha = ann + 0.75 * (Number(cashYieldPct) || 1.8) - 0.25;
        // 实盘黄金建仓阈值：IM 隔季 >= 12%（分批 >= 9.5%）；IC 隔季 >= 10.5%（分批 >= 8.5%）
        const strongLine = code === 'IM' ? 12.0 : 10.5;
        const okLine = code === 'IM' ? 9.5 : 8.5;
        const tier = ann >= strongLine ? 'STRONG' : ann >= okLine ? 'MODERATE' : 'WAIT';
        const score = ann * 6.5 + pct * 0.3;
        return { code, p, q2, q1, stQ2, stQ1, ann, pct, totalAlpha, strongLine, okLine, tier, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);

    const best = candidates[0];
    const second = candidates[1] || null;
    if (!best) return null;

    let badge = '⏳ 贴水偏薄 · 观望或先卖 Put';
    let toneColor = '#94a3b8';
    let badgeBg = 'rgba(148,163,184,0.14)';
    if (best.tier === 'STRONG') {
      badge = `🔥 黄金重仓窗（≥${best.strongLine}%）`;
      toneColor = '#3dd68c';
      badgeBg = 'rgba(61,214,140,0.16)';
    } else if (best.tier === 'MODERATE') {
      badge = `✅ 分批建仓窗（≥${best.okLine}%）`;
      toneColor = '#2dd4bf';
      badgeBg = 'rgba(45,212,191,0.16)';
    }

    const buildOneLiner = (item, isPrimary) => {
      const cap = item.q2.notionalCny ? fmtWan(item.q2.notionalCny) : '—';
      if (item.tier === 'STRONG') {
        return `隔季贴水 ${item.ann.toFixed(2)}%（已破 ${item.strongLine}% 黄金线，含息 Alpha +${item.totalAlpha.toFixed(1)}%），1 倍备资 ${cap} 直接分批建满。`;
      }
      if (item.tier === 'MODERATE') {
        return `隔季贴水 ${item.ann.toFixed(2)}%（${item.pct}% 分位，含息 Alpha +${item.totalAlpha.toFixed(1)}%），可先开底仓，若急跌破 ${item.strongLine}% 再加满（1手 ${cap}）。`;
      }
      return isPrimary
        ? `隔季贴水 ${item.ann.toFixed(2)}% 偏薄，建议先做虚值卖 Put 过渡，等贴水拉宽至 ≥${item.okLine}% 再滚远月。`
        : `隔季贴水 ${item.ann.toFixed(2)}%（含息 +${item.totalAlpha.toFixed(1)}%），暂作备选观察。`;
    };

    return {
      badge,
      toneColor,
      badgeBg,
      best,
      second,
      bestNote: buildOneLiner(best, true),
      secondNote: second ? buildOneLiner(second, false) : '',
    };
  }, [data, cashYieldPct]);

  // ── AI 已持仓智能滚仓（移仓）诊断引擎（精简版） ──
  const rollAdvice = useMemo(() => {
    const prod = data?.products?.[heldCfg.code];
    if (!prod?.contracts?.length) return null;
    const held = prod.contracts.find((c) => c.roleKey === heldCfg.roleKey) || prod.contracts[2] || prod.contracts[0];
    if (!held?.last) return null;

    const lots = Math.max(1, Number(heldCfg.lots) || 1);
    const pctQ2 = prod.stats?.q2?.percentile ?? 50;
    const strongRollLine = heldCfg.code === 'IM' ? 11.5 : 10.0;

    const roleOrder = ['m1', 'm2', 'q1', 'q2'];
    const curPos = roleOrder.indexOf(held.roleKey);
    const fartherTargets = prod.contracts
      .filter((c) => roleOrder.indexOf(c.roleKey) > curPos && c.last > 0 && c.dte > held.dte)
      .map((far) => {
        const extraDays = Math.max(1, far.dte - held.dte);
        const spread = Number((far.last - held.last).toFixed(1));
        const rollAnnualPct = prod.spot?.price
          ? Number(((-(spread / prod.spot.price) * (365 / extraDays)) * 100).toFixed(2))
          : 0;
        return { far, extraDays, spread, rollAnnualPct };
      })
      .sort((a, b) => {
        if (a.far.roleKey === 'q2' && b.rollAnnualPct - a.rollAnnualPct < 1.0) return -1;
        if (b.far.roleKey === 'q2' && a.rollAnnualPct - b.rollAnnualPct < 1.0) return 1;
        return b.rollAnnualPct - a.rollAnnualPct;
      });

    const bestRoll = fartherTargets[0] || null;
    let actionBadge = '✅ 安心持有';
    let toneColor = '#2dd4bf';
    let badgeBg = 'rgba(45,212,191,0.16)';
    let headline = '';
    let triggerText = '';

    if (held.roleKey === 'q2') {
      actionBadge = '🛡️ 最优隔季 · 躺赢持有';
      toneColor = '#3dd68c';
      badgeBg = 'rgba(61,214,140,0.16)';
      headline = `继续持有 ${held.code}（${lots} 手），无需移仓，75% 闲置资金持续滚逆回购/货基吃息。`;
      triggerText = `剩余约 ${Math.max(15, held.dte - 30)} 天后（DTE 降至 25–35 天）再滚向新隔季`;
    } else if (held.dte <= 10 && bestRoll) {
      actionBadge = '🚨 临近交割 · 立即移仓';
      toneColor = '#f87171';
      badgeBg = 'rgba(248,113,113,0.16)';
      headline = `立刻平多 ${held.code} → 开多 ${bestRoll.far.code}（${lots} 手），跨期价差 ${bestRoll.spread} 点，展期独立年化 ${fmtPct(bestRoll.rollAnnualPct, 2)}。`;
      triggerText = '今天 10:00–11:15 或 13:30–14:40 用跨期移仓单完成';
    } else if ((held.roleKey === 'm1' || held.roleKey === 'm2') && bestRoll) {
      if (bestRoll.rollAnnualPct >= strongRollLine - 1.5 || pctQ2 >= 65) {
        actionBadge = '⚡ 建议提前滚远月';
        toneColor = '#f5b731';
        badgeBg = 'rgba(245,183,49,0.16)';
        headline = `趁远月贴水丰厚，平 ${held.code} → 开 ${bestRoll.far.code}（${lots} 手），锁住 +${bestRoll.rollAnnualPct.toFixed(2)}% 展期年化。`;
        triggerText = `最晚在 ${held.code} 剩 7–10 天前完成移仓`;
      } else {
        actionBadge = '⏳ 先吃近月收敛';
        toneColor = '#2dd4bf';
        badgeBg = 'rgba(45,212,191,0.16)';
        headline = `暂持有 ${held.code}（剩 ${held.dte} 天），等距交割 7–10 天或远月展期年化 ≥ ${strongRollLine}% 再滚 ${bestRoll.far.code}。`;
        triggerText = `DTE ≤ 10 天 或 展期年化 ≥ ${strongRollLine}%`;
      }
    } else if (held.roleKey === 'q1' && bestRoll) {
      if (bestRoll.rollAnnualPct >= strongRollLine && pctQ2 >= 60) {
        actionBadge = '🔁 可顺势前滚隔季';
        toneColor = '#3dd68c';
        badgeBg = 'rgba(61,214,140,0.16)';
        headline = `「${held.code} → ${bestRoll.far.code}」展期独立年化 ${fmtPct(bestRoll.rollAnnualPct, 2)}，可分批平近开远锁死 +${bestRoll.extraDays} 天高贴水。`;
        triggerText = '可先滚一半仓位，另一半等 DTE ≤ 25 天再滚';
      } else {
        actionBadge = '✅ 安心持有下季主力';
        toneColor = '#2dd4bf';
        badgeBg = 'rgba(45,212,191,0.16)';
        headline = `继续持有 ${held.code}（${lots} 手，剩 ${held.dte} 天），流动性最好，暂无需付出双边滑点移仓。`;
        triggerText = `DTE ≤ 25 天 或 展期年化 ≥ ${strongRollLine}%`;
      }
    }

    return {
      prod,
      held,
      lots,
      bestRoll,
      actionBadge,
      toneColor,
      badgeBg,
      headline,
      triggerText,
    };
  }, [data, heldCfg]);

  // 1倍满额滚贴水资金与收益测算
  const sim = useMemo(() => {
    if (!calcProd || !calcContract?.last) return null;
    const lots = Math.max(1, Number(calcLots) || 1);
    const notional = calcContract.last * calcProd.multiplier * lots;
    const marginAllocRatio = 0.25; // 留 25% 在期货账户（含 ~15% 保证金 + 10% 抗波动缓冲）
    const idleRatio = 1 - marginAllocRatio;
    const marginAlloc = notional * marginAllocRatio;
    const idleCash = notional * idleRatio;
    const discAnn = calcContract.annualDiscountPct ?? 0;
    const cashContrib = idleRatio * (Number(cashYieldPct) || 0);
    const rollFriction = calcRole === 'q2' ? 0.25 : 0.45; // 隔季一年仅滚 2-3 次，损耗极低
    const netAlphaPct = discAnn + cashContrib - rollFriction;
    const estAlphaCny = (notional * netAlphaPct) / 100;

    // 5 档年度指数涨跌幅情景对比：纯指数 ETF vs 1倍滚期指吃贴水 vs 虚值卖 Put（Delta ~0.10）
    const putAnn = Number(putAnnualPct) || 10;
    const scenarios = [-20, -10, 0, 10, 25].map((idxChg) => {
      const etfRet = idxChg;
      const rollRet = idxChg + netAlphaPct;
      // 模拟滚卖约 10% 虚值 Put：跌幅超过 10% 才开始按行权价接货亏超额部分，上涨则封顶在年化权利金
      const putRet = idxChg >= -10 ? putAnn : putAnn + (idxChg + 10);
      return {
        label: idxChg === 0 ? '横盘 0%' : `${idxChg > 0 ? '+' : ''}${idxChg}%`,
        idxChg,
        etfRet,
        rollRet,
        putRet,
      };
    });

    return {
      lots,
      notional,
      marginAlloc,
      idleCash,
      discAnn,
      cashContrib,
      rollFriction,
      netAlphaPct,
      estAlphaCny,
      scenarios,
    };
  }, [calcProd, calcContract, calcLots, cashYieldPct, putAnnualPct, calcRole]);

  const chipBtn = (isActive, onClick, label, key) => (
    <button key={key} type="button" onClick={onClick} className={`crypto-chip${isActive ? ' active' : ''}`}>
      {label}
    </button>
  );

  return (
    <div className="market-account-shell fut-shell">
      {/* 顶部 Hero */}
      <div className="market-account-hero">
        <div>
          <div className="cnopt-kicker">CN FUTURES · IC / IM BASIS &amp; ROLL YIELD</div>
          <h2>IC / IM 股指期货滚贴水看板</h2>
          <p>
            实时监控中证1000（IM）、中证500（IC）与沪深300/上证50 全部 4 个合约的远月贴水、年化滚贴水率、跨期移仓年化与历史分位，并量化对比「滚贴水 vs 卖 Put」在不同行情下的收益表现。
          </p>
        </div>
        <div className="market-account-hero-side">
          <div className="market-account-hero-badges">
            <span>IM 中证1000</span>
            <span>IC 中证500</span>
            <span>期限结构 · 106日分位</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            {data?.products?.IM?.spot?.quoteDate && (
              <span style={{ fontSize: 11, color: 'var(--faint)', fontFamily: 'IBM Plex Mono, monospace' }}>
                行情 {data.products.IM.spot.quoteDate} {data.products.IM.spot.quoteTime || ''}
              </span>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => loadData(true)}
              disabled={loading}
              style={{
                background: loading ? 'var(--line)' : '#2dd4bf',
                color: loading ? 'var(--dim)' : '#090d16',
                fontWeight: 700,
                fontSize: 12,
                padding: '6px 14px',
              }}
            >
              {loading ? '拉取实时基差中…' : '↻ 刷新实时贴水'}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 14px', borderRadius: 10, background: 'rgba(248,113,113,0.12)', border: '1px solid rgba(248,113,113,0.35)', color: '#f87171', fontSize: 12 }}>
          <span>{error}</span>
          <button
            type="button"
            disabled={loading}
            onClick={() => loadData(true)}
            style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid rgba(248,113,113,0.45)', background: 'rgba(248,113,113,0.14)', color: '#fca5a5', fontSize: 12, cursor: 'pointer', flexShrink: 0 }}
          >
            {loading ? '重试中…' : '立即重试'}
          </button>
        </div>
      )}

      {/* 4 品种实时核心卡片（IM / IC 主力高亮） */}
      <div className="fut-overview-grid">
        {PRODUCT_ORDER.map((code) => {
          const p = data?.products?.[code];
          const q2 = p?.contracts?.find((c) => c.roleKey === 'q2');
          const q1 = p?.contracts?.find((c) => c.roleKey === 'q1');
          const stQ2 = p?.stats?.q2;
          const stQ1 = p?.stats?.q1;
          const tone = percentileTone(stQ2?.percentile ?? stQ1?.percentile);
          const isSel = activeCode === code;
          const totalAlpha = q2?.annualDiscountPct != null ? q2.annualDiscountPct + 0.75 * 1.8 - 0.25 : null;
          return (
            <button
              key={code}
              type="button"
              onClick={() => {
                setActiveCode(code);
                if (code === 'IM' || code === 'IC') setCalcCode(code);
              }}
              className={`glass-card fut-prod-card${isSel ? ' active' : ''}`}
            >
              <div className="fut-prod-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 99, background: p?.color || '#94a3b8' }} />
                  <strong style={{ fontSize: 15, color: 'var(--ink)' }}>{code}</strong>
                  <span style={{ fontSize: 12, color: 'var(--dim)' }}>{p?.name || '—'}</span>
                </div>
                {p?.primary && <span className="fut-primary-tag">滚贴水主力</span>}
              </div>

              <div className="fut-prod-spot">
                <span style={{ fontFamily: 'IBM Plex Mono, monospace', fontSize: 13, color: 'var(--ink)', fontWeight: 600 }}>
                  现货 {fmt(p?.spot?.price, 2)}
                </span>
                {p?.spot?.changePct != null && (
                  <span style={{ fontSize: 11.5, fontWeight: 600, fontFamily: 'IBM Plex Mono, monospace', color: p.spot.changePct >= 0 ? '#f87171' : '#3dd68c' }}>
                    {fmtPct(p.spot.changePct, 2)}
                  </span>
                )}
              </div>

              <div className="fut-prod-main-metric">
                <div>
                  <div className="fut-metric-k">隔季远月年化贴水 ({q2?.code || '—'})</div>
                  <div className="fut-metric-v" style={{ color: (q2?.annualDiscountPct ?? 0) >= 8 ? '#3dd68c' : 'var(--ink)' }}>
                    {q2?.annualDiscountPct != null ? `${fmt(q2.annualDiscountPct, 2)}%` : '—'}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="fut-metric-k">远月贴水 / 含息Alpha</div>
                  <div style={{ fontSize: 12, fontFamily: 'IBM Plex Mono, monospace', color: 'var(--dim)' }}>
                    {q2?.basis != null ? `${fmt(q2.basis, 1)}点` : '—'} · <b style={{ color: '#2dd4bf' }}>{totalAlpha != null ? `+${totalAlpha.toFixed(1)}%` : '—'}</b>
                  </div>
                </div>
              </div>

              <div className="fut-prod-foot">
                <span style={{ fontSize: 11, color: 'var(--faint)', fontFamily: 'IBM Plex Mono, monospace' }}>
                  下季 {q1?.annualDiscountPct != null ? `${fmt(q1.annualDiscountPct, 1)}%` : '—'}
                </span>
                <span className="fut-pct-pill" style={{ background: tone.bg, color: tone.color }}>
                  {tone.label}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* AI 建议双卡（精简直给版）：左（首要 & 次要推荐）+ 右（已持有合约滚仓指令） */}
      {data && entryAdvice && rollAdvice && (
        <div className="fut-ai-grid">
          {/* 左卡：首要 & 次要推荐 */}
          <div className="glass-card opt-section-card fut-ai-card">
            <div className="opt-section-head" style={{ marginBottom: 8 }}>
              <div className="opt-section-title">
                <span className="opt-section-bar" style={{ background: entryAdvice.toneColor }} />
                <span>AI 建仓推荐</span>
                <span className="fut-pct-pill" style={{ background: entryAdvice.badgeBg, color: entryAdvice.toneColor }}>
                  {entryAdvice.badge}
                </span>
              </div>
            </div>

            <div className="fut-pick-box primary" style={{ borderColor: `${entryAdvice.toneColor}55`, background: `${entryAdvice.toneColor}0e` }}>
              <div className="fut-pick-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <span className="fut-pick-rank" style={{ background: entryAdvice.badgeBg, color: entryAdvice.toneColor }}>首要推荐</span>
                  <strong style={{ fontSize: 14, color: 'var(--ink)' }}>{entryAdvice.best.q2.code}</strong>
                  <span style={{ fontSize: 12, color: 'var(--dim)' }}>{entryAdvice.best.p.name} · 隔季 {entryAdvice.best.q2.dte}d</span>
                </div>
                <strong style={{ fontSize: 16, fontFamily: 'IBM Plex Mono, monospace', color: '#3dd68c' }}>
                  {entryAdvice.best.ann.toFixed(2)}%
                </strong>
              </div>
              <p className="fut-pick-note">{entryAdvice.bestNote}</p>
            </div>

            {entryAdvice.second && (
              <div className="fut-pick-box">
                <div className="fut-pick-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <span className="fut-pick-rank secondary">次要推荐</span>
                    <strong style={{ fontSize: 13.5, color: 'var(--ink)' }}>{entryAdvice.second.q2.code}</strong>
                    <span style={{ fontSize: 12, color: 'var(--dim)' }}>{entryAdvice.second.p.name} · 隔季 {entryAdvice.second.q2.dte}d</span>
                  </div>
                  <strong style={{ fontSize: 15, fontFamily: 'IBM Plex Mono, monospace', color: '#f5b731' }}>
                    {entryAdvice.second.ann.toFixed(2)}%
                  </strong>
                </div>
                <p className="fut-pick-note">{entryAdvice.secondNote}</p>
              </div>
            )}

            <div style={{ fontSize: 11, color: 'var(--faint)', marginTop: 2 }}>
              📏 参考阈值：<b>IM ≥ 12%</b> / <b>IC ≥ 10.5%</b> 属黄金重仓窗；<b>IM ≥ 9.5%</b> / <b>IC ≥ 8.5%</b> 适合 1 倍分批建底仓（25%期货 + 75%货基）。
            </div>
          </div>

          {/* 右卡：已持有合约滚仓诊断（精简版） */}
          <div className="glass-card opt-section-card fut-ai-card">
            <div className="opt-section-head" style={{ marginBottom: 8 }}>
              <div className="opt-section-title">
                <span className="opt-section-bar" style={{ background: rollAdvice.toneColor }} />
                <span>已持仓 · 滚仓建议</span>
                <span className="fut-pct-pill" style={{ background: rollAdvice.badgeBg, color: rollAdvice.toneColor }}>
                  {rollAdvice.actionBadge}
                </span>
              </div>
            </div>

            <div className="fut-held-bar">
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {PRODUCT_ORDER.map((c) => chipBtn(heldCfg.code === c, () => updateHeldCfg({ code: c }), c, `hc-${c}`))}
              </div>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                {(rollAdvice.prod.contracts || []).map((c) =>
                  chipBtn(heldCfg.roleKey === c.roleKey, () => updateHeldCfg({ roleKey: c.roleKey }), `${c.role}${c.month.slice(2)}`, `hr-${c.roleKey}`)
                )}
                <label className="fut-mini-input">
                  <span>手</span>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    value={heldCfg.lots}
                    onChange={(e) => updateHeldCfg({ lots: Math.max(1, Number(e.target.value) || 1) })}
                  />
                </label>
              </div>
            </div>

            <div className="fut-pick-box primary" style={{ borderColor: `${rollAdvice.toneColor}55`, background: `${rollAdvice.toneColor}0e` }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)', lineHeight: 1.55 }}>
                {rollAdvice.headline}
              </div>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 6, fontSize: 11.5, fontFamily: 'IBM Plex Mono, monospace', color: 'var(--dim)' }}>
                <span>持仓 <b>{rollAdvice.held.code}</b> 剩 {rollAdvice.held.dte}d ({fmt(rollAdvice.held.annualDiscountPct, 2)}%)</span>
                {rollAdvice.bestRoll && (
                  <span style={{ color: '#3dd68c' }}>
                    → {rollAdvice.bestRoll.far.code} 展期 <b>+{rollAdvice.bestRoll.rollAnnualPct.toFixed(2)}%</b>
                  </span>
                )}
              </div>
            </div>

            <div style={{ fontSize: 11.5, color: 'var(--dim)', lineHeight: 1.5 }}>
              ⏱ <b>触发线：</b>{rollAdvice.triggerText} · 优先用期货软件<b>跨期移仓单</b>同步平近开远，避开开收盘 5 分钟。
            </div>
          </div>
        </div>
      )}

      {/* 双核心图表：左（期限结构曲线）+ 右（历史年化贴水率与分位） */}
      {data && (
        <div className="fut-charts-grid">
          <div className="glass-card opt-section-card">
            <div className="opt-section-head" style={{ marginBottom: 12 }}>
              <div>
                <div className="opt-section-title">
                  <span className="opt-section-bar" style={{ background: '#2dd4bf' }} />
                  <span>4 合约期限结构曲线（近月 → 远月）</span>
                </div>
                <div className="opt-section-desc">
                  一眼看出当月 / 下月 / 下季 / 隔季哪个合约的年化贴水率最高，辅助选定滚贴水主力月份。
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {chipBtn(termMetric === 'annual', () => setTermMetric('annual'), '年化贴水%', 'm-ann')}
                {chipBtn(termMetric === 'basisPct', () => setTermMetric('basisPct'), '绝对贴水%', 'm-pct')}
                {chipBtn(termMetric === 'basis', () => setTermMetric('basis'), '贴水点数', 'm-pts')}
                {chipBtn(showAll4Term, () => setShowAll4Term((v) => !v), '叠加 IF/IH', 'm-all')}
              </div>
            </div>
            <TermStructureChart
              products={data.products}
              activeCode={activeCode}
              metric={termMetric}
              showAll4={showAll4Term}
              theme={theme}
            />
          </div>

          <div className="glass-card opt-section-card">
            <div className="opt-section-head" style={{ marginBottom: 12 }}>
              <div>
                <div className="opt-section-title">
                  <span className="opt-section-bar" style={{ background: activeProd?.color || '#f5b731' }} />
                  <span>{activeCode} 历史年化贴水走势与分位</span>
                </div>
                <div className="opt-section-desc">
                  判断当前贴水处于近 2–5 个月高位（适合重仓滚远月）还是低位（贴水偏薄可等或卖 Put）。
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {chipBtn(histRole === 'q1', () => setHistRole('q1'), `下季 (${activeProd?.history?.q1?.length || 0}日)`, 'h-q1')}
                {chipBtn(histRole === 'q2', () => setHistRole('q2'), `隔季 (${activeProd?.history?.q2?.length || 0}日)`, 'h-q2')}
                {(activeCode === 'IM' || activeCode === 'IC') &&
                  chipBtn(compareImIc, () => setCompareImIc((v) => !v), 'IM/IC 对比', 'h-cmp')}
              </div>
            </div>
            <BasisHistoryChart
              products={data.products}
              activeCode={activeCode}
              roleKey={histRole}
              comparePair={compareImIc && (activeCode === 'IM' || activeCode === 'IC')}
              theme={theme}
            />
          </div>
        </div>
      )}

      {/* 双指数日线 K 线趋势定位：左（中证 1000 / IM 现货）+ 右（中证 500 / IC 现货） */}
      {data && (
        <div className="fut-charts-grid">
          <IndexKlineTrendCard
            prod={data.products?.IM}
            rangeBars={klineRange}
            onChangeRange={setKlineRange}
            theme={theme}
          />
          <IndexKlineTrendCard
            prod={data.products?.IC}
            rangeBars={klineRange}
            onChangeRange={setKlineRange}
            theme={theme}
          />
        </div>
      )}

      {/* 整行铺满：4 合约实时基差明细（零左右滚动） */}
      {activeProd && (
        <div className="glass-card opt-section-card">
          <div className="opt-section-head" style={{ marginBottom: 10 }}>
            <div className="opt-section-title">
              <span className="opt-section-bar" style={{ background: activeProd.color }} />
              <span>{activeProd.code}（{activeProd.name}）4 合约实时基差明细</span>
              <span className="opt-section-tag" style={{ color: activeProd.color, borderColor: `${activeProd.color}55` }}>
                乘数 ¥{activeProd.multiplier}/点 · 现货 {fmt(activeProd.spot?.price, 2)}
              </span>
            </div>
          </div>
          <table className="fut-table fut-table-full">
            <thead>
              <tr>
                <th>合约 / 角色</th>
                <th>交割日 (DTE)</th>
                <th>期货现价</th>
                <th>基差 (点)</th>
                <th>绝对贴水</th>
                <th>年化贴水 (Alpha)</th>
                <th>1手本金 / 保证金</th>
                <th>成交 / 持仓</th>
                <th>建议定位</th>
              </tr>
            </thead>
            <tbody>
              {activeProd.contracts.map((c) => {
                const isDiscount = (c.basis ?? 0) < 0;
                const tag = c.roleKey === 'q2'
                  ? { txt: '⭐ 远月滚贴水', color: '#3dd68c', bg: 'rgba(61,214,140,0.14)' }
                  : c.roleKey === 'q1'
                    ? { txt: '主力高流动', color: '#2dd4bf', bg: 'rgba(45,212,191,0.14)' }
                    : c.roleKey === 'm1'
                      ? { txt: c.dte <= 10 ? '临近交割' : '短周期收敛', color: '#f5b731', bg: 'rgba(245,183,49,0.14)' }
                      : { txt: '次月过渡', color: 'var(--dim)', bg: 'rgba(148,163,184,0.12)' };
                return (
                  <tr key={c.code}>
                    <td>
                      <strong style={{ color: 'var(--ink)' }}>{c.code}</strong>
                      <span style={{ marginLeft: 5, fontSize: 11, color: 'var(--dim)' }}>{c.role}</span>
                    </td>
                    <td className="mono">
                      {c.expiry} <span style={{ color: 'var(--faint)' }}>({c.dte}d)</span>
                    </td>
                    <td className="mono">
                      <strong>{fmt(c.last, 1)}</strong>
                      {c.changePct != null && (
                        <span style={{ marginLeft: 5, fontSize: 11, color: c.changePct >= 0 ? '#f87171' : '#3dd68c' }}>
                          {fmtPct(c.changePct, 2)}
                        </span>
                      )}
                    </td>
                    <td className="mono" style={{ color: isDiscount ? '#3dd68c' : '#f87171', fontWeight: 600 }}>
                      {c.basis != null ? `${c.basis > 0 ? '+' : ''}${fmt(c.basis, 1)}` : '—'}
                    </td>
                    <td className="mono" style={{ color: isDiscount ? '#3dd68c' : '#f87171' }}>
                      {fmtPct(c.basisPct, 2)}
                    </td>
                    <td className="mono">
                      <strong style={{ fontSize: 13.5, color: (c.annualDiscountPct ?? 0) >= 8 ? '#3dd68c' : 'var(--ink)' }}>
                        {c.annualDiscountPct != null ? `${fmt(c.annualDiscountPct, 2)}%` : '—'}
                      </strong>
                    </td>
                    <td className="mono" style={{ fontSize: 11.5 }}>
                      {fmtWan(c.notionalCny)} <span style={{ color: 'var(--faint)' }}>/ {fmtWan(c.marginEstCny)}</span>
                    </td>
                    <td className="mono" style={{ fontSize: 11.5, color: 'var(--dim)' }}>
                      {fmt(c.volume, 0)} / {fmt(c.openInterest, 0)}
                    </td>
                    <td>
                      <span className="fut-pct-pill" style={{ color: tag.color, background: tag.bg }}>{tag.txt}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 整行 4 列平铺：跨期展期测算（平近开远） */}
      {activeProd && (
        <div className="glass-card opt-section-card">
          <div className="opt-section-head" style={{ marginBottom: 10 }}>
            <div className="opt-section-title">
              <span className="opt-section-bar" style={{ background: '#f5b731' }} />
              <span>{activeProd.code} 跨期展期测算（平近开远独立年化）</span>
            </div>
          </div>
          <div className="fut-roll-grid-4">
            {(activeProd.rollMatrix || []).map((rm) => (
              <div key={rm.key} className="fut-roll-item">
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)' }}>
                    {rm.fromCode} → {rm.toCode}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--faint)', marginTop: 3, fontFamily: 'IBM Plex Mono, monospace' }}>
                    价差 {fmt(rm.spread, 1)} 点 · +{rm.extraDays}天
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 10, color: 'var(--faint)' }}>展期年化</div>
                  <strong style={{ fontSize: 15, fontFamily: 'IBM Plex Mono, monospace', color: rm.rollAnnualPct >= 10 ? '#3dd68c' : '#f5b731' }}>
                    {rm.rollAnnualPct >= 0 ? '+' : ''}{fmt(rm.rollAnnualPct, 2)}%
                  </strong>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 交互式「1倍无杠杆滚 IC/IM 吃贴水 vs A 股卖 Put」量化对比计算器 */}
      {sim && (
        <div className="glass-card opt-section-card">
          <div className="opt-section-head" style={{ marginBottom: 14 }}>
            <div>
              <div className="opt-section-title">
                <span className="opt-section-bar" style={{ background: '#3dd68c' }} />
                <span>滚 {calcCode} 吃贴水（1 倍无杠杆）vs A 股虚值卖 Put 收益情景对比</span>
              </div>
              <div className="opt-section-desc">
                基于当前实时贴水数据测算：滚期指是「指数 Beta + 贴水 Alpha + 75% 闲置现金息」，卖 Put 是「封顶权利金收益」。
              </div>
            </div>
            <div className="fut-calc-controls">
              {chipBtn(calcCode === 'IM', () => setCalcCode('IM'), 'IM 中证1000', 'c-im')}
              {chipBtn(calcCode === 'IC', () => setCalcCode('IC'), 'IC 中证500', 'c-ic')}
              {chipBtn(calcRole === 'q2', () => setCalcRole('q2'), '隔季远月', 'c-q2')}
              {chipBtn(calcRole === 'q1', () => setCalcRole('q1'), '下季主力', 'c-q1')}
              <label className="fut-mini-input">
                <span>手数</span>
                <input type="number" min="1" max="50" value={calcLots} onChange={(e) => setCalcLots(Math.max(1, Number(e.target.value) || 1))} />
              </label>
              <label className="fut-mini-input">
                <span>闲置现金息%</span>
                <input type="number" step="0.1" min="0" max="6" value={cashYieldPct} onChange={(e) => setCashYieldPct(Number(e.target.value) || 0)} />
              </label>
              <label className="fut-mini-input">
                <span>对比卖Put年化%</span>
                <input type="number" step="0.5" min="2" max="30" value={putAnnualPct} onChange={(e) => setPutAnnualPct(Number(e.target.value) || 0)} />
              </label>
            </div>
          </div>

          <div className="fut-sim-kpis">
            <div className="opt-strat-metric">
              <span>1 倍满额总本金（{sim.lots} 手 {calcContract?.code}）</span>
              <strong>{fmtWan(sim.notional)}</strong>
            </div>
            <div className="opt-strat-metric">
              <span>期货账户留存（25% 含防爆仓垫）</span>
              <strong style={{ color: '#f5b731' }}>{fmtWan(sim.marginAlloc)}</strong>
            </div>
            <div className="opt-strat-metric">
              <span>75% 闲置现金（货基/国债逆回购）</span>
              <strong style={{ color: '#4fa3e0' }}>{fmtWan(sim.idleCash)}（贡献 +{sim.cashContrib.toFixed(2)}%）</strong>
            </div>
            <div className="opt-strat-metric">
              <span>预计年化综合超额 Alpha（扣移仓损耗）</span>
              <strong style={{ color: '#3dd68c' }}>
                +{sim.netAlphaPct.toFixed(2)}%（约 {fmtWan(sim.estAlphaCny)}/年）
              </strong>
            </div>
          </div>

          <div style={{ overflowX: 'auto', marginTop: 14 }}>
            <table className="fut-table">
              <thead>
                <tr>
                  <th>未来 1 年标的指数涨跌情景</th>
                  <th>① 纯买指数 ETF</th>
                  <th>② 1 倍滚 {calcCode} 吃贴水（含现金息）</th>
                  <th>③ A 股虚值卖 Put（Delta ~0.10）</th>
                  <th>胜出策略点评</th>
                </tr>
              </thead>
              <tbody>
                {sim.scenarios.map((sc) => {
                  const winner = sc.rollRet >= sc.putRet && sc.rollRet >= sc.etfRet
                    ? { txt: `滚 ${calcCode} 胜出（多赚 ${(sc.rollRet - sc.putRet).toFixed(1)}%）`, color: '#3dd68c' }
                    : { txt: `卖 Put 更抗跌（少亏 ${(sc.putRet - sc.rollRet).toFixed(1)}%）`, color: '#f5b731' };
                  return (
                    <tr key={sc.label}>
                      <td><strong style={{ color: 'var(--ink)' }}>{sc.label}</strong></td>
                      <td className="mono" style={{ color: sc.etfRet >= 0 ? '#f87171' : '#3dd68c' }}>{fmtPct(sc.etfRet, 1)}</td>
                      <td className="mono" style={{ fontWeight: 700, color: sc.rollRet >= 0 ? '#3dd68c' : '#f87171' }}>{fmtPct(sc.rollRet, 1)}</td>
                      <td className="mono" style={{ fontWeight: 600, color: sc.putRet >= 0 ? '#2dd4bf' : '#f87171' }}>{fmtPct(sc.putRet, 1)}</td>
                      <td style={{ fontSize: 12, color: winner.color }}>{winner.txt}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="opt-card-note" style={{ marginTop: 12 }}>
            🧭 <strong>两者实操组合建议</strong>：滚 IC/IM 吃贴水是<strong>看多指数 + 稳定贴水 Alpha（上不封顶、满额 1 倍不加杠杆）</strong>；卖虚值 Put 是<strong>赚波动率与时间价值（大涨封顶、阴跌略抗跌）</strong>。当 IM/IC 远月年化贴水 ≥ 10% 且估值不高时，用「1 倍滚远月期指 + 75% 现金吃息」性价比极高；想要进一步增强收益或平滑波动，还可以在滚期指底仓之上小仓位卖上方虚值 Call（备兑），或在市场极度恐慌 IV 飙升时叠加卖 Put。
          </div>
        </div>
      )}
    </div>
  );
}
