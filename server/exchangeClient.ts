import crypto from 'node:crypto';
import type { ExchangeBalance, ExchangeStatus } from '../src/types/trading.ts';

function getExchangeConfig() {
  const provider = (process.env.EXCHANGE_PROVIDER || 'binance').toLowerCase();
  const apiKey = (process.env.EXCHANGE_API_KEY || '').trim();
  const apiSecret = (process.env.EXCHANGE_API_SECRET || '').trim();
  const testnet = (process.env.EXCHANGE_TESTNET || 'true').toLowerCase() !== 'false';

  const baseUrl = testnet ? 'https://testnet.binance.vision' : 'https://api.binance.com';
  const configured = apiKey.length >= 10 && apiSecret.length >= 10;

  return {
    provider: provider === 'binance' ? 'Binance Spot' : provider,
    apiKey,
    apiSecret,
    testnet,
    baseUrl,
    configured,
  };
}

function signQuery(params: Record<string, string | number>, secret: string): string {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    query.append(k, String(v));
  }
  const qs = query.toString();
  const signature = crypto.createHmac('sha256', secret).update(qs).digest('hex');
  return `${qs}&signature=${signature}`;
}

export function getExchangeStatus(): ExchangeStatus {
  const cfg = getExchangeConfig();
  return {
    connected: cfg.configured,
    provider: cfg.configured ? cfg.provider : 'Paper Sandbox',
    testnet: cfg.testnet,
    spotOnly: true,
    keyHint: cfg.configured ? `••••${cfg.apiKey.slice(-4)}` : null,
  };
}

interface BinanceAccountResponse {
  canTrade?: boolean;
  accountType?: string;
  balances?: Array<{ asset: string; free: string; locked: string }>;
  msg?: string;
}

export async function fetchExchangeSpotBalances(): Promise<{
  status: ExchangeStatus;
  balances: ExchangeBalance[];
  error?: string;
}> {
  const cfg = getExchangeConfig();
  const status = getExchangeStatus();

  if (!cfg.configured) {
    return { status, balances: [] };
  }

  try {
    const signed = signQuery(
      {
        recvWindow: 5000,
        timestamp: Date.now(),
      },
      cfg.apiSecret
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${cfg.baseUrl}/api/v3/account?${signed}`, {
        headers: {
          'X-MBX-APIKEY': cfg.apiKey,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      const data = (await res.json()) as BinanceAccountResponse;
      if (!res.ok) {
        return {
          status,
          balances: [],
          error: data.msg || `Exchange returned HTTP ${res.status}`,
        };
      }

      const balances: ExchangeBalance[] = (data.balances ?? [])
        .map((b) => ({
          asset: b.asset,
          free: Number(b.free),
          locked: Number(b.locked),
        }))
        .filter((b) => b.free > 0 || b.locked > 0)
        .sort((a, b) => (a.asset === 'USDT' ? -1 : b.asset === 'USDT' ? 1 : b.free - a.free));

      return { status, balances };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      status,
      balances: [],
      error: err instanceof Error ? err.message : 'Unable to reach exchange account endpoint',
    };
  }
}

interface BinanceOrderResponse {
  orderId?: number;
  symbol?: string;
  status?: string;
  executedQty?: string;
  cummulativeQuoteQty?: string;
  fills?: Array<{ price: string; qty: string; commission: string; commissionAsset: string }>;
  msg?: string;
}

export async function executeSignedExchangeSpotOrder(params: {
  symbol: string;
  side: 'BUY' | 'SELL';
  quoteOrderUsd?: number;
  quantity?: number;
}): Promise<{
  executedOnExchange: boolean;
  exchangeOrderId?: number;
  executedPrice?: number;
  executedQty?: number;
  quoteTotalUsd?: number;
  error?: string;
}> {
  const cfg = getExchangeConfig();
  if (!cfg.configured) {
    return {
      executedOnExchange: false,
      error: 'Exchange API credentials are not configured on the server.',
    };
  }

  const queryParams: Record<string, string | number> = {
    symbol: params.symbol,
    side: params.side,
    type: 'MARKET',
    recvWindow: 5000,
    timestamp: Date.now(),
  };

  if (params.side === 'BUY' && params.quoteOrderUsd && params.quoteOrderUsd > 0) {
    queryParams.quoteOrderQty = params.quoteOrderUsd.toFixed(2);
  } else if (params.quantity && params.quantity > 0) {
    queryParams.quantity = Number(params.quantity.toFixed(6));
  } else {
    return { executedOnExchange: false, error: 'Missing valid spot order size or quantity.' };
  }

  const signed = signQuery(queryParams, cfg.apiSecret);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${cfg.baseUrl}/api/v3/order?${signed}`, {
      method: 'POST',
      headers: {
        'X-MBX-APIKEY': cfg.apiKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    const data = (await res.json()) as BinanceOrderResponse;
    if (!res.ok) {
      return {
        executedOnExchange: false,
        error: data.msg || `Exchange order rejected (HTTP ${res.status})`,
      };
    }

    const executedQty = Number(data.executedQty ?? 0);
    const quoteTotalUsd = Number(data.cummulativeQuoteQty ?? 0);
    const executedPrice = executedQty > 0 ? quoteTotalUsd / executedQty : undefined;

    return {
      executedOnExchange: true,
      exchangeOrderId: data.orderId,
      executedPrice,
      executedQty,
      quoteTotalUsd,
    };
  } catch (err) {
    return {
      executedOnExchange: false,
      error: err instanceof Error ? err.message : 'Exchange order request failed',
    };
  }
}
