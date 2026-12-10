import React from 'react';
import { Lock, ShieldCheck, ShieldAlert, RotateCcw, TrendingUp, PlugZap, Sliders } from 'lucide-react';
import type {
  BlockedDecisionLog,
  ExchangeBalance,
  ExchangeStatus,
  RiskConfig,
  SpotStrategyMode,
} from '../types/trading.ts';
import { formatPrice, formatQty, formatTimeShort, formatUsd, formatVolumeCompact } from '../utils/format.ts';

interface RiskGuardrailsViewProps {
  risk: RiskConfig;
  blockedLogs: BlockedDecisionLog[];
  peakEquityUsd: number;
  currentDrawdownPct: number;
  drawdownBreached: boolean;
  exchangeStatus: ExchangeStatus;
  exchangeBalances: ExchangeBalance[];
  exchangeError: string | null;
  routeOrdersToExchange: boolean;
  onToggleRouteOrders: () => void;
  onRefreshExchange: () => void;
  onChangeRisk: (next: RiskConfig) => void;
  onResetDrawdownLock: () => void;
  onResetDefaults: () => void;
}

const STRATEGY_OPTIONS: Array<{
  mode: SpotStrategyMode;
  label: string;
  tag: string;
  summary: string;
}> = [
  {
    mode: 'ADAPTIVE_HYBRID',
    label: 'Adaptive Hybrid Spot',
    tag: 'Recommended',
    summary:
      'Combines Top-10 upward momentum, Bollinger/EMA pullbacks, MACD/ADX trend gating, step-DCA spacing, and profit-lock trailing stops.',
  },
  {
    mode: 'SPOT_GRID',
    label: 'Dynamic Spot Grid',
    tag: 'Range & Dips',
    summary:
      'Places buy lots across lower support / grid zones with minimum DCA step spacing and takes profit at upper resistance levels.',
  },
  {
    mode: 'MOMENTUM_BREAKOUT',
    label: 'Trend Momentum',
    tag: 'ADX + MACD',
    summary:
      'Enters only when EMA(9) > EMA(21), MACD histogram > 0, ADX >= 18, and price holds above VWAP without overbought RSI.',
  },
  {
    mode: 'RSI_MEAN_REVERSION',
    label: 'RSI Mean Reversion',
    tag: 'Dip Hunter',
    summary:
      'Buys high-volume pullbacks on oversold RSI or Lower Bollinger touches while holding buying whenever chart trend turns downward.',
  },
];

export const RiskGuardrailsView: React.FC<RiskGuardrailsViewProps> = ({
  risk,
  blockedLogs,
  peakEquityUsd,
  currentDrawdownPct,
  drawdownBreached,
  exchangeStatus,
  exchangeBalances,
  exchangeError,
  routeOrdersToExchange,
  onToggleRouteOrders,
  onRefreshExchange,
  onChangeRisk,
  onResetDrawdownLock,
  onResetDefaults,
}) => {
  const updateField = <K extends keyof RiskConfig>(key: K, value: RiskConfig[K]) => {
    onChangeRisk({ ...risk, [key]: value });
  };

  const drawdownProgressPct =
    risk.maxPortfolioDrawdownPct > 0
      ? Math.min(100, (currentDrawdownPct / risk.maxPortfolioDrawdownPct) * 100)
      : 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Strategy Engine, Risk Rules &amp; Exchange Custody
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Spot-only execution strategies, automatic stop-loss triggers, drawdown limits, and non-custodial exchange API controls
          </p>
        </div>
        <button
          type="button"
          onClick={onResetDefaults}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-300 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Restore Recommended Rules</span>
        </button>
      </div>

      {/* Automated Spot Strategy Mode Selector */}
      <section className="p-5 rounded-lg border border-slate-800/80 bg-[#111827] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Sliders className="w-4 h-4 text-emerald-400" />
              <span>Spot Trading Strategy Engine</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              All strategies obey Top-{risk.topVolumeRankLimit} high-volume filtering, Downtrend Buy-Hold gating, and Dip Shield cost-basis floors
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          {STRATEGY_OPTIONS.map((opt) => {
            const active = risk.strategyMode === opt.mode;
            return (
              <button
                key={opt.mode}
                type="button"
                onClick={() => updateField('strategyMode', opt.mode)}
                className={`p-3.5 rounded-md border text-left transition-colors cursor-pointer flex flex-col justify-between gap-2 ${
                  active
                    ? 'border-emerald-500/80 bg-emerald-950/25'
                    : 'border-slate-800 bg-[#0D131F] hover:border-slate-700'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100">{opt.label}</span>
                    <span
                      className={`text-[10px] font-medium ${
                        active ? 'text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {opt.tag}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">{opt.summary}</p>
                </div>
                <div className="text-[11px] font-medium text-emerald-400">
                  {active ? 'Active Strategy' : 'Select Strategy'}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Portfolio Drawdown & Stop-Loss Architecture Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Column 1: Dip-Loss Prevention & Spot Custody */}
        <div className="p-5 rounded-lg border border-slate-800/80 bg-[#111827] space-y-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Dip-Loss Prevention &amp; Spot Custody
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Prevent selling at a loss during temporary market pullbacks
            </p>
          </div>

          <div className="pt-3 border-t border-slate-800/70 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-slate-100 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Trade Only in Spot (1x Custody)</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Zero margin, zero liquidation risk, and zero shorting. Spot assets can safely wait out market dips.
                </p>
              </div>
              <span className="text-[11px] font-mono text-emerald-400 whitespace-nowrap shrink-0">
                Locked ON
              </span>
            </div>

            <div className="flex items-start justify-between gap-4 pt-3 border-t border-slate-800/60">
              <div>
                <div className="text-xs font-medium text-slate-100 flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Hold Buying in Downtrend</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Analyzes EMA(9/21/50), MACD, ADX, and slope on the chart. Pauses new buys whenever trend goes down until uptrend resumes.
                </p>
              </div>
              <button
                type="button"
                onClick={() => updateField('holdBuyingInDowntrend', !risk.holdBuyingInDowntrend)}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  risk.holdBuyingInDowntrend
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-800 text-slate-300 border border-slate-700'
                }`}
              >
                {risk.holdBuyingInDowntrend ? 'Active' : 'Disabled'}
              </button>
            </div>

            <div className="flex items-start justify-between gap-4 pt-3 border-t border-slate-800/60">
              <div>
                <div className="text-xs font-medium text-slate-100 flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-sky-400" />
                  <span>Ride Uptrend Until Downtrend</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Holds bought coins while trend stays rising, and automatically starts selling once a downtrend sign appears strictly above the purchased rate.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  updateField('rideUptrendUntilDowntrend', !risk.rideUptrendUntilDowntrend)
                }
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  risk.rideUptrendUntilDowntrend
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-800 text-slate-300 border border-slate-700'
                }`}
              >
                {risk.rideUptrendUntilDowntrend ? 'Active' : 'Disabled'}
              </button>
            </div>

            <div className="flex items-start justify-between gap-4 pt-3 border-t border-slate-800/60">
              <div>
                <div className="text-xs font-medium text-slate-100 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Prevent Selling at a Loss (Dip Shield)</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Blocks any sell order below entry + fee buffer ({(risk.feeBufferPct * 2 + 0.08).toFixed(2)}%) during dips, holding spot assets until profitable recovery.
                </p>
              </div>
              <button
                type="button"
                onClick={() => updateField('neverSellAtLow', !risk.neverSellAtLow)}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  risk.neverSellAtLow
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-800 text-slate-300 border border-slate-700'
                }`}
              >
                {risk.neverSellAtLow ? 'Active' : 'Disabled'}
              </button>
            </div>

            <div className="pt-3 border-t border-slate-800/60 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="minVolInput" className="font-medium text-slate-200">
                  Min 24h Spot Volume
                </label>
                <span className="font-mono tabular-nums text-emerald-400">
                  {formatVolumeCompact(risk.min24hVolumeUsd)}
                </span>
              </div>
              <input
                id="minVolInput"
                type="range"
                min={25_000_000}
                max={1_000_000_000}
                step={25_000_000}
                value={risk.min24hVolumeUsd}
                onChange={(e) => updateField('min24hVolumeUsd', Number(e.target.value))}
                className="w-full accent-emerald-500 cursor-pointer"
              />
              <p className="text-[11px] text-slate-400">
                Only deep-liquidity spot pairs above this threshold can enter trades.
              </p>
            </div>

            <div className="pt-3 border-t border-slate-800/60 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="topRankInput" className="font-medium text-slate-200">
                  High-Volume Pool Limit
                </label>
                <span className="font-mono tabular-nums text-emerald-400">
                  Top {risk.topVolumeRankLimit} Pairs
                </span>
              </div>
              <input
                id="topRankInput"
                type="range"
                min={3}
                max={15}
                step={1}
                value={risk.topVolumeRankLimit}
                onChange={(e) => updateField('topVolumeRankLimit', Number(e.target.value))}
                className="w-full accent-emerald-500 cursor-pointer"
              />
              <p className="text-[11px] text-slate-400">
                Restricts bot trade selection to the first {risk.topVolumeRankLimit} highest-volume cryptos, choosing the strongest upward mover.
              </p>
            </div>
          </div>
        </div>

        {/* Column 2: Automatic Stop-Loss Triggers */}
        <div className="p-5 rounded-lg border border-slate-800/80 bg-[#111827] space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Automatic Stop-Loss Triggers
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Profit-Lock Trailing Stop &amp; optional hard stop-loss cap
              </p>
            </div>
            <button
              type="button"
              onClick={() => updateField('stopLossEnabled', !risk.stopLossEnabled)}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                risk.stopLossEnabled
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-800 text-slate-300 border border-slate-700'
              }`}
            >
              {risk.stopLossEnabled ? 'Enabled' : 'Paused'}
            </button>
          </div>

          <div className="pt-3 border-t border-slate-800/70 space-y-4">
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label htmlFor="breakevenArmInput" className="text-slate-300">
                  Arm Profit-Lock Trailing Stop At
                </label>
                <span className="font-mono tabular-nums text-sky-300">
                  +{risk.breakevenArmPct.toFixed(2)}% above floor
                </span>
              </div>
              <input
                id="breakevenArmInput"
                type="range"
                min={0.1}
                max={1.5}
                step={0.05}
                value={risk.breakevenArmPct}
                onChange={(e) => updateField('breakevenArmPct', Number(e.target.value))}
                className="w-full accent-sky-400 cursor-pointer"
              />
              <p className="text-[11px] text-slate-400">
                Once price rises this far above cost-basis floor, a trailing stop locks in profit automatically without selling at a loss.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label htmlFor="hardSlInput" className="text-slate-300">
                  Hard Stop-Loss Threshold
                </label>
                <span className="font-mono tabular-nums text-rose-400">
                  -{risk.stopLossPct.toFixed(1)}%
                </span>
              </div>
              <input
                id="hardSlInput"
                type="range"
                min={1.0}
                max={15.0}
                step={0.5}
                value={risk.stopLossPct}
                onChange={(e) => updateField('stopLossPct', Number(e.target.value))}
                className="w-full accent-rose-500 cursor-pointer"
              />
            </div>

            <div className="flex items-start justify-between gap-4 pt-2 border-t border-slate-800/60">
              <div>
                <div className="text-xs font-medium text-slate-200">
                  Emergency Hard Stop Below Cost
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {risk.neverSellAtLow && !risk.hardStopOverrideBelowCost
                    ? 'Overridden by Dip Shield: holds dips instead of realizing losses.'
                    : 'Allows automatic stop-loss liquidation if a coin drops past -' +
                      risk.stopLossPct.toFixed(1) +
                      '%.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  updateField('hardStopOverrideBelowCost', !risk.hardStopOverrideBelowCost)
                }
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  risk.hardStopOverrideBelowCost
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-800 text-slate-300 border border-slate-700'
                }`}
              >
                {risk.hardStopOverrideBelowCost ? 'Override ON' : 'Dip Shielded'}
              </button>
            </div>
          </div>
        </div>

        {/* Column 3: Portfolio Drawdown Circuit Breaker */}
        <div className="p-5 rounded-lg border border-slate-800/80 bg-[#111827] space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Portfolio Drawdown Limit
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Halts new automated entries when equity dips from peak
              </p>
            </div>
            {drawdownBreached ? (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-400 whitespace-nowrap">
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Halted</span>
              </span>
            ) : (
              <span className="text-xs font-medium text-emerald-400 whitespace-nowrap">
                Nominal
              </span>
            )}
          </div>

          <div className="pt-3 border-t border-slate-800/70 space-y-4">
            <div className="p-3 rounded bg-[#0D131F] border border-slate-800/80 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Peak Spot Equity</span>
                <span className="font-mono tabular-nums text-slate-100">
                  {formatUsd(peakEquityUsd)}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Current Drawdown</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    drawdownBreached
                      ? 'text-rose-400'
                      : currentDrawdownPct > risk.maxPortfolioDrawdownPct * 0.6
                        ? 'text-amber-300'
                        : 'text-emerald-400'
                  }`}
                >
                  {currentDrawdownPct.toFixed(2)}% / {risk.maxPortfolioDrawdownPct.toFixed(1)}%
                </span>
              </div>
              <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    drawdownBreached
                      ? 'bg-rose-500'
                      : currentDrawdownPct > risk.maxPortfolioDrawdownPct * 0.6
                        ? 'bg-amber-400'
                        : 'bg-emerald-500'
                  }`}
                  style={{ width: `${drawdownProgressPct}%` }}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label htmlFor="drawdownLimitInput" className="text-slate-300">
                  Max Portfolio Drawdown Limit
                </label>
                <span className="font-mono tabular-nums text-slate-100">
                  {risk.maxPortfolioDrawdownPct.toFixed(1)}%
                </span>
              </div>
              <input
                id="drawdownLimitInput"
                type="range"
                min={1.0}
                max={20.0}
                step={0.5}
                value={risk.maxPortfolioDrawdownPct}
                onChange={(e) => updateField('maxPortfolioDrawdownPct', Number(e.target.value))}
                className="w-full accent-emerald-500 cursor-pointer"
              />
              <p className="text-[11px] text-slate-400">
                When drawdown hits this ceiling, new buy orders stop automatically while profitable exits remain active.
              </p>
            </div>

            {drawdownBreached && (
              <button
                type="button"
                onClick={onResetDrawdownLock}
                className="w-full py-2 px-3 text-xs font-medium rounded bg-amber-600 hover:bg-amber-500 text-slate-950 transition-colors cursor-pointer"
              >
                Re-Baseline Peak &amp; Resume Buys
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Strategy Triggers & Pro Allocation Guardrails Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-lg border border-slate-800/80 bg-[#111827] space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Buy-Low / Sell-High &amp; Slippage Rules</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Mean-reversion, DCA spacing, and live order-book spread protection
            </p>
          </div>

          <div className="pt-3 border-t border-slate-800/70 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label htmlFor="rsiInput" className="text-slate-300">
                  Buy-Low RSI(14) Ceiling
                </label>
                <span className="font-mono tabular-nums text-slate-100">
                  &le; {risk.rsiOversoldThreshold}
                </span>
              </div>
              <input
                id="rsiInput"
                type="range"
                min={25}
                max={55}
                step={1}
                value={risk.rsiOversoldThreshold}
                onChange={(e) => updateField('rsiOversoldThreshold', Number(e.target.value))}
                className="w-full accent-emerald-500 cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label htmlFor="dipInput" className="text-slate-300">
                  Dip Below EMA(21)
                </label>
                <span className="font-mono tabular-nums text-slate-100">
                  {risk.dipBelowEmaPct.toFixed(2)}%
                </span>
              </div>
              <input
                id="dipInput"
                type="range"
                min={0.05}
                max={2.0}
                step={0.05}
                value={risk.dipBelowEmaPct}
                onChange={(e) => updateField('dipBelowEmaPct', Number(e.target.value))}
                className="w-full accent-emerald-500 cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label htmlFor="tpInput" className="text-slate-300">
                  Sell-High Target
                </label>
                <span className="font-mono tabular-nums text-amber-300">
                  +{risk.takeProfitPct.toFixed(2)}%
                </span>
              </div>
              <input
                id="tpInput"
                type="range"
                min={0.3}
                max={5.0}
                step={0.05}
                value={risk.takeProfitPct}
                onChange={(e) => updateField('takeProfitPct', Number(e.target.value))}
                className="w-full accent-amber-400 cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label htmlFor="trailInput" className="text-slate-300">
                  Trailing Pullback Exit
                </label>
                <span className="font-mono tabular-nums text-slate-100">
                  {risk.trailingHighPct.toFixed(2)}%
                </span>
              </div>
              <input
                id="trailInput"
                type="range"
                min={0.05}
                max={1.0}
                step={0.05}
                value={risk.trailingHighPct}
                onChange={(e) => updateField('trailingHighPct', Number(e.target.value))}
                className="w-full accent-emerald-500 cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label htmlFor="dcaStepInput" className="text-slate-300">
                  DCA Min Step Drop
                </label>
                <span className="font-mono tabular-nums text-slate-100">
                  -{risk.dcaMinStepDropPct.toFixed(2)}%
                </span>
              </div>
              <input
                id="dcaStepInput"
                type="range"
                min={0.25}
                max={4.0}
                step={0.25}
                value={risk.dcaMinStepDropPct}
                onChange={(e) => updateField('dcaMinStepDropPct', Number(e.target.value))}
                className="w-full accent-emerald-500 cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label htmlFor="spreadGuardInput" className="text-slate-300">
                  Max Bid-Ask Spread
                </label>
                <span className="font-mono tabular-nums text-slate-100">
                  {risk.maxSpreadPct.toFixed(2)}%
                </span>
              </div>
              <input
                id="spreadGuardInput"
                type="range"
                min={0.05}
                max={0.5}
                step={0.05}
                value={risk.maxSpreadPct}
                onChange={(e) => updateField('maxSpreadPct', Number(e.target.value))}
                className="w-full accent-emerald-500 cursor-pointer"
              />
            </div>
          </div>
        </div>

        <div className="p-5 rounded-lg border border-slate-800/80 bg-[#111827] space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Allocation, Diversification &amp; Bot Cadence</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Single-coin concentration caps, order sizing, and daily rate limits
            </p>
          </div>

          <div className="pt-3 border-t border-slate-800/70 space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="orderSizeInput" className="block text-[11px] text-slate-400 mb-1">
                  Order Size (USDT)
                </label>
                <input
                  id="orderSizeInput"
                  type="number"
                  min={10}
                  max={10000}
                  step={10}
                  value={risk.orderSizeUsd}
                  onChange={(e) =>
                    updateField('orderSizeUsd', Math.max(10, Number(e.target.value) || 10))
                  }
                  className="w-full px-3 py-1.5 text-xs font-mono bg-[#0B0F17] border border-slate-800 rounded text-slate-100 focus:outline-none focus:border-slate-600"
                />
              </div>

              <div>
                <label htmlFor="maxLotsInput" className="block text-[11px] text-slate-400 mb-1">
                  Max Open Lots
                </label>
                <input
                  id="maxLotsInput"
                  type="number"
                  min={1}
                  max={40}
                  value={risk.maxOpenOrdersTotal}
                  onChange={(e) =>
                    updateField('maxOpenOrdersTotal', Math.max(1, Number(e.target.value) || 5))
                  }
                  className="w-full px-3 py-1.5 text-xs font-mono bg-[#0B0F17] border border-slate-800 rounded text-slate-100 focus:outline-none focus:border-slate-600"
                />
              </div>

              <div>
                <label htmlFor="dailyTradesInput" className="block text-[11px] text-slate-400 mb-1">
                  Daily Trade Cap
                </label>
                <input
                  id="dailyTradesInput"
                  type="number"
                  min={5}
                  max={200}
                  value={risk.maxDailyTrades}
                  onChange={(e) =>
                    updateField('maxDailyTrades', Math.max(5, Number(e.target.value) || 60))
                  }
                  className="w-full px-3 py-1.5 text-xs font-mono bg-[#0B0F17] border border-slate-800 rounded text-slate-100 focus:outline-none focus:border-slate-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <label htmlFor="coinCapInput" className="text-slate-300">
                    Per-Coin Cap
                  </label>
                  <span className="font-mono tabular-nums text-slate-100">
                    {risk.maxAllocationPerCoinPct}%
                  </span>
                </div>
                <input
                  id="coinCapInput"
                  type="range"
                  min={10}
                  max={60}
                  step={5}
                  value={risk.maxAllocationPerCoinPct}
                  onChange={(e) => updateField('maxAllocationPerCoinPct', Number(e.target.value))}
                  className="w-full accent-emerald-500 cursor-pointer"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <label htmlFor="exposureInput" className="text-slate-300">
                    Max Exposure
                  </label>
                  <span className="font-mono tabular-nums text-slate-100">
                    {risk.maxPortfolioExposurePct}%
                  </span>
                </div>
                <input
                  id="exposureInput"
                  type="range"
                  min={20}
                  max={95}
                  step={5}
                  value={risk.maxPortfolioExposurePct}
                  onChange={(e) => updateField('maxPortfolioExposurePct', Number(e.target.value))}
                  className="w-full accent-emerald-500 cursor-pointer"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <label htmlFor="cadenceInput" className="text-slate-300">
                    Scan Interval
                  </label>
                  <span className="font-mono tabular-nums text-slate-100">
                    {risk.autoExecuteIntervalSec}s
                  </span>
                </div>
                <input
                  id="cadenceInput"
                  type="range"
                  min={2}
                  max={20}
                  step={1}
                  value={risk.autoExecuteIntervalSec}
                  onChange={(e) => updateField('autoExecuteIntervalSec', Number(e.target.value))}
                  className="w-full accent-emerald-500 cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Non-Custodial Exchange-Only API Integration Card */}
      <section className="p-5 rounded-lg border border-slate-800/80 bg-[#111827] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <PlugZap className="w-4 h-4 text-emerald-400" />
              <span>Exchange API Integration — Funds Stay 100% on Your Exchange</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {exchangeStatus.connected
                ? `Connected to ${exchangeStatus.provider}${exchangeStatus.testnet ? ' (Testnet)' : ' (Live Spot)'} · Key ${exchangeStatus.keyHint} · Non-custodial spot execution`
                : 'Non-custodial architecture: all funds remain strictly in your exchange spot wallet. Zero deposits, zero custody, and zero withdrawal permissions.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {exchangeStatus.connected && (
              <button
                type="button"
                onClick={onToggleRouteOrders}
                className={`px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                  routeOrdersToExchange
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {routeOrdersToExchange ? 'Exchange Execution ON' : 'Enable Exchange Execution'}
              </button>
            )}
            <button
              type="button"
              onClick={onRefreshExchange}
              className="px-3 py-1.5 text-xs font-medium rounded border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sync Exchange Account
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-800/70 text-xs">
          <div className="p-3 rounded bg-[#0D131F] border border-slate-800/80 space-y-1">
            <div className="font-semibold text-slate-200">1. Create Spot-Only API Key</div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              On your exchange (Binance Spot or Spot Testnet), enable <strong className="text-slate-200">Enable Reading</strong> and <strong className="text-slate-200">Enable Spot &amp; Margin Trading</strong> only. Keep <strong className="text-emerald-400">Withdrawals disabled</strong>.
            </p>
          </div>
          <div className="p-3 rounded bg-[#0D131F] border border-slate-800/80 space-y-1">
            <div className="font-semibold text-slate-200">2. Enter Keys Manually in Secrets</div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Open AI Studio <strong className="text-slate-200">Settings &gt; Secrets</strong> and manually add <code className="font-mono text-slate-200">EXCHANGE_API_KEY</code> and <code className="font-mono text-slate-200">EXCHANGE_API_SECRET</code> (plus optional <code className="font-mono text-slate-200">EXCHANGE_TESTNET=false</code>). Secrets stay server-side only and are never exposed to the browser.
            </p>
          </div>
          <div className="p-3 rounded bg-[#0D131F] border border-slate-800/80 space-y-1">
            <div className="font-semibold text-slate-200">3. Non-Custodial Direct Execution</div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Orders are HMAC-SHA256 signed on the server and sent straight to your exchange spot wallet. Capital never leaves your exchange account.
            </p>
          </div>
        </div>

        {exchangeError && (
          <div className="p-3 rounded bg-rose-950/35 border border-rose-900/60 text-xs text-rose-200">
            Exchange sync error: {exchangeError}
          </div>
        )}

        {exchangeStatus.connected && exchangeBalances.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 pt-2 border-t border-slate-800/70">
            {exchangeBalances.slice(0, 12).map((bal) => (
              <div key={bal.asset} className="p-2.5 rounded bg-[#0D131F] border border-slate-800/70">
                <div className="text-[11px] font-semibold text-slate-200">{bal.asset}</div>
                <div className="text-xs font-mono tabular-nums text-emerald-400 mt-0.5">
                  {formatQty(bal.free)}
                </div>
                {bal.locked > 0 && (
                  <div className="text-[10px] font-mono text-slate-500">
                    Locked {formatQty(bal.locked)}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Guardrail Audit Log */}
      <section className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">
            Risk Guardrail Interception Log ({blockedLogs.length})
          </h3>
          <p className="text-xs text-slate-400">
            Every low-volume asset, drawdown halt, or below-cost sell blocked automatically by the risk engine
          </p>
        </div>

        <div className="overflow-x-auto border border-slate-800/80 rounded-lg bg-[#111827]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-[11px] font-medium text-slate-400">
                <th className="py-2.5 px-4">Time</th>
                <th className="py-2.5 px-4">Symbol</th>
                <th className="py-2.5 px-4">Attempt</th>
                <th className="py-2.5 px-4">Rule Enforced</th>
                <th className="py-2.5 px-4 text-right">Spot Price</th>
                <th className="py-2.5 px-4">Explanation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-xs">
              {blockedLogs.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    No trades blocked yet. Guardrail interceptions appear here when dip-loss rules, drawdown limits, or volume floors trigger.
                  </td>
                </tr>
              )}
              {blockedLogs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-800/35">
                  <td className="py-2 px-4 font-mono tabular-nums text-slate-400">
                    {formatTimeShort(log.timestamp)}
                  </td>
                  <td className="py-2 px-4 font-semibold text-slate-100">{log.symbol}</td>
                  <td className="py-2 px-4 text-slate-300">{log.actionAttempted}</td>
                  <td className="py-2 px-4 text-amber-300 font-medium">
                    {log.ruleTriggered.replace(/_/g, ' ')}
                  </td>
                  <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-200">
                    {formatPrice(log.priceAtCheck)}
                  </td>
                  <td className="py-2 px-4 text-slate-400">{log.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
