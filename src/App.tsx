import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  TrendingUp,
  Lock,
  Zap,
  AlertCircle,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import type {
  Candle,
  ExchangeBalance,
  ExchangeStatus,
  GeminiChartAnalysis,
  OrderBookDepth,
  RiskConfig,
  SpotStrategyMode,
  SpotTicker,
  TechnicalIndicators,
  Timeframe,
} from './types/trading.ts';
import {
  BotPortfolioState,
  computePortfolioSummary,
  createInitialPortfolioState,
  createTenUsdDummyPreviewState,
  DEFAULT_RISK_CONFIG,
  evaluateSpotBotTick,
  executeSpotBuyLot,
  executeSpotSellLot,
  rankTop10HighVolumeMovers,
  runSpotStrategyBacktest,
} from './utils/spotEngine.ts';
import {
  formatPct,
  formatPrice,
  formatQty,
  formatTimeShort,
  formatUsd,
  formatVolumeCompact,
} from './utils/format.ts';
import { CandlestickChart } from './components/CandlestickChart.tsx';
import { AiChartPanel } from './components/AiChartPanel.tsx';
import { ScannerView } from './components/ScannerView.tsx';
import { OrdersPositionsView } from './components/OrdersPositionsView.tsx';
import { RiskGuardrailsView } from './components/RiskGuardrailsView.tsx';
import { OrderBookPanel } from './components/OrderBookPanel.tsx';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallBanner.tsx';

type NavTab = 'terminal' | 'scanner' | 'orders' | 'risk';

const STORAGE_PORTFOLIO_KEY = 'meridian_spot_portfolio_v1';
const STORAGE_RISK_KEY = 'meridian_spot_risk_v1';
const STORAGE_DEMO_DISMISSED_KEY = 'meridian_spot_demo_dismissed_v1';

function loadStoredPortfolio(): BotPortfolioState {
  const fallback = createInitialPortfolioState();
  try {
    const raw = localStorage.getItem(STORAGE_PORTFOLIO_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<BotPortfolioState>;
    if (typeof parsed.usdtBalance === 'number' && Array.isArray(parsed.lots)) {
      return {
        ...fallback,
        ...parsed,
        peakEquityUsd: parsed.peakEquityUsd || parsed.initialCapitalUsd || fallback.peakEquityUsd,
        drawdownHaltActive: Boolean(parsed.drawdownHaltActive),
      };
    }
  } catch {
    // ignore corrupted local storage
  }
  return fallback;
}

function loadStoredRisk(): RiskConfig {
  try {
    const raw = localStorage.getItem(STORAGE_RISK_KEY);
    if (!raw) return DEFAULT_RISK_CONFIG;
    const parsed = JSON.parse(raw) as Partial<RiskConfig>;
    return {
      ...DEFAULT_RISK_CONFIG,
      ...parsed,
      spotOnlyLocked: true,
    };
  } catch {
    return DEFAULT_RISK_CONFIG;
  }
}

interface NoticeBanner {
  id: number;
  tone: 'success' | 'warning' | 'error';
  message: string;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('terminal');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');

  const [tickers, setTickers] = useState<SpotTicker[]>([]);
  const [indicatorsBySymbol, setIndicatorsBySymbol] = useState<Record<string, TechnicalIndicators>>({});
  const [marketError, setMarketError] = useState<string | null>(null);
  const [lastMarketSync, setLastMarketSync] = useState<number | null>(null);

  const [candles, setCandles] = useState<Candle[]>([]);
  const [chartIndicators, setChartIndicators] = useState<TechnicalIndicators | null>(null);
  const [chartLoading, setChartLoading] = useState<boolean>(true);
  const [chartSource, setChartSource] = useState<string>('Live Spot');

  const [showEma, setShowEma] = useState<boolean>(true);
  const [showBollinger, setShowBollinger] = useState<boolean>(true);
  const [showLevels, setShowLevels] = useState<boolean>(true);

  const [botRunning, setBotRunning] = useState<boolean>(true);
  const [portfolio, setPortfolio] = useState<BotPortfolioState>(() => loadStoredPortfolio());
  const [risk, setRisk] = useState<RiskConfig>(() => loadStoredRisk());

  const [aiAnalysis, setAiAnalysis] = useState<GeminiChartAnalysis | null>(null);
  const [aiAnalyzing, setAiAnalyzing] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [orderBook, setOrderBook] = useState<OrderBookDepth | null>(null);
  const [depthLoading, setDepthLoading] = useState<boolean>(true);

  const [exchangeStatus, setExchangeStatus] = useState<ExchangeStatus>({
    connected: false,
    provider: 'Paper Sandbox',
    testnet: true,
    spotOnly: true,
    keyHint: null,
  });
  const [exchangeBalances, setExchangeBalances] = useState<ExchangeBalance[]>([]);
  const [exchangeError, setExchangeError] = useState<string | null>(null);
  const [routeOrdersToExchange, setRouteOrdersToExchange] = useState<boolean>(false);
  const hasAutoEnabledExchangeRef = useRef<boolean>(false);
  const hasSeededDummyRef = useRef<boolean>(false);

  const [notice, setNotice] = useState<NoticeBanner | null>(null);

  const pushNotice = useCallback((tone: NoticeBanner['tone'], message: string) => {
    setNotice({ id: Date.now(), tone, message });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  // Persist portfolio & risk rules
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PORTFOLIO_KEY, JSON.stringify(portfolio));
    } catch {
      // ignore quota error
    }
  }, [portfolio]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_RISK_KEY, JSON.stringify(risk));
    } catch {
      // ignore quota error
    }
  }, [risk]);

  // Live ticker & scanner fetch
  const fetchTickers = useCallback(async () => {
    try {
      const res = await fetch('/api/market/tickers');
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Market feed error (${res.status})`);
      }
      setTickers(data.tickers ?? []);
      setIndicatorsBySymbol(data.indicatorsBySymbol ?? {});
      setLastMarketSync(data.serverTime ?? Date.now());
      setMarketError(null);
    } catch (err) {
      setMarketError(err instanceof Error ? err.message : 'Unable to reach live spot feed');
    }
  }, []);

  useEffect(() => {
    void fetchTickers();
    const timer = setInterval(() => {
      void fetchTickers();
    }, 3000);
    return () => clearInterval(timer);
  }, [fetchTickers]);

  // Live candlestick fetch for selected symbol + timeframe
  const fetchKlines = useCallback(async (sym: string, tf: Timeframe, showLoader: boolean) => {
    if (showLoader) setChartLoading(true);
    try {
      const res = await fetch(
        `/api/market/klines?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(tf)}&limit=120`
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Chart feed error (${res.status})`);
      }
      setCandles(data.candles ?? []);
      setChartIndicators(data.indicators ?? null);
      setChartSource(data.source ?? 'Live Spot');
    } catch (err) {
      setMarketError(err instanceof Error ? err.message : 'Unable to load chart candles');
    } finally {
      setChartLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchKlines(selectedSymbol, timeframe, true);
    const timer = setInterval(() => {
      void fetchKlines(selectedSymbol, timeframe, false);
    }, 5000);
    return () => clearInterval(timer);
  }, [selectedSymbol, timeframe, fetchKlines]);

  // Live spot order book depth
  const fetchDepth = useCallback(async (sym: string, showLoader: boolean) => {
    if (showLoader) setDepthLoading(true);
    try {
      const res = await fetch(`/api/market/depth?symbol=${encodeURIComponent(sym)}&limit=8`);
      if (!res.ok) return;
      const data = (await res.json()) as OrderBookDepth;
      setOrderBook(data);
    } catch {
      // ignore transient depth errors
    } finally {
      setDepthLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchDepth(selectedSymbol, true);
    const timer = setInterval(() => {
      void fetchDepth(selectedSymbol, false);
    }, 3000);
    return () => clearInterval(timer);
  }, [selectedSymbol, fetchDepth]);

  // Server-side Exchange API status & account sync
  const fetchExchangeAccount = useCallback(async () => {
    try {
      const res = await fetch('/api/exchange/account');
      const data = (await res.json()) as {
        status?: ExchangeStatus;
        balances?: ExchangeBalance[];
        error?: string;
      };
      if (data.status) {
        setExchangeStatus(data.status);
        if (data.status.connected && !hasAutoEnabledExchangeRef.current) {
          hasAutoEnabledExchangeRef.current = true;
          setRouteOrdersToExchange(true);
        }
      }
      setExchangeBalances(data.balances ?? []);
      setExchangeError(data.error ?? null);
    } catch (err) {
      setExchangeError(err instanceof Error ? err.message : 'Unable to sync exchange account');
    }
  }, []);

  useEffect(() => {
    void fetchExchangeAccount();
  }, [fetchExchangeAccount]);

  const handleLoadTenUsdPreview = useCallback(
    (silent = false) => {
      try {
        localStorage.removeItem(STORAGE_DEMO_DISMISSED_KEY);
      } catch {
        // ignore storage error
      }
      const nextRisk: RiskConfig = { ...risk, orderSizeUsd: 10 };
      setRisk(nextRisk);
      setPortfolio(createTenUsdDummyPreviewState(tickers, nextRisk, selectedSymbol));
      if (!silent) {
        pushNotice(
          'success',
          '$10.00 dummy trade preview active ($100.00 sandbox balance · 1 open $10 spot lot + 1 closed $10 profit trade).'
        );
      }
    },
    [risk, tickers, selectedSymbol, pushNotice]
  );

  useEffect(() => {
    if (hasSeededDummyRef.current || tickers.length === 0 || exchangeStatus.connected) return;
    if (portfolio.lots.length > 0 || portfolio.orders.length > 0) {
      hasSeededDummyRef.current = true;
      return;
    }
    try {
      if (localStorage.getItem(STORAGE_DEMO_DISMISSED_KEY) === '1') {
        hasSeededDummyRef.current = true;
        return;
      }
    } catch {
      // ignore storage error
    }
    hasSeededDummyRef.current = true;
    const nextRisk: RiskConfig = { ...risk, orderSizeUsd: 10 };
    setRisk(nextRisk);
    setPortfolio(createTenUsdDummyPreviewState(tickers, nextRisk, selectedSymbol));
  }, [tickers, exchangeStatus.connected, portfolio.lots.length, portfolio.orders.length, risk, selectedSymbol]);

  const tickersBySymbol = useMemo(() => {
    const map: Record<string, SpotTicker> = {};
    for (const t of tickers) map[t.symbol] = t;
    return map;
  }, [tickers]);

  const selectedTicker = tickersBySymbol[selectedSymbol] ?? tickers[0] ?? null;

  const summary = useMemo(
    () => computePortfolioSummary(portfolio, tickersBySymbol, risk.maxPortfolioDrawdownPct),
    [portfolio, tickersBySymbol, risk.maxPortfolioDrawdownPct]
  );

  const rankedTop10Movers = useMemo(
    () => rankTop10HighVolumeMovers(tickers, indicatorsBySymbol, risk),
    [tickers, indicatorsBySymbol, risk]
  );
  const bestTop10Mover = rankedTop10Movers[0] ?? null;
  const upwardScoreBySymbol = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of rankedTop10Movers) {
      map[item.ticker.symbol] = item.upwardCompositeScore;
    }
    return map;
  }, [rankedTop10Movers]);

  const backtestSummary = useMemo(
    () => runSpotStrategyBacktest(candles, risk),
    [candles, risk]
  );

  const exchangeUsdtFree = useMemo(() => {
    const usdt = exchangeBalances.find((b) => b.asset === 'USDT');
    return usdt ? usdt.free : null;
  }, [exchangeBalances]);

  // Refs for autonomous execution interval so we don't recreate timers excessively
  const latestDataRef = useRef({ tickers, indicatorsBySymbol, risk, orderBook, selectedSymbol });
  latestDataRef.current = { tickers, indicatorsBySymbol, risk, orderBook, selectedSymbol };

  const routeOrderToExchangeApi = useCallback(
    (symbol: string, side: 'BUY' | 'SELL', totalUsd: number, quantity: number) => {
      if (!routeOrdersToExchange || !exchangeStatus.connected) return;
      void fetch('/api/exchange/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol,
          side,
          quoteOrderUsd: side === 'BUY' ? totalUsd : undefined,
          quantity: side === 'SELL' ? quantity : undefined,
        }),
      }).then(async (r) => {
        if (!r.ok) {
          const errData = (await r.json()) as { error?: string };
          pushNotice('error', `Exchange API order note: ${errData.error || r.status}`);
        } else {
          void fetchExchangeAccount();
        }
      });
    },
    [routeOrdersToExchange, exchangeStatus.connected, pushNotice, fetchExchangeAccount]
  );

  const runBotTick = useCallback(
    (manualTrigger = false) => {
      const {
        tickers: liveTickers,
        indicatorsBySymbol: liveInds,
        risk: liveRisk,
        orderBook: liveBook,
        selectedSymbol: curSym,
      } = latestDataRef.current;
      if (liveTickers.length === 0) return;

      const spreadMap: Record<string, number> =
        liveBook && liveBook.symbol === curSym ? { [curSym]: liveBook.spreadPct } : {};

      setPortfolio((prev) => {
        const res = evaluateSpotBotTick(prev, liveTickers, liveInds, liveRisk, spreadMap);
        if (res.executedOrders.length > 0) {
          const latest = res.executedOrders[0];
          routeOrderToExchangeApi(latest.symbol, latest.side, latest.totalUsd, latest.quantity);
          pushNotice(
            'success',
            `Auto-Bot ${latest.side} SPOT ${latest.baseAsset} @ ${formatPrice(latest.price)} (${latest.reason})`
          );
        } else if (manualTrigger && res.newBlocks.length > 0) {
          pushNotice('warning', res.newBlocks[0].detail);
        } else if (manualTrigger) {
          pushNotice(
            'warning',
            'Scan complete: holding buys during non-uptrend or waiting for sell-high target above profit floor.'
          );
        }
        return res.nextState;
      });
    },
    [pushNotice, routeOrderToExchangeApi]
  );

  // Autonomous spot execution loop
  useEffect(() => {
    if (!botRunning || tickers.length === 0) return;
    const intervalMs = Math.max(2000, risk.autoExecuteIntervalSec * 1000);
    const timer = setInterval(() => {
      runBotTick(false);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [botRunning, risk.autoExecuteIntervalSec, tickers.length, runBotTick]);

  const handleManualBuySpot = useCallback(
    (ticker: SpotTicker) => {
      const rsi = indicatorsBySymbol[ticker.symbol]?.latestRsi ?? 50;
      setPortfolio((prev) => {
        const res = executeSpotBuyLot(
          prev,
          ticker,
          risk,
          'Manual spot buy at current market depth',
          rsi,
          false,
          tickersBySymbol
        );
        if (res.error) {
          pushNotice('error', res.error);
          return prev;
        }
        if (res.order) {
          routeOrderToExchangeApi(
            res.order.symbol,
            'BUY',
            res.order.totalUsd,
            res.order.quantity
          );
          pushNotice(
            'success',
            `Bought ${ticker.baseAsset} spot @ ${formatPrice(res.order.price)} (${formatUsd(res.order.totalUsd)})`
          );
        }
        return res.nextState;
      });
    },
    [indicatorsBySymbol, risk, tickersBySymbol, pushNotice, routeOrderToExchangeApi]
  );

  const handleManualSellLot = useCallback(
    (lotId: string) => {
      const lot = portfolio.lots.find((l) => l.id === lotId);
      if (!lot) return;
      const livePrice = tickersBySymbol[lot.symbol]?.price ?? lot.entryPrice;
      setPortfolio((prev) => {
        const res = executeSpotSellLot(
          prev,
          lotId,
          livePrice,
          risk,
          'Manual spot sell above cost floor',
          'MANUAL_SPOT',
          false
        );
        if (res.blocked) {
          pushNotice('warning', res.blocked.detail);
        } else if (res.order) {
          routeOrderToExchangeApi(
            res.order.symbol,
            'SELL',
            res.order.totalUsd,
            res.order.quantity
          );
          pushNotice(
            'success',
            `Sold ${res.order.baseAsset} spot @ ${formatPrice(res.order.price)} · P&L ${formatUsd(res.order.realizedPnlUsd ?? 0, true)}`
          );
        }
        return res.nextState;
      });
    },
    [portfolio.lots, tickersBySymbol, risk, pushNotice, routeOrderToExchangeApi]
  );

  const handleRunAiAnalysis = useCallback(async () => {
    if (!selectedTicker) return;
    setAiAnalyzing(true);
    setAiError(null);
    try {
      const activeLotsForSymbol = portfolio.lots.filter((l) => l.symbol === selectedSymbol);
      const res = await fetch('/api/analyze-chart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: selectedSymbol,
          interval: timeframe,
          price: selectedTicker.price,
          quoteVolume24h: selectedTicker.quoteVolume24h,
          candles: candles.slice(-60),
          activeLots: activeLotsForSymbol,
          riskRules: risk,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `AI analysis failed (${res.status})`);
      }
      setAiAnalysis(data as GeminiChartAnalysis);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to complete AI chart analysis');
    } finally {
      setAiAnalyzing(false);
    }
  }, [selectedTicker, selectedSymbol, timeframe, candles, portfolio.lots, risk]);

  // Clear stale AI card when switching symbol
  useEffect(() => {
    setAiError(null);
  }, [selectedSymbol, timeframe]);

  const selectedLots = useMemo(
    () => portfolio.lots.filter((l) => l.symbol === selectedSymbol),
    [portfolio.lots, selectedSymbol]
  );

  const selectedHighVolumeEligible = selectedTicker
    ? selectedTicker.quoteVolume24h >= risk.min24hVolumeUsd
    : false;

  const combinedActivity = useMemo(() => {
    const items: Array<{
      id: string;
      timestamp: number;
      kind: 'ORDER' | 'BLOCK';
      title: string;
      detail: string;
      positive?: boolean;
    }> = [];

    for (const o of portfolio.orders.slice(0, 15)) {
      const pnlText =
        o.realizedPnlUsd !== undefined ? ` · ${formatUsd(o.realizedPnlUsd, true)}` : '';
      items.push({
        id: o.id,
        timestamp: o.timestamp,
        kind: 'ORDER',
        title: `${o.side} ${o.baseAsset} @ ${formatPrice(o.price)}${pnlText}`,
        detail: o.reason,
        positive: o.side === 'BUY' || (o.realizedPnlUsd ?? 0) >= 0,
      });
    }

    for (const b of portfolio.blockedLogs.slice(0, 10)) {
      const isUptrendHold = b.ruleTriggered === 'HOLDING_INCREASING_UPTREND';
      items.push({
        id: b.id,
        timestamp: b.timestamp,
        kind: 'BLOCK',
        title: isUptrendHold
          ? `Riding Uptrend ${b.symbol} (Holding Until Downtrend)`
          : `Blocked ${b.actionAttempted} ${b.symbol} (${b.ruleTriggered.replace(/_/g, ' ')})`,
        detail: b.detail,
        positive: isUptrendHold,
      });
    }

    return items.sort((a, b) => b.timestamp - a.timestamp).slice(0, 18);
  }, [portfolio.orders, portfolio.blockedLogs]);

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      <OfflineBanner />
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="border-b border-slate-800/90 bg-[#0B0F17]/95 backdrop-blur sticky top-0 z-30">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          {/* Zone 1: Single text wordmark */}
          <a
            href="#terminal"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('terminal');
            }}
            className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 font-display"
          >
            Meridian Spot
          </a>

          {/* Zone 2: 4 clean single-line nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {(
              [
                ['terminal', 'Terminal'],
                ['scanner', 'High-Volume Scanner'],
                ['orders', 'Orders & Positions'],
                ['risk', 'Risk Guardrails'],
              ] as Array<[NavTab, string]>
            ).map(([tabKey, label]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setActiveTab(tabKey)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                  activeTab === tabKey
                    ? 'text-slate-100 border-emerald-500'
                    : 'text-slate-400 border-transparent hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                setBotRunning((prev) => {
                  const next = !prev;
                  pushNotice(
                    next ? 'success' : 'warning',
                    next
                      ? 'Auto-Bot active: scanning high-volume spot pairs for buy-low / sell-high setups.'
                      : 'Auto-Bot paused. Existing spot lots remain protected.'
                  );
                  return next;
                });
              }}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                botRunning
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700'
              }`}
            >
              {botRunning ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pause Auto-Bot</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Start Auto-Bot</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <div className="flex md:hidden items-center gap-2 px-4 pb-2 overflow-x-auto">
          {(
            [
              ['terminal', 'Terminal'],
              ['scanner', 'Scanner'],
              ['orders', 'Orders'],
              ['risk', 'Guardrails'],
            ] as Array<[NavTab, string]>
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              onClick={() => setActiveTab(tabKey)}
              className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 ${
                activeTab === tabKey
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {/* Portfolio & Guardrail KPI Strip */}
      <div className="border-b border-slate-800/80 bg-[#0E1420]">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
          <div className="py-3 pr-4">
            <div className="text-[11px] text-slate-400">Total Spot Equity</div>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="text-base font-semibold font-mono tabular-nums text-slate-100">
                {formatUsd(summary.totalEquityUsd)}
              </span>
              <span
                className={`text-xs font-mono tabular-nums ${
                  summary.netReturnPct >= 0 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {formatPct(summary.netReturnPct)}
              </span>
            </div>
          </div>

          <div className="py-3 lg:px-5">
            <div className="text-[11px] text-slate-400">USDT Cash Reserve</div>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="text-base font-semibold font-mono tabular-nums text-slate-100">
                {formatUsd(summary.usdtBalance)}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                {summary.exposurePct.toFixed(1)}% deployed
              </span>
            </div>
          </div>

          <div className="py-3 lg:px-5">
            <div className="text-[11px] text-slate-400">Realized Spot P&amp;L</div>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span
                className={`text-base font-semibold font-mono tabular-nums ${
                  summary.realizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatUsd(summary.realizedPnlUsd, true)}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                {summary.totalSells > 0
                  ? `${summary.winRatePct.toFixed(0)}% win (${summary.totalSells})`
                  : '0 closed'}
              </span>
            </div>
          </div>

          <div className="py-3 lg:px-5">
            <div className="text-[11px] text-slate-400">Open Spot Lots &amp; Floating</div>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="text-base font-semibold font-mono tabular-nums text-slate-100">
                {portfolio.lots.length} / {risk.maxOpenOrdersTotal}
              </span>
              <span
                className={`text-xs font-mono tabular-nums ${
                  summary.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {formatUsd(summary.unrealizedPnlUsd, true)}
              </span>
            </div>
          </div>

          <div className="py-3 lg:pl-5 col-span-2 lg:col-span-1">
            <div className="text-[11px] text-slate-400">Venue &amp; Drawdown Shield</div>
            <div className="flex items-center justify-between gap-2 mt-0.5 text-xs font-medium">
              <span className="inline-flex items-center gap-1.5 text-slate-200 truncate">
                <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  {exchangeStatus.connected
                    ? `${exchangeStatus.provider}${exchangeStatus.testnet ? ' Testnet' : ''}`
                    : 'Paper Sandbox'}{' '}
                  · {risk.holdBuyingInDowntrend ? 'Trend Gate' : 'Free'}
                </span>
              </span>
              <span
                className={`font-mono tabular-nums shrink-0 ${
                  summary.drawdownBreached ? 'text-rose-400 font-semibold' : 'text-slate-300'
                }`}
              >
                DD {summary.currentDrawdownPct.toFixed(2)}%/{risk.maxPortfolioDrawdownPct.toFixed(0)}%
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Workspace Utility Strip (Non-Custodial Exchange Status, Strategy Selector & PWA Install) */}
      <div className="border-b border-slate-800/60 bg-[#0B0F17]">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-slate-400">
            <span>
              Custody:{' '}
              <span className={exchangeStatus.connected ? 'text-emerald-400 font-medium' : 'text-slate-200'}>
                {exchangeStatus.connected
                  ? `${exchangeStatus.provider} (${exchangeStatus.keyHint}) · Funds on Exchange Only${exchangeUsdtFree !== null ? ` · ${formatUsd(exchangeUsdtFree)} USDT Free` : ''}`
                  : 'Paper Sandbox · Add Spot-Only API Key in Secrets to keep funds on Exchange'}
              </span>
            </span>
            <label className="inline-flex items-center gap-1.5 text-slate-400">
              <span>Strategy:</span>
              <select
                aria-label="Active Spot Strategy"
                value={risk.strategyMode}
                onChange={(e) =>
                  setRisk((prev) => ({ ...prev, strategyMode: e.target.value as SpotStrategyMode }))
                }
                className="bg-[#111827] border border-slate-800 rounded px-2 py-0.5 text-xs text-slate-100 focus:outline-none focus:border-slate-600 cursor-pointer"
              >
                <option value="ADAPTIVE_HYBRID">Adaptive Hybrid (Recommended)</option>
                <option value="SPOT_GRID">Dynamic Spot Grid</option>
                <option value="MOMENTUM_BREAKOUT">Trend Momentum (ADX+MACD)</option>
                <option value="RSI_MEAN_REVERSION">RSI Mean Reversion</option>
              </select>
            </label>
            {exchangeStatus.connected ? (
              <button
                type="button"
                onClick={() => setRouteOrdersToExchange((v) => !v)}
                className={`px-2.5 py-0.5 rounded border transition-colors cursor-pointer ${
                  routeOrdersToExchange
                    ? 'border-emerald-600 bg-emerald-950/40 text-emerald-300'
                    : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {routeOrdersToExchange ? 'Exchange Routing ON' : 'Route Orders to Exchange'}
              </button>
            ) : (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={tickers.length === 0}
                  onClick={() => handleLoadTenUsdPreview(false)}
                  className="px-2.5 py-0.5 rounded border border-emerald-700/70 bg-emerald-950/35 text-emerald-300 hover:bg-emerald-900/45 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  $10 Dummy Trade Preview
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('risk')}
                  className="text-slate-300 hover:text-emerald-300 underline-offset-2 hover:underline cursor-pointer"
                >
                  API Key Setup Guide
                </button>
              </div>
            )}
          </div>
          <PWAInstallButton />
        </div>
      </div>

      {/* Live Error / Execution Notice Banner */}
      {(marketError || notice) && (
        <div className="max-w-[1600px] w-full mx-auto px-4 sm:px-6 pt-3">
          {marketError && (
            <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-md bg-rose-950/40 border border-rose-900/70 text-xs text-rose-200">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>Live market feed warning: {marketError}</span>
              </div>
              <button
                type="button"
                onClick={() => void fetchTickers()}
                className="px-2.5 py-1 rounded bg-rose-900/60 hover:bg-rose-800/70 text-rose-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Retry Feed
              </button>
            </div>
          )}
          {!marketError && notice && (
            <div
              className={`flex items-center justify-between gap-3 px-4 py-2 rounded-md border text-xs ${
                notice.tone === 'success'
                  ? 'bg-emerald-950/35 border-emerald-800/60 text-emerald-200'
                  : notice.tone === 'error'
                    ? 'bg-rose-950/35 border-rose-800/60 text-rose-200'
                    : 'bg-amber-950/35 border-amber-800/60 text-amber-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {notice.tone === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                )}
                <span>{notice.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-5">
        {activeTab === 'terminal' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Left 8 Columns: Chart + AI Analysis + Quick Spot Ticket */}
            <div className="xl:col-span-8 border border-slate-800/80 rounded-lg bg-[#111827] overflow-hidden">
              {/* Chart Pair & Timeframe Toolbar */}
              <div className="px-4 py-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-4">
                  <select
                    aria-label="Select spot trading pair"
                    value={selectedSymbol}
                    onChange={(e) => setSelectedSymbol(e.target.value)}
                    className="bg-[#0B0F17] border border-slate-700 rounded-md px-3 py-1.5 text-sm font-semibold text-slate-100 focus:outline-none focus:border-slate-500 cursor-pointer"
                  >
                    {tickers.length === 0 ? (
                      <option value="BTCUSDT">BTC/USDT</option>
                    ) : (
                      tickers.map((t) => (
                        <option key={t.symbol} value={t.symbol}>
                          {t.baseAsset}/USDT · {formatVolumeCompact(t.quoteVolume24h)}
                        </option>
                      ))
                    )}
                  </select>

                  {selectedTicker && (
                    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                      <span className="text-lg font-semibold font-mono tabular-nums text-slate-100">
                        {formatPrice(selectedTicker.price)}
                      </span>
                      <span
                        className={`text-xs font-mono tabular-nums ${
                          selectedTicker.priceChangePct24h >= 0
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {formatPct(selectedTicker.priceChangePct24h)} (24h)
                      </span>
                      <span className="text-xs text-slate-400 font-mono tabular-nums">
                        Vol {formatVolumeCompact(selectedTicker.quoteVolume24h)}
                      </span>
                      {chartIndicators && (
                        <span className="text-xs text-slate-400">
                          {chartIndicators.trendRegime} · RSI{' '}
                          <span className="font-mono tabular-nums text-slate-200">
                            {chartIndicators.latestRsi.toFixed(1)}
                          </span>
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Timeframes & Overlay Toggles */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-0.5 p-0.5 bg-[#0B0F17] border border-slate-800 rounded">
                    {(['1m', '5m', '15m', '1h', '4h'] as Timeframe[]).map((tf) => (
                      <button
                        key={tf}
                        type="button"
                        onClick={() => setTimeframe(tf)}
                        className={`px-2 py-1 text-[11px] font-mono rounded transition-colors cursor-pointer ${
                          timeframe === tf
                            ? 'bg-slate-800 text-slate-100 font-semibold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {tf}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setShowEma((v) => !v)}
                      className={`px-2 py-1 rounded border transition-colors cursor-pointer ${
                        showEma
                          ? 'border-amber-700/70 bg-amber-950/30 text-amber-300'
                          : 'border-slate-800 text-slate-500'
                      }`}
                    >
                      EMA
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowBollinger((v) => !v)}
                      className={`px-2 py-1 rounded border transition-colors cursor-pointer ${
                        showBollinger
                          ? 'border-sky-700/70 bg-sky-950/30 text-sky-300'
                          : 'border-slate-800 text-slate-500'
                      }`}
                    >
                      BB
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowLevels((v) => !v)}
                      className={`px-2 py-1 rounded border transition-colors cursor-pointer ${
                        showLevels
                          ? 'border-emerald-700/70 bg-emerald-950/30 text-emerald-300'
                          : 'border-slate-800 text-slate-500'
                      }`}
                    >
                      Levels
                    </button>
                  </div>
                </div>
              </div>

              {/* Interactive Candlestick Chart */}
              <CandlestickChart
                symbol={selectedSymbol}
                interval={timeframe}
                candles={candles}
                indicators={chartIndicators}
                activeLots={portfolio.lots}
                orders={portfolio.orders}
                aiAnalysis={aiAnalysis}
                showEma={showEma}
                showBollinger={showBollinger}
                showLevels={showLevels}
                loading={chartLoading}
              />

              {/* Chart Trend Gate & Full Market Telemetry Strip */}
              {chartIndicators && (
                <>
                  <div
                    className={`px-4 py-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs ${
                      chartIndicators.chartTrendStatus === 'DOWNTREND_HOLD'
                        ? 'bg-amber-950/30 text-amber-200'
                        : chartIndicators.chartTrendStatus === 'UPTREND_CONFIRMED'
                          ? 'bg-emerald-950/25 text-emerald-200'
                          : 'bg-[#0E1420] text-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">
                        {chartIndicators.chartTrendStatus === 'DOWNTREND_HOLD'
                          ? 'Chart Trend Down — Holding Buys Until Uptrend'
                          : chartIndicators.chartTrendStatus === 'UPTREND_CONFIRMED'
                            ? 'Uptrend Confirmed — Buying Permitted'
                            : 'Sideways Consolidation — Waiting for Uptrend'}
                      </span>
                      <span className="text-slate-400 hidden sm:inline">
                        · {chartIndicators.trendHoldReason}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {chartSource}
                      {lastMarketSync ? ` · ${formatTimeShort(lastMarketSync)}` : ''}
                    </span>
                  </div>

                  {/* Full Market & Technical Data Grid */}
                  <div className="px-4 py-3 border-t border-slate-800/80 bg-[#0E1420] grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-x-4 gap-y-2.5 text-xs">
                    <div>
                      <div className="text-[11px] text-slate-400">24h High / Low</div>
                      <div className="font-mono tabular-nums text-slate-200 mt-0.5">
                        {selectedTicker
                          ? `${formatPrice(selectedTicker.high24h)} / ${formatPrice(selectedTicker.low24h)}`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">MACD Hist · ADX(14)</div>
                      <div className="font-mono tabular-nums mt-0.5">
                        <span
                          className={
                            chartIndicators.macdHistogram >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }
                        >
                          {chartIndicators.macdHistogram >= 0 ? '+' : ''}
                          {chartIndicators.macdHistogram.toFixed(4)}
                        </span>
                        <span className="text-slate-500 mx-1">·</span>
                        <span className="text-slate-200">{chartIndicators.adx14.toFixed(1)}</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">EMA (9 / 21)</div>
                      <div className="font-mono tabular-nums text-slate-200 mt-0.5 truncate">
                        {formatPrice(chartIndicators.latestEma9)} · {formatPrice(chartIndicators.latestEma21)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">BB Lower / Upper</div>
                      <div className="font-mono tabular-nums text-slate-200 mt-0.5 truncate">
                        {formatPrice(chartIndicators.latestBbLower)} / {formatPrice(chartIndicators.latestBbUpper)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">Support / Resist</div>
                      <div className="font-mono tabular-nums mt-0.5">
                        <span className="text-emerald-400">{formatPrice(chartIndicators.supportLevel)}</span>
                        <span className="text-slate-500 mx-1">/</span>
                        <span className="text-rose-400">{formatPrice(chartIndicators.resistanceLevel)}</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">Spread · Vol Surge</div>
                      <div className="font-mono tabular-nums text-slate-200 mt-0.5">
                        {orderBook && orderBook.symbol === selectedSymbol
                          ? `${orderBook.spreadPct.toFixed(3)}%`
                          : '—'}{' '}
                        · {chartIndicators.volumeRatio.toFixed(1)}x
                      </div>
                    </div>
                  </div>

                  {/* Live 120-Candle Strategy Backtest Strip */}
                  <div className="px-4 py-2 border-t border-slate-800/80 bg-[#0B0F17] flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-400">
                    <div>
                      <span className="font-semibold text-slate-200">
                        {risk.strategyMode.replace(/_/g, ' ')} Backtest
                      </span>{' '}
                      <span>({candles.length} live {timeframe} candles)</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
                      <span>
                        Win{' '}
                        <span className="text-emerald-400">
                          {backtestSummary.winRatePct.toFixed(0)}%
                        </span>{' '}
                        ({backtestSummary.closedTrades} closed)
                      </span>
                      <span>
                        Return{' '}
                        <span
                          className={
                            backtestSummary.netReturnPct >= 0 ? 'text-emerald-400' : 'text-amber-300'
                          }
                        >
                          {formatPct(backtestSummary.netReturnPct)}
                        </span>
                      </span>
                      <span>Max DD {backtestSummary.maxDrawdownPct.toFixed(2)}%</span>
                      <span>Dip-Shield Holds {backtestSummary.heldDipCount}</span>
                    </div>
                  </div>
                </>
              )}

              {/* Bottom Split: AI Analysis & Spot Trade Execution */}
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
                <div className="lg:col-span-7">
                  <AiChartPanel
                    symbol={selectedSymbol}
                    interval={timeframe}
                    analysis={aiAnalysis}
                    analyzing={aiAnalyzing}
                    error={aiError}
                    onRunAnalysis={handleRunAiAnalysis}
                  />
                </div>

                {/* Spot Order Execution & Active Lots Summary for Selected Pair */}
                <div className="lg:col-span-5 p-4 bg-[#111827] border-t border-slate-800/80 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-100">
                          Spot Execution ({selectedSymbol.replace('USDT', '')})
                        </h3>
                        <p className="text-xs text-slate-400">
                          {selectedHighVolumeEligible
                            ? `High-volume eligible (${formatUsd(risk.orderSizeUsd)} lot size)`
                            : `Blocked: 24h volume below ${formatVolumeCompact(risk.min24hVolumeUsd)}`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => runBotTick(true)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Zap className="w-3.5 h-3.5 text-amber-400" />
                        <span>Run Scan Now</span>
                      </button>
                    </div>

                    {/* Selected pair open lots */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>Open Spot Lots for {selectedSymbol.replace('USDT', '')}</span>
                        <span className="font-mono">
                          {selectedLots.length} / {risk.maxLotsPerSymbol}
                        </span>
                      </div>

                      {selectedLots.length === 0 ? (
                        <div className="py-3 px-3 rounded border border-slate-800/80 bg-[#0D131F] text-xs text-slate-400">
                          No open spot lots for {selectedSymbol.replace('USDT', '')}. Bot enters automatically on RSI &le; {risk.rsiOversoldThreshold} or Bollinger dip.
                        </div>
                      ) : (
                        <div className="space-y-1.5 max-h-32 overflow-y-auto pr-1">
                          {selectedLots.map((lot) => {
                            const cur = selectedTicker?.price ?? lot.entryPrice;
                            const pnl = lot.quantity * cur - lot.costUsd;
                            const locked = risk.neverSellAtLow && cur < lot.minProfitExitPrice;
                            const symInd = indicatorsBySymbol[lot.symbol];
                            const ridingUptrend =
                              risk.rideUptrendUntilDowntrend &&
                              !locked &&
                              symInd?.chartTrendStatus === 'UPTREND_CONFIRMED';
                            return (
                              <div
                                key={lot.id}
                                className="flex items-center justify-between gap-2 px-3 py-2 rounded border border-slate-800/80 bg-[#0D131F] text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-mono tabular-nums text-slate-200">
                                    Entry {formatPrice(lot.entryPrice)} →{' '}
                                    {ridingUptrend ? (
                                      <span className="text-emerald-400">Riding Uptrend</span>
                                    ) : (
                                      <>
                                        TP{' '}
                                        <span className="text-amber-300">
                                          {formatPrice(lot.targetSellPrice)}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                  <div className="text-[11px] font-mono tabular-nums text-slate-400">
                                    {lot.trailingStopPrice
                                      ? `Trail SL ${formatPrice(lot.trailingStopPrice)}`
                                      : `Floor ${formatPrice(lot.minProfitExitPrice)}`}{' '}
                                    ·{' '}
                                    <span className={pnl >= 0 ? 'text-emerald-400' : 'text-amber-400'}>
                                      {formatUsd(pnl, true)}
                                    </span>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleManualSellLot(lot.id)}
                                  className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 cursor-pointer ${
                                    locked
                                      ? 'bg-slate-800 text-amber-300 border border-amber-800/60'
                                      : 'bg-amber-600 hover:bg-amber-500 text-slate-950 font-semibold'
                                  }`}
                                >
                                  {locked ? 'Hold (Floor)' : 'Sell High'}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-slate-800/70">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Lot Order Size (USD)</span>
                      <div className="flex items-center gap-1">
                        {[10, 50, 250, 1000].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => setRisk((prev) => ({ ...prev, orderSizeUsd: amt }))}
                            className={`px-2 py-0.5 rounded font-mono text-[11px] border transition-colors cursor-pointer ${
                              risk.orderSizeUsd === amt
                                ? 'border-emerald-600 bg-emerald-950/40 text-emerald-300 font-semibold'
                                : 'border-slate-800 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            ${amt}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        disabled={!selectedTicker || !selectedHighVolumeEligible}
                        onClick={() => selectedTicker && handleManualBuySpot(selectedTicker)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
                      >
                        <TrendingUp className="w-3.5 h-3.5" />
                        <span>
                          Buy Spot {formatUsd(risk.orderSizeUsd)}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right 4 Columns: High-Volume Watchlist + Live Execution & Guardrail Feed */}
            <div className="xl:col-span-4 space-y-5">
              {/* High-Volume Spot Watchlist */}
              <div className="border border-slate-800/80 rounded-lg bg-[#111827] overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">
                      Top-{risk.topVolumeRankLimit} High-Volume Markets
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      Ranked by 24h volume · Bot picks best upward mover
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('scanner')}
                    className="text-xs text-emerald-400 hover:text-emerald-300 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Full Scanner
                  </button>
                </div>

                {bestTop10Mover && (
                  <div className="px-4 py-2.5 bg-emerald-950/20 border-b border-slate-800/80 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-emerald-400 font-medium">
                        #1 Upward Pick in Top {risk.topVolumeRankLimit}
                      </div>
                      <div className="text-xs font-semibold text-slate-100 truncate">
                        {bestTop10Mover.ticker.baseAsset}/USDT · Vol #{bestTop10Mover.volumeRank} · Score{' '}
                        <span className="font-mono text-emerald-400">
                          {bestTop10Mover.upwardCompositeScore}/100
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedSymbol(bestTop10Mover.ticker.symbol)}
                      className="px-2.5 py-1 text-[11px] font-medium rounded border border-emerald-700/70 text-emerald-300 hover:bg-emerald-900/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Open Chart
                    </button>
                  </div>
                )}

                <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-800/60">
                  {tickers.length === 0 && (
                    <div className="p-6 text-center text-xs text-slate-400">
                      Loading live high-volume crypto tickers...
                    </div>
                  )}
                  {tickers.map((t, index) => {
                    const volRank = index + 1;
                    const ind = indicatorsBySymbol[t.symbol];
                    const inTopN = volRank <= risk.topVolumeRankLimit;
                    const eligible = inTopN && t.quoteVolume24h >= risk.min24hVolumeUsd;
                    const upwardScore = upwardScoreBySymbol[t.symbol];
                    const active = t.symbol === selectedSymbol;
                    const isPos = t.priceChangePct24h >= 0;
                    return (
                      <button
                        key={t.symbol}
                        type="button"
                        onClick={() => setSelectedSymbol(t.symbol)}
                        className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-slate-800/40 cursor-pointer ${
                          active ? 'bg-slate-800/55' : ''
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-mono tabular-nums text-slate-500">
                              #{volRank}
                            </span>
                            <span className="text-xs font-semibold text-slate-100">
                              {t.baseAsset}/USDT
                            </span>
                            {bestTop10Mover?.ticker.symbol === t.symbol && (
                              <span className="text-[10px] text-emerald-400 font-medium">
                                Top Up
                              </span>
                            )}
                            {!inTopN && (
                              <span className="text-[10px] text-slate-500 font-medium">
                                &gt;Top {risk.topVolumeRankLimit}
                              </span>
                            )}
                            {inTopN && !eligible && (
                              <span className="text-[10px] text-rose-400 font-medium">
                                Low Vol
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                            Vol {formatVolumeCompact(t.quoteVolume24h)}
                            {upwardScore !== undefined
                              ? ` · Up ${upwardScore}/100`
                              : ind
                                ? ` · RSI ${ind.latestRsi.toFixed(0)}`
                                : ''}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-xs font-mono tabular-nums text-slate-100">
                            {formatPrice(t.price)}
                          </div>
                          <div
                            className={`text-[11px] font-mono tabular-nums mt-0.5 ${
                              isPos ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {formatPct(t.priceChangePct24h)}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Live Spot Order Book Depth */}
              <OrderBookPanel depth={orderBook} loading={depthLoading} />

              {/* Live Order Execution & Risk Guardrail Feed */}
              <div className="border border-slate-800/80 rounded-lg bg-[#111827] overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">
                      Bot Executions &amp; Guardrails
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      Automated spot fills &amp; risk rule interceptions
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('orders')}
                    className="text-xs text-slate-300 hover:text-slate-100 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Audit Log
                  </button>
                </div>

                <div className="max-h-[300px] overflow-y-auto divide-y divide-slate-800/60">
                  {combinedActivity.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400">
                      Monitoring live high-volume spot candles. Orders appear here as buy-low or sell-high triggers fire.
                    </div>
                  ) : (
                    combinedActivity.map((item) => (
                      <div key={item.id} className="px-4 py-2.5 text-xs space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`font-medium truncate ${
                              item.kind === 'BLOCK'
                                ? 'text-amber-300'
                                : item.positive
                                  ? 'text-emerald-400'
                                  : 'text-slate-200'
                            }`}
                          >
                            {item.title}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                            {formatTimeShort(item.timestamp)}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 leading-snug line-clamp-2">
                          {item.detail}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'scanner' && (
          <ScannerView
            tickers={tickers}
            indicatorsBySymbol={indicatorsBySymbol}
            risk={risk}
            selectedSymbol={selectedSymbol}
            onSelectSymbolForChart={(sym) => {
              setSelectedSymbol(sym);
              setActiveTab('terminal');
            }}
            onManualBuySpot={handleManualBuySpot}
          />
        )}

        {activeTab === 'orders' && (
          <OrdersPositionsView
            lots={portfolio.lots}
            orders={portfolio.orders}
            tickersBySymbol={tickersBySymbol}
            risk={risk}
            onManualSellLot={handleManualSellLot}
            onLoadTenUsdPreview={() => handleLoadTenUsdPreview(false)}
            onResetPortfolio={() => {
              try {
                localStorage.setItem(STORAGE_DEMO_DISMISSED_KEY, '1');
              } catch {
                // ignore storage error
              }
              setRisk((prev) => ({ ...prev, orderSizeUsd: DEFAULT_RISK_CONFIG.orderSizeUsd }));
              setPortfolio(createInitialPortfolioState());
              pushNotice('warning', 'Paper spot portfolio reset to $25,000.00 USDT.');
            }}
          />
        )}

        {activeTab === 'risk' && (
          <RiskGuardrailsView
            risk={risk}
            blockedLogs={portfolio.blockedLogs}
            peakEquityUsd={summary.peakEquityUsd}
            currentDrawdownPct={summary.currentDrawdownPct}
            drawdownBreached={summary.drawdownBreached}
            exchangeStatus={exchangeStatus}
            exchangeBalances={exchangeBalances}
            exchangeError={exchangeError}
            routeOrdersToExchange={routeOrdersToExchange}
            onToggleRouteOrders={() => setRouteOrdersToExchange((v) => !v)}
            onRefreshExchange={() => void fetchExchangeAccount()}
            onChangeRisk={setRisk}
            onResetDrawdownLock={() => {
              setPortfolio((prev) => ({
                ...prev,
                peakEquityUsd: summary.totalEquityUsd,
                drawdownHaltActive: false,
              }));
              pushNotice(
                'success',
                `Drawdown peak re-baselined to ${formatUsd(summary.totalEquityUsd)}. Automated spot entries resumed.`
              );
            }}
            onResetDefaults={() => {
              setRisk(DEFAULT_RISK_CONFIG);
              pushNotice('success', 'Restored recommended spot risk guardrails.');
            }}
          />
        )}
      </main>
    </div>
  );
}
