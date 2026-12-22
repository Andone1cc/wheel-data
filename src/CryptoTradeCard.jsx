import React from 'react';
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

/** 4H 开单统计条：绩效 + 图例 + 上一单 / 下一单 / 全景 */
export function TradeStatsBar({ stats, selectedId, onStep, onOverview }) {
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
        <button type="button" onClick={onOverview}>全景</button>
      </div>
    </div>
  );
}

/** 点击进场点后的详情卡：关键位置 + 信号 + 叠 Buff + 入场逻辑 + 止盈止损与结果 */
export default function CryptoTradeCard({ trade, symbol, dock = 'right', onClose }) {
  if (!trade) return null;
  const isShort = trade.side === 'SHORT';
  const color = TRADE_COLORS[tradeTone(trade)];
  const px = (v) => formatCryptoPrice(v, symbol);
  const isOpen = tradeTone(trade) === 'open';
  const pnlU = trade.realizedR * (trade.riskAcctPct >= 1 ? 10 : 5);
  const levels = [
    { k: '进场', v: trade.entry, note: `${trade.sizingTag}` },
    { k: 'SL', v: trade.sl, note: `-${Number(trade.riskPct).toFixed(2)}%`, c: TRADE_COLORS.loss },
    { k: 'T1', v: trade.t1, note: `${trade.rr1.toFixed(2)}R · ${trade.t1Label}`, c: '#2dd4bf' },
    { k: 'T2', v: trade.t2, note: `${trade.rr2.toFixed(2)}R · ${trade.t2Label}`, c: '#3dd68c' },
  ];

  return (
    <aside className={`crypto-trade-card dock-${dock}`} aria-label={`开单详情 ${trade.id}`}>
      <header>
        <strong style={{ color: isShort ? '#f87171' : '#3dd68c' }}>{trade.id} {isShort ? '▼ 做空' : '▲ 做多'}</strong>
        <span className="crypto-trade-result" style={{ color, borderColor: `${color}66` }}>
          {trade.statusShort} {formatR(trade.realizedR)}
        </span>
        <button type="button" onClick={onClose} aria-label="关闭详情">×</button>
      </header>
      <div className="crypto-trade-meta">
        {trade.dt} (UTC+8) · {trade.regime} · {trade.source === 'LIVE' ? '实时扫描' : '历史回测'}
      </div>

      <section>
        <h5>关键位置</h5>
        <p className="crypto-trade-key-level">★ {trade.keyLevelLabel}</p>
      </section>

      {trade.signals?.length > 0 && (
        <section>
          <h5>信号</h5>
          <div className="crypto-trade-tags">
            {trade.signals.map((s) => <span key={s}>{s}</span>)}
          </div>
        </section>
      )}

      <section>
        <h5>叠 Buff {trade.buffScore}/{trade.buffTotal}</h5>
        <ul className="crypto-trade-buffs">
          {trade.buffs.map((b) => (
            <li key={`${b.tf}-${b.name}`} className={b.hit ? 'hit' : 'miss'}>
              <i>{b.hit ? '✓' : '–'}</i>
              <b>{b.tf} {b.name}</b>
              <span>{b.detail}</span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h5>止盈止损</h5>
        <dl className="crypto-trade-levels">
          {levels.map((l) => (
            <div key={l.k}>
              <dt style={{ color: l.c }}>{l.k}</dt>
              <dd><b>{px(l.v)}</b><span>{l.note}</span></dd>
            </div>
          ))}
        </dl>
      </section>

      <section>
        <h5>入场逻辑 · {trade.combo}</h5>
        <p>{trade.note}</p>
      </section>

      <footer>
        <span>{isOpen ? '当前浮动' : trade.statusLabel}</span>
        <b style={{ color }}>{pnlU > 0 ? '+' : ''}{pnlU.toFixed(1)}U</b>
        {trade.exitDt && <span>离场 {trade.exitDt} @ {px(trade.exitPrice)}</span>}
      </footer>
    </aside>
  );
}
