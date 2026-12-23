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

const tradePnlU = (trade) => trade.realizedR * (trade.riskAcctPct >= 1 ? 10 : 5);
const signed = (n) => `${n > 0 ? '+' : ''}${n.toFixed(1)}`;

/** 图表下方一行：绩效、上一单 / 下一单、全部记录 */
export function TradeStatsBar({ stats, selectedId, onStep, saved, savedTitle, recordsOpen, onToggleRecords }) {
  return (
    <div className="crypto-trade-bar">
      <div className="crypto-trade-stats">
        <b>开单 {stats.total}</b>
        <span>
          <i style={{ color: TRADE_COLORS.win }}>盈 {stats.wins}</i>{' '}
          <i style={{ color: TRADE_COLORS.loss }}>损 {stats.losses}</i>{' '}
          {stats.open > 0 && <i style={{ color: TRADE_COLORS.open }}>持仓 {stats.open}</i>}
        </span>
        <span>胜率 {stats.winRatePct}%</span>
        <span title="按 1,000U 本金：1.0% 风险 = 10U，0.5% 风险 = 5U；未计手续费与滑点">累计 {signed(stats.totalPnlU)}U</span>
        {saved && <span className="crypto-trade-src" title={savedTitle}>{saved}</span>}
      </div>
      <div className="crypto-trade-nav">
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
            const color = TRADE_COLORS[tone];
            return (
              <tr key={t.id} className={t.id === selectedId ? 'active' : ''} onClick={() => onPick(t)}>
                <td><button type="button">{t.id}</button></td>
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

/** 点击进场点后的详情卡：默认只看结论，Buff 明细与复盘折叠 */
export default function CryptoTradeCard({ trade, symbol, dock = 'right', timeframe = '4h', canInspect15m = false, onJumpTimeframe, onClose }) {
  const [expanded, setExpanded] = useState(false);
  if (!trade) return null;
  const isShort = trade.side === 'SHORT';
  const color = TRADE_COLORS[tradeTone(trade)];
  const px = (v) => formatCryptoPrice(v, symbol);
  const pnlU = tradePnlU(trade);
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
        <span style={{ color }}>{trade.statusShort} {formatR(trade.realizedR)} ({signed(pnlU)}U)</span>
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

      <div className="crypto-trade-actions">
        <button type="button" className="crypto-trade-more" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
          {expanded ? '收起' : 'Buff 明细与复盘'}
        </button>
        {onJumpTimeframe && timeframe !== '15m' && canInspect15m && (
          <button type="button" className="crypto-trade-jump" onClick={() => onJumpTimeframe('15m')}>
            看 15m 入场 →
          </button>
        )}
        {onJumpTimeframe && timeframe !== '4h' && (
          <button type="button" className="crypto-trade-jump" onClick={() => onJumpTimeframe('4h')}>
            ← 回 4H
          </button>
        )}
      </div>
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
