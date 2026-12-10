import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  Candle,
  GeminiChartAnalysis,
  SpotLot,
  SpotOrderRecord,
  TechnicalIndicators,
  Timeframe,
} from '../types/trading.ts';
import { formatRawPrice } from '../utils/format.ts';

interface CandlestickChartProps {
  symbol: string;
  interval: Timeframe;
  candles: Candle[];
  indicators: TechnicalIndicators | null;
  activeLots: SpotLot[];
  orders: SpotOrderRecord[];
  aiAnalysis: GeminiChartAnalysis | null;
  showEma: boolean;
  showBollinger: boolean;
  showLevels: boolean;
  loading: boolean;
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  symbol,
  interval,
  candles,
  indicators,
  activeLots,
  orders,
  aiAnalysis,
  showEma,
  showBollinger,
  showLevels,
  loading,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 420 });
  const [visibleCount, setVisibleCount] = useState(72);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 100 && height > 150) {
          setDimensions({ width: Math.floor(width), height: Math.floor(height) });
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const visibleSlice = useMemo(() => {
    const count = Math.min(candles.length, Math.max(24, visibleCount));
    const startIdx = Math.max(0, candles.length - count);
    return {
      startIdx,
      data: candles.slice(startIdx),
    };
  }, [candles, visibleCount]);

  const symbolOrders = useMemo(
    () => orders.filter((o) => o.symbol === symbol),
    [orders, symbol]
  );

  const symbolLots = useMemo(
    () => activeLots.filter((l) => l.symbol === symbol),
    [activeLots, symbol]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const { width, height } = dimensions;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    // Clear background
    ctx.fillStyle = '#0D131F';
    ctx.fillRect(0, 0, width, height);

    const { data, startIdx } = visibleSlice;
    if (data.length === 0) return;

    const padLeft = 14;
    const padRight = 76;
    const padTop = 26;
    const padBottom = 28;
    const volHeight = Math.floor(height * 0.16);
    const chartBottom = height - padBottom - volHeight - 8;
    const chartHeight = Math.max(100, chartBottom - padTop);
    const chartWidth = Math.max(120, width - padLeft - padRight);

    // Price bounds including visible Bollinger Bands and open spot levels
    let minPrice = Infinity;
    let maxPrice = -Infinity;
    let maxVol = 0;

    for (let i = 0; i < data.length; i++) {
      const c = data[i];
      const absIdx = startIdx + i;
      if (c.low < minPrice) minPrice = c.low;
      if (c.high > maxPrice) maxPrice = c.high;
      if (c.volume > maxVol) maxVol = c.volume;

      if (showBollinger && indicators) {
        const bbu = indicators.bbUpper[absIdx];
        const bbl = indicators.bbLower[absIdx];
        if (Number.isFinite(bbu) && bbu > maxPrice) maxPrice = bbu;
        if (Number.isFinite(bbl) && bbl < minPrice) minPrice = bbl;
      }
    }

    if (showLevels) {
      for (const lot of symbolLots) {
        if (lot.targetSellPrice <= maxPrice * 1.04 && lot.targetSellPrice > maxPrice) {
          maxPrice = lot.targetSellPrice;
        }
        if (lot.entryPrice >= minPrice * 0.96 && lot.entryPrice < minPrice) {
          minPrice = lot.entryPrice;
        }
      }
    }

    const pricePadding = (maxPrice - minPrice) * 0.08 || maxPrice * 0.01;
    minPrice -= pricePadding;
    maxPrice += pricePadding;
    const priceSpan = Math.max(1e-9, maxPrice - minPrice);

    const priceToY = (p: number) =>
      padTop + ((maxPrice - p) / priceSpan) * chartHeight;

    const stepX = chartWidth / data.length;
    const candleWidth = Math.max(2, Math.min(12, stepX * 0.66));

    // Horizontal gridlines & right Y-axis labels
    const gridRows = 5;
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    for (let i = 0; i <= gridRows; i++) {
      const ratio = i / gridRows;
      const y = padTop + ratio * chartHeight;
      const priceVal = maxPrice - ratio * priceSpan;

      ctx.strokeStyle = 'rgba(30, 41, 59, 0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(width - padRight, y);
      ctx.stroke();

      ctx.fillStyle = '#64748B';
      ctx.fillText(formatRawPrice(priceVal), width - padRight + 8, y);
    }

    // Time axis labels
    const timeStep = Math.max(1, Math.floor(data.length / 6));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i < data.length; i += timeStep) {
      const x = padLeft + i * stepX + stepX / 2;
      const dt = new Date(data[i].time);
      const label =
        interval === '4h' || interval === '1h'
          ? `${String(dt.getMonth() + 1).padStart(2, '0')}/${String(dt.getDate()).padStart(2, '0')} ${String(dt.getHours()).padStart(2, '0')}:00`
          : `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      ctx.fillStyle = '#64748B';
      ctx.fillText(label, x, height - padBottom + 8);
    }

    // AI Suggested Buy Zone shading
    if (showLevels && aiAnalysis && aiAnalysis.symbol === symbol) {
      const yLow = priceToY(aiAnalysis.suggestedBuyZoneLow);
      const yHigh = priceToY(aiAnalysis.suggestedBuyZoneHigh);
      const top = Math.min(yLow, yHigh);
      const zoneH = Math.max(4, Math.abs(yLow - yHigh));
      if (top >= padTop - 20 && top <= chartBottom + 20) {
        ctx.fillStyle = 'rgba(16, 185, 129, 0.08)';
        ctx.fillRect(padLeft, Math.max(padTop, top), chartWidth, Math.min(chartBottom - Math.max(padTop, top), zoneH));
      }
      const targetY = priceToY(aiAnalysis.suggestedSellTarget);
      if (targetY >= padTop && targetY <= chartBottom) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft, targetY);
        ctx.lineTo(width - padRight, targetY);
        ctx.stroke();
        ctx.fillStyle = '#F59E0B';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`AI Target ${formatRawPrice(aiAnalysis.suggestedSellTarget)}`, width - padRight - 6, targetY - 3);
        ctx.restore();
      }
    }

    // Bollinger Bands channel
    if (showBollinger && indicators) {
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < data.length; i++) {
        const x = padLeft + i * stepX + stepX / 2;
        const y = priceToY(indicators.bbUpper[startIdx + i] ?? data[i].close);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = data.length - 1; i >= 0; i--) {
        const x = padLeft + i * stepX + stepX / 2;
        const y = priceToY(indicators.bbLower[startIdx + i] ?? data[i].close);
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.05)';
      ctx.fill();

      // Upper & Lower BB lines
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.lineWidth = 1;
      for (const arr of [indicators.bbUpper, indicators.bbLower]) {
        ctx.beginPath();
        for (let i = 0; i < data.length; i++) {
          const x = padLeft + i * stepX + stepX / 2;
          const y = priceToY(arr[startIdx + i] ?? data[i].close);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // Support / Resistance & Open Spot Lot Profit Floors
    if (showLevels && indicators) {
      const drawLevelLine = (price: number, color: string, label: string, dashed = true) => {
        const y = priceToY(price);
        if (y < padTop || y > chartBottom) return;
        ctx.save();
        if (dashed) ctx.setLineDash([3, 3]);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(width - padRight, y);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`${label} ${formatRawPrice(price)}`, padLeft + 4, y - 2);
        ctx.restore();
      };

      drawLevelLine(indicators.supportLevel, 'rgba(16, 185, 129, 0.55)', 'Support');
      drawLevelLine(indicators.resistanceLevel, 'rgba(244, 63, 94, 0.55)', 'Resistance');

      for (const lot of symbolLots.slice(0, 3)) {
        drawLevelLine(lot.minProfitExitPrice, 'rgba(16, 185, 129, 0.85)', 'Floor', false);
        drawLevelLine(lot.targetSellPrice, 'rgba(251, 191, 36, 0.8)', 'TP High', true);
        if (lot.trailingStopPrice) {
          drawLevelLine(lot.trailingStopPrice, 'rgba(56, 189, 248, 0.85)', 'Trail SL', true);
        } else if (lot.stopLossPrice) {
          drawLevelLine(lot.stopLossPrice, 'rgba(244, 63, 94, 0.5)', 'SL Level', true);
        }
      }
    }

    // Volume bars
    const volBaseY = height - padBottom;
    for (let i = 0; i < data.length; i++) {
      const c = data[i];
      const x = padLeft + i * stepX + (stepX - candleWidth) / 2;
      const barH = maxVol > 0 ? (c.volume / maxVol) * volHeight : 0;
      const isUp = c.close >= c.open;
      ctx.fillStyle = isUp ? 'rgba(16, 185, 129, 0.25)' : 'rgba(244, 63, 94, 0.25)';
      ctx.fillRect(x, volBaseY - barH, candleWidth, barH);
    }

    // Candlesticks
    for (let i = 0; i < data.length; i++) {
      const c = data[i];
      const cx = padLeft + i * stepX + stepX / 2;
      const x = padLeft + i * stepX + (stepX - candleWidth) / 2;
      const isUp = c.close >= c.open;
      const color = isUp ? '#10B981' : '#F43F5E';

      const yHigh = priceToY(c.high);
      const yLow = priceToY(c.low);
      const yOpen = priceToY(c.open);
      const yClose = priceToY(c.close);

      // Wick
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      // Body
      const bodyTop = Math.min(yOpen, yClose);
      const bodyHeight = Math.max(1.5, Math.abs(yClose - yOpen));
      ctx.fillStyle = color;
      ctx.fillRect(x, bodyTop, candleWidth, bodyHeight);
    }

    // EMA 9 & EMA 21 lines
    if (showEma && indicators) {
      const drawLine = (series: number[], color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let i = 0; i < data.length; i++) {
          const val = series[startIdx + i];
          if (!Number.isFinite(val)) continue;
          const x = padLeft + i * stepX + stepX / 2;
          const y = priceToY(val);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      drawLine(indicators.ema9, '#F59E0B');
      drawLine(indicators.ema21, '#38BDF8');
    }

    // Plot recent Spot Orders (B / S markers) on matching candle timeframe
    const firstTime = data[0].time;
    const lastTime = data[data.length - 1].time;
    const candleSpanMs = data.length > 1 ? data[1].time - data[0].time : 60_000;

    for (const ord of symbolOrders) {
      if (ord.timestamp < firstTime - candleSpanMs || ord.timestamp > lastTime + candleSpanMs * 2) {
        continue;
      }
      // Find nearest candle
      let bestIdx = data.length - 1;
      let bestDiff = Infinity;
      for (let i = 0; i < data.length; i++) {
        const diff = Math.abs(data[i].time - ord.timestamp);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      const c = data[bestIdx];
      const cx = padLeft + bestIdx * stepX + stepX / 2;
      const isBuy = ord.side === 'BUY';
      const markerY = isBuy ? priceToY(c.low) + 12 : priceToY(c.high) - 12;

      ctx.save();
      ctx.fillStyle = isBuy ? '#10B981' : '#F59E0B';
      ctx.beginPath();
      ctx.arc(cx, Math.max(padTop + 8, Math.min(chartBottom - 8, markerY)), 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0B0F17';
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isBuy ? 'B' : 'S', cx, Math.max(padTop + 8, Math.min(chartBottom - 8, markerY)) + 0.5);
      ctx.restore();
    }

    // Live current price line & right tag
    const lastCandle = data[data.length - 1];
    const lastY = priceToY(lastCandle.close);
    const lastUp = lastCandle.close >= lastCandle.open;
    ctx.save();
    ctx.setLineDash([2, 2]);
    ctx.strokeStyle = lastUp ? 'rgba(16, 185, 129, 0.7)' : 'rgba(244, 63, 94, 0.7)';
    ctx.beginPath();
    ctx.moveTo(padLeft, lastY);
    ctx.lineTo(width - padRight, lastY);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = lastUp ? '#10B981' : '#F43F5E';
    ctx.fillRect(width - padRight + 2, lastY - 9, padRight - 6, 18);
    ctx.fillStyle = '#0B0F17';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(formatRawPrice(lastCandle.close), width - padRight + 6, lastY);

    // Crosshair hover
    if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < data.length) {
      const c = data[hoverIdx];
      const cx = padLeft + hoverIdx * stepX + stepX / 2;
      const cy = priceToY(c.close);

      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, padTop);
      ctx.lineTo(cx, height - padBottom);
      ctx.moveTo(padLeft, cy);
      ctx.lineTo(width - padRight, cy);
      ctx.stroke();
      ctx.restore();
    }
  }, [dimensions, visibleSlice, indicators, symbolLots, symbolOrders, aiAnalysis, showEma, showBollinger, showLevels, hoverIdx, interval, symbol]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || visibleSlice.data.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const padLeft = 14;
    const padRight = 76;
    const chartWidth = dimensions.width - padLeft - padRight;
    if (x < padLeft || x > dimensions.width - padRight) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.floor(((x - padLeft) / chartWidth) * visibleSlice.data.length);
    setHoverIdx(Math.max(0, Math.min(visibleSlice.data.length - 1, idx)));
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    setVisibleCount((prev) => {
      const delta = e.deltaY > 0 ? 8 : -8;
      return Math.max(24, Math.min(candles.length || 120, prev + delta));
    });
  };

  const activeCandle =
    hoverIdx !== null && visibleSlice.data[hoverIdx]
      ? visibleSlice.data[hoverIdx]
      : visibleSlice.data[visibleSlice.data.length - 1];
  const activeAbsIdx =
    hoverIdx !== null
      ? visibleSlice.startIdx + hoverIdx
      : Math.max(0, candles.length - 1);
  const activeRsi = indicators?.rsi14[activeAbsIdx];

  return (
    <div ref={containerRef} className="relative w-full h-[380px] lg:h-[430px] select-none bg-[#0D131F]">
      {/* OHLCV Crosshair HUD */}
      {activeCandle && (
        <div className="pointer-events-none absolute top-2 left-3 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-slate-300 bg-[#0D131F]/85 px-2 py-1 rounded border border-slate-800/80">
          <span className="text-slate-400">
            {new Date(activeCandle.time).toLocaleTimeString('en-US', {
              hour12: false,
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
          <span>
            O <span className="text-slate-100">{formatRawPrice(activeCandle.open)}</span>
          </span>
          <span>
            H <span className="text-emerald-400">{formatRawPrice(activeCandle.high)}</span>
          </span>
          <span>
            L <span className="text-rose-400">{formatRawPrice(activeCandle.low)}</span>
          </span>
          <span>
            C{' '}
            <span className={activeCandle.close >= activeCandle.open ? 'text-emerald-400' : 'text-rose-400'}>
              {formatRawPrice(activeCandle.close)}
            </span>
          </span>
          {Number.isFinite(activeRsi) && (
            <span>
              RSI(14) <span className="text-sky-300">{activeRsi?.toFixed(1)}</span>
            </span>
          )}
          {showEma && (
            <>
              <span className="text-amber-400">EMA9</span>
              <span className="text-sky-400">EMA21</span>
            </>
          )}
        </div>
      )}

      {/* Zoom Controls */}
      <div className="absolute top-2 right-20 z-10 flex items-center gap-1">
        <button
          type="button"
          onClick={() => setVisibleCount((prev) => Math.max(24, prev - 12))}
          className="px-2 py-0.5 text-xs font-mono bg-slate-900/90 hover:bg-slate-800 text-slate-300 border border-slate-700/80 rounded transition-colors"
          title="Zoom in"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => setVisibleCount((prev) => Math.min(candles.length || 120, prev + 12))}
          className="px-2 py-0.5 text-xs font-mono bg-slate-900/90 hover:bg-slate-800 text-slate-300 border border-slate-700/80 rounded transition-colors"
          title="Zoom out"
        >
          -
        </button>
      </div>

      {loading && candles.length === 0 ? (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-400">
          Loading live {symbol} {interval} spot candles...
        </div>
      ) : (
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
          onWheel={handleWheel}
          className="w-full h-full cursor-crosshair block"
        />
      )}
    </div>
  );
};
