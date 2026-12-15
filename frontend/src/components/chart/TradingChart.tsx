/**
 * Graphique bougies réutilisable (Terminal, Dashboard…).
 *
 * - S'abonne UNIQUEMENT aux bougies de son timeframe
 * - Mise à jour incrémentale (update) → pas de redessin, zoom conservé
 * - Taille automatique (ResizeObserver), couleurs selon le thème
 * - Légende OHLC au survol, niveaux de trade / S-R / FVG, RSI optionnel
 */
import { memo, useEffect, useRef, useState } from 'react'
import {
  createChart,
  ColorType,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
} from 'lightweight-charts'
import { useMarketStore, type OHLCCandle, type Timeframe } from '../../store/marketStore'
import { useSettings, type ChartPrefs, type ThemeMode } from '../../store/settingsStore'
import { calcBollinger, calcEMA, calcRSI, diffCandles, type LinePoint } from '../../utils/indicators'

const EMPTY: OHLCCandle[] = []

const PALETTE: Record<ThemeMode, {
  bg: string; text: string; grid: string; border: string
  up: string; down: string; ema20: string; ema50: string; bb: string; rsi: string
}> = {
  dark: {
    bg: 'transparent', text: '#71717a', grid: 'rgba(255,255,255,0.035)', border: 'rgba(255,255,255,0.08)',
    up: '#10b89a', down: '#f43f5e', ema20: '#60a5fa', ema50: '#f5a524', bb: 'rgba(161,161,170,0.45)', rsi: '#c084fc',
  },
  light: {
    bg: 'transparent', text: '#64748b', grid: 'rgba(15,23,42,0.05)', border: 'rgba(15,23,42,0.10)',
    up: '#0d9488', down: '#e11d48', ema20: '#2563eb', ema50: '#d97706', bb: 'rgba(100,116,139,0.45)', rsi: '#9333ea',
  },
}

export interface TradingChartProps {
  timeframe: Timeframe
  /** Hauteur fixe en px ; sinon remplit le conteneur parent */
  height?: number
  /** Version compacte (grille / miniatures) : pas d'axe temps, pas de légende */
  mini?: boolean
  /** Surcharge locale des préférences d'indicateurs */
  prefs?: Partial<ChartPrefs>
  className?: string
}

type Legend = { o: number; h: number; l: number; c: number; time: number } | null

function fmt(v: number) {
  const abs = Math.abs(v)
  return v.toFixed(abs >= 1000 ? 2 : abs >= 10 ? 3 : 4)
}

export const TradingChart = memo(function TradingChart({ timeframe, height, mini = false, prefs, className }: TradingChartProps) {
  const data        = useMarketStore(s => s.candles[timeframe] ?? EMPTY)
  const analysis    = useMarketStore(s => s.analysis)
  const theme       = useSettings(s => s.theme)
  const globalPrefs = useSettings(s => s.chart)
  const p: ChartPrefs = { ...globalPrefs, ...(mini ? { rsi: false, bollinger: false, fvg: false } : {}), ...prefs }

  const wrapRef   = useRef<HTMLDivElement>(null)
  const chartRef  = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const lineRefs  = useRef<Record<'ema20' | 'ema50' | 'bbUp' | 'bbLo' | 'rsi', ISeriesApi<'Line'> | null>>({
    ema20: null, ema50: null, bbUp: null, bbLo: null, rsi: null,
  })
  const loadedRef = useRef<OHLCCandle[] | null>(null)
  const linesRef  = useRef<IPriceLine[]>([])
  const [legend, setLegend] = useState<Legend>(null)

  // ── Création (par thème / mode) ────────────────────────────────────────────
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const c = PALETTE[theme]
    const chart = createChart(el, {
      width: el.clientWidth,
      height: height ?? el.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: c.bg },
        textColor: c.text,
        fontSize: mini ? 10 : 11,
        fontFamily: 'Inter, system-ui, sans-serif',
        // Attribution TradingView sur le graphique principal ; masquée sur les miniatures
        attributionLogo: !mini,
      },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      crosshair: { mode: mini ? CrosshairMode.Magnet : CrosshairMode.Normal },
      rightPriceScale: { borderColor: c.border, scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: {
        borderColor: c.border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: mini ? 3 : 6,
        visible: !mini,
      },
      handleScroll: !mini,
      handleScale: !mini,
    })
    candleRef.current = chart.addCandlestickSeries({
      upColor: c.up, downColor: c.down, borderUpColor: c.up, borderDownColor: c.down,
      wickUpColor: c.up, wickDownColor: c.down,
      priceLineVisible: true, lastValueVisible: true,
    })
    const line = (color: string, width: 1 | 2, style = LineStyle.Solid, extra = {}) =>
      chart.addLineSeries({ color, lineWidth: width, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...extra })
    lineRefs.current = {
      ema20: line(c.ema20, 1),
      ema50: line(c.ema50, 1),
      bbUp:  line(c.bb, 1, LineStyle.Dashed),
      bbLo:  line(c.bb, 1, LineStyle.Dashed),
      rsi:   line(c.rsi, 1, LineStyle.Solid, { priceScaleId: 'rsi', lastValueVisible: true }),
    }
    chart.priceScale('rsi').applyOptions({ scaleMargins: { top: 0.8, bottom: 0.02 }, borderColor: c.border })
    chartRef.current = chart
    loadedRef.current = null
    linesRef.current = []

    const onMove = (param: MouseEventParams) => {
      const bar = param.seriesData.get(candleRef.current!) as { open: number; high: number; low: number; close: number } | undefined
      setLegend(bar && param.time ? { o: bar.open, h: bar.high, l: bar.low, c: bar.close, time: param.time as number } : null)
    }
    if (!mini) chart.subscribeCrosshairMove(onMove)

    const ro = new ResizeObserver(() => {
      chart.applyOptions({ width: el.clientWidth, ...(height ? {} : { height: el.clientHeight }) })
    })
    ro.observe(el)

    return () => {
      ro.disconnect()
      if (!mini) chart.unsubscribeCrosshairMove(onMove)
      chart.remove()
      chartRef.current = null
      candleRef.current = null
    }
  }, [theme, mini, height])

  // ── Données (incrémental) ───────────────────────────────────────────────────
  useEffect(() => {
    const serie = candleRef.current
    const chart = chartRef.current
    if (!serie || !chart || data.length === 0) return
    const mode = diffCandles(loadedRef.current, data)
    if (mode === 'none') return
    const reset = mode === 'reset'
    loadedRef.current = data

    if (reset) {
      serie.setData(data.map(c => ({ time: c.time as Time, open: c.open, high: c.high, low: c.low, close: c.close })))
      chart.timeScale().fitContent()
    } else {
      const l = data[data.length - 1]
      serie.update({ time: l.time as Time, open: l.open, high: l.high, low: l.low, close: l.close })
    }
    pushLines(reset)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, theme, mini, height])

  // Changement de préférences → rechargement des lignes
  useEffect(() => {
    if (data.length) pushLines(true)
    chartRef.current?.priceScale('right').applyOptions({
      scaleMargins: { top: 0.08, bottom: p.rsi ? 0.25 : 0.08 },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.ema, p.bollinger, p.rsi, theme, mini, height])

  function pushLines(reset: boolean) {
    const r = lineRefs.current
    const set = (s: ISeriesApi<'Line'> | null, on: boolean, pts: () => LinePoint[]) => {
      if (!s) return
      if (!on) { if (reset) s.setData([]); return }
      const points = pts()
      if (reset) s.setData(points)
      else if (points.length) s.update(points[points.length - 1])
    }
    set(r.ema20, p.ema, () => calcEMA(data, 20))
    set(r.ema50, p.ema, () => calcEMA(data, 50))
    const bb = p.bollinger ? calcBollinger(data) : null
    set(r.bbUp, p.bollinger, () => bb!.upper)
    set(r.bbLo, p.bollinger, () => bb!.lower)
    set(r.rsi, p.rsi, () => calcRSI(data))
  }

  // ── Niveaux : entrée / TP / SL, S/R, FVG ───────────────────────────────────
  const position = analysis?.position
  const tfInd    = analysis?.timeframes?.[timeframe]?.indicators
  const fvgs     = analysis?.fvgs
  useEffect(() => {
    const serie = candleRef.current
    if (!serie) return
    linesRef.current.forEach(l => serie.removePriceLine(l))
    linesRef.current = []
    const add = (price: number | null | undefined, color: string, title: string, style = LineStyle.Dashed, width: 1 | 2 = 1) => {
      if (price == null || !Number.isFinite(price)) return
      linesRef.current.push(serie.createPriceLine({
        price, color, lineWidth: width, lineStyle: style, axisLabelVisible: !mini, title: mini ? '' : title,
      }))
    }
    if (p.tradeLevels && position) {
      add(position.entry_price, '#a1a1aa', 'Entrée', LineStyle.Solid)
      add(position.take_profit, PALETTE[theme].up, 'TP', LineStyle.Dashed, 2)
      add(position.stop_loss,   PALETTE[theme].down, 'SL', LineStyle.Dashed, 2)
    }
    if (p.supportResistance && tfInd) {
      add(tfInd.support,    '#60a5fa', 'S', LineStyle.Dotted)
      add(tfInd.resistance, '#fb923c', 'R', LineStyle.Dotted)
    }
    if (p.fvg && fvgs) {
      fvgs.filter(f => !f.filled).slice(0, 3).forEach(f =>
        add(f.midpoint, f.direction === 'bullish' ? '#a855f7' : '#ec4899', `FVG M15`, LineStyle.SparseDotted))
    }
  }, [position, tfInd, fvgs, p.tradeLevels, p.supportResistance, p.fvg, mini, theme, height])

  const last = data[data.length - 1]
  const shown = legend ?? (last ? { o: last.open, h: last.high, l: last.low, c: last.close, time: last.time } : null)
  const up = shown ? shown.c >= shown.o : true

  return (
    <div className={`relative w-full ${height ? '' : 'h-full'} ${className ?? ''}`} style={height ? { height } : undefined}>
      <div ref={wrapRef} className="absolute inset-0" />
      {!mini && shown && (
        <div className="absolute left-2 top-2 z-10 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono pointer-events-none select-none"
          style={{ color: 'var(--text-muted)' }}>
          {(['o', 'h', 'l', 'c'] as const).map(k => (
            <span key={k}>
              {k.toUpperCase()} <span style={{ color: up ? 'var(--color-up)' : 'var(--color-down)' }}>{fmt(shown[k])}</span>
            </span>
          ))}
          {p.ema && <span style={{ color: PALETTE[theme].ema20 }}>EMA20</span>}
          {p.ema && <span style={{ color: PALETTE[theme].ema50 }}>EMA50</span>}
          {p.rsi && <span style={{ color: PALETTE[theme].rsi }}>RSI14</span>}
        </div>
      )}
      {data.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="h-full w-full animate-pulse rounded-xl" style={{ background: 'var(--bg-stat)' }} />
        </div>
      )}
    </div>
  )
})
