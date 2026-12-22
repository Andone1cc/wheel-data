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

export default function CnFuturesBasisPanel({ active = true, theme = 'dark' }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeCode, setActiveCode] = useState('IM'); // IM | IC | IF | IH
  const [termMetric, setTermMetric] = useState('annual'); // annual | basisPct | basis
  const [showAll4Term, setShowAll4Term] = useState(false);
  const [histRole, setHistRole] = useState('q1'); // q1 (106d) | q2 (47d)
  const [compareImIc, setCompareImIc] = useState(true);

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
      const res = await fetch(`${base}/api/cn-futures${force ? '?refresh=1' : ''}`, {
        cache: force ? 'no-store' : 'default',
        signal: AbortSignal.timeout(15000),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.products) throw new Error(json?.error || `HTTP ${res.status}`);
      setData(json);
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

  // ── AI 建仓与品种优选建议引擎（自动评估 IM / IC 远月贴水与历史分位） ──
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
        // 综合性价比评分：贴水年化权重 65% + 历史分位权重 35%
        const score = ann * 6.2 + pct * 0.35;
        return { code, p, q2, q1, stQ2, stQ1, ann, pct, totalAlpha, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);

    const best = candidates[0];
    const second = candidates[1] || null;
    if (!best) return null;

    let level = 'WAIT';
    let badge = '⏳ 贴水偏薄 · 观望或先卖 Put';
    let toneColor = '#94a3b8';
    let badgeBg = 'rgba(148,163,184,0.14)';
    let summary = `当前 ${best.code} 隔季年化贴水 ${best.ann.toFixed(2)}%（${best.pct}% 分位），贴水安全垫偏薄；暂不急于重仓滚期指，可先用 A 股虚值卖 Put 赚时间价值，等大跌贴水拉宽至 ≥ 9% 再切换滚远月。`;
    let batchPlan = '建议先留现金吃息或用 20%–30% 仓位做保守卖 Put（|Delta| 0.05–0.12），等待贴水放大窗口。';

    if (best.ann >= 10 && best.pct >= 60) {
      level = 'STRONG';
      badge = '🔥 强性价比建仓窗 · 优先滚远月';
      toneColor = '#3dd68c';
      badgeBg = 'rgba(61,214,140,0.16)';
      summary = `当前 ${best.q2.code}（${best.p.name} 隔季，剩 ${best.q2.dte} 天）年化贴水高达 ${best.ann.toFixed(2)}%（近 ${best.stQ2?.count || 47} 日 ${best.pct}% 高分位），叠 75% 闲置现金息综合超额约 +${best.totalAlpha.toFixed(2)}%/年，属于高赔率建仓区间。`;
      batchPlan = `可按 1 倍无杠杆分 2 批建仓：先在 ${best.q2.code} 买一/中间价（约 ${fmt(best.q2.bid1 || best.q2.last, 1)}）挂限价开 1 批；若盘中急跌贴水再拉宽 30–50 点补第 2 批。`;
    } else if (best.ann >= 7.5 || best.pct >= 45) {
      level = 'MODERATE';
      badge = '✅ 贴水中性适中 · 可分批建仓';
      toneColor = '#2dd4bf';
      badgeBg = 'rgba(45,212,191,0.16)';
      summary = `当前 ${best.q2.code} 隔季年化贴水 ${best.ann.toFixed(2)}%（${best.pct}% 分位），含现金息综合超额约 +${best.totalAlpha.toFixed(2)}%/年，性价比适中，适合作为长期指数增强底仓逐步切入。`;
      batchPlan = `建议先开 1 手 ${best.q2.code} 远月底仓（严控 1 倍无杠杆），剩余仓位留作逢大跌贴水放大时再加，或搭配小仓位卖虚值 Put 过渡。`;
    }

    const pairNote = second
      ? `次选对比：${second.q2.code}（${second.p.name} 隔季）年化贴水 ${second.ann.toFixed(2)}%（${second.pct}% 分位，含息 Alpha +${second.totalAlpha.toFixed(2)}%）。${best.ann - second.ann >= 0.6 ? `${best.code} 贴水显著更厚，弹性更高；偏稳健可各配一半分散风格。` : '两者贴水非常接近，偏稳健选 IC 中证500，偏高弹性选 IM 中证1000。'}`
      : '';

    const spreadPts = best.q2.ask1 && best.q2.bid1 ? Number((best.q2.ask1 - best.q2.bid1).toFixed(1)) : null;

    return {
      level,
      badge,
      toneColor,
      badgeBg,
      best,
      second,
      summary,
      batchPlan,
      pairNote,
      spreadPts,
      oneLotNotional: best.q2.notionalCny,
      oneLotMargin25: best.q2.notionalCny ? Math.round(best.q2.notionalCny * 0.25) : null,
      oneLotIdle75: best.q2.notionalCny ? Math.round(best.q2.notionalCny * 0.75) : null,
    };
  }, [data, cashYieldPct]);

  // ── AI 已持仓智能滚仓（移仓）诊断引擎 ──
  const rollAdvice = useMemo(() => {
    const prod = data?.products?.[heldCfg.code];
    if (!prod?.contracts?.length) return null;
    const held = prod.contracts.find((c) => c.roleKey === heldCfg.roleKey) || prod.contracts[2] || prod.contracts[0];
    if (!held?.last) return null;

    const lots = Math.max(1, Number(heldCfg.lots) || 1);
    const byRole = Object.fromEntries(prod.contracts.map((c) => [c.roleKey, c]));
    const q1 = byRole.q1;
    const q2 = byRole.q2;
    const pctQ2 = prod.stats?.q2?.percentile ?? 50;

    // 找出比当前持有合约更远的候选合约，计算「平近开远」独立展期年化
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
        const cashDelta = Math.round((far.last - held.last) * prod.multiplier * lots); // 负数 = 移仓到更低价远月释放现金
        return { far, extraDays, spread, rollAnnualPct, cashDelta };
      })
      .sort((a, b) => {
        // 优先选隔季 q2（低频），除非下季流动性明显压倒且年化高出 >1%
        if (a.far.roleKey === 'q2' && b.rollAnnualPct - a.rollAnnualPct < 1.0) return -1;
        if (b.far.roleKey === 'q2' && a.rollAnnualPct - b.rollAnnualPct < 1.0) return 1;
        return b.rollAnnualPct - a.rollAnnualPct;
      });

    const bestRoll = fartherTargets[0] || null;
    let actionBadge = '✅ 继续持有 · 暂无需移仓';
    let toneColor = '#2dd4bf';
    let badgeBg = 'rgba(45,212,191,0.16)';
    let headline = '';
    let reason = '';
    let nextWindow = '';

    if (held.roleKey === 'q2') {
      actionBadge = '🛡️ 已在最优隔季远月 · 躺赢吃贴水';
      toneColor = '#3dd68c';
      badgeBg = 'rgba(61,214,140,0.16)';
      headline = `继续安心持有 ${held.code}（${lots} 手），当前无需任何移仓操作`;
      reason = `${held.code} 已经是当前最远月隔季合约（剩 ${held.dte} 天，年化贴水 ${fmt(held.annualDiscountPct, 2)}%），展期摩擦成本最低。当下只需让剩余 75% 闲置资金持续滚国债逆回购 / 场内货基吃息。`;
      nextWindow = `预计还有约 ${Math.max(15, held.dte - 30)} 天后（当 ${held.code} 剩 25–35 天、下一期新隔季合约放量时），再启动「平 ${held.code} → 开新隔季」移仓。`;
    } else if (held.dte <= 10 && bestRoll) {
      actionBadge = '🚨 临近交割 · 建议立即平近开远';
      toneColor = '#f87171';
      badgeBg = 'rgba(248,113,113,0.16)';
      headline = `立即执行：平多 ${held.code}（${lots} 手）→ 开多 ${bestRoll.far.code}（${lots} 手）`;
      reason = `${held.code} 距交割仅剩 ${held.dte} 天，临近交割日流动性衰减且基差已基本收敛完毕。现在滚入 ${bestRoll.far.code} 可延长锁定期 +${bestRoll.extraDays} 天，跨期价差 ${bestRoll.spread} 点，展期独立年化 ${fmtPct(bestRoll.rollAnnualPct, 2)}。`;
      nextWindow = '务必避开交割日最后 2 小时，建议今天盘中流动性高峰（10:00–11:15 / 13:30–14:40）完成移仓。';
    } else if ((held.roleKey === 'm1' || held.roleKey === 'm2') && bestRoll) {
      if (bestRoll.rollAnnualPct >= 9.5 || pctQ2 >= 65) {
        actionBadge = '⚡ 远月贴水偏厚 · 建议提前滚向远月';
        toneColor = '#f5b731';
        badgeBg = 'rgba(245,183,49,0.16)';
        headline = `趁贴水丰厚提前移仓：平 ${held.code} → 开 ${bestRoll.far.code}（${lots} 手）`;
        reason = `${held.code} 仅剩 ${held.dte} 天且很快面临展期；当前滚到 ${bestRoll.far.code} 跨期价差 ${bestRoll.spread} 点，展期独立年化高达 ${fmtPct(bestRoll.rollAnnualPct, 2)}（隔季处于 ${pctQ2}% 历史分位），提前锁定远月厚贴水非常划算。`;
        nextWindow = `若想多吃几天近月快速收敛，最晚也要在 ${held.code} 剩 7–10 天前完成平近开远。`;
      } else {
        actionBadge = '⏳ 先吃近月收敛 · 择机滚向远月';
        toneColor = '#2dd4bf';
        badgeBg = 'rgba(45,212,191,0.16)';
        headline = `暂持有 ${held.code}，等距交割 7–10 天或远月年化跳升至 ≥ 10% 再滚 ${bestRoll.far.code}`;
        reason = `${held.code} 还有 ${held.dte} 天到期（当前剩余年化贴水 ${fmt(held.annualDiscountPct, 2)}%），而滚向 ${bestRoll.far.code} 的展期年化为 ${fmtPct(bestRoll.rollAnnualPct, 2)}，暂不急于立刻切换。`;
        nextWindow = `盯盘触发点：① ${held.code} 剩余 ≤ 10 天；或 ② 市场回调带动 ${bestRoll.far.code} 展期年化冲破 10% 时立刻提前滚仓。`;
      }
    } else if (held.roleKey === 'q1' && bestRoll) {
      if (bestRoll.rollAnnualPct >= 10.5 && pctQ2 >= 65) {
        actionBadge = '🔁 下季→隔季展期很肥 · 可顺势前滚';
        toneColor = '#3dd68c';
        badgeBg = 'rgba(61,214,140,0.16)';
        headline = `可分批前滚：平 ${held.code} → 开 ${bestRoll.far.code}（锁定 +${bestRoll.rollAnnualPct.toFixed(2)}% 展期年化）`;
        reason = `虽然 ${held.code} 还有 ${held.dte} 天到期、不急于交割，但当下「${held.code} → ${bestRoll.far.code}」的跨期展期独立年化达到 ${fmtPct(bestRoll.rollAnnualPct, 2)}（隔季 ${pctQ2}% 高分位），提前滚到隔季能把多出来的 +${bestRoll.extraDays} 天贴水提前锁死。`;
        nextWindow = `也可选择只滚一半仓位到 ${bestRoll.far.code}，另一半留 ${held.code} 等 DTE 降至 25–30 天再滚，兼顾流动性与远月高贴水。`;
      } else {
        actionBadge = '✅ 安心持有下季主力 · 暂无需折腾';
        toneColor = '#2dd4bf';
        badgeBg = 'rgba(45,212,191,0.16)';
        headline = `继续持有 ${held.code}（${lots} 手，剩 ${held.dte} 天），暂无需移仓`;
        reason = `${held.code} 是当前成交/持仓最活跃的主力合约，剩余天数充裕（${held.dte} 天），当前剩余年化贴水 ${fmt(held.annualDiscountPct, 2)}%，没必要为小幅差价付出双边滑点。`;
        nextWindow = `下次移仓触发线：等 ${held.code} 剩余 ≤ 25 天，或「${held.code} → ${bestRoll.far.code}」展期年化升至 ≥ 10.5% 时再滚动到隔季。`;
      }
    }

    return {
      prod,
      held,
      lots,
      bestRoll,
      q1,
      q2,
      actionBadge,
      toneColor,
      badgeBg,
      headline,
      reason,
      nextWindow,
      heldNotional: held.notionalCny ? held.notionalCny * lots : null,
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
        <div style={{ padding: '10px 14px', borderRadius: 10, background: 'rgba(248,113,113,0.12)', border: '1px solid rgba(248,113,113,0.35)', color: '#f87171', fontSize: 12 }}>
          {error}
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

      {/* AI 建议双卡：左（新开仓与品种优选建议）+ 右（已持有合约 · 智能滚仓/移仓诊断） */}
      {data && entryAdvice && rollAdvice && (
        <div className="fut-ai-grid">
          {/* 左卡：AI 新开仓建议 */}
          <div className="glass-card opt-section-card fut-ai-card">
            <div className="opt-section-head" style={{ marginBottom: 10 }}>
              <div>
                <div className="opt-section-title">
                  <span className="opt-section-bar" style={{ background: entryAdvice.toneColor }} />
                  <span>AI 滚贴水建仓建议</span>
                  <span className="fut-pct-pill" style={{ background: entryAdvice.badgeBg, color: entryAdvice.toneColor }}>
                    {entryAdvice.badge}
                  </span>
                </div>
                <div className="opt-section-desc">
                  综合当前 IM / IC 隔季年化贴水、历史分位与 75% 闲置现金息自动生成实时操作建议。
                </div>
              </div>
            </div>

            <div className="fut-ai-verdict" style={{ borderColor: `${entryAdvice.toneColor}44`, background: `${entryAdvice.toneColor}0d` }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)', marginBottom: 4 }}>
                首选标的：{entryAdvice.best.q2.code}（{entryAdvice.best.p.name} · 隔季 {entryAdvice.best.q2.dte}天）
              </div>
              <div style={{ fontSize: 12, color: 'var(--dim)', lineHeight: 1.6 }}>
                {entryAdvice.summary}
              </div>
            </div>

            <div className="fut-ai-steps">
              <div className="fut-ai-step">
                <span className="fut-step-num">1</span>
                <div>
                  <strong>1 倍满额资金配比（严禁加杠杆）</strong>
                  <p>
                    1 手 {entryAdvice.best.q2.code} 名义本金约 <b>{fmtWan(entryAdvice.oneLotNotional)}</b>：期货账户放 <b>{fmtWan(entryAdvice.oneLotMargin25)}</b>（25%，含保证金与抗暴跌缓冲），其余 <b>{fmtWan(entryAdvice.oneLotIdle75)}</b>（75%）买场内货基 / 国债逆回购吃息。
                  </p>
                </div>
              </div>
              <div className="fut-ai-step">
                <span className="fut-step-num">2</span>
                <div>
                  <strong>分批限价建仓与盘口把控</strong>
                  <p>
                    {entryAdvice.batchPlan}
                    {entryAdvice.spreadPts != null ? `（当前盘口买卖一档价差约 ${entryAdvice.spreadPts} 点，切忌市价扫单。）` : ''}
                  </p>
                </div>
              </div>
              <div className="fut-ai-step">
                <span className="fut-step-num">3</span>
                <div>
                  <strong>品种对比与卖 Put 搭配</strong>
                  <p>{entryAdvice.pairNote}</p>
                </div>
              </div>
            </div>
          </div>

          {/* 右卡：AI 已持有合约滚仓/移仓诊断 */}
          <div className="glass-card opt-section-card fut-ai-card">
            <div className="opt-section-head" style={{ marginBottom: 10 }}>
              <div>
                <div className="opt-section-title">
                  <span className="opt-section-bar" style={{ background: rollAdvice.toneColor }} />
                  <span>已持有合约 · AI 滚仓诊断</span>
                  <span className="fut-pct-pill" style={{ background: rollAdvice.badgeBg, color: rollAdvice.toneColor }}>
                    {rollAdvice.actionBadge}
                  </span>
                </div>
                <div className="opt-section-desc">
                  选择你当前持有的多单合约，实时判断「继续持有 / 立即移仓 / 趁高贴水前滚」。
                </div>
              </div>
            </div>

            {/* 持仓选择器（持久化保存） */}
            <div className="fut-held-bar">
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {PRODUCT_ORDER.map((c) => chipBtn(heldCfg.code === c, () => updateHeldCfg({ code: c }), c, `hc-${c}`))}
              </div>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                {(rollAdvice.prod.contracts || []).map((c) =>
                  chipBtn(heldCfg.roleKey === c.roleKey, () => updateHeldCfg({ roleKey: c.roleKey }), `${c.role} ${c.month.slice(2)}`, `hr-${c.roleKey}`)
                )}
                <label className="fut-mini-input">
                  <span>手数</span>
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

            {/* 滚仓核心指令 */}
            <div className="fut-ai-verdict" style={{ borderColor: `${rollAdvice.toneColor}44`, background: `${rollAdvice.toneColor}0d` }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)', marginBottom: 4 }}>
                {rollAdvice.headline}
              </div>
              <div style={{ fontSize: 12, color: 'var(--dim)', lineHeight: 1.6 }}>
                {rollAdvice.reason}
              </div>
            </div>

            {/* 滚仓参数对照 */}
            <div className="fut-roll-mini-kpis">
              <div className="opt-strat-metric">
                <span>当前持仓（{rollAdvice.held.code}）</span>
                <strong>剩 {rollAdvice.held.dte}天 · {fmt(rollAdvice.held.annualDiscountPct, 2)}%</strong>
              </div>
              <div className="opt-strat-metric">
                <span>名义敞口（{rollAdvice.lots} 手）</span>
                <strong>{fmtWan(rollAdvice.heldNotional)}</strong>
              </div>
              <div className="opt-strat-metric">
                <span>{rollAdvice.bestRoll ? `目标远月（${rollAdvice.bestRoll.far.code}）` : '已是最远隔季'}</span>
                <strong style={{ color: '#3dd68c' }}>
                  {rollAdvice.bestRoll ? `展期 +${rollAdvice.bestRoll.rollAnnualPct.toFixed(2)}%` : `剩 ${rollAdvice.held.dte}天`}
                </strong>
              </div>
            </div>

            <div className="fut-ai-steps" style={{ marginTop: 10 }}>
              <div className="fut-ai-step">
                <span className="fut-step-num">⏱</span>
                <div>
                  <strong>下次滚仓时间窗</strong>
                  <p>{rollAdvice.nextWindow}</p>
                </div>
              </div>
              <div className="fut-ai-step">
                <span className="fut-step-num">⚙</span>
                <div>
                  <strong>低滑点安全移仓 3 步法</strong>
                  <p>
                    ① 优先使用期货软件<b>「跨期移仓 / 组合指令单」</b>同步平近开远，零单边敞口风险；② 手动操作选 <b>10:00–11:15</b> 或 <b>13:30–14:40</b> 流动性高峰，先开远月再平近月（保证金充足时）逐手对倒；③ 严禁拖到交割日最后 2 小时。
                  </p>
                </div>
              </div>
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

      {/* 明细表：4 合约实时基差表 + 跨期展期（平近开远）测算 */}
      {activeProd && (
        <div className="fut-tables-grid">
          <div className="glass-card opt-section-card">
            <div className="opt-section-head" style={{ marginBottom: 12 }}>
              <div className="opt-section-title">
                <span className="opt-section-bar" style={{ background: activeProd.color }} />
                <span>{activeProd.code}（{activeProd.name}）4 合约实时基差明细</span>
                <span className="opt-section-tag" style={{ color: activeProd.color, borderColor: `${activeProd.color}55` }}>
                  乘数 ¥{activeProd.multiplier}/点 · 现货 {fmt(activeProd.spot?.price, 2)}
                </span>
              </div>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="fut-table">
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
                      ? { txt: '⭐ 远月低频滚贴水', color: '#3dd68c', bg: 'rgba(61,214,140,0.14)' }
                      : c.roleKey === 'q1'
                        ? { txt: '主力高流动性', color: '#2dd4bf', bg: 'rgba(45,212,191,0.14)' }
                        : c.roleKey === 'm1'
                          ? { txt: c.dte <= 10 ? '临近交割移仓' : '短周期收敛', color: '#f5b731', bg: 'rgba(245,183,49,0.14)' }
                          : { txt: '次月过渡', color: 'var(--dim)', bg: 'rgba(148,163,184,0.12)' };
                    return (
                      <tr key={c.code}>
                        <td>
                          <strong style={{ color: 'var(--ink)' }}>{c.code}</strong>
                          <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--dim)' }}>{c.role}</span>
                        </td>
                        <td className="mono">
                          {c.expiry} <span style={{ color: 'var(--faint)' }}>({c.dte}d)</span>
                        </td>
                        <td className="mono">
                          <strong>{fmt(c.last, 1)}</strong>
                          {c.changePct != null && (
                            <span style={{ marginLeft: 6, fontSize: 11, color: c.changePct >= 0 ? '#f87171' : '#3dd68c' }}>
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
          </div>

          <div className="glass-card opt-section-card">
            <div className="opt-section-head" style={{ marginBottom: 12 }}>
              <div className="opt-section-title">
                <span className="opt-section-bar" style={{ background: '#f5b731' }} />
                <span>跨期展期测算（平近开远）</span>
              </div>
              <div className="opt-section-desc">
                测算当下把近月多单「移仓到远月」多锁定这段时间的独立年化贴水率。
              </div>
            </div>
            <div className="fut-roll-list">
              {(activeProd.rollMatrix || []).map((rm) => (
                <div key={rm.key} className="fut-roll-item">
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)' }}>
                      {rm.fromCode} → {rm.toCode}
                      <span style={{ marginLeft: 6, fontSize: 11, fontWeight: 400, color: 'var(--dim)' }}>{rm.label}</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--faint)', marginTop: 3, fontFamily: 'IBM Plex Mono, monospace' }}>
                      跨期价差 {fmt(rm.spread, 1)} 点 ({fmtPct(rm.spreadPct, 2)}) · 展期 +{rm.extraDays} 天
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 10.5, color: 'var(--faint)' }}>展期独立年化</div>
                    <strong style={{ fontSize: 15, fontFamily: 'IBM Plex Mono, monospace', color: rm.rollAnnualPct >= 8 ? '#3dd68c' : '#f5b731' }}>
                      {rm.rollAnnualPct >= 0 ? '+' : ''}{fmt(rm.rollAnnualPct, 2)}%
                    </strong>
                  </div>
                </div>
              ))}
            </div>
            <div className="opt-card-note" style={{ marginTop: 12 }}>
              💡 <strong>移仓纪律</strong>：当「下季 → 隔季」或「当月 → 隔季」的展期独立年化处于高位（如 IM ≥ 10%、IC ≥ 8%），且近月距交割仅剩 5–10 个交易日时，执行平近开远最划算，全年只需移仓 2–3 次。
            </div>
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
