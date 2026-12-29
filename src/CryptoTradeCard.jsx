import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatCryptoPrice } from './cryptoQuant.js';

export const TRADE_COLORS = { win: '#2dd4bf', loss: '#f87171', open: '#f5b731', probeOpen: '#a78bfa' };

const CHART_TFS = [
  { key: '4h', label: '4H' },
  { key: '1h', label: '1H' },
  { key: '15m', label: '15m' },
];

export function tradeTone(trade) {
  if (trade.status === 'OPEN' || trade.status === 'OPEN_T1') return 'open';
  return trade.realizedR > 0 ? 'win' : 'loss';
}

export function tradeColor(trade) {
  const tone = tradeTone(trade);
  if (tone === 'open' && trade?.isCounterProbe) return TRADE_COLORS.probeOpen;
  return TRADE_COLORS[tone];
}

export function formatR(r) {
  const n = Number(r) || 0;
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}R`;
}

const tradePnlU = (trade) => {
  const riskPct = Number(trade?.riskAcctPct);
  const unitU = Number.isFinite(riskPct) && riskPct > 0 ? 10 * riskPct : 5;
  return (Number(trade?.realizedR) || 0) * unitU;
};
const signed = (n) => `${n > 0 ? '+' : ''}${n.toFixed(1)}`;

/** 图表下方一行：绩效、口径/逆势0.2%筛选、上一单 / 下一单、全部记录 */
export function TradeStatsBar({ stats, selectedId, onStep, saved, savedTitle, recordsOpen, onToggleRecords, archiveSwitch, probeFilter }) {
  return (
    <div className="crypto-trade-bar">
      <div className="crypto-trade-stats">
        <b>{probeFilter?.value === 'PROBE' ? '观察' : probeFilter?.value === 'ALL' ? '合计' : '正式'} {stats.total}</b>
        <span>
          <i style={{ color: TRADE_COLORS.win }}>盈 {stats.wins}</i>{' '}
          <i style={{ color: TRADE_COLORS.loss }}>损 {stats.losses}</i>{' '}
          {stats.open > 0 && <i style={{ color: TRADE_COLORS.open }}>持仓 {stats.open}</i>}
        </span>
        <span>胜率 {stats.winRatePct}%</span>
        <span title="按 1,000U 本金：1.0% = 10U · 0.5% = 5U · 逆势试探 0.2% = 2U；未计手续费与滑点">{probeFilter?.value === 'PROBE' ? '模拟' : probeFilter?.value === 'ALL' ? '含观察' : '累计'} {signed(stats.totalPnlU)}U</span>
        {saved && <span className="crypto-trade-src" title={savedTitle}>{saved}</span>}
      </div>
      <div className="crypto-trade-nav">
        {probeFilter && (
          <div className="crypto-archive-switch" role="tablist" aria-label="正式单与逆势观察筛选">
            {probeFilter.options.map((opt) => (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={probeFilter.value === opt.key}
                className={probeFilter.value === opt.key ? 'active' : ''}
                onClick={() => probeFilter.onChange(opt.key)}
                title={opt.title}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
        {archiveSwitch && (
          <div className="crypto-archive-switch" role="tablist" aria-label="BTC 历史归档口径">
            {archiveSwitch.options.map((opt) => (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={archiveSwitch.value === opt.key}
                className={archiveSwitch.value === opt.key ? 'active' : ''}
                onClick={() => archiveSwitch.onChange(opt.key)}
                title={opt.title}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
        <button type="button" onClick={() => onStep(-1)} aria-label="上一单">‹</button>
        <span className="crypto-trade-cur">{selectedId || '选单'}</span>
        <button type="button" onClick={() => onStep(1)} aria-label="下一单">›</button>
        <button type="button" aria-expanded={recordsOpen} onClick={onToggleRecords}>{recordsOpen ? '收起记录' : '全部记录'}</button>
      </div>
    </div>
  );
}

/** 全部开单记录，最新在上；点一行跳到图上对应位置 */
export function TradeRecordList({ trades, symbol, selectedId, onPick }) {
  return (
    <div className="crypto-trade-records">
      <table>
        <thead>
          <tr><th>编号</th><th>方向</th><th>结果</th><th className="num">盈亏</th><th>进场</th><th className="num">进场价</th><th>离场</th><th className="num">离场价</th></tr>
        </thead>
        <tbody>
          {[...trades].reverse().map((t) => {
            const tone = tradeTone(t);
            const color = tradeColor(t);
            return (
              <tr key={t.id} className={t.id === selectedId ? 'active' : ''} onClick={() => onPick(t)}>
                <td>
                  <button type="button">{t.id}</button>
                  {t.isCounterProbe && (
                    <span
                      style={{
                        marginLeft: 4,
                        fontSize: 9.5,
                        padding: '1px 4px',
                        borderRadius: 4,
                        background: 'rgba(167,139,250,0.16)',
                        color: '#c4b5fd',
                        fontWeight: 600,
                      }}
                    >
                      观察
                    </span>
                  )}
                </td>
                <td style={{ color: t.side === 'SHORT' ? '#f87171' : '#3dd68c' }}>{t.side === 'SHORT' ? '空' : '多'}</td>
                <td style={{ color }}>{t.statusShort}</td>
                <td className="num" style={{ color }}>{signed(tradePnlU(t))}U</td>
                <td>{t.dt.slice(5)}</td>
                <td className="num">{formatCryptoPrice(t.entry, symbol)}</td>
                <td>{tone === 'open' ? '—' : t.exitDt?.slice(5)}</td>
                <td className="num">{tone === 'open' ? '—' : formatCryptoPrice(t.exitPrice, symbol)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 全屏灯箱：支持三图同屏（4H / 1H / 15m）或单图放大 */
function TradeChartLightbox({ trade, mode, onChangeMode, onClose }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const order = ['all', '4h', '1h', '15m'];
        const cur = order.indexOf(mode);
        const step = e.key === 'ArrowRight' ? 1 : -1;
        onChangeMode(order[(cur + step + order.length) % order.length]);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mode, onChangeMode, onClose]);

  const isShort = trade.side === 'SHORT';
  const color = TRADE_COLORS[tradeTone(trade)];
  const modal = (
    <div className="crypto-lightbox" role="dialog" aria-modal="true" aria-label={`${trade.id} 4H/1H/15m 复盘图`} onClick={onClose}>
      <div className="crypto-lightbox-inner" onClick={(e) => e.stopPropagation()}>
        <div className="crypto-lightbox-head">
          <div className="crypto-lightbox-title">
            <strong style={{ color: isShort ? '#f87171' : '#3dd68c' }}>{trade.id} {isShort ? '做空' : '做多'}</strong>
            <span style={{ color }}>{trade.statusShort} {formatR(trade.realizedR)}</span>
            <small>{trade.dt} (UTC+8)</small>
          </div>
          <div className="crypto-lightbox-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={mode === 'all'} onClick={() => onChangeMode('all')}>三图同屏</button>
            {CHART_TFS.map((tf) => (
              <button key={tf.key} type="button" role="tab" aria-selected={mode === tf.key} onClick={() => onChangeMode(tf.key)}>
                {tf.label}
              </button>
            ))}
          </div>
          <button type="button" className="crypto-lightbox-close" onClick={onClose} aria-label="关闭大图">×</button>
        </div>

        {mode === 'all' ? (
          <div className="crypto-lightbox-grid">
            {CHART_TFS.map((tf) => (
              <figure key={tf.key} onClick={() => onChangeMode(tf.key)} title={`点击放大 ${tf.label}`}>
                <figcaption>{tf.label}</figcaption>
                <img src={trade.charts[tf.key]} alt={`${trade.id} ${tf.label} 复盘图`} />
              </figure>
            ))}
          </div>
        ) : (
          <div className="crypto-lightbox-single">
            <img src={trade.charts[mode]} alt={`${trade.id} ${mode.toUpperCase()} 复盘图`} />
          </div>
        )}
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(modal, document.body) : null;
}

/** 点击进场点后的详情卡：内嵌 4H/1H/15m 复盘图 + 原单/新版对比 + 复盘与 Buff 明细 */
export default function CryptoTradeCard({ trade, symbol, dock = 'right', timeframe = '4h', canInspect15m = false, mobileSheet = false, onJumpTimeframe, onClose }) {
  const [expanded, setExpanded] = useState(false);
  const [imgTf, setImgTf] = useState(timeframe === '1h' || timeframe === '15m' ? timeframe : '4h');
  const [lightboxMode, setLightboxMode] = useState(null); // null | 'all' | '4h' | '1h' | '15m'

  useEffect(() => {
    setImgTf(timeframe === '1h' || timeframe === '15m' ? timeframe : '4h');
    setLightboxMode(null);
  }, [trade?.id, timeframe]);

  if (!trade) return null;
  const isShort = trade.side === 'SHORT';
  const color = tradeColor(trade);
  const px = (v) => formatCryptoPrice(v, symbol);
  const pnlU = tradePnlU(trade);
  const hasCharts = Boolean(trade.charts?.['4h'] && trade.charts?.['1h'] && trade.charts?.['15m']);
  const signals = (trade.signals || []).filter((x) => !x.includes(trade.regime));
  const levels = [
    { k: '进场', v: trade.entry, note: trade.sizingTag },
    { k: 'SL', v: trade.sl, note: `-${Number(trade.riskPct).toFixed(2)}%`, c: '#f87171' },
    { k: 'T1', v: trade.t1, note: `${trade.rr1.toFixed(1)}R`, c: '#2dd4bf' },
    { k: 'T2', v: trade.t2, note: `${trade.rr2.toFixed(1)}R`, c: '#3dd68c' },
  ];

  const cardBody = (
    <aside className={`crypto-trade-card dock-${dock}${hasCharts ? ' has-charts' : ''}`} aria-label={`开单详情 ${trade.id}`}>
      <header>
        <strong style={{ color: isShort ? '#f87171' : '#3dd68c' }}>
          {trade.id} {isShort ? '做空' : '做多'}
          {trade.isCounterProbe && (
            <span style={{ marginLeft: 5, fontSize: 10, padding: '1px 5px', borderRadius: 4, background: 'rgba(167,139,250,0.18)', color: '#c4b5fd', fontWeight: 600 }}>
              仅观察 · 模拟 0.2%
            </span>
          )}
        </strong>
        <span style={{ color }}>{trade.statusShort} {formatR(trade.realizedR)} ({signed(pnlU)}U)</span>
        <button type="button" onClick={onClose} aria-label="关闭详情">×</button>
      </header>
      <div className="crypto-trade-meta">
        {trade.dt} · {trade.regime}{trade.missingReason ? ` · ${trade.missingReason}` : ''}{trade.source === 'REVIEW' ? ' · 新版优化' : trade.source === 'CAUSAL' ? ' · 因果前向' : ''}
      </div>

      {hasCharts && (
        <div className="crypto-trade-charts">
          <div className="crypto-trade-chart-bar">
            <div className="crypto-trade-chart-tabs" role="tablist" aria-label="三周期复盘图">
              {CHART_TFS.map((tf) => (
                <button
                  key={tf.key}
                  type="button"
                  role="tab"
                  aria-selected={imgTf === tf.key}
                  onClick={() => setImgTf(tf.key)}
                >
                  {tf.label}
                </button>
              ))}
            </div>
            <button type="button" className="crypto-trade-zoom-btn" onClick={() => setLightboxMode('all')}>
              三图大图
            </button>
          </div>
          <button
            type="button"
            className="crypto-trade-thumb"
            onClick={() => setLightboxMode(imgTf)}
            title="点击放大复盘图"
          >
            <img src={trade.charts[imgTf]} alt={`${trade.id} ${imgTf.toUpperCase()} 复盘图`} loading="eager" />
          </button>
        </div>
      )}

      {trade.tfTable ? (
        <div className="crypto-trade-tftable">
          <table>
            <thead>
              <tr><th>周期</th><th>位置</th><th>信号</th></tr>
            </thead>
            <tbody>
              {trade.tfTable.map((row) => (
                <tr key={row.tf}>
                  <td className="tf">{row.tf}</td>
                  <td>{row.pos}</td>
                  <td>{row.sig}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <dl className="crypto-trade-why">
          <div><dt>位置</dt><dd className="lv">{trade.keyLevelLabel}</dd></div>
          <div><dt>信号</dt><dd>{signals.join(' · ') || '—'}</dd></div>
        </dl>
      )}

      <div className="crypto-trade-levels">
        {levels.map((l) => (
          <div key={l.k}>
            <span style={{ color: l.c }}>{l.k}</span>
            <b>{px(l.v)}</b>
            <small>{l.note}</small>
          </div>
        ))}
      </div>

      {trade.tranches?.length > 0 && (
        <div className="crypto-trade-compare">
          <table>
            <thead>
              <tr><th>分批</th><th>时间</th><th className="num">入场</th><th className="num">结果</th></tr>
            </thead>
            <tbody>
              {trade.tranches.map((tr, i) => (
                <tr key={`${tr.tag}-${i}`} className="new">
                  <td><b>{tr.tag}</b> {Math.round(tr.w * 100)}%</td>
                  <td>{tr.dt.slice(5)}</td>
                  <td className="num">{px(tr.entry)}</td>
                  <td className="num" style={{ color: tr.r > 0 ? '#2dd4bf' : '#f87171' }}>
                    {tr.res} {formatR(tr.r)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="crypto-trade-actions">
        <button type="button" className="crypto-trade-more" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
          {expanded ? '收起' : '复盘明细'}
        </button>
        {onJumpTimeframe && timeframe !== '15m' && canInspect15m && (
          <button type="button" className="crypto-trade-jump" onClick={() => onJumpTimeframe('15m')}>
            看 15m A/B/C →
          </button>
        )}
        {onJumpTimeframe && timeframe !== '4h' && (
          <button type="button" className="crypto-trade-jump" onClick={() => onJumpTimeframe('4h')}>
            ← 回 4H
          </button>
        )}
      </div>

      {expanded && (
        <div className="crypto-trade-expanded">
          {trade.origPlan && (
            <p className="crypto-trade-note">
              原单：{trade.origPlan.dt.slice(5)} @ {px(trade.origPlan.entry)}（{formatR(trade.origPlan.realizedR)}）
              {trade.singleNewR != null ? ` · 优化单笔 ${formatR(trade.singleNewR)}` : ''}
            </p>
          )}
          {trade.review?.conclusion && (
            <p className="crypto-trade-note"><b>结论：</b>{trade.review.conclusion}</p>
          )}
          {!trade.review && (
            <p className="crypto-trade-note">{trade.note}</p>
          )}
          {trade.exitDt && <p className="crypto-trade-note">离场 {trade.exitDt} @ {px(trade.exitPrice)}</p>}
        </div>
      )}

      {hasCharts && lightboxMode && (
        <TradeChartLightbox
          trade={trade}
          mode={lightboxMode}
          onChangeMode={setLightboxMode}
          onClose={() => setLightboxMode(null)}
        />
      )}
    </aside>
  );

  if (mobileSheet && typeof document !== 'undefined') {
    return createPortal(
      <div className="crypto-m-sheet-backdrop" role="dialog" aria-modal="true" aria-label={`开单详情 ${trade.id}`} onClick={onClose}>
        <div className="crypto-m-sheet" onClick={(e) => e.stopPropagation()}>
          <div className="crypto-m-sheet-handle" />
          {cardBody}
        </div>
      </div>,
      document.body
    );
  }
  return cardBody;
}
