import React from 'react';
import type { OrderBookDepth } from '../types/trading.ts';
import { formatPrice, formatQty, formatUsd } from '../utils/format.ts';

interface OrderBookPanelProps {
  depth: OrderBookDepth | null;
  loading: boolean;
}

export const OrderBookPanel: React.FC<OrderBookPanelProps> = ({ depth, loading }) => {
  const maxUsd = React.useMemo(() => {
    if (!depth) return 1;
    const all = [...depth.bids, ...depth.asks].map((l) => l.totalUsd);
    return Math.max(1, ...all);
  }, [depth]);

  return (
    <div className="border border-slate-800/80 rounded-lg bg-[#111827] overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">
            Live Spot Order Book
          </h2>
          <p className="text-[11px] text-slate-400">
            {depth ? `${depth.source} · Spread ${depth.spreadPct.toFixed(4)}%` : 'Loading market depth...'}
          </p>
        </div>
      </div>

      {loading && !depth ? (
        <div className="p-5 text-xs text-slate-400 text-center">
          Fetching live bids and asks...
        </div>
      ) : !depth ? (
        <div className="p-5 text-xs text-slate-400 text-center">
          Order book unavailable for this pair.
        </div>
      ) : (
        <div className="text-[11px] font-mono tabular-nums">
          <div className="grid grid-cols-3 px-4 py-1.5 text-slate-500 border-b border-slate-800/60">
            <span>Price (USDT)</span>
            <span className="text-right">Size</span>
            <span className="text-right">Notional</span>
          </div>

          {/* Asks (reversed so lowest ask sits right above spread) */}
          <div className="divide-y divide-slate-800/30">
            {depth.asks
              .slice(0, 6)
              .reverse()
              .map((ask, idx) => {
                const widthPct = Math.min(100, (ask.totalUsd / maxUsd) * 100);
                return (
                  <div
                    key={`ask_${idx}`}
                    className="relative grid grid-cols-3 px-4 py-1 items-center"
                  >
                    <div
                      className="absolute inset-y-0 right-0 bg-rose-500/10 pointer-events-none"
                      style={{ width: `${widthPct}%` }}
                    />
                    <span className="relative text-rose-400">{formatPrice(ask.price)}</span>
                    <span className="relative text-right text-slate-300">{formatQty(ask.qty)}</span>
                    <span className="relative text-right text-slate-400">{formatUsd(ask.totalUsd)}</span>
                  </div>
                );
              })}
          </div>

          {/* Spread divider */}
          <div className="px-4 py-1.5 bg-[#0D131F] border-y border-slate-800/80 flex items-center justify-between text-slate-300">
            <span>Best Spread</span>
            <span>{depth.spreadPct.toFixed(4)}%</span>
          </div>

          {/* Bids */}
          <div className="divide-y divide-slate-800/30">
            {depth.bids.slice(0, 6).map((bid, idx) => {
              const widthPct = Math.min(100, (bid.totalUsd / maxUsd) * 100);
              return (
                <div
                  key={`bid_${idx}`}
                  className="relative grid grid-cols-3 px-4 py-1 items-center"
                >
                  <div
                    className="absolute inset-y-0 right-0 bg-emerald-500/10 pointer-events-none"
                    style={{ width: `${widthPct}%` }}
                  />
                  <span className="relative text-emerald-400">{formatPrice(bid.price)}</span>
                  <span className="relative text-right text-slate-300">{formatQty(bid.qty)}</span>
                  <span className="relative text-right text-slate-400">{formatUsd(bid.totalUsd)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
