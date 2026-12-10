import React, { useMemo, useState } from 'react';
import { Search, ArrowUpRight, ArrowDownRight, ShieldCheck, ShieldAlert, TrendingUp } from 'lucide-react';
import type { RiskConfig, SpotTicker, TechnicalIndicators } from '../types/trading.ts';
import { formatPct, formatPrice, formatVolumeCompact } from '../utils/format.ts';
import { rankTop10HighVolumeMovers } from '../utils/spotEngine.ts';

interface ScannerViewProps {
  tickers: SpotTicker[];
  indicatorsBySymbol: Record<string, TechnicalIndicators>;
  risk: RiskConfig;
  selectedSymbol: string;
  onSelectSymbolForChart: (symbol: string) => void;
  onManualBuySpot: (ticker: SpotTicker) => void;
}

type ScannerFilter = 'all' | 'top10' | 'top_upward' | 'blocked';

export const ScannerView: React.FC<ScannerViewProps> = ({
  tickers,
  indicatorsBySymbol,
  risk,
  selectedSymbol,
  onSelectSymbolForChart,
  onManualBuySpot,
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ScannerFilter>('all');

  const rankedTop10 = useMemo(
    () => rankTop10HighVolumeMovers(tickers, indicatorsBySymbol, risk),
    [tickers, indicatorsBySymbol, risk]
  );

  const upwardScoreBySymbol = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of rankedTop10) {
      map[item.ticker.symbol] = item.upwardCompositeScore;
    }
    return map;
  }, [rankedTop10]);

  const bestPick = rankedTop10[0] ?? null;

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    const sortedByVol = [...tickers].sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);
    return sortedByVol
      .map((t, index) => {
        const volumeRank = index + 1;
        const ind = indicatorsBySymbol[t.symbol];
        const inTop10 = volumeRank <= risk.topVolumeRankLimit;
        const isHighVolume = t.quoteVolume24h >= risk.min24hVolumeUsd;
        const isEligible = inTop10 && isHighVolume;
        const upwardScore =
          upwardScoreBySymbol[t.symbol] ??
          (ind ? ind.upwardMomentumScore : 0);
        return {
          ticker: t,
          volumeRank,
          ind,
          inTop10,
          isHighVolume,
          isEligible,
          upwardScore,
          isBestPick: bestPick?.ticker.symbol === t.symbol,
        };
      })
      .filter(({ ticker, isEligible, upwardScore }) => {
        if (q && !ticker.symbol.includes(q) && !ticker.baseAsset.includes(q)) return false;
        if (filter === 'top10') return isEligible;
        if (filter === 'top_upward') return isEligible && upwardScore >= 52;
        if (filter === 'blocked') return !isEligible;
        return true;
      })
      .sort((a, b) => {
        if (filter === 'top_upward') return b.upwardScore - a.upwardScore;
        return a.volumeRank - b.volumeRank;
      });
  }, [
    tickers,
    indicatorsBySymbol,
    risk.topVolumeRankLimit,
    risk.min24hVolumeUsd,
    upwardScoreBySymbol,
    bestPick?.ticker.symbol,
    query,
    filter,
  ]);

  const eligibleTop10Count = useMemo(
    () =>
      [...tickers]
        .sort((a, b) => b.quoteVolume24h - a.quoteVolume24h)
        .slice(0, risk.topVolumeRankLimit)
        .filter((t) => t.quoteVolume24h >= risk.min24hVolumeUsd).length,
    [tickers, risk.topVolumeRankLimit, risk.min24hVolumeUsd]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Top-{risk.topVolumeRankLimit} High-Volume Spot Scanner
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {eligibleTop10Count} of top {risk.topVolumeRankLimit} highest-volume spot pairs qualify above {formatVolumeCompact(risk.min24hVolumeUsd)} · Auto-bot picks the strongest upward mover
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search symbol (e.g. BTC, SOL)"
              className="pl-8 pr-3 py-1.5 text-xs bg-[#111827] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-slate-600 w-56"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-md">
            {(
              [
                ['all', 'All Pairs'],
                ['top10', `Top ${risk.topVolumeRankLimit} Pool`],
                ['top_upward', 'Best Up Movers'],
                ['blocked', 'Excluded'],
              ] as Array<[ScannerFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === key
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* #1 Best High-Up-Movement Pick in Top 10 */}
      {bestPick && (
        <div className="px-4 py-3 rounded-lg border border-emerald-800/50 bg-emerald-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="text-xs">
              <span className="text-slate-300">
                Top-{risk.topVolumeRankLimit} #1 Best Upward Movement Pick:{' '}
              </span>
              <span className="font-semibold text-slate-100">
                {bestPick.ticker.baseAsset}/USDT
              </span>
              <span className="text-slate-400 font-mono tabular-nums ml-2">
                Vol Rank #{bestPick.volumeRank} ({formatVolumeCompact(bestPick.ticker.quoteVolume24h)}) · 24h{' '}
                <span
                  className={
                    bestPick.ticker.priceChangePct24h >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }
                >
                  {formatPct(bestPick.ticker.priceChangePct24h)}
                </span>{' '}
                · Upward Score{' '}
                <span className="text-emerald-400 font-semibold">
                  {bestPick.upwardCompositeScore}/100
                </span>
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSelectSymbolForChart(bestPick.ticker.symbol)}
              className="px-3 py-1.5 text-xs font-medium rounded border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              Inspect Chart
            </button>
            <button
              type="button"
              onClick={() => onManualBuySpot(bestPick.ticker)}
              className="px-3 py-1.5 text-xs font-semibold rounded bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              Buy Spot
            </button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto border border-slate-800/80 rounded-lg bg-[#111827]">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-800/80 text-[11px] font-medium text-slate-400">
              <th className="py-3 px-4">Vol Rank</th>
              <th className="py-3 px-4">Pair</th>
              <th className="py-3 px-4 text-right">Spot Price</th>
              <th className="py-3 px-4 text-right">24h Change</th>
              <th className="py-3 px-4 text-right">24h Spot Volume</th>
              <th className="py-3 px-4 text-right">Upward Score</th>
              <th className="py-3 px-4 text-right">RSI (14)</th>
              <th className="py-3 px-4">Trend Regime</th>
              <th className="py-3 px-4">Pool Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 text-xs">
            {rows.length === 0 && (
              <tr>
                <td colSpan={10} className="py-10 text-center text-slate-400">
                  No spot pairs match the active filter or search query.
                </td>
              </tr>
            )}
            {rows.map(
              ({
                ticker,
                volumeRank,
                ind,
                inTop10,
                isHighVolume,
                isEligible,
                upwardScore,
                isBestPick,
              }) => {
                const isPos = ticker.priceChangePct24h >= 0;
                const isSelected = ticker.symbol === selectedSymbol;
                return (
                  <tr
                    key={ticker.symbol}
                    className={`transition-colors hover:bg-slate-800/35 ${
                      isSelected ? 'bg-slate-800/45' : ''
                    }`}
                  >
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-300">
                      #{volumeRank}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-100">
                        {ticker.baseAsset}
                        <span className="text-slate-500 font-normal">/USDT</span>
                        {isBestPick && (
                          <span className="ml-2 text-[11px] font-medium text-emerald-400">
                            Best Mover
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">{ticker.source}</div>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100">
                      {formatPrice(ticker.price)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums ${
                        isPos ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      <span className="inline-flex items-center justify-end gap-0.5">
                        {isPos ? (
                          <ArrowUpRight className="w-3 h-3" />
                        ) : (
                          <ArrowDownRight className="w-3 h-3" />
                        )}
                        {formatPct(ticker.priceChangePct24h)}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                      {formatVolumeCompact(ticker.quoteVolume24h)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {ind ? (
                        <span
                          className={
                            upwardScore >= 60
                              ? 'text-emerald-400 font-semibold'
                              : upwardScore >= 45
                                ? 'text-slate-200'
                                : 'text-slate-400'
                          }
                        >
                          {upwardScore}/100
                        </span>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {ind ? (
                        <span
                          className={
                            ind.latestRsi <= risk.rsiOversoldThreshold
                              ? 'text-emerald-400 font-semibold'
                              : ind.latestRsi >= 65
                                ? 'text-amber-300'
                                : 'text-slate-300'
                          }
                        >
                          {ind.latestRsi.toFixed(1)}
                        </span>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-slate-300">
                      {ind ? (
                        <div>
                          <span className="text-slate-200">{ind.trendRegime}</span>
                          <div className="text-[11px] text-slate-500 truncate max-w-[190px]">
                            {ind.signalReason}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-500">Scanning...</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4">
                      {isEligible ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-400">
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>Top-{risk.topVolumeRankLimit} Eligible</span>
                        </span>
                      ) : !inTop10 ? (
                        <span className="inline-flex items-center gap-1.5 text-slate-400">
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                          <span>Outside Top {risk.topVolumeRankLimit}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-rose-400">
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                          <span>Low Volume</span>
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectSymbolForChart(ticker.symbol)}
                          className="px-2.5 py-1 text-xs font-medium rounded border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Chart
                        </button>
                        <button
                          type="button"
                          disabled={!isHighVolume}
                          onClick={() => onManualBuySpot(ticker)}
                          className="px-2.5 py-1 text-xs font-medium rounded bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
                        >
                          Buy Spot
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              }
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
