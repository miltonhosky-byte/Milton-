export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h';

export interface Candle {
  time: number; // Unix timestamp in ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number; // Base asset volume
  quoteVolume: number; // USDT quote volume
}

export interface TechnicalIndicators {
  ema9: number[];
  ema21: number[];
  ema50: number[];
  rsi14: number[];
  bbUpper: number[];
  bbMiddle: number[];
  bbLower: number[];
  vwap: number;
  latestRsi: number;
  latestEma9: number;
  latestEma21: number;
  latestEma50: number;
  latestBbUpper: number;
  latestBbLower: number;
  supportLevel: number;
  resistanceLevel: number;
  volumeRatio: number; // Latest candle vol / 20-period avg
  volatilityPct: number;
  macdLine: number;
  macdSignal: number;
  macdHistogram: number;
  adx14: number; // Trend strength (0-100; >= 20 confirms trending market)
  trendRegime: 'Uptrend' | 'Pullback' | 'Range-Bound' | 'Accumulation' | 'Distribution';
  chartTrendStatus: 'UPTREND_CONFIRMED' | 'DOWNTREND_HOLD' | 'SIDEWAYS_WAIT';
  trendHoldReason: string;
  buyLowScore: number; // 0-100 readiness for low-entry spot buy
  upwardMomentumScore: number; // 0-100 strength of upward price movement & EMA alignment
  recentSlopePct: number; // % price change over recent 6 candles
  emaTrendAligned: boolean; // True when EMA9 > EMA21
  signalReason: string;
}

export type SpotStrategyMode =
  | 'ADAPTIVE_HYBRID'
  | 'SPOT_GRID'
  | 'MOMENTUM_BREAKOUT'
  | 'RSI_MEAN_REVERSION';

export interface SpotTicker {
  symbol: string; // e.g., BTCUSDT
  baseAsset: string; // e.g., BTC
  quoteAsset: string; // e.g., USDT
  price: number;
  priceChangePct24h: number;
  high24h: number;
  low24h: number;
  volume24hBase: number;
  quoteVolume24h: number; // 24h volume in USD/USDT
  source: string;
  updatedAt: number;
}

export interface RiskConfig {
  spotOnlyLocked: true; // Always enforced: spot only, no leverage/short
  strategyMode: SpotStrategyMode; // Selected automated spot strategy
  holdBuyingInDowntrend: boolean; // Chart trend gate: hold buying when chart trend goes down until uptrend resumes
  rideUptrendUntilDowntrend: boolean; // Hold winning coins during increasing uptrend; sell only when downtrend starts while above purchased rate
  neverSellAtLow: boolean; // Strict cost-basis floor: prevent selling at a loss during market dips
  stopLossEnabled: boolean; // Enable automatic stop-loss triggers
  stopLossPct: number; // Max drawdown % per lot for hard stop-loss trigger
  breakevenArmPct: number; // Gain % above profit floor required to arm Profit-Lock Trailing Stop
  hardStopOverrideBelowCost: boolean; // If false while neverSellAtLow is ON, dips never sell at a loss
  maxPortfolioDrawdownPct: number; // Portfolio-wide drawdown % limit that halts new buys
  topVolumeRankLimit: number; // Trade strictly within Top N highest-volume cryptos (default 10)
  min24hVolumeUsd: number; // Trade only high-volume crypto (default $150M)
  orderSizeUsd: number; // Capital allocated per automated spot entry
  maxOpenOrdersTotal: number; // Max concurrent active spot lots across pairs
  maxLotsPerSymbol: number; // Max DCA / grid lots per coin
  dcaMinStepDropPct: number; // Minimum % drop below lowest open lot before adding DCA entry
  maxAllocationPerCoinPct: number; // Max % of total equity allowed in any single coin
  maxSpreadPct: number; // Maximum live bid-ask spread % allowed to enter
  maxDailyTrades: number; // Max automated spot orders per 24h window
  rsiOversoldThreshold: number; // Trigger buy-low when RSI <= threshold (e.g. 42)
  dipBelowEmaPct: number; // Trigger buy-low when price dips % below EMA21
  takeProfitPct: number; // Target % above entry to sell at high
  trailingHighPct: number; // Trailing pull-off from peak once target reached
  feeBufferPct: number; // Exchange spot fee buffer (e.g. 0.10% per side -> 0.20% round trip)
  minTimeBetweenOrdersSec: number; // Per-symbol cooldown for rapid trend scalping
  maxPortfolioExposurePct: number; // Max % of total equity deployed in crypto vs USDT reserve
  autoExecuteIntervalSec: number; // Autonomous scan cadence
}

export interface SpotLot {
  id: string;
  symbol: string;
  baseAsset: string;
  quantity: number;
  entryPrice: number;
  costUsd: number;
  minProfitExitPrice: number; // Floor enforced by "Don't sell at low"
  targetSellPrice: number; // High target price
  stopLossPrice: number; // Hard stop-loss trigger price
  trailingStopPrice: number | null; // Profit-lock trailing stop once lot gains >= breakevenArmPct
  highestSeenPrice: number; // Used for trailing take-profit & trailing stop at highs
  openedAt: number;
  entryReason: string;
  rsiAtEntry: number;
  volume24hAtEntry: number;
}

export interface SpotOrderRecord {
  id: string;
  symbol: string;
  baseAsset: string;
  side: 'BUY' | 'SELL';
  orderType:
    | 'SPOT_LIMIT_LOW'
    | 'SPOT_MARKET_DIP'
    | 'SPOT_TAKE_PROFIT_HIGH'
    | 'SPOT_TRAILING_HIGH'
    | 'SPOT_TRAILING_STOP_PROFIT'
    | 'SPOT_UPTREND_REVERSAL'
    | 'SPOT_STOP_LOSS'
    | 'MANUAL_SPOT';
  price: number;
  quantity: number;
  totalUsd: number;
  feeUsd: number;
  realizedPnlUsd?: number;
  realizedPnlPct?: number;
  timestamp: number;
  reason: string;
  automated: boolean;
}

export interface BlockedDecisionLog {
  id: string;
  symbol: string;
  actionAttempted: 'BUY' | 'SELL';
  ruleTriggered:
    | 'VOLUME_TOO_LOW'
    | 'OUTSIDE_TOP_10_VOLUME'
    | 'DOWNTREND_HOLD_BUYING'
    | 'HOLDING_INCREASING_UPTREND'
    | 'DONT_SELL_AT_LOW'
    | 'STOP_LOSS_BLOCKED_DIP_SHIELD'
    | 'PORTFOLIO_DRAWDOWN_LIMIT'
    | 'COIN_ALLOCATION_CAP'
    | 'SPREAD_TOO_WIDE'
    | 'DAILY_TRADE_CAP'
    | 'MAX_EXPOSURE'
    | 'MAX_LOTS_REACHED'
    | 'COOLDOWN_ACTIVE';
  detail: string;
  priceAtCheck: number;
  timestamp: number;
}

export interface OrderBookLevel {
  price: number;
  qty: number;
  totalUsd: number;
}

export interface OrderBookDepth {
  symbol: string;
  source: string;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  spreadPct: number;
  updatedAt: number;
}

export interface ExchangeStatus {
  connected: boolean;
  provider: string;
  testnet: boolean;
  spotOnly: true;
  keyHint: string | null;
}

export interface ExchangeBalance {
  asset: string;
  free: number;
  locked: number;
}

export interface GeminiChartAnalysis {
  symbol: string;
  interval: Timeframe;
  analyzedAt: number;
  marketRegime: string;
  trendBias: 'Bullish' | 'Neutral' | 'Bearish';
  confidence: number;
  actionRecommendation: 'BUY_LOW' | 'HOLD_ABOVE_FLOOR' | 'TAKE_PROFIT_HIGH' | 'WAIT_FOR_DIP';
  suggestedBuyZoneLow: number;
  suggestedBuyZoneHigh: number;
  suggestedSellTarget: number;
  keyPattern: string;
  summary: string;
  riskAssessment: string;
}

export interface BacktestSummary {
  tradesExecuted: number;
  closedTrades: number;
  winRatePct: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  heldDipCount: number;
}
