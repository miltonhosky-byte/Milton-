import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import {
  getLiveOrderBookDepth,
  getLiveSpotKlines,
  getLiveSpotTickers,
  TRACKED_SPOT_SYMBOLS,
} from './server/marketService.ts';
import {
  executeSignedExchangeSpotOrder,
  fetchExchangeSpotBalances,
  getExchangeStatus,
} from './server/exchangeClient.ts';
import { computeTechnicalIndicators } from './src/utils/indicators.ts';
import type { Candle, RiskConfig, SpotLot, Timeframe } from './src/types/trading.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const VALID_TIMEFRAMES = new Set<Timeframe>(['1m', '5m', '15m', '1h', '4h']);
const VALID_SYMBOLS = new Set<string>(TRACKED_SPOT_SYMBOLS);

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  // Live spot tickers + 15m scanner metrics for top high-volume pairs
  app.get('/api/market/tickers', async (_req, res) => {
    try {
      const tickers = await getLiveSpotTickers();
      // Compute live 15m indicators in parallel for top 10 pairs so auto-bot can scan across multiple high-volume assets simultaneously
      const topSymbols = tickers.slice(0, 15).map((t) => t.symbol);
      const indicatorResults = await Promise.allSettled(
        topSymbols.map(async (symbol) => {
          const { candles } = await getLiveSpotKlines(symbol, '15m', 60);
          return {
            symbol,
            indicators: computeTechnicalIndicators(candles),
          };
        })
      );

      const indicatorsBySymbol: Record<string, ReturnType<typeof computeTechnicalIndicators>> = {};
      for (const result of indicatorResults) {
        if (result.status === 'fulfilled') {
          indicatorsBySymbol[result.value.symbol] = result.value.indicators;
        }
      }

      res.json({
        tickers,
        indicatorsBySymbol,
        serverTime: Date.now(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load live spot market data';
      res.status(502).json({ error: message });
    }
  });

  // Live OHLCV candlesticks + technical indicators for selected pair & timeframe
  app.get('/api/market/klines', async (req, res) => {
    try {
      const rawSymbol = String(req.query.symbol ?? 'BTCUSDT').toUpperCase();
      const rawInterval = String(req.query.interval ?? '15m') as Timeframe;
      const limit = Math.min(200, Math.max(30, Number(req.query.limit ?? 120) || 120));

      if (!VALID_SYMBOLS.has(rawSymbol)) {
        res.status(400).json({ error: `Unsupported spot symbol: ${rawSymbol}` });
        return;
      }
      if (!VALID_TIMEFRAMES.has(rawInterval)) {
        res.status(400).json({ error: `Unsupported timeframe: ${rawInterval}` });
        return;
      }

      const { candles, source } = await getLiveSpotKlines(rawSymbol, rawInterval, limit);
      const indicators = computeTechnicalIndicators(candles);

      res.json({
        symbol: rawSymbol,
        interval: rawInterval,
        source,
        candles,
        indicators,
        serverTime: Date.now(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load chart candles';
      res.status(502).json({ error: message });
    }
  });

  // Live spot order book depth
  app.get('/api/market/depth', async (req, res) => {
    try {
      const rawSymbol = String(req.query.symbol ?? 'BTCUSDT').toUpperCase();
      const limit = Math.min(15, Math.max(5, Number(req.query.limit ?? 8) || 8));
      if (!VALID_SYMBOLS.has(rawSymbol)) {
        res.status(400).json({ error: `Unsupported spot symbol: ${rawSymbol}` });
        return;
      }
      const depth = await getLiveOrderBookDepth(rawSymbol, limit);
      res.json(depth);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load order book depth';
      res.status(502).json({ error: message });
    }
  });

  // Server-side Exchange API integration routes (keys stay strictly in process.env)
  app.get('/api/exchange/status', (_req, res) => {
    res.json(getExchangeStatus());
  });

  app.get('/api/exchange/account', async (_req, res) => {
    const account = await fetchExchangeSpotBalances();
    res.json(account);
  });

  app.post('/api/exchange/order', async (req, res) => {
    const body = req.body as {
      symbol?: string;
      side?: string;
      quoteOrderUsd?: number;
      quantity?: number;
    };
    const symbol = String(body.symbol ?? '').toUpperCase();
    const side = String(body.side ?? '').toUpperCase();
    if (!VALID_SYMBOLS.has(symbol)) {
      res.status(400).json({ error: `Invalid spot symbol: ${symbol}` });
      return;
    }
    if (side !== 'BUY' && side !== 'SELL') {
      res.status(400).json({ error: 'Order side must be BUY or SELL.' });
      return;
    }
    const quoteOrderUsd = Number(body.quoteOrderUsd ?? 0);
    const quantity = Number(body.quantity ?? 0);
    if (side === 'BUY' && (!Number.isFinite(quoteOrderUsd) || quoteOrderUsd < 10 || quoteOrderUsd > 100000)) {
      res.status(400).json({ error: 'Invalid quoteOrderUsd (must be between $10 and $100,000).' });
      return;
    }
    if (side === 'SELL' && (!Number.isFinite(quantity) || quantity <= 0)) {
      res.status(400).json({ error: 'Invalid spot sell quantity.' });
      return;
    }

    const result = await executeSignedExchangeSpotOrder({
      symbol,
      side,
      quoteOrderUsd: side === 'BUY' ? quoteOrderUsd : undefined,
      quantity: side === 'SELL' ? quantity : undefined,
    });
    if (!result.executedOnExchange) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  // Server-side Gemini AI Chart & Trend Analysis
  app.post('/api/analyze-chart', async (req, res) => {
    try {
      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets to enable AI chart analysis.',
        });
        return;
      }

      const body = req.body as {
        symbol?: string;
        interval?: Timeframe;
        price?: number;
        quoteVolume24h?: number;
        candles?: Candle[];
        activeLots?: SpotLot[];
        riskRules?: RiskConfig;
      };

      const symbol = String(body.symbol ?? 'BTCUSDT').toUpperCase();
      const interval = VALID_TIMEFRAMES.has(body.interval as Timeframe) ? (body.interval as Timeframe) : '15m';

      if (!VALID_SYMBOLS.has(symbol)) {
        res.status(400).json({ error: `Invalid symbol: ${symbol}` });
        return;
      }

      // Use provided candles or fetch fresh ones
      let candles = Array.isArray(body.candles) && body.candles.length >= 20 ? body.candles : [];
      if (candles.length === 0) {
        const fetched = await getLiveSpotKlines(symbol, interval, 100);
        candles = fetched.candles;
      }

      const indicators = computeTechnicalIndicators(candles);
      const recentCandles = candles.slice(-30).map((c) => ({
        t: new Date(c.time).toISOString().slice(11, 16),
        o: Number(c.open.toFixed(6)),
        h: Number(c.high.toFixed(6)),
        l: Number(c.low.toFixed(6)),
        c: Number(c.close.toFixed(6)),
        v: Number(c.volume.toFixed(2)),
      }));

      const activeLotsSummary = (body.activeLots ?? []).map((lot) => ({
        entryPrice: lot.entryPrice,
        minProfitExitPrice: lot.minProfitExitPrice,
        targetSellPrice: lot.targetSellPrice,
        quantity: lot.quantity,
      }));

      const currentPrice = body.price ?? candles[candles.length - 1]?.close ?? 0;
      const quoteVol24h = body.quoteVolume24h ?? 0;

      const strategyMode = String(body.riskRules?.strategyMode ?? 'ADAPTIVE_HYBRID').slice(0, 32);

      const prompt = [
        `Analyze this live spot crypto chart for ${symbol} on the ${interval} timeframe.`,
        `Active Bot Strategy Mode: ${strategyMode}.`,
        `Strictly adhere to these trading constraints:`,
        `1. SPOT ONLY (no leverage, no short selling, non-custodial exchange-only funds).`,
        `2. HIGH VOLUME ONLY (24h volume: $${Math.round(quoteVol24h).toLocaleString()}, minimum threshold: $${Math.round(body.riskRules?.min24hVolumeUsd ?? 150000000).toLocaleString()}).`,
        `3. BUY LOW, SELL HIGH: Identify optimal low dip entry zones near support / lower Bollinger / oversold RSI, and high take-profit targets near resistance / upper Bollinger.`,
        `4. NEVER SELL AT LOW: Never recommend selling open spot inventory below cost basis + fee buffer.`,
        `5. DOWNTREND BUY HOLD: If the chart trend is going down (${indicators.chartTrendStatus}: ${indicators.trendHoldReason}), strictly recommend WAIT_FOR_DIP / HOLD_ABOVE_FLOOR and hold off buying until an uptrend resumes.`,
        ``,
        `Live Quantitative Indicators:`,
        `- Current Spot Price: ${currentPrice}`,
        `- Chart Trend Gate: ${indicators.chartTrendStatus} (${indicators.trendHoldReason})`,
        `- RSI(14): ${indicators.latestRsi.toFixed(2)} | ADX(14): ${indicators.adx14.toFixed(1)}`,
        `- MACD(12,26,9): Line=${indicators.macdLine.toFixed(6)}, Signal=${indicators.macdSignal.toFixed(6)}, Hist=${indicators.macdHistogram.toFixed(6)}`,
        `- EMA(9): ${indicators.latestEma9.toFixed(6)}, EMA(21): ${indicators.latestEma21.toFixed(6)}, EMA(50): ${indicators.latestEma50.toFixed(6)}`,
        `- Bollinger Bands(20,2): Lower=${indicators.latestBbLower.toFixed(6)}, Upper=${indicators.latestBbUpper.toFixed(6)}`,
        `- VWAP(24): ${indicators.vwap.toFixed(6)}`,
        `- Rolling Support: ${indicators.supportLevel.toFixed(6)}, Resistance: ${indicators.resistanceLevel.toFixed(6)}`,
        `- Volume Spike Ratio: ${indicators.volumeRatio.toFixed(2)}x, Volatility: ${indicators.volatilityPct.toFixed(2)}%`,
        `- Quantitative Regime: ${indicators.trendRegime}, Buy-Low Score: ${indicators.buyLowScore}/100, Upward Momentum: ${indicators.upwardMomentumScore}/100`,
        `- Open Spot Lots: ${JSON.stringify(activeLotsSummary)}`,
        ``,
        `Last 30 Candles (UTC HH:MM, OHLCV): ${JSON.stringify(recentCandles)}`,
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are an institutional quantitative crypto spot trader. Provide concise, data-grounded technical chart analysis for spot buy-low/sell-high execution with zero leverage and strict no-loss exit discipline.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              marketRegime: { type: Type.STRING, description: 'Short market structure label such as Uptrend Pullback or Range Accumulation.' },
              trendBias: { type: Type.STRING, description: 'Bullish, Neutral, or Bearish.' },
              confidence: { type: Type.NUMBER, description: 'Confidence percentage from 0 to 100.' },
              actionRecommendation: {
                type: Type.STRING,
                description: 'One of BUY_LOW, HOLD_ABOVE_FLOOR, TAKE_PROFIT_HIGH, WAIT_FOR_DIP.',
              },
              suggestedBuyZoneLow: { type: Type.NUMBER, description: 'Lower bound of optimal buy-low entry zone.' },
              suggestedBuyZoneHigh: { type: Type.NUMBER, description: 'Upper bound of optimal buy-low entry zone.' },
              suggestedSellTarget: { type: Type.NUMBER, description: 'Recommended take-profit sell-high target price.' },
              keyPattern: { type: Type.STRING, description: 'Detected price action or chart formation.' },
              summary: { type: Type.STRING, description: 'Two-sentence analysis of the chart structure, momentum, and volume.' },
              riskAssessment: { type: Type.STRING, description: 'One-sentence spot risk management guidance respecting the never-sell-at-low rule.' },
            },
            required: [
              'marketRegime',
              'trendBias',
              'confidence',
              'actionRecommendation',
              'suggestedBuyZoneLow',
              'suggestedBuyZoneHigh',
              'suggestedSellTarget',
              'keyPattern',
              'summary',
              'riskAssessment',
            ],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as {
        marketRegime: string;
        trendBias: string;
        confidence: number;
        actionRecommendation: string;
        suggestedBuyZoneLow: number;
        suggestedBuyZoneHigh: number;
        suggestedSellTarget: number;
        keyPattern: string;
        summary: string;
        riskAssessment: string;
      };

      const normalizedBias =
        parsed.trendBias === 'Bullish' || parsed.trendBias === 'Bearish' ? parsed.trendBias : 'Neutral';
      const normalizedAction =
        parsed.actionRecommendation === 'BUY_LOW' ||
        parsed.actionRecommendation === 'HOLD_ABOVE_FLOOR' ||
        parsed.actionRecommendation === 'TAKE_PROFIT_HIGH'
          ? parsed.actionRecommendation
          : 'WAIT_FOR_DIP';

      res.json({
        symbol,
        interval,
        analyzedAt: Date.now(),
        marketRegime: parsed.marketRegime,
        trendBias: normalizedBias,
        confidence: Math.max(0, Math.min(100, Math.round(parsed.confidence ?? 65))),
        actionRecommendation: normalizedAction,
        suggestedBuyZoneLow: Number(parsed.suggestedBuyZoneLow) || indicators.supportLevel,
        suggestedBuyZoneHigh: Number(parsed.suggestedBuyZoneHigh) || indicators.latestBbLower,
        suggestedSellTarget: Number(parsed.suggestedSellTarget) || indicators.resistanceLevel,
        keyPattern: parsed.keyPattern,
        summary: parsed.summary,
        riskAssessment: parsed.riskAssessment,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gemini chart analysis failed';
      res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian Spot server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Meridian Spot server:', err);
  process.exit(1);
});
