import type {
  BacktestSummary,
  BlockedDecisionLog,
  Candle,
  RiskConfig,
  SpotLot,
  SpotOrderRecord,
  SpotTicker,
  TechnicalIndicators,
} from '../types/trading.ts';
import { computeTechnicalIndicators } from './indicators.ts';

export const DEFAULT_INITIAL_USDT = 25000;

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  spotOnlyLocked: true,
  strategyMode: 'ADAPTIVE_HYBRID', // Best hybrid strategy: Uptrend Pullback + Step-DCA + Trailing Profit-Lock
  holdBuyingInDowntrend: true, // Analyze chart & hold buying when trend goes down until uptrend
  rideUptrendUntilDowntrend: true, // Hold winning coins while uptrend keeps increasing; sell on initial downtrend above entry rate
  neverSellAtLow: true, // Prevent selling at a loss during market dips
  stopLossEnabled: true, // Automatic stop-loss triggers active
  stopLossPct: 3.5, // Hard stop-loss threshold (-3.5%)
  breakevenArmPct: 0.25, // Arms Profit-Lock Trailing Stop once +0.25% above profit floor
  hardStopOverrideBelowCost: false, // By default, Dip Shield prevents selling at a loss
  maxPortfolioDrawdownPct: 5.0, // Halts new buys if portfolio drops 5% from equity peak
  topVolumeRankLimit: 10, // Pick trades strictly from the first 10 highest-volume cryptos
  min24hVolumeUsd: 150_000_000, // $150M 24h spot volume floor
  orderSizeUsd: 1000,
  maxOpenOrdersTotal: 15,
  maxLotsPerSymbol: 4,
  dcaMinStepDropPct: 0.75, // Require 0.75% deeper dip before stacking another DCA lot
  maxAllocationPerCoinPct: 25, // Max 25% of portfolio equity in any single coin
  maxSpreadPct: 0.15, // Block entry if live bid-ask spread exceeds 0.15%
  maxDailyTrades: 60, // Rate limit automated spot executions per 24h
  rsiOversoldThreshold: 45,
  dipBelowEmaPct: 0.12,
  takeProfitPct: 0.55,
  trailingHighPct: 0.15,
  feeBufferPct: 0.1,
  minTimeBetweenOrdersSec: 12,
  maxPortfolioExposurePct: 80,
  autoExecuteIntervalSec: 4,
};

export interface BotPortfolioState {
  usdtBalance: number;
  initialCapitalUsd: number;
  peakEquityUsd: number;
  drawdownHaltActive: boolean;
  lots: SpotLot[];
  orders: SpotOrderRecord[];
  blockedLogs: BlockedDecisionLog[];
  lastOrderTimestampBySymbol: Record<string, number>;
  lastGuardrailLogByKey: Record<string, number>;
}

export function createInitialPortfolioState(): BotPortfolioState {
  return {
    usdtBalance: DEFAULT_INITIAL_USDT,
    initialCapitalUsd: DEFAULT_INITIAL_USDT,
    peakEquityUsd: DEFAULT_INITIAL_USDT,
    drawdownHaltActive: false,
    lots: [],
    orders: [],
    blockedLogs: [],
    lastOrderTimestampBySymbol: {},
    lastGuardrailLogByKey: {},
  };
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function computePortfolioSummary(
  state: BotPortfolioState,
  tickersBySymbol: Record<string, SpotTicker>,
  maxDrawdownLimitPct = DEFAULT_RISK_CONFIG.maxPortfolioDrawdownPct
) {
  let holdingsMarketValue = 0;
  let holdingsCostBasis = 0;
  let realizedPnlUsd = 0;
  let totalFeesUsd = 0;
  let winningSells = 0;
  let totalSells = 0;

  for (const lot of state.lots) {
    const livePrice = tickersBySymbol[lot.symbol]?.price ?? lot.entryPrice;
    holdingsMarketValue += lot.quantity * livePrice;
    holdingsCostBasis += lot.costUsd;
  }

  for (const order of state.orders) {
    totalFeesUsd += order.feeUsd;
    if (order.side === 'SELL') {
      totalSells += 1;
      if (typeof order.realizedPnlUsd === 'number') {
        realizedPnlUsd += order.realizedPnlUsd;
        if (order.realizedPnlUsd > 0) winningSells += 1;
      }
    }
  }

  const totalEquityUsd = state.usdtBalance + holdingsMarketValue;
  const peakEquityUsd = Math.max(
    state.peakEquityUsd || state.initialCapitalUsd,
    totalEquityUsd
  );
  const currentDrawdownPct =
    peakEquityUsd > 0 ? Math.max(0, ((peakEquityUsd - totalEquityUsd) / peakEquityUsd) * 100) : 0;
  const drawdownBreached =
    state.drawdownHaltActive || currentDrawdownPct >= maxDrawdownLimitPct;

  const unrealizedPnlUsd = holdingsMarketValue - holdingsCostBasis;
  const netReturnPct =
    state.initialCapitalUsd > 0
      ? ((totalEquityUsd - state.initialCapitalUsd) / state.initialCapitalUsd) * 100
      : 0;
  const exposurePct = totalEquityUsd > 0 ? (holdingsMarketValue / totalEquityUsd) * 100 : 0;
  const winRatePct = totalSells > 0 ? (winningSells / totalSells) * 100 : 0;

  return {
    totalEquityUsd,
    peakEquityUsd,
    currentDrawdownPct,
    drawdownBreached,
    usdtBalance: state.usdtBalance,
    holdingsMarketValue,
    holdingsCostBasis,
    unrealizedPnlUsd,
    realizedPnlUsd,
    totalFeesUsd,
    netReturnPct,
    exposurePct,
    winRatePct,
    totalSells,
    totalOrders: state.orders.length,
  };
}

export interface RankedTopVolumeMover {
  ticker: SpotTicker;
  volumeRank: number; // 1..10
  indicators: TechnicalIndicators;
  upwardCompositeScore: number; // 0-100 combining upward price movement, EMA alignment, and buy-low entry quality
}

export function rankTop10HighVolumeMovers(
  tickers: SpotTicker[],
  indicatorsBySymbol: Record<string, TechnicalIndicators>,
  risk: RiskConfig
): RankedTopVolumeMover[] {
  const sortedByVol = [...tickers].sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);
  const topN = sortedByVol.slice(0, Math.max(1, risk.topVolumeRankLimit));

  const ranked: RankedTopVolumeMover[] = [];
  topN.forEach((ticker, idx) => {
    const ind = indicatorsBySymbol[ticker.symbol];
    if (!ind) return;
    if (ticker.quoteVolume24h < risk.min24hVolumeUsd) return;

    // Score 24h upward movement (0-100): positive 24h % change earns high weight, negative is penalized
    const change24hScore = Math.max(
      0,
      Math.min(100, 45 + ticker.priceChangePct24h * 8)
    );

    const upwardCompositeScore = Math.round(
      ind.upwardMomentumScore * 0.48 +
        change24hScore * 0.32 +
        ind.buyLowScore * 0.2
    );

    ranked.push({
      ticker,
      volumeRank: idx + 1,
      indicators: ind,
      upwardCompositeScore: Math.max(0, Math.min(100, upwardCompositeScore)),
    });
  });

  return ranked.sort((a, b) => b.upwardCompositeScore - a.upwardCompositeScore);
}

export function executeSpotBuyLot(
  state: BotPortfolioState,
  ticker: SpotTicker,
  risk: RiskConfig,
  reason: string,
  rsiAtEntry: number,
  automated: boolean,
  tickersBySymbol: Record<string, SpotTicker> = {}
): { nextState: BotPortfolioState; order?: SpotOrderRecord; error?: string } {
  const now = Date.now();
  const summary = computePortfolioSummary(state, tickersBySymbol, risk.maxPortfolioDrawdownPct);

  if (summary.drawdownBreached && automated) {
    return {
      nextState: state,
      error: `Portfolio drawdown limit (${risk.maxPortfolioDrawdownPct.toFixed(1)}%) active. Automated buys paused.`,
    };
  }

  const feeRate = risk.feeBufferPct / 100;
  const orderUsd = Math.min(risk.orderSizeUsd, state.usdtBalance / (1 + feeRate));

  if (orderUsd < 10) {
    return { nextState: state, error: 'Insufficient USDT spot balance for minimum $10 lot.' };
  }

  if (ticker.quoteVolume24h < risk.min24hVolumeUsd) {
    return {
      nextState: state,
      error: `${ticker.symbol} blocked: 24h spot volume ($${Math.round(ticker.quoteVolume24h / 1e6)}M) is below $${Math.round(risk.min24hVolumeUsd / 1e6)}M minimum.`,
    };
  }

  const feeUsd = orderUsd * feeRate;
  const totalDebit = orderUsd + feeUsd;
  const quantity = orderUsd / ticker.price;

  // Strict floor for "Don't sell at low": must cover round-trip fees + 0.08% net profit minimum
  const minProfitBuffer = (risk.feeBufferPct * 2 + 0.08) / 100;
  const minProfitExitPrice = ticker.price * (1 + minProfitBuffer);
  const targetSellPrice =
    ticker.price * (1 + Math.max(risk.takeProfitPct / 100, minProfitBuffer + 0.001));
  const stopLossPrice = ticker.price * (1 - Math.max(0.25, risk.stopLossPct) / 100);

  const newLot: SpotLot = {
    id: makeId('lot'),
    symbol: ticker.symbol,
    baseAsset: ticker.baseAsset,
    quantity,
    entryPrice: ticker.price,
    costUsd: totalDebit,
    minProfitExitPrice,
    targetSellPrice,
    stopLossPrice,
    trailingStopPrice: null,
    highestSeenPrice: ticker.price,
    openedAt: now,
    entryReason: reason,
    rsiAtEntry,
    volume24hAtEntry: ticker.quoteVolume24h,
  };

  const newOrder: SpotOrderRecord = {
    id: makeId('ord'),
    symbol: ticker.symbol,
    baseAsset: ticker.baseAsset,
    side: 'BUY',
    orderType: automated ? 'SPOT_LIMIT_LOW' : 'MANUAL_SPOT',
    price: ticker.price,
    quantity,
    totalUsd: orderUsd,
    feeUsd,
    timestamp: now,
    reason,
    automated,
  };

  return {
    nextState: {
      ...state,
      peakEquityUsd: summary.peakEquityUsd,
      usdtBalance: state.usdtBalance - totalDebit,
      lots: [newLot, ...state.lots],
      orders: [newOrder, ...state.orders].slice(0, 250),
      lastOrderTimestampBySymbol: {
        ...state.lastOrderTimestampBySymbol,
        [ticker.symbol]: now,
      },
    },
    order: newOrder,
  };
}

export function executeSpotSellLot(
  state: BotPortfolioState,
  lotId: string,
  currentPrice: number,
  risk: RiskConfig,
  reason: string,
  orderType: SpotOrderRecord['orderType'],
  automated: boolean,
  bypassDipFloor = false
): { nextState: BotPortfolioState; order?: SpotOrderRecord; blocked?: BlockedDecisionLog } {
  const lot = state.lots.find((l) => l.id === lotId);
  const now = Date.now();
  if (!lot) {
    return { nextState: state };
  }

  // Enforce "Don't sell at low" unless explicitly overridden by catastrophic hard-stop setting
  if (!bypassDipFloor && risk.neverSellAtLow && currentPrice < lot.minProfitExitPrice) {
    const blocked: BlockedDecisionLog = {
      id: makeId('blk'),
      symbol: lot.symbol,
      actionAttempted: 'SELL',
      ruleTriggered: 'DONT_SELL_AT_LOW',
      detail: `Sell blocked at $${currentPrice.toFixed(4)} — below cost-basis profit floor $${lot.minProfitExitPrice.toFixed(4)}. Holding spot asset through dip.`,
      priceAtCheck: currentPrice,
      timestamp: now,
    };
    return {
      nextState: {
        ...state,
        blockedLogs: [blocked, ...state.blockedLogs].slice(0, 80),
      },
      blocked,
    };
  }

  const grossProceeds = lot.quantity * currentPrice;
  const feeUsd = grossProceeds * (risk.feeBufferPct / 100);
  const netProceeds = grossProceeds - feeUsd;
  const realizedPnlUsd = netProceeds - lot.costUsd;
  const realizedPnlPct = lot.costUsd > 0 ? (realizedPnlUsd / lot.costUsd) * 100 : 0;

  const sellOrder: SpotOrderRecord = {
    id: makeId('ord'),
    symbol: lot.symbol,
    baseAsset: lot.baseAsset,
    side: 'SELL',
    orderType,
    price: currentPrice,
    quantity: lot.quantity,
    totalUsd: grossProceeds,
    feeUsd,
    realizedPnlUsd,
    realizedPnlPct,
    timestamp: now,
    reason,
    automated,
  };

  return {
    nextState: {
      ...state,
      usdtBalance: state.usdtBalance + netProceeds,
      lots: state.lots.filter((l) => l.id !== lotId),
      orders: [sellOrder, ...state.orders].slice(0, 250),
    },
    order: sellOrder,
  };
}

export function evaluateSpotBotTick(
  state: BotPortfolioState,
  tickers: SpotTicker[],
  indicatorsBySymbol: Record<string, TechnicalIndicators>,
  risk: RiskConfig,
  liveSpreadBySymbol: Record<string, number> = {}
): { nextState: BotPortfolioState; executedOrders: SpotOrderRecord[]; newBlocks: BlockedDecisionLog[] } {
  const now = Date.now();
  let workingState: BotPortfolioState = {
    ...state,
    peakEquityUsd: state.peakEquityUsd || state.initialCapitalUsd,
    drawdownHaltActive: Boolean(state.drawdownHaltActive),
    lots: state.lots.map((l) => ({ ...l })),
    orders: [...state.orders],
    blockedLogs: [...state.blockedLogs],
    lastOrderTimestampBySymbol: { ...state.lastOrderTimestampBySymbol },
    lastGuardrailLogByKey: { ...state.lastGuardrailLogByKey },
  };

  const tickersBySymbol: Record<string, SpotTicker> = {};
  for (const t of tickers) tickersBySymbol[t.symbol] = t;

  const executedOrders: SpotOrderRecord[] = [];
  const newBlocks: BlockedDecisionLog[] = [];

  const appendGuardrail = (
    symbol: string,
    actionAttempted: 'BUY' | 'SELL',
    ruleTriggered: BlockedDecisionLog['ruleTriggered'],
    detail: string,
    priceAtCheck: number
  ) => {
    const dedupeKey = `${symbol}_${ruleTriggered}`;
    const lastLogged = workingState.lastGuardrailLogByKey[dedupeKey] ?? 0;
    if (now - lastLogged < 45_000) return;
    const entry: BlockedDecisionLog = {
      id: makeId('blk'),
      symbol,
      actionAttempted,
      ruleTriggered,
      detail,
      priceAtCheck,
      timestamp: now,
    };
    workingState.blockedLogs = [entry, ...workingState.blockedLogs].slice(0, 80);
    workingState.lastGuardrailLogByKey[dedupeKey] = now;
    newBlocks.push(entry);
  };

  // 0. Update Portfolio Equity Peak & Evaluate Drawdown Circuit Breaker
  const preTickSummary = computePortfolioSummary(
    workingState,
    tickersBySymbol,
    risk.maxPortfolioDrawdownPct
  );
  workingState.peakEquityUsd = preTickSummary.peakEquityUsd;

  if (preTickSummary.currentDrawdownPct >= risk.maxPortfolioDrawdownPct) {
    if (!workingState.drawdownHaltActive) {
      workingState.drawdownHaltActive = true;
      appendGuardrail(
        'PORTFOLIO',
        'BUY',
        'PORTFOLIO_DRAWDOWN_LIMIT',
        `Portfolio drawdown reached ${preTickSummary.currentDrawdownPct.toFixed(2)}% (limit ${risk.maxPortfolioDrawdownPct.toFixed(1)}%). Halting new spot buys until recovery.`,
        preTickSummary.totalEquityUsd
      );
    }
  } else if (
    workingState.drawdownHaltActive &&
    preTickSummary.currentDrawdownPct <= risk.maxPortfolioDrawdownPct * 0.65
  ) {
    // Auto-resume once drawdown recovers meaningfully below threshold
    workingState.drawdownHaltActive = false;
  }

  // 1. Evaluate all open spot lots for Stop-Loss Triggers, Dip Shield Protection, & Sell-High Exits
  const lotsToCheck = [...workingState.lots];
  for (const lot of lotsToCheck) {
    const ticker = tickersBySymbol[lot.symbol];
    if (!ticker) continue;
    const ind = indicatorsBySymbol[lot.symbol];
    const price = ticker.price;

    // Normalize legacy lots stored before stopLossPrice/trailingStopPrice existed
    const lotStopLossPrice =
      lot.stopLossPrice ?? lot.entryPrice * (1 - Math.max(0.25, risk.stopLossPct) / 100);
    const updatedHighest = Math.max(lot.highestSeenPrice, price);

    // Arm Profit-Lock Trailing Stop once price climbs >= breakevenArmPct above profit floor
    const armThreshold = lot.minProfitExitPrice * (1 + risk.breakevenArmPct / 100);
    let updatedTrailingStop = lot.trailingStopPrice ?? null;
    if (risk.stopLossEnabled && updatedHighest >= armThreshold) {
      const candidateTrail = updatedHighest * (1 - risk.trailingHighPct / 100);
      const flooredTrail = Math.max(lot.minProfitExitPrice, candidateTrail);
      updatedTrailingStop =
        updatedTrailingStop !== null ? Math.max(updatedTrailingStop, flooredTrail) : flooredTrail;
    }

    workingState.lots = workingState.lots.map((l) =>
      l.id === lot.id
        ? {
            ...l,
            stopLossPrice: lotStopLossPrice,
            highestSeenPrice: updatedHighest,
            trailingStopPrice: updatedTrailingStop,
          }
        : l
    );

    // A. Check Profit-Lock Trailing Stop-Loss (triggers strictly above purchased floor on pullback from peak)
    if (
      risk.stopLossEnabled &&
      updatedTrailingStop !== null &&
      price <= updatedTrailingStop &&
      price >= lot.minProfitExitPrice
    ) {
      const res = executeSpotSellLot(
        workingState,
        lot.id,
        price,
        risk,
        `Profit-lock trailing stop triggered on reversal at $${price.toFixed(4)} (peak $${updatedHighest.toFixed(4)}, above purchased floor $${lot.minProfitExitPrice.toFixed(4)})`,
        'SPOT_TRAILING_STOP_PROFIT',
        true
      );
      workingState = res.nextState;
      if (res.order) executedOrders.push(res.order);
      continue;
    }

    // B. Check Hard Stop-Loss Trigger during Market Dips
    if (risk.stopLossEnabled && price <= lotStopLossPrice) {
      if (risk.neverSellAtLow && !risk.hardStopOverrideBelowCost) {
        // Dip-Loss Prevention overrides below-cost stop-loss!
        appendGuardrail(
          lot.symbol,
          'SELL',
          'STOP_LOSS_BLOCKED_DIP_SHIELD',
          `Market dip hit -${risk.stopLossPct.toFixed(1)}% stop level ($${lotStopLossPrice.toFixed(4)}), but Dip Shield blocked selling at a loss. Holding spot ${lot.baseAsset} for recovery.`,
          price
        );
        continue;
      }

      // Hard Stop-Loss allowed (either Dip Shield disabled or Emergency Hard Stop override ON)
      const res = executeSpotSellLot(
        workingState,
        lot.id,
        price,
        risk,
        `Automatic hard stop-loss triggered at -$${Math.abs((price / lot.entryPrice - 1) * 100).toFixed(2)}% ($${price.toFixed(4)})`,
        'SPOT_STOP_LOSS',
        true,
        true
      );
      workingState = res.nextState;
      if (res.order) executedOrders.push(res.order);
      continue;
    }

    // C. Enforce "Don't sell at low" if below purchased rate + fee profit floor
    if (price < lot.minProfitExitPrice) {
      if (ind && (ind.latestRsi >= 62 || ind.chartTrendStatus === 'DOWNTREND_HOLD')) {
        appendGuardrail(
          lot.symbol,
          'SELL',
          'DONT_SELL_AT_LOW',
          `Held ${lot.baseAsset}: current rate $${price.toFixed(4)} is not above purchased floor $${lot.minProfitExitPrice.toFixed(4)}. Waiting for profitable recovery.`,
          price
        );
      }
      continue;
    }

    // D. Price is strictly above purchased rate + fee floor -> Ride increasing uptrend & sell when downtrend shows!
    const gainPct = ((price - lot.entryPrice) / lot.entryPrice) * 100;
    const hitTarget = price >= lot.targetSellPrice;
    const hitUpperBand = ind
      ? price >= ind.latestBbUpper * 0.998 && price >= lot.minProfitExitPrice
      : false;
    const trailingDrawdownPct =
      updatedHighest > 0 ? ((updatedHighest - price) / updatedHighest) * 100 : 0;
    const triggeredTrailingExit =
      updatedHighest >= lot.targetSellPrice && trailingDrawdownPct >= risk.trailingHighPct;

    const isIncreasingUptrend = Boolean(
      ind &&
        (ind.chartTrendStatus === 'UPTREND_CONFIRMED' ||
          (ind.emaTrendAligned && ind.macdHistogram > 0 && ind.recentSlopePct > 0.04))
    );
    const showsDowntrendSignal = Boolean(
      triggeredTrailingExit ||
        (ind &&
          (ind.chartTrendStatus === 'DOWNTREND_HOLD' ||
            (ind.recentSlopePct < -0.05 &&
              (ind.macdHistogram < 0 || price < ind.latestEma9))))
    );

    if (risk.rideUptrendUntilDowntrend) {
      if (showsDowntrendSignal && price >= lot.minProfitExitPrice) {
        const sellReason = triggeredTrailingExit
          ? `Downtrend pullback (-${trailingDrawdownPct.toFixed(2)}% off $${updatedHighest.toFixed(4)} peak) above purchased rate (+${gainPct.toFixed(2)}%) — selling for profit`
          : `Chart downtrend started while +${gainPct.toFixed(2)}% above purchased rate ($${lot.entryPrice.toFixed(4)}) — locking in spot profit`;

        const res = executeSpotSellLot(
          workingState,
          lot.id,
          price,
          risk,
          sellReason,
          triggeredTrailingExit ? 'SPOT_TRAILING_HIGH' : 'SPOT_UPTREND_REVERSAL',
          true
        );
        workingState = res.nextState;
        if (res.order) executedOrders.push(res.order);
      } else if (isIncreasingUptrend && (hitTarget || hitUpperBand)) {
        appendGuardrail(
          lot.symbol,
          'SELL',
          'HOLDING_INCREASING_UPTREND',
          `Holding ${lot.baseAsset} at +${gainPct.toFixed(2)}% above entry: trend still increasing (${ind?.trendHoldReason ?? 'uptrend active'}). Waiting for downtrend sign to sell.`,
          price
        );
      }
    } else if (hitTarget || triggeredTrailingExit || (hitUpperBand && price >= lot.entryPrice * 1.003)) {
      const sellReason = triggeredTrailingExit
        ? `Trailing high exit (-${trailingDrawdownPct.toFixed(2)}% off $${updatedHighest.toFixed(4)} peak)`
        : hitUpperBand
          ? `Upper Bollinger resistance target reached (+${gainPct.toFixed(2)}%)`
          : `Take-profit high target hit (+${gainPct.toFixed(2)}%)`;

      const res = executeSpotSellLot(
        workingState,
        lot.id,
        price,
        risk,
        sellReason,
        triggeredTrailingExit ? 'SPOT_TRAILING_HIGH' : 'SPOT_TAKE_PROFIT_HIGH',
        true
      );
      workingState = res.nextState;
      if (res.order) executedOrders.push(res.order);
    }
  }

  // 2. If Portfolio Drawdown Circuit Breaker is active, block all new automated BUY orders
  if (workingState.drawdownHaltActive) {
    return { nextState: workingState, executedOrders, newBlocks };
  }

  // 3. Scan strictly the first 10 highest-volume cryptos and pick the best high-up-movement candidates
  const sortedByVolume = [...tickers].sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);
  const top10Set = new Set(
    sortedByVolume.slice(0, Math.max(1, risk.topVolumeRankLimit)).map((t) => t.symbol)
  );

  const rankedTop10 = rankTop10HighVolumeMovers(sortedByVolume, indicatorsBySymbol, risk);

  // Log if a pair outside Top 10 has strong movement so user sees Top-10 enforcement working
  for (const t of sortedByVolume.slice(risk.topVolumeRankLimit)) {
    const ind = indicatorsBySymbol[t.symbol];
    if (ind && ind.buyLowScore >= 70 && t.quoteVolume24h >= risk.min24hVolumeUsd) {
      appendGuardrail(
        t.symbol,
        'BUY',
        'OUTSIDE_TOP_10_VOLUME',
        `${t.baseAsset} excluded: ranked outside Top ${risk.topVolumeRankLimit} highest-volume spot cryptos.`,
        t.price
      );
      break;
    }
  }

  const tradesLast24h = workingState.orders.filter(
    (o) => o.automated && now - o.timestamp < 86_400_000
  ).length;
  if (tradesLast24h >= risk.maxDailyTrades) {
    appendGuardrail(
      'PORTFOLIO',
      'BUY',
      'DAILY_TRADE_CAP',
      `Daily automated trade cap (${risk.maxDailyTrades}) reached. Pausing new entries.`,
      preTickSummary.totalEquityUsd
    );
    return { nextState: workingState, executedOrders, newBlocks };
  }

  for (const { ticker, volumeRank, indicators: ind, upwardCompositeScore } of rankedTop10) {
    if (workingState.lots.length >= risk.maxOpenOrdersTotal) {
      break;
    }
    if (!top10Set.has(ticker.symbol)) {
      continue;
    }

    // Rule: Spread & Slippage Guard (when live order book spread is known for this pair)
    const spreadPct = liveSpreadBySymbol[ticker.symbol];
    if (typeof spreadPct === 'number' && spreadPct > risk.maxSpreadPct) {
      appendGuardrail(
        ticker.symbol,
        'BUY',
        'SPREAD_TOO_WIDE',
        `Spread ${spreadPct.toFixed(3)}% exceeds ${risk.maxSpreadPct.toFixed(2)}% max slippage limit.`,
        ticker.price
      );
      continue;
    }

    // Rule: Analyze chart and if the crypto trend goes down, hold buying until it shows uptrend
    if (risk.holdBuyingInDowntrend && ind.chartTrendStatus !== 'UPTREND_CONFIRMED') {
      if (ind.chartTrendStatus === 'DOWNTREND_HOLD') {
        appendGuardrail(
          ticker.symbol,
          'BUY',
          'DOWNTREND_HOLD_BUYING',
          `Held buying ${ticker.baseAsset}: ${ind.trendHoldReason}`,
          ticker.price
        );
      }
      continue;
    }

    const ema21DipPct =
      ind.latestEma21 > 0 ? ((ind.latestEma21 - ticker.price) / ind.latestEma21) * 100 : 0;
    const nearLowerBb = ticker.price <= ind.latestBbLower * 1.0035;
    const lowRsi = ind.latestRsi <= risk.rsiOversoldThreshold;
    const dippedBelowEma = ema21DipPct >= risk.dipBelowEmaPct;
    const avoidChasingBlowoff = ind.latestRsi < 65 && ticker.price < ind.latestBbUpper * 0.997;

    // Strategy-specific entry evaluation
    let isEligibleEntry = false;
    let strategyLabel = 'Hybrid';

    if (risk.strategyMode === 'SPOT_GRID') {
      strategyLabel = 'Spot Grid';
      const gridMid = (ind.supportLevel + ind.resistanceLevel) / 2;
      isEligibleEntry =
        avoidChasingBlowoff &&
        (ticker.price <= gridMid * 1.002 || nearLowerBb || dippedBelowEma);
    } else if (risk.strategyMode === 'MOMENTUM_BREAKOUT') {
      strategyLabel = 'Momentum';
      isEligibleEntry =
        avoidChasingBlowoff &&
        ind.emaTrendAligned &&
        ind.macdHistogram > 0 &&
        ind.adx14 >= 18 &&
        ticker.price >= ind.vwap * 0.998 &&
        upwardCompositeScore >= 55;
    } else if (risk.strategyMode === 'RSI_MEAN_REVERSION') {
      strategyLabel = 'Mean Rev';
      isEligibleEntry = avoidChasingBlowoff && (lowRsi || nearLowerBb);
    } else {
      // ADAPTIVE_HYBRID (Best Recommended): combines Uptrend Pullbacks, MACD/ADX momentum, and Bollinger support
      strategyLabel = 'Adaptive Hybrid';
      const strongUpwardMoverSetup =
        upwardCompositeScore >= 54 &&
        (ind.emaTrendAligned || ind.macdHistogram > 0 || ticker.priceChangePct24h > 0) &&
        ind.latestRsi <= 62;
      isEligibleEntry =
        avoidChasingBlowoff &&
        (strongUpwardMoverSetup || lowRsi || nearLowerBb || dippedBelowEma);
    }

    if (!isEligibleEntry) {
      continue;
    }

    // Rule: Cooldown per symbol
    const lastBuyTs = workingState.lastOrderTimestampBySymbol[ticker.symbol] ?? 0;
    if (now - lastBuyTs < risk.minTimeBetweenOrdersSec * 1000) {
      continue;
    }

    // Rule: Max lots per symbol, per-coin allocation cap & DCA step spacing
    const existingLotsForSymbol = workingState.lots.filter((l) => l.symbol === ticker.symbol);
    if (existingLotsForSymbol.length >= risk.maxLotsPerSymbol) {
      continue;
    }

    const summary = computePortfolioSummary(
      workingState,
      tickersBySymbol,
      risk.maxPortfolioDrawdownPct
    );

    const existingCoinValue = existingLotsForSymbol.reduce(
      (sum, l) => sum + l.quantity * ticker.price,
      0
    );
    const projectedCoinPct =
      summary.totalEquityUsd > 0
        ? ((existingCoinValue + risk.orderSizeUsd) / summary.totalEquityUsd) * 100
        : 0;
    if (projectedCoinPct > risk.maxAllocationPerCoinPct) {
      appendGuardrail(
        ticker.symbol,
        'BUY',
        'COIN_ALLOCATION_CAP',
        `${ticker.baseAsset} exposure (${projectedCoinPct.toFixed(1)}%) would exceed ${risk.maxAllocationPerCoinPct}% single-coin cap.`,
        ticker.price
      );
      continue;
    }

    if (existingLotsForSymbol.length > 0) {
      const lowestExistingEntry = Math.min(...existingLotsForSymbol.map((l) => l.entryPrice));
      const dcaTriggerCeiling = lowestExistingEntry * (1 - risk.dcaMinStepDropPct / 100);
      if (ticker.price > dcaTriggerCeiling) {
        continue;
      }
    }

    // Rule: Total Exposure cap & available USDT
    if (summary.exposurePct >= risk.maxPortfolioExposurePct) {
      appendGuardrail(
        ticker.symbol,
        'BUY',
        'MAX_EXPOSURE',
        `Portfolio spot exposure at ${summary.exposurePct.toFixed(1)}% (limit ${risk.maxPortfolioExposurePct}%). Holding USDT reserve.`,
        ticker.price
      );
      continue;
    }

    const minNeededUsd = risk.orderSizeUsd * (1 + risk.feeBufferPct / 100);
    if (workingState.usdtBalance < minNeededUsd) {
      continue;
    }

    const reasonParts: string[] = [strategyLabel, `Top-${risk.topVolumeRankLimit} #${volumeRank}`];
    if (upwardCompositeScore >= 54) {
      reasonParts.push(`Up ${upwardCompositeScore}/100`);
    }
    if (lowRsi) reasonParts.push(`RSI ${ind.latestRsi.toFixed(1)}`);
    if (nearLowerBb) reasonParts.push('Lower BB');
    if (dippedBelowEma) reasonParts.push(`-${ema21DipPct.toFixed(2)}% EMA21`);

    const buyRes = executeSpotBuyLot(
      workingState,
      ticker,
      risk,
      reasonParts.join(' · '),
      ind.latestRsi,
      true,
      tickersBySymbol
    );
    workingState = buyRes.nextState;
    if (buyRes.order) {
      executedOrders.push(buyRes.order);
    }
  }

  return { nextState: workingState, executedOrders, newBlocks };
}

export function runSpotStrategyBacktest(
  candles: Candle[],
  risk: RiskConfig
): BacktestSummary {
  if (candles.length < 35) {
    return {
      tradesExecuted: 0,
      closedTrades: 0,
      winRatePct: 0,
      netReturnPct: 0,
      maxDrawdownPct: 0,
      heldDipCount: 0,
    };
  }

  let cash = 10_000;
  let peakEquity = cash;
  let maxDrawdownPct = 0;
  let closedTrades = 0;
  let wins = 0;
  let tradesExecuted = 0;
  let heldDipCount = 0;
  const openLots: Array<{
    qty: number;
    entry: number;
    cost: number;
    floor: number;
    target: number;
    highest: number;
    trail: number | null;
    sl: number;
  }> = [];

  const feeRate = risk.feeBufferPct / 100;
  const minFloorMult = 1 + (risk.feeBufferPct * 2 + 0.08) / 100;

  for (let i = 28; i < candles.length; i++) {
    const windowCandles = candles.slice(0, i + 1);
    const ind = computeTechnicalIndicators(windowCandles);
    const price = candles[i].close;

    // Evaluate exits
    for (let j = openLots.length - 1; j >= 0; j--) {
      const lot = openLots[j];
      lot.highest = Math.max(lot.highest, price);

      const armPrice = lot.floor * (1 + risk.breakevenArmPct / 100);
      if (risk.stopLossEnabled && lot.highest >= armPrice) {
        const candidateTrail = Math.max(lot.floor, lot.highest * (1 - risk.trailingHighPct / 100));
        lot.trail = lot.trail !== null ? Math.max(lot.trail, candidateTrail) : candidateTrail;
      }

      const trailPullPct = lot.highest > 0 ? ((lot.highest - price) / lot.highest) * 100 : 0;
      const showsDown =
        (lot.highest >= lot.target && trailPullPct >= risk.trailingHighPct) ||
        ind.chartTrendStatus === 'DOWNTREND_HOLD' ||
        (ind.recentSlopePct < -0.05 && (ind.macdHistogram < 0 || price < ind.latestEma9));

      let shouldSell = false;
      if (lot.trail !== null && price <= lot.trail && price >= lot.floor) {
        shouldSell = true;
      } else if (risk.stopLossEnabled && price <= lot.sl) {
        if (risk.neverSellAtLow && !risk.hardStopOverrideBelowCost) {
          heldDipCount += 1;
        } else {
          shouldSell = true;
        }
      } else if (price < lot.floor) {
        heldDipCount += 1;
      } else if (risk.rideUptrendUntilDowntrend) {
        // Above purchased floor: hold during increasing uptrend, sell once downtrend begins
        if (showsDown && price >= lot.floor) {
          shouldSell = true;
        }
      } else if (price >= lot.target) {
        shouldSell = true;
      }

      if (shouldSell) {
        const proceeds = lot.qty * price * (1 - feeRate);
        const pnl = proceeds - lot.cost;
        cash += proceeds;
        closedTrades += 1;
        if (pnl > 0) wins += 1;
        tradesExecuted += 1;
        openLots.splice(j, 1);
      }
    }

    // Evaluate entry
    const trendOk = !risk.holdBuyingInDowntrend || ind.chartTrendStatus === 'UPTREND_CONFIRMED';
    const notChasing = ind.latestRsi < 64 && price < ind.latestBbUpper * 0.997;
    let signal = false;
    if (risk.strategyMode === 'RSI_MEAN_REVERSION') {
      signal = ind.latestRsi <= risk.rsiOversoldThreshold || price <= ind.latestBbLower * 1.003;
    } else if (risk.strategyMode === 'MOMENTUM_BREAKOUT') {
      signal = ind.emaTrendAligned && ind.macdHistogram > 0 && ind.adx14 >= 18;
    } else if (risk.strategyMode === 'SPOT_GRID') {
      signal = price <= (ind.supportLevel + ind.resistanceLevel) / 2 || price <= ind.latestBbLower * 1.004;
    } else {
      signal =
        ind.buyLowScore >= 52 ||
        ind.latestRsi <= risk.rsiOversoldThreshold ||
        (ind.upwardMomentumScore >= 55 && ind.emaTrendAligned);
    }

    const canScale =
      openLots.length === 0 ||
      (openLots.length < risk.maxLotsPerSymbol &&
        price <= Math.min(...openLots.map((l) => l.entry)) * (1 - risk.dcaMinStepDropPct / 100));

    const lotUsd = Math.min(risk.orderSizeUsd, cash / (1 + feeRate));
    if (trendOk && notChasing && signal && canScale && lotUsd >= 10) {
      const cost = lotUsd * (1 + feeRate);
      const qty = lotUsd / price;
      cash -= cost;
      tradesExecuted += 1;
      openLots.push({
        qty,
        entry: price,
        cost,
        floor: price * minFloorMult,
        target: price * (1 + Math.max(risk.takeProfitPct / 100, minFloorMult - 1 + 0.001)),
        highest: price,
        trail: null,
        sl: price * (1 - risk.stopLossPct / 100),
      });
    }

    const holdingsVal = openLots.reduce((sum, l) => sum + l.qty * price, 0);
    const equity = cash + holdingsVal;
    peakEquity = Math.max(peakEquity, equity);
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;
  }

  const finalPrice = candles[candles.length - 1].close;
  const finalEquity = cash + openLots.reduce((sum, l) => sum + l.qty * finalPrice, 0);
  const netReturnPct = ((finalEquity - 10_000) / 10_000) * 100;

  return {
    tradesExecuted,
    closedTrades,
    winRatePct: closedTrades > 0 ? (wins / closedTrades) * 100 : 0,
    netReturnPct,
    maxDrawdownPct,
    heldDipCount,
  };
}

export function createTenUsdDummyPreviewState(
  tickers: SpotTicker[],
  risk: RiskConfig,
  preferredSymbol = 'BTCUSDT'
): BotPortfolioState {
  const now = Date.now();
  const initialUsd = 100;
  const orderUsd = 10;
  const feeRate = risk.feeBufferPct / 100;
  const feeUsd = orderUsd * feeRate;
  const costUsd = orderUsd + feeUsd;
  const minProfitBuffer = (risk.feeBufferPct * 2 + 0.08) / 100;

  const activeTicker =
    tickers.find((t) => t.symbol === preferredSymbol && t.price > 0) ?? tickers[0];
  const closedTicker =
    tickers.find((t) => t.symbol !== activeTicker?.symbol && t.price > 0) ?? activeTicker;

  if (!activeTicker || !closedTicker) {
    return {
      ...createInitialPortfolioState(),
      usdtBalance: initialUsd,
      initialCapitalUsd: initialUsd,
      peakEquityUsd: initialUsd,
    };
  }

  // 1) Completed $10.00 dummy buy + sell-high round-trip showing profit lock in action
  const closedEntryPrice = closedTicker.price * 0.9935;
  const closedQty = orderUsd / closedEntryPrice;
  const closedExitPrice = closedTicker.price;
  const closedGross = closedQty * closedExitPrice;
  const closedSellFee = closedGross * feeRate;
  const closedNet = closedGross - closedSellFee;
  const realizedPnlUsd = closedNet - costUsd;
  const realizedPnlPct = (realizedPnlUsd / costUsd) * 100;

  const closedBuyOrder: SpotOrderRecord = {
    id: makeId('ord'),
    symbol: closedTicker.symbol,
    baseAsset: closedTicker.baseAsset,
    side: 'BUY',
    orderType: 'SPOT_LIMIT_LOW',
    price: closedEntryPrice,
    quantity: closedQty,
    totalUsd: orderUsd,
    feeUsd,
    timestamp: now - 22 * 60_000,
    reason: 'Dummy $10 preview · Top-10 uptrend pullback near lower BB',
    automated: true,
  };

  const closedSellOrder: SpotOrderRecord = {
    id: makeId('ord'),
    symbol: closedTicker.symbol,
    baseAsset: closedTicker.baseAsset,
    side: 'SELL',
    orderType: 'SPOT_TAKE_PROFIT_HIGH',
    price: closedExitPrice,
    quantity: closedQty,
    totalUsd: closedGross,
    feeUsd: closedSellFee,
    realizedPnlUsd,
    realizedPnlPct,
    timestamp: now - 8 * 60_000,
    reason: 'Dummy $10 preview · Sell-high target hit (+0.65%)',
    automated: true,
  };

  // 2) Active open $10.00 dummy spot lot on currently viewed pair
  const openEntryPrice = activeTicker.price * 0.9965;
  const openQty = orderUsd / openEntryPrice;
  const openLot: SpotLot = {
    id: makeId('lot'),
    symbol: activeTicker.symbol,
    baseAsset: activeTicker.baseAsset,
    quantity: openQty,
    entryPrice: openEntryPrice,
    costUsd,
    minProfitExitPrice: openEntryPrice * (1 + minProfitBuffer),
    targetSellPrice:
      openEntryPrice * (1 + Math.max(risk.takeProfitPct / 100, minProfitBuffer + 0.001)),
    stopLossPrice: openEntryPrice * (1 - Math.max(0.25, risk.stopLossPct) / 100),
    trailingStopPrice: null,
    highestSeenPrice: activeTicker.price,
    openedAt: now - 4 * 60_000,
    entryReason: 'Dummy $10 preview · Adaptive Hybrid buy-low entry',
    rsiAtEntry: 41.8,
    volume24hAtEntry: activeTicker.quoteVolume24h,
  };

  const openBuyOrder: SpotOrderRecord = {
    id: makeId('ord'),
    symbol: activeTicker.symbol,
    baseAsset: activeTicker.baseAsset,
    side: 'BUY',
    orderType: 'SPOT_LIMIT_LOW',
    price: openEntryPrice,
    quantity: openQty,
    totalUsd: orderUsd,
    feeUsd,
    timestamp: now - 4 * 60_000,
    reason: 'Dummy $10 preview · Adaptive Hybrid buy-low entry',
    automated: true,
  };

  const remainingUsdt = initialUsd - costUsd + realizedPnlUsd;
  const currentEquity = remainingUsdt + openQty * activeTicker.price;

  return {
    usdtBalance: remainingUsdt,
    initialCapitalUsd: initialUsd,
    peakEquityUsd: Math.max(initialUsd, currentEquity),
    drawdownHaltActive: false,
    lots: [openLot],
    orders: [openBuyOrder, closedSellOrder, closedBuyOrder],
    blockedLogs: [],
    lastOrderTimestampBySymbol: {
      [activeTicker.symbol]: now - 4 * 60_000,
    },
    lastGuardrailLogByKey: {},
  };
}


