import type { Candle, SpotTicker, Timeframe } from '../src/types/trading.ts';

// Tracked spot pairs: high-volume leaders plus select mid/low-volume pairs so volume guardrails visibly filter
export const TRACKED_SPOT_SYMBOLS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'XRPUSDT',
  'BNBUSDT',
  'DOGEUSDT',
  'ADAUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'SUIUSDT',
  'TRXUSDT',
  'LTCUSDT',
  'DOTUSDT',
  'UNIUSDT',
  'NEARUSDT',
  'APTUSDT',
  'ARBUSDT',
  'OPUSDT',
  'ALGOUSDT',
  'XTZUSDT',
] as const;

const OKX_INST_MAP: Record<string, string> = Object.fromEntries(
  TRACKED_SPOT_SYMBOLS.map((sym) => [sym, `${sym.replace('USDT', '')}-USDT`])
);

const OKX_BAR_MAP: Record<Timeframe, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1H',
  '4h': '4H',
};

interface CachedEntry<T> {
  data: T;
  expiresAt: number;
}

const tickerCache: { entry: CachedEntry<SpotTicker[]> | null } = { entry: null };
const klineCache = new Map<string, CachedEntry<Candle[]>>();

async function fetchWithTimeout(url: string, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'MeridianSpotTerminal/1.0',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

interface BinanceTicker24h {
  symbol: string;
  lastPrice: string;
  priceChangePercent: string;
  highPrice: string;
  lowPrice: string;
  volume: string;
  quoteVolume: string;
}

async function fetchTickersFromBinanceBase(baseUrl: string, sourceLabel: string): Promise<SpotTicker[]> {
  const symbolsParam = encodeURIComponent(JSON.stringify(TRACKED_SPOT_SYMBOLS));
  const res = await fetchWithTimeout(`${baseUrl}/api/v3/ticker/24hr?symbols=${symbolsParam}`);
  if (!res.ok) {
    throw new Error(`${sourceLabel} returned HTTP ${res.status}`);
  }
  const rows = (await res.json()) as BinanceTicker24h[];
  const now = Date.now();
  return rows
    .filter((r) => Number(r.lastPrice) > 0)
    .map((r) => {
      const baseAsset = r.symbol.replace('USDT', '');
      return {
        symbol: r.symbol,
        baseAsset,
        quoteAsset: 'USDT',
        price: Number(r.lastPrice),
        priceChangePct24h: Number(r.priceChangePercent),
        high24h: Number(r.highPrice),
        low24h: Number(r.lowPrice),
        volume24hBase: Number(r.volume),
        quoteVolume24h: Number(r.quoteVolume),
        source: sourceLabel,
        updatedAt: now,
      };
    })
    .sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);
}

interface OkxTickerRow {
  instId: string;
  last: string;
  open24h: string;
  high24h: string;
  low24h: string;
  vol24h: string;
  volCcy24h: string;
}

async function fetchTickersFromOkx(): Promise<SpotTicker[]> {
  const res = await fetchWithTimeout('https://www.okx.com/api/v5/market/tickers?instType=SPOT');
  if (!res.ok) {
    throw new Error(`OKX returned HTTP ${res.status}`);
  }
  const json = (await res.json()) as { code: string; data: OkxTickerRow[] };
  if (json.code !== '0' || !Array.isArray(json.data)) {
    throw new Error('Invalid OKX ticker payload');
  }
  const allowedSet = new Set(Object.values(OKX_INST_MAP));
  const now = Date.now();

  return json.data
    .filter((row) => allowedSet.has(row.instId))
    .map((row) => {
      const baseAsset = row.instId.replace('-USDT', '');
      const symbol = `${baseAsset}USDT`;
      const last = Number(row.last);
      const open24h = Number(row.open24h);
      const pct = open24h > 0 ? ((last - open24h) / open24h) * 100 : 0;
      return {
        symbol,
        baseAsset,
        quoteAsset: 'USDT',
        price: last,
        priceChangePct24h: pct,
        high24h: Number(row.high24h),
        low24h: Number(row.low24h),
        volume24hBase: Number(row.vol24h),
        quoteVolume24h: Number(row.volCcy24h),
        source: 'OKX Spot',
        updatedAt: now,
      };
    })
    .sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);
}

interface CoinGeckoMarketRow {
  id: string;
  symbol: string;
  current_price: number;
  high_24h: number;
  low_24h: number;
  price_change_percentage_24h: number;
  total_volume: number;
}

const COINGECKO_SYMBOL_MAP: Record<string, string> = {
  btc: 'BTCUSDT',
  eth: 'ETHUSDT',
  sol: 'SOLUSDT',
  xrp: 'XRPUSDT',
  bnb: 'BNBUSDT',
  doge: 'DOGEUSDT',
  ada: 'ADAUSDT',
  avax: 'AVAXUSDT',
  link: 'LINKUSDT',
  sui: 'SUIUSDT',
  trx: 'TRXUSDT',
  ltc: 'LTCUSDT',
  dot: 'DOTUSDT',
  uni: 'UNIUSDT',
  near: 'NEARUSDT',
  apt: 'APTUSDT',
  arb: 'ARBUSDT',
  op: 'OPUSDT',
  algo: 'ALGOUSDT',
  xtz: 'XTZUSDT',
};

async function fetchTickersFromCoinGecko(): Promise<SpotTicker[]> {
  const res = await fetchWithTimeout(
    'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=volume_desc&per_page=80&page=1&sparkline=false'
  );
  if (!res.ok) {
    throw new Error(`CoinGecko returned HTTP ${res.status}`);
  }
  const rows = (await res.json()) as CoinGeckoMarketRow[];
  const now = Date.now();
  const mapped: SpotTicker[] = [];
  for (const r of rows) {
    const symbol = COINGECKO_SYMBOL_MAP[r.symbol.toLowerCase()];
    if (!symbol) continue;
    const baseAsset = symbol.replace('USDT', '');
    mapped.push({
      symbol,
      baseAsset,
      quoteAsset: 'USDT',
      price: r.current_price,
      priceChangePct24h: r.price_change_percentage_24h ?? 0,
      high24h: r.high_24h ?? r.current_price,
      low24h: r.low_24h ?? r.current_price,
      volume24hBase: r.current_price > 0 ? r.total_volume / r.current_price : 0,
      quoteVolume24h: r.total_volume ?? 0,
      source: 'CoinGecko Global Spot',
      updatedAt: now,
    });
  }
  return mapped.sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);
}

export async function getLiveSpotTickers(): Promise<SpotTicker[]> {
  const now = Date.now();
  if (tickerCache.entry && tickerCache.entry.expiresAt > now) {
    return tickerCache.entry.data;
  }

  const providers: Array<() => Promise<SpotTicker[]>> = [
    () => fetchTickersFromBinanceBase('https://data-api.binance.vision', 'Binance Spot'),
    () => fetchTickersFromBinanceBase('https://api.binance.com', 'Binance Spot'),
    () => fetchTickersFromOkx(),
    () => fetchTickersFromCoinGecko(),
  ];

  const errors: string[] = [];
  for (const provider of providers) {
    try {
      const data = await provider();
      if (data.length > 0) {
        tickerCache.entry = { data, expiresAt: now + 2000 };
        return data;
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  // Return stale cache if upstream temporarily throttles
  if (tickerCache.entry) {
    return tickerCache.entry.data;
  }

  throw new Error(`Unable to load live spot tickers (${errors.join('; ')})`);
}

async function fetchKlinesFromBinanceBase(
  baseUrl: string,
  symbol: string,
  interval: Timeframe,
  limit: number
): Promise<Candle[]> {
  const res = await fetchWithTimeout(
    `${baseUrl}/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}`
  );
  if (!res.ok) {
    throw new Error(`Binance klines HTTP ${res.status}`);
  }
  const raw = (await res.json()) as Array<[number, string, string, string, string, string, number, string]>;
  return raw.map((k) => ({
    time: Number(k[0]),
    open: Number(k[1]),
    high: Number(k[2]),
    low: Number(k[3]),
    close: Number(k[4]),
    volume: Number(k[5]),
    quoteVolume: Number(k[7]),
  }));
}

async function fetchKlinesFromOkx(
  symbol: string,
  interval: Timeframe,
  limit: number
): Promise<Candle[]> {
  const instId = OKX_INST_MAP[symbol] ?? `${symbol.replace('USDT', '')}-USDT`;
  const bar = OKX_BAR_MAP[interval] ?? '15m';
  const res = await fetchWithTimeout(
    `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${encodeURIComponent(bar)}&limit=${Math.min(limit, 300)}`
  );
  if (!res.ok) {
    throw new Error(`OKX klines HTTP ${res.status}`);
  }
  const json = (await res.json()) as { code: string; data: string[][] };
  if (json.code !== '0' || !Array.isArray(json.data)) {
    throw new Error('Invalid OKX kline response');
  }
  // OKX returns newest first; reverse to ascending chronological order
  return json.data
    .slice()
    .reverse()
    .map((k) => ({
      time: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
      quoteVolume: Number(k[7] ?? Number(k[5]) * Number(k[4])),
    }));
}

export async function getLiveSpotKlines(
  symbol: string,
  interval: Timeframe = '15m',
  limit = 120
): Promise<{ candles: Candle[]; source: string }> {
  const cleanSymbol = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cacheKey = `${cleanSymbol}_${interval}_${limit}`;
  const now = Date.now();
  const cached = klineCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { candles: cached.data, source: 'Cached Live Stream' };
  }

  const ttl = interval === '1m' ? 1800 : 4000;
  const providers: Array<{ name: string; fn: () => Promise<Candle[]> }> = [
    {
      name: 'Binance Spot',
      fn: () => fetchKlinesFromBinanceBase('https://data-api.binance.vision', cleanSymbol, interval, limit),
    },
    {
      name: 'Binance Spot',
      fn: () => fetchKlinesFromBinanceBase('https://api.binance.com', cleanSymbol, interval, limit),
    },
    {
      name: 'OKX Spot',
      fn: () => fetchKlinesFromOkx(cleanSymbol, interval, limit),
    },
  ];

  const errors: string[] = [];
  for (const p of providers) {
    try {
      const candles = await p.fn();
      if (candles.length > 0) {
        klineCache.set(cacheKey, { data: candles, expiresAt: now + ttl });
        return { candles, source: p.name };
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (cached) {
    return { candles: cached.data, source: 'Stale Cache' };
  }

  throw new Error(`Unable to fetch klines for ${cleanSymbol} (${errors.join('; ')})`);
}

export interface OrderBookDepthResponse {
  symbol: string;
  source: string;
  bids: Array<{ price: number; qty: number; totalUsd: number }>;
  asks: Array<{ price: number; qty: number; totalUsd: number }>;
  spreadPct: number;
  updatedAt: number;
}

const depthCache = new Map<string, CachedEntry<OrderBookDepthResponse>>();

export async function getLiveOrderBookDepth(
  symbol: string,
  limit = 8
): Promise<OrderBookDepthResponse> {
  const cleanSymbol = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const now = Date.now();
  const cached = depthCache.get(cleanSymbol);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const binanceBases = [
    { url: 'https://data-api.binance.vision', name: 'Binance Spot' },
    { url: 'https://api.binance.com', name: 'Binance Spot' },
  ];

  for (const base of binanceBases) {
    try {
      const res = await fetchWithTimeout(
        `${base.url}/api/v3/depth?symbol=${encodeURIComponent(cleanSymbol)}&limit=${limit}`
      );
      if (!res.ok) continue;
      const raw = (await res.json()) as {
        bids?: Array<[string, string]>;
        asks?: Array<[string, string]>;
      };
      const bids = (raw.bids ?? []).slice(0, limit).map(([p, q]) => {
        const price = Number(p);
        const qty = Number(q);
        return { price, qty, totalUsd: price * qty };
      });
      const asks = (raw.asks ?? []).slice(0, limit).map(([p, q]) => {
        const price = Number(p);
        const qty = Number(q);
        return { price, qty, totalUsd: price * qty };
      });
      const bestBid = bids[0]?.price ?? 0;
      const bestAsk = asks[0]?.price ?? 0;
      const spreadPct =
        bestBid > 0 && bestAsk > 0 ? ((bestAsk - bestBid) / bestAsk) * 100 : 0;

      const payload: OrderBookDepthResponse = {
        symbol: cleanSymbol,
        source: base.name,
        bids,
        asks,
        spreadPct,
        updatedAt: now,
      };
      depthCache.set(cleanSymbol, { data: payload, expiresAt: now + 2000 });
      return payload;
    } catch {
      // try next provider
    }
  }

  // Fallback to OKX order book
  try {
    const instId = OKX_INST_MAP[cleanSymbol] ?? `${cleanSymbol.replace('USDT', '')}-USDT`;
    const res = await fetchWithTimeout(
      `https://www.okx.com/api/v5/market/books?instId=${encodeURIComponent(instId)}&sz=${limit}`
    );
    if (res.ok) {
      const json = (await res.json()) as {
        code: string;
        data: Array<{ bids: string[][]; asks: string[][] }>;
      };
      const book = json.data?.[0];
      if (book) {
        const bids = book.bids.slice(0, limit).map((row) => {
          const price = Number(row[0]);
          const qty = Number(row[1]);
          return { price, qty, totalUsd: price * qty };
        });
        const asks = book.asks.slice(0, limit).map((row) => {
          const price = Number(row[0]);
          const qty = Number(row[1]);
          return { price, qty, totalUsd: price * qty };
        });
        const bestBid = bids[0]?.price ?? 0;
        const bestAsk = asks[0]?.price ?? 0;
        const spreadPct =
          bestBid > 0 && bestAsk > 0 ? ((bestAsk - bestBid) / bestAsk) * 100 : 0;
        const payload: OrderBookDepthResponse = {
          symbol: cleanSymbol,
          source: 'OKX Spot',
          bids,
          asks,
          spreadPct,
          updatedAt: now,
        };
        depthCache.set(cleanSymbol, { data: payload, expiresAt: now + 2000 });
        return payload;
      }
    }
  } catch {
    // ignore
  }

  if (cached) return cached.data;
  throw new Error(`Unable to fetch live order book depth for ${cleanSymbol}`);
}

