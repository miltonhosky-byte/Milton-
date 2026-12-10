import React from 'react';
import { Sparkles, RefreshCw, AlertTriangle } from 'lucide-react';
import type { GeminiChartAnalysis, Timeframe } from '../types/trading.ts';
import { formatPrice, formatTimeShort } from '../utils/format.ts';

interface AiChartPanelProps {
  symbol: string;
  interval: Timeframe;
  analysis: GeminiChartAnalysis | null;
  analyzing: boolean;
  error: string | null;
  onRunAnalysis: () => void;
}

export const AiChartPanel: React.FC<AiChartPanelProps> = ({
  symbol,
  interval,
  analysis,
  analyzing,
  error,
  onRunAnalysis,
}) => {
  const actionLabelMap: Record<GeminiChartAnalysis['actionRecommendation'], string> = {
    BUY_LOW: 'Buy Low Zone',
    HOLD_ABOVE_FLOOR: 'Hold Above Floor',
    TAKE_PROFIT_HIGH: 'Take Profit High',
    WAIT_FOR_DIP: 'Wait for Dip',
  };

  return (
    <div className="p-4 bg-[#111827] border-t border-slate-800/80">
      <div className="flex items-center justify-between gap-4 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">
            AI Chart & Trend Analysis
          </h3>
          <p className="text-xs text-slate-400">
            {symbol} · {interval} spot structure, liquidity & buy-low / sell-high zones
          </p>
        </div>
        <button
          type="button"
          onClick={onRunAnalysis}
          disabled={analyzing}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {analyzing ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" />
          ) : (
            <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
          )}
          <span>{analyzing ? 'Analyzing Chart...' : 'Analyze Chart with AI'}</span>
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 p-3 rounded-md bg-rose-950/30 border border-rose-900/60 text-xs text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-rose-100">Chart Analysis Unavailable</p>
            <p className="text-rose-300/90 mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {!error && analyzing && !analysis && (
        <div className="space-y-2 py-2">
          <div className="h-4 w-2/3 bg-slate-800/80 rounded animate-pulse" />
          <div className="h-4 w-full bg-slate-800/60 rounded animate-pulse" />
          <div className="h-4 w-4/5 bg-slate-800/60 rounded animate-pulse" />
        </div>
      )}

      {!error && !analyzing && !analysis && (
        <div className="py-3 text-xs text-slate-400">
          Run AI Chart Analysis to evaluate live candlestick structure, support/resistance, and optimal spot buy-low / sell-high levels for {symbol}.
        </div>
      )}

      {analysis && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 pb-2 border-b border-slate-800/70">
            <div>
              <div className="text-[11px] text-slate-400">Trend Bias</div>
              <div
                className={`text-xs font-semibold mt-0.5 ${
                  analysis.trendBias === 'Bullish'
                    ? 'text-emerald-400'
                    : analysis.trendBias === 'Bearish'
                      ? 'text-rose-400'
                      : 'text-amber-300'
                }`}
              >
                {analysis.trendBias} · {analysis.confidence}%
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Action Signal</div>
              <div className="text-xs font-semibold text-slate-100 mt-0.5">
                {actionLabelMap[analysis.actionRecommendation]}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Buy-Low Zone</div>
              <div className="text-xs font-mono tabular-nums text-emerald-400 mt-0.5">
                {formatPrice(analysis.suggestedBuyZoneLow)} – {formatPrice(analysis.suggestedBuyZoneHigh)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Sell-High Target</div>
              <div className="text-xs font-mono tabular-nums text-amber-300 mt-0.5">
                {formatPrice(analysis.suggestedSellTarget)}
              </div>
            </div>
          </div>

          <div className="text-xs text-slate-300 leading-relaxed space-y-1.5">
            <p>
              <span className="font-medium text-slate-100">{analysis.keyPattern}</span>
              <span className="text-slate-500 mx-1.5">·</span>
              <span>{analysis.marketRegime}</span>
              <span className="text-slate-500 mx-1.5">·</span>
              <span className="text-slate-400 font-mono">Updated {formatTimeShort(analysis.analyzedAt)}</span>
            </p>
            <p>{analysis.summary}</p>
            <p className="text-slate-400">{analysis.riskAssessment}</p>
          </div>
        </div>
      )}
    </div>
  );
};
