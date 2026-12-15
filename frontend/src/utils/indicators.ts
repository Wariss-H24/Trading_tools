/**
 * Indicateurs calculés côté frontend pour l'affichage des graphiques.
 * O(n) — Bollinger utilise des sommes glissantes au lieu de re-slicer.
 */
import type { Time } from 'lightweight-charts'
import type { OHLCCandle } from '../store/marketStore'

export type LinePoint = { time: Time; value: number }

const round = (v: number) => Math.round(v * 10000) / 10000

export function calcEMA(data: OHLCCandle[], period: number): LinePoint[] {
  if (data.length < period) return []
  const k = 2 / (period + 1)
  let ema = 0
  for (let i = 0; i < period; i++) ema += data[i].close
  ema /= period
  const out: LinePoint[] = [{ time: data[period - 1].time as Time, value: round(ema) }]
  for (let i = period; i < data.length; i++) {
    ema = data[i].close * k + ema * (1 - k)
    out.push({ time: data[i].time as Time, value: round(ema) })
  }
  return out
}

export function calcBollinger(data: OHLCCandle[], period = 20, mult = 2) {
  const upper: LinePoint[] = []
  const lower: LinePoint[] = []
  let sum = 0
  let sumSq = 0
  for (let i = 0; i < data.length; i++) {
    const c = data[i].close
    sum += c
    sumSq += c * c
    if (i >= period) {
      const old = data[i - period].close
      sum -= old
      sumSq -= old * old
    }
    if (i >= period - 1) {
      const mean = sum / period
      const std = Math.sqrt(Math.max(0, sumSq / period - mean * mean))
      upper.push({ time: data[i].time as Time, value: round(mean + mult * std) })
      lower.push({ time: data[i].time as Time, value: round(mean - mult * std) })
    }
  }
  return { upper, lower }
}

export function calcRSI(data: OHLCCandle[], period = 14): LinePoint[] {
  if (data.length <= period) return []
  let gain = 0
  let loss = 0
  for (let i = 1; i <= period; i++) {
    const d = data[i].close - data[i - 1].close
    if (d >= 0) gain += d
    else loss -= d
  }
  gain /= period
  loss /= period
  const out: LinePoint[] = []
  const push = (i: number) =>
    out.push({ time: data[i].time as Time, value: round(loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)) })
  push(period)
  for (let i = period + 1; i < data.length; i++) {
    const d = data[i].close - data[i - 1].close
    gain = (gain * (period - 1) + Math.max(d, 0)) / period
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period
    push(i)
  }
  return out
}

/**
 * Détermine comment pousser une nouvelle liste de bougies dans une série :
 *  - 'update' : seule la dernière bougie a changé (ou une seule a été ajoutée)
 *  - 'reset'  : tout le reste (premier chargement, changement de TF/actif…)
 */
export function diffCandles(prev: OHLCCandle[] | null, next: OHLCCandle[]): 'none' | 'update' | 'reset' {
  if (prev === next) return 'none'
  if (!prev || prev.length === 0 || next.length === 0) return next.length ? 'reset' : 'none'
  const prevLast = prev[prev.length - 1].time
  const nextLast = next[next.length - 1].time
  // Même début (bougie modifiée ou +1 bougie) ou fenêtre glissante (-1 au début, +1 à la fin)
  const sameStart = prev[0].time === next[0].time && (next.length === prev.length || next.length === prev.length + 1)
  const slid      = prev.length > 1 && prev[1].time === next[0].time && next.length === prev.length
  if (!sameStart && !slid) return 'reset'
  if (nextLast === prevLast) return 'update'
  // Exactement une nouvelle bougie après l'ancienne dernière
  return nextLast > prevLast && next[next.length - 2]?.time === prevLast ? 'update' : 'reset'
}
