import React, { useState } from 'react';
import { formatCryptoPrice } from './cryptoQuant.js';

export const TRADE_COLORS = { win: '#2dd4bf', loss: '#f87171', open: '#f5b731' };

export function tradeTone(trade) {
  if (trade.status === 'OPEN' || trade.status === 'OPEN_T1') return 'open';
  return trade.realizedR > 0 ? 'win' : 'loss';
}

export function formatR(r) {
  const n = Number(r) || 0;
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}R`;
}

/** 4H 开单统计条：绩效 + 图例 + 上一单 / 下一单 */
export function TradeStatsBar({ stats, selectedId, onStep }) {
  return (
    <div className="crypto-trade-bar">
      <div className="crypto-trade-stats">
        <b>4H 开单 {stats.total} 笔</b>
        <span>盈 {stats.wins} / 损 {stats.losses}{stats.open ? ` / 持仓 ${stats.open}` : ''}</span>
        <span>胜率 {stats.winRatePct}%</span>
        <span title="按 1,000U 本金：1.0% 风险 = 10U，0.5% 风险 = 5U；未计手续费与滑点">
          累计 {stats.totalPnlU > 0 ? '+' : ''}{stats.totalPnlU}U <em>/ 本金 1,000U</em>
        </span>
        <span className="crypto-trade-src">回测 {stats.archiveCount} · 实时 {stats.liveCount}</span>
      </div>
      <div className="crypto-trade-nav">
        <span className="crypto-trade-key">
          ▲多 ▼空
          <i style={{ color: TRADE_COLORS.win }}>●盈</i>
          <i style={{ color: TRADE_COLORS.loss }}>●损</i>
          <i style={{ color: TRADE_COLORS.open }}>●持仓</i>
        </span>
        <button type="button" onClick={() => onStep(-1)} aria-label="上一单">‹</button>
        <span className="crypto-trade-cur">{selectedId || '点击进场点看详情'}</span>
        <button type="button" onClick={() => onStep(1)} aria-label="下一单">›</button>
      </div>
    </div>
  );
}

/** 点击进场点后的详情卡：默认只看结论，Buff 明细与复盘折叠 */
export default function CryptoTradeCard({ trade, symbol, dock = 'right', onClose }) {
  const [expanded, setExpanded] = useState(false);
  if (!trade) return null;
  const isShort = trade.side === 'SHORT';
  const color = TRADE_COLORS[tradeTone(trade)];
  const px = (v) => formatCryptoPrice(v, symbol);
  const pnlU = trade.realizedR * (trade.riskAcctPct >= 1 ? 10 : 5);
  const signals = (trade.signals || []).filter((x) => !x.includes(trade.regime));
  const levels = [
    { k: '进场', v: trade.entry, note: trade.sizingTag },
    { k: 'SL', v: trade.sl, note: `-${Number(trade.riskPct).toFixed(2)}%`, c: '#f87171' },
    { k: 'T1', v: trade.t1, note: `${trade.rr1.toFixed(1)}R`, c: '#2dd4bf' },
    { k: 'T2', v: trade.t2, note: `${trade.rr2.toFixed(1)}R`, c: '#3dd68c' },
  ];

  return (
    <aside className={`crypto-trade-card dock-${dock}`} aria-label={`开单详情 ${trade.id}`}>
      <header>
        <strong style={{ color: isShort ? '#f87171' : '#3dd68c' }}>{trade.id} {isShort ? '做空' : '做多'}</strong>
        <span style={{ color }}>{trade.statusShort} {formatR(trade.realizedR)} ({pnlU > 0 ? '+' : ''}{pnlU.toFixed(1)}U)</span>
        <button type="button" onClick={onClose} aria-label="关闭详情">×</button>
      </header>
      <div className="crypto-trade-meta">{trade.dt} · {trade.regime}</div>

      <dl className="crypto-trade-why">
        <div><dt>位置</dt><dd className="lv">{trade.keyLevelLabel}</dd></div>
        <div><dt>信号</dt><dd>{signals.join(' · ') || '—'}</dd></div>
        <div>
          <dt>Buff</dt>
          <dd>
            <b>{trade.buffScore}/{trade.buffTotal}</b>
            {trade.buffScore < trade.buffTotal && ` 缺 ${trade.buffs.filter((b) => !b.hit).map((b) => `${b.tf} ${b.name}`).join('、')}`}
          </dd>
        </div>
      </dl>

      <div className="crypto-trade-levels">
        {levels.map((l) => (
          <div key={l.k}>
            <span style={{ color: l.c }}>{l.k}</span>
            <b>{px(l.v)}</b>
            <small>{l.note}</small>
          </div>
        ))}
      </div>

      <button type="button" className="crypto-trade-more" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
        {expanded ? '收起' : 'Buff 明细与复盘'}
      </button>
      {expanded && (
        <>
          <ul className="crypto-trade-buffs">
            {trade.buffs.map((b) => (
              <li key={`${b.tf}-${b.name}`} className={b.hit ? 'hit' : 'miss'}>
                <i>{b.hit ? '✓' : '–'}</i>
                <b>{b.tf} {b.name}</b>
                <span>{b.detail}</span>
              </li>
            ))}
          </ul>
          <p className="crypto-trade-note">{trade.note}</p>
          {trade.exitDt && <p className="crypto-trade-note">离场 {trade.exitDt} @ {px(trade.exitPrice)}</p>}
        </>
      )}
    </aside>
  );
}
