import type { Candle, TechnicalIndicators } from '../types/trading.ts';

function computeEmaArray(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const result: number[] = [];
  let ema = values[0];
  for (let i = 0; i < values.length; i++) {
    if (i === 0) {
      ema = values[0];
    } else {
      ema = values[i] * k + ema * (1 - k);
    }
    result.push(ema);
  }
  return result;
}

function computeRsiArray(closes: number[], period = 14): number[] {
  if (closes.length === 0) return [];
  const rsi: number[] = new Array(closes.length).fill(50);
  if (closes.length <= period) return rsi;

  let avgGain = 0;
  let avgLoss = 0;

  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }
  avgGain /= period;
  avgLoss /= period;

  rsi[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    if (avgLoss === 0) {
      rsi[i] = 100;
    } else {
      const rs = avgGain / avgLoss;
      rsi[i] = 100 - 100 / (1 + rs);
    }
  }
  return rsi;
}

function computeBollinger(closes: number[], period = 20, mult = 2) {
  const upper: number[] = [];
  const middle: number[] = [];
  const lower: number[] = [];

  for (let i = 0; i < closes.length; i++) {
    const start = Math.max(0, i - period + 1);
    const slice = closes.slice(start, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const variance =
      slice.reduce((sum, val) => sum + (val - mean) * (val - mean), 0) / slice.length;
    const std = Math.sqrt(variance);
    middle.push(mean);
    upper.push(mean + mult * std);
    lower.push(mean - mult * std);
  }
  return { upper, middle, lower };
}

function computeMacdLatest(closes: number[]) {
  if (closes.length < 26) {
    return { macdLine: 0, macdSignal: 0, macdHistogram: 0 };
  }
  const ema12 = computeEmaArray(closes, 12);
  const ema26 = computeEmaArray(closes, 26);
  const macdSeries = closes.map((_, i) => ema12[i] - ema26[i]);
  const signalSeries = computeEmaArray(macdSeries, 9);
  const last = closes.length - 1;
  const macdLine = macdSeries[last] ?? 0;
  const macdSignal = signalSeries[last] ?? 0;
  return {
    macdLine,
    macdSignal,
    macdHistogram: macdLine - macdSignal,
  };
}

function computeAdx14(candles: Candle[], period = 14): number {
  if (candles.length <= period + 2) return 20;
  const trList: number[] = [];
  const plusDmList: number[] = [];
  const minusDmList: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    const upMove = cur.high - prev.high;
    const downMove = prev.low - cur.low;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    trList.push(tr);
    plusDmList.push(plusDm);
    minusDmList.push(minusDm);
  }

  let smoothTr = trList.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothPlus = plusDmList.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothMinus = minusDmList.slice(0, period).reduce((a, b) => a + b, 0);
  const dxValues: number[] = [];

  for (let i = period; i < trList.length; i++) {
    smoothTr = smoothTr - smoothTr / period + trList[i];
    smoothPlus = smoothPlus - smoothPlus / period + plusDmList[i];
    smoothMinus = smoothMinus - smoothMinus / period + minusDmList[i];

    const plusDi = smoothTr > 0 ? (smoothPlus / smoothTr) * 100 : 0;
    const minusDi = smoothTr > 0 ? (smoothMinus / smoothTr) * 100 : 0;
    const diSum = plusDi + minusDi;
    const dx = diSum > 0 ? (Math.abs(plusDi - minusDi) / diSum) * 100 : 0;
    dxValues.push(dx);
  }

  if (dxValues.length === 0) return 20;
  const recentDx = dxValues.slice(-period);
  return recentDx.reduce((a, b) => a + b, 0) / recentDx.length;
}

export function computeTechnicalIndicators(candles: Candle[]): TechnicalIndicators {
  if (candles.length === 0) {
    return {
      ema9: [],
      ema21: [],
      ema50: [],
      rsi14: [],
      bbUpper: [],
      bbMiddle: [],
      bbLower: [],
      vwap: 0,
      latestRsi: 50,
      latestEma9: 0,
      latestEma21: 0,
      latestEma50: 0,
      latestBbUpper: 0,
      latestBbLower: 0,
      supportLevel: 0,
      resistanceLevel: 0,
      volumeRatio: 1,
      volatilityPct: 0,
      macdLine: 0,
      macdSignal: 0,
      macdHistogram: 0,
      adx14: 20,
      trendRegime: 'Range-Bound',
      chartTrendStatus: 'SIDEWAYS_WAIT',
      trendHoldReason: 'Insufficient candle history',
      buyLowScore: 0,
      upwardMomentumScore: 0,
      recentSlopePct: 0,
      emaTrendAligned: false,
      signalReason: 'Insufficient candle history',
    };
  }

  const closes = candles.map((c) => c.close);
  const ema9 = computeEmaArray(closes, 9);
  const ema21 = computeEmaArray(closes, 21);
  const ema50 = computeEmaArray(closes, 50);
  const rsi14 = computeRsiArray(closes, 14);
  const bb = computeBollinger(closes, 20, 2);
  const { macdLine, macdSignal, macdHistogram } = computeMacdLatest(closes);
  const adx14 = computeAdx14(candles, 14);

  // Rolling 24-candle VWAP
  const vwapSlice = candles.slice(-24);
  let pvSum = 0;
  let volSum = 0;
  for (const c of vwapSlice) {
    const typical = (c.high + c.low + c.close) / 3;
    pvSum += typical * c.volume;
    volSum += c.volume;
  }
  const vwap = volSum > 0 ? pvSum / volSum : closes[closes.length - 1];

  const lastIdx = candles.length - 1;
  const latestClose = closes[lastIdx];
  const latestRsi = rsi14[lastIdx] ?? 50;
  const latestEma9 = ema9[lastIdx] ?? latestClose;
  const latestEma21 = ema21[lastIdx] ?? latestClose;
  const latestEma50 = ema50[lastIdx] ?? latestClose;
  const latestBbUpper = bb.upper[lastIdx] ?? latestClose;
  const latestBbLower = bb.lower[lastIdx] ?? latestClose;

  // Support & resistance from recent 30 candles
  const pivotWindow = candles.slice(-30);
  const supportLevel = Math.min(...pivotWindow.map((c) => c.low));
  const resistanceLevel = Math.max(...pivotWindow.map((c) => c.high));

  // Volume spike ratio vs 20-candle average
  const volWindow = candles.slice(-21, -1);
  const avgVol =
    volWindow.length > 0
      ? volWindow.reduce((sum, c) => sum + c.volume, 0) / volWindow.length
      : candles[lastIdx].volume;
  const volumeRatio = avgVol > 0 ? candles[lastIdx].volume / avgVol : 1;

  // Volatility percentage (average high-low range over last 14 candles)
  const atrSlice = candles.slice(-14);
  const avgRange =
    atrSlice.reduce((sum, c) => sum + (c.high - c.low), 0) / Math.max(1, atrSlice.length);
  const volatilityPct = latestClose > 0 ? (avgRange / latestClose) * 100 : 0;

  // Recent 6-candle price slope (%)
  const slopeRefIdx = Math.max(0, lastIdx - 6);
  const slopeRefPrice = closes[slopeRefIdx] || latestClose;
  const recentSlopePct = slopeRefPrice > 0 ? ((latestClose - slopeRefPrice) / slopeRefPrice) * 100 : 0;

  // Longer 16-candle trend slope (%)
  const macroRefIdx = Math.max(0, lastIdx - 16);
  const macroRefPrice = closes[macroRefIdx] || latestClose;
  const macroSlopePct = macroRefPrice > 0 ? ((latestClose - macroRefPrice) / macroRefPrice) * 100 : 0;

  const emaTrendAligned = latestEma9 > latestEma21;

  // Classify trend regime
  let trendRegime: TechnicalIndicators['trendRegime'] = 'Range-Bound';
  if (latestEma9 > latestEma21 && latestEma21 > latestEma50) {
    trendRegime = latestClose < latestEma9 ? 'Pullback' : 'Uptrend';
  } else if (latestClose <= latestBbLower * 1.005 && latestRsi < 42) {
    trendRegime = 'Accumulation';
  } else if (latestEma9 < latestEma21 && latestClose < latestEma50) {
    trendRegime = latestRsi > 60 ? 'Distribution' : 'Pullback';
  }

  // Chart Trend Gate: Hold buying if trend goes down until uptrend is confirmed (uses EMA + MACD + slope)
  let chartTrendStatus: TechnicalIndicators['chartTrendStatus'] = 'SIDEWAYS_WAIT';
  let trendHoldReason = 'Consolidating near EMA21; waiting for clear upward slope';

  const isDowntrend =
    (latestEma9 < latestEma21 && recentSlopePct <= 0 && macdHistogram <= 0) ||
    (latestClose < latestEma21 * 0.9985 && latestClose < latestEma50 && recentSlopePct < -0.08) ||
    trendRegime === 'Distribution';

  const isUptrend =
    (latestEma9 >= latestEma21 &&
      latestClose >= latestEma21 * 0.9975 &&
      (recentSlopePct >= -0.05 || macdHistogram > 0)) ||
    (latestEma9 > latestEma21 && latestEma21 > latestEma50 && latestClose >= latestEma50);

  if (isDowntrend) {
    chartTrendStatus = 'DOWNTREND_HOLD';
    trendHoldReason =
      latestEma9 < latestEma21
        ? `EMA9 below EMA21, MACD hist ${macdHistogram >= 0 ? '+' : ''}${macdHistogram.toFixed(4)} — holding buys until uptrend`
        : `Price below EMA21/EMA50 (${recentSlopePct.toFixed(2)}% slope) — holding buys`;
  } else if (isUptrend) {
    chartTrendStatus = 'UPTREND_CONFIRMED';
    trendHoldReason = `Uptrend confirmed: EMA9 > EMA21, ADX ${adx14.toFixed(1)}, slope ${recentSlopePct >= 0 ? '+' : ''}${recentSlopePct.toFixed(2)}%`;
  }

  // Upward Momentum Score (0-100): EMA alignment + MACD positive + ADX strength + VWAP + volume surge
  let upScore = 26;
  if (emaTrendAligned) upScore += 18;
  if (latestEma21 > latestEma50) upScore += 10;
  if (macdHistogram > 0) upScore += 10;
  if (adx14 >= 20 && emaTrendAligned) upScore += 8;
  if (latestClose > vwap) upScore += 8;
  if (recentSlopePct > 0) upScore += Math.min(16, recentSlopePct * 8);
  else upScore += Math.max(-15, recentSlopePct * 5);
  if (macroSlopePct > 0) upScore += Math.min(10, macroSlopePct * 3);
  if (volumeRatio >= 1.15 && candles[lastIdx].close >= candles[lastIdx].open) {
    upScore += 8;
  }
  if (latestRsi > 76) upScore -= 10;
  const upwardMomentumScore = Math.max(0, Math.min(100, Math.round(upScore)));

  // Buy-low score (0-100)
  let score = 35;
  const reasons: string[] = [];

  if (latestRsi <= 32) {
    score += 32;
    reasons.push(`Oversold RSI (${latestRsi.toFixed(1)})`);
  } else if (latestRsi <= 42) {
    score += 22;
    reasons.push(`Low RSI zone (${latestRsi.toFixed(1)})`);
  } else if (latestRsi <= 50) {
    score += 10;
  } else if (latestRsi >= 68) {
    score -= 25;
  }

  const bbSpan = Math.max(1e-9, latestBbUpper - latestBbLower);
  const bbPosition = (latestClose - latestBbLower) / bbSpan;
  if (bbPosition <= 0.15) {
    score += 25;
    reasons.push('At Lower Bollinger support');
  } else if (bbPosition <= 0.35) {
    score += 14;
    reasons.push('Lower half of Bollinger channel');
  } else if (bbPosition >= 0.85) {
    score -= 20;
  }

  const ema21DipPct = latestEma21 > 0 ? ((latestEma21 - latestClose) / latestEma21) * 100 : 0;
  if (ema21DipPct >= 0.3) {
    score += 14;
    reasons.push(`${ema21DipPct.toFixed(2)}% below EMA21`);
  }

  if (macdHistogram > 0 && emaTrendAligned) {
    score += 6;
    reasons.push('Bullish MACD momentum');
  }

  if (volumeRatio >= 1.2) {
    score += 8;
    reasons.push(`${volumeRatio.toFixed(1)}x volume surge`);
  }

  const buyLowScore = Math.max(0, Math.min(100, Math.round(score)));
  const signalReason =
    reasons.length > 0
      ? reasons.join(' · ')
      : trendRegime === 'Uptrend'
        ? 'Trend continuation above EMA21'
        : 'Neutral consolidation inside range';

  return {
    ema9,
    ema21,
    ema50,
    rsi14,
    bbUpper: bb.upper,
    bbMiddle: bb.middle,
    bbLower: bb.lower,
    vwap,
    latestRsi,
    latestEma9,
    latestEma21,
    latestEma50,
    latestBbUpper,
    latestBbLower,
    supportLevel,
    resistanceLevel,
    volumeRatio,
    volatilityPct,
    macdLine,
    macdSignal,
    macdHistogram,
    adx14,
    trendRegime,
    chartTrendStatus,
    trendHoldReason,
    buyLowScore,
    upwardMomentumScore,
    recentSlopePct,
    emaTrendAligned,
    signalReason,
  };
}
