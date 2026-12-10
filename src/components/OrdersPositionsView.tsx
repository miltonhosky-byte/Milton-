import React from 'react';
import { Download, RotateCcw, Lock } from 'lucide-react';
import type { RiskConfig, SpotLot, SpotOrderRecord, SpotTicker } from '../types/trading.ts';
import { formatPct, formatPrice, formatQty, formatTimeShort, formatUsd } from '../utils/format.ts';

interface OrdersPositionsViewProps {
  lots: SpotLot[];
  orders: SpotOrderRecord[];
  tickersBySymbol: Record<string, SpotTicker>;
  risk: RiskConfig;
  onManualSellLot: (lotId: string) => void;
  onLoadTenUsdPreview: () => void;
  onResetPortfolio: () => void;
}

export const OrdersPositionsView: React.FC<OrdersPositionsViewProps> = ({
  lots,
  orders,
  tickersBySymbol,
  risk,
  onManualSellLot,
  onLoadTenUsdPreview,
  onResetPortfolio,
}) => {
  const handleExportCsv = () => {
    if (orders.length === 0) return;
    const headers = [
      'Timestamp',
      'Symbol',
      'Side',
      'OrderType',
      'Price',
      'Quantity',
      'TotalUSD',
      'FeeUSD',
      'RealizedPnlUSD',
      'Automated',
      'Reason',
    ];
    const lines = orders.map((o) =>
      [
        new Date(o.timestamp).toISOString(),
        o.symbol,
        o.side,
        o.orderType,
        o.price,
        o.quantity,
        o.totalUsd.toFixed(2),
        o.feeUsd.toFixed(4),
        o.realizedPnlUsd !== undefined ? o.realizedPnlUsd.toFixed(2) : '',
        o.automated ? 'AUTO' : 'MANUAL',
        `"${o.reason.replace(/"/g, '""')}"`,
      ].join(',')
    );
    const csv = [headers.join(','), ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meridian-spot-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      {/* Open Spot Holdings */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Open Spot Positions ({lots.length})
            </h2>
            <p className="text-xs text-slate-400">
              Unleveraged spot inventory · Lots below profit floor are protected from selling at a loss
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onLoadTenUsdPreview}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-emerald-700/70 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-900/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Load $10 Dummy Preview</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={orders.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download CSV</span>
            </button>
            <button
              type="button"
              onClick={onResetPortfolio}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-300 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset $25K Paper</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-800/80 rounded-lg bg-[#111827]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-[11px] font-medium text-slate-400">
                <th className="py-3 px-4">Asset</th>
                <th className="py-3 px-4 text-right">Spot Qty</th>
                <th className="py-3 px-4 text-right">Entry Price</th>
                <th className="py-3 px-4 text-right">Live Price</th>
                <th className="py-3 px-4 text-right">Don&apos;t Sell Below</th>
                <th className="py-3 px-4 text-right">Stop-Loss / Trail</th>
                <th className="py-3 px-4 text-right">Sell-High Target</th>
                <th className="py-3 px-4 text-right">Unrealized P&amp;L</th>
                <th className="py-3 px-4">Entry Trigger</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-xs">
              {lots.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-400">
                    No open spot lots yet. Start the Auto-Bot or place a spot buy order on a high-volume dip.
                  </td>
                </tr>
              )}
              {lots.map((lot) => {
                const livePrice = tickersBySymbol[lot.symbol]?.price ?? lot.entryPrice;
                const currentVal = lot.quantity * livePrice;
                const unrealizedUsd = currentVal - lot.costUsd;
                const unrealizedPct = lot.costUsd > 0 ? (unrealizedUsd / lot.costUsd) * 100 : 0;
                const isBelowFloor = risk.neverSellAtLow && livePrice < lot.minProfitExitPrice;
                const fallbackSl =
                  lot.stopLossPrice ?? lot.entryPrice * (1 - risk.stopLossPct / 100);
                const dipShieldBlockingSl = risk.neverSellAtLow && !risk.hardStopOverrideBelowCost;
                return (
                  <tr key={lot.id} className="hover:bg-slate-800/35">
                    <td className="py-2.5 px-4 font-semibold text-slate-100">
                      {lot.baseAsset}
                      <span className="text-slate-500 font-normal">/USDT</span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                      {formatQty(lot.quantity)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                      {formatPrice(lot.entryPrice)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100">
                      {formatPrice(livePrice)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-400">
                      {formatPrice(lot.minProfitExitPrice)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {lot.trailingStopPrice ? (
                        <div>
                          <span className="text-sky-300">{formatPrice(lot.trailingStopPrice)}</span>
                          <div className="text-[10px] text-sky-400">Profit-Lock Armed</div>
                        </div>
                      ) : !risk.stopLossEnabled ? (
                        <span className="text-slate-500">Off</span>
                      ) : (
                        <div>
                          <span className={dipShieldBlockingSl ? 'text-slate-400' : 'text-rose-400'}>
                            {formatPrice(fallbackSl)}
                          </span>
                          <div className="text-[10px] text-slate-400">
                            {dipShieldBlockingSl ? 'Dip Shielded' : 'Hard SL'}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-300">
                      {formatPrice(lot.targetSellPrice)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums ${
                        unrealizedUsd >= 0 ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {formatUsd(unrealizedUsd, true)} ({formatPct(unrealizedPct)})
                    </td>
                    <td className="py-2.5 px-4 text-slate-400 max-w-[200px] truncate">
                      {lot.entryReason}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onManualSellLot(lot.id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isBelowFloor
                            ? 'bg-slate-800 text-amber-300 border border-amber-800/60 hover:bg-slate-700'
                            : 'bg-amber-600 hover:bg-amber-500 text-slate-950 font-semibold'
                        }`}
                        title={
                          isBelowFloor
                            ? "Protected by Don't Sell at Low rule"
                            : 'Sell spot position at profit'
                        }
                      >
                        {isBelowFloor && <Lock className="w-3 h-3" />}
                        <span>{isBelowFloor ? 'Floor Locked' : 'Sell High'}</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Executed Spot Order History */}
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Executed Spot Orders ({orders.length})
          </h2>
          <p className="text-xs text-slate-400">
            Complete audit trail of automated and manual spot fills
          </p>
        </div>

        <div className="overflow-x-auto border border-slate-800/80 rounded-lg bg-[#111827]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-[11px] font-medium text-slate-400">
                <th className="py-3 px-4">Time</th>
                <th className="py-3 px-4">Pair</th>
                <th className="py-3 px-4">Side</th>
                <th className="py-3 px-4">Execution Mode</th>
                <th className="py-3 px-4 text-right">Fill Price</th>
                <th className="py-3 px-4 text-right">Qty</th>
                <th className="py-3 px-4 text-right">Notional</th>
                <th className="py-3 px-4 text-right">Realized P&amp;L</th>
                <th className="py-3 px-4">Signal Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-xs">
              {orders.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    No spot orders executed yet.
                  </td>
                </tr>
              )}
              {orders.map((ord) => (
                <tr key={ord.id} className="hover:bg-slate-800/35">
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400">
                    {formatTimeShort(ord.timestamp)}
                  </td>
                  <td className="py-2.5 px-4 font-semibold text-slate-100">
                    {ord.baseAsset}/USDT
                  </td>
                  <td
                    className={`py-2.5 px-4 font-semibold ${
                      ord.side === 'BUY' ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {ord.side} SPOT
                  </td>
                  <td className="py-2.5 px-4 text-slate-300">
                    {ord.automated ? 'Auto-Bot' : 'Manual'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                    {formatPrice(ord.price)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                    {formatQty(ord.quantity)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                    {formatUsd(ord.totalUsd)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    {ord.realizedPnlUsd !== undefined ? (
                      <span
                        className={
                          ord.realizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }
                      >
                        {formatUsd(ord.realizedPnlUsd, true)} (
                        {formatPct(ord.realizedPnlPct ?? 0)})
                      </span>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-slate-400 max-w-[260px] truncate">
                    {ord.reason}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
