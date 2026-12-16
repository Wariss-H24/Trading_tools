/**
 * Préférences utilisateur — persistées dans localStorage.
 * Lu par : thème (App), graphiques (TradingChart / Terminal), notifications, Paramètres.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Timeframe } from './marketStore'
import type { LotSpec } from '../utils/lots'

export type ThemeMode = 'dark' | 'light'
export type TerminalLayout = 'focus' | 'grid'

export interface ChartPrefs {
  ema: boolean
  bollinger: boolean
  fvg: boolean
  supportResistance: boolean
  tradeLevels: boolean   // entrée / TP / SL sur le graphique
  rsi: boolean
}

export type StrategyKey =
  | 'trend_pullback' | 'breakout_retest' | 'multi_timeframe'
  | 'volatility_breakout' | 'smc' | 'p2dro'
export const STRATEGY_KEYS: StrategyKey[] = [
  'trend_pullback', 'breakout_retest', 'multi_timeframe', 'volatility_breakout', 'smc', 'p2dro',
]

/** Consensus des stratégies — envoyé au backend (POST /settings/strategies). */
export interface StrategySettings {
  enabled: Record<StrategyKey, boolean>
  weights: Record<StrategyKey, number>
  min_consensus: number     // 3..6 — stratégies d'accord minimum
  min_score: number         // 75..95 — score minimum pour entrer
  strict: boolean           // pas de signal sans validation des stratégies
  proximity_atr: number     // 0.25..3 — prix cible « proche » à moins de N ATR M15
  min_rr: number            // 1..5 — ratio gain / risque minimum du TP (1:2 par défaut)
}

// Mêmes bornes que backend/app/analysis/strategies/config.py
export const STRATEGY_LIMITS = {
  consensus: { min: 3, max: STRATEGY_KEYS.length },
  score: { min: 75, max: 95 },
  weight: { min: 0.5, max: 3 },
  proximity: { min: 0.25, max: 3 },
  rr: { min: 1, max: 5 },
  minEnabled: 3,
} as const

export interface SettingsState {
  theme: ThemeMode
  chart: ChartPrefs
  terminalLayout: TerminalLayout
  terminalTimeframe: Timeframe
  notifications: {
    signals: boolean
    positions: boolean
    minConfidence: number     // % minimum pour notifier un signal
    pendingLevels: boolean    // prix cible d'attente devenu proche
  }
  sound: {
    enabled: boolean
    volume: number            // 0..1
  }
  risk: {
    riskPerTradePct: number   // % du capital risqué par trade (calculateur)
  }
  strategies: StrategySettings
  /** Volumes MT5 modifiés par l'utilisateur (par symbole), fusionnés avec utils/lots.ts */
  lotSpecs: Record<string, Partial<LotSpec>>

  setTheme: (t: ThemeMode) => void
  toggleTheme: () => void
  setChart: (patch: Partial<ChartPrefs>) => void
  setTerminalLayout: (l: TerminalLayout) => void
  setTerminalTimeframe: (tf: Timeframe) => void
  setNotifications: (patch: Partial<SettingsState['notifications']>) => void
  setSound: (patch: Partial<SettingsState['sound']>) => void
  setRisk: (patch: Partial<SettingsState['risk']>) => void
  setStrategies: (patch: Partial<StrategySettings>) => void
  setLotSpec: (symbol: string, patch: Partial<LotSpec> | null) => void
  importSettings: (data: Partial<PersistedSettings>) => void
  reset: () => void
}

export type PersistedSettings = Pick<SettingsState,
  'theme' | 'chart' | 'terminalLayout' | 'terminalTimeframe' | 'notifications' | 'sound' | 'risk' | 'strategies' | 'lotSpecs'>

const legacyTheme = (): ThemeMode =>
  (typeof localStorage !== 'undefined' && localStorage.getItem('theme') === 'light') ? 'light' : 'dark'

export const DEFAULT_SETTINGS: PersistedSettings = {
  theme: 'dark',
  chart: { ema: true, bollinger: true, fvg: true, supportResistance: true, tradeLevels: true, rsi: false },
  terminalLayout: 'focus',
  terminalTimeframe: '5min',
  notifications: { signals: true, positions: true, minConfidence: 60, pendingLevels: true },
  sound: { enabled: true, volume: 0.6 },
  risk: { riskPerTradePct: 1 },
  strategies: {
    // P2dro désactivée par défaut (remplacée par SMC et Cassure de volatilité)
    enabled: { trend_pullback: true, breakout_retest: true, multi_timeframe: true, volatility_breakout: true, smc: true, p2dro: false },
    weights: { trend_pullback: 1, breakout_retest: 1, multi_timeframe: 1, volatility_breakout: 1, smc: 1, p2dro: 1 },
    min_consensus: 3,
    min_score: 80,
    strict: true,
    proximity_atr: 1,
    min_rr: 2,
  },
  lotSpecs: {},
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Fusionne et borne des réglages de stratégies (import, ancienne version…). */
export function sanitizeStrategies(base: StrategySettings, patch?: Partial<StrategySettings>): StrategySettings {
  const p = patch ?? {}
  const enabled = { ...base.enabled, ...(p.enabled ?? {}) }
  const nEnabled = STRATEGY_KEYS.filter(k => enabled[k]).length
  const weights = { ...base.weights, ...(p.weights ?? {}) }
  for (const k of STRATEGY_KEYS) {
    weights[k] = clamp(Number(weights[k]) || 1, STRATEGY_LIMITS.weight.min, STRATEGY_LIMITS.weight.max)
  }
  return {
    enabled: nEnabled >= STRATEGY_LIMITS.minEnabled ? enabled : base.enabled,
    weights,
    min_consensus: clamp(Math.round(Number(p.min_consensus ?? base.min_consensus)),
      STRATEGY_LIMITS.consensus.min, STRATEGY_LIMITS.consensus.max),
    min_score: clamp(Math.round(Number(p.min_score ?? base.min_score)),
      STRATEGY_LIMITS.score.min, STRATEGY_LIMITS.score.max),
    strict: typeof p.strict === 'boolean' ? p.strict : base.strict,
    proximity_atr: Math.round(clamp(Number(p.proximity_atr ?? base.proximity_atr) || 1,
      STRATEGY_LIMITS.proximity.min, STRATEGY_LIMITS.proximity.max) * 100) / 100,
    min_rr: Math.round(clamp(Number(p.min_rr ?? base.min_rr) || 2,
      STRATEGY_LIMITS.rr.min, STRATEGY_LIMITS.rr.max) * 100) / 100,
  }
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      theme: legacyTheme(),

      setTheme: (theme) => set({ theme }),
      toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),
      setChart: (patch) => set((s) => ({ chart: { ...s.chart, ...patch } })),
      setTerminalLayout: (terminalLayout) => set({ terminalLayout }),
      setTerminalTimeframe: (terminalTimeframe) => set({ terminalTimeframe }),
      setNotifications: (patch) => set((s) => ({ notifications: { ...s.notifications, ...patch } })),
      setSound: (patch) => set((s) => ({ sound: { ...s.sound, ...patch } })),
      setRisk: (patch) => set((s) => ({ risk: { ...s.risk, ...patch } })),
      setStrategies: (patch) => set((s) => ({ strategies: sanitizeStrategies(s.strategies, patch) })),
      setLotSpec: (symbol, patch) => set((s) => {
        const next = { ...s.lotSpecs }
        if (patch === null) delete next[symbol]
        else next[symbol] = { ...(next[symbol] ?? {}), ...patch }
        return { lotSpecs: next }
      }),
      importSettings: (data) => set((s) => ({
        theme: data.theme === 'light' || data.theme === 'dark' ? data.theme : s.theme,
        chart: { ...s.chart, ...(data.chart ?? {}) },
        terminalLayout: data.terminalLayout ?? s.terminalLayout,
        terminalTimeframe: data.terminalTimeframe ?? s.terminalTimeframe,
        notifications: { ...s.notifications, ...(data.notifications ?? {}) },
        sound: { ...s.sound, ...(data.sound ?? {}) },
        risk: { ...s.risk, ...(data.risk ?? {}) },
        strategies: sanitizeStrategies(s.strategies, data.strategies),
        lotSpecs: data.lotSpecs && typeof data.lotSpecs === 'object' ? data.lotSpecs : s.lotSpecs,
      })),
      reset: () => set({ ...DEFAULT_SETTINGS }),
    }),
    {
      name: 'tt-settings',
      // v2 : passage à 6 stratégies → les anciens réglages de stratégies sont remplacés
      version: 2,
      migrate: (persisted, version) => {
        const p = { ...((persisted ?? {}) as Partial<PersistedSettings>) }
        if (version < 2) delete p.strategies
        return p as PersistedSettings
      },
      partialize: (s): PersistedSettings => ({
        theme: s.theme, chart: s.chart, terminalLayout: s.terminalLayout,
        terminalTimeframe: s.terminalTimeframe, notifications: s.notifications,
        sound: s.sound, risk: s.risk, strategies: s.strategies, lotSpecs: s.lotSpecs,
      }),
      // Nouvelles clés ajoutées plus tard → fusion profonde avec les défauts
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<PersistedSettings>
        return {
          ...current,
          ...p,
          chart: { ...current.chart, ...(p.chart ?? {}) },
          notifications: { ...current.notifications, ...(p.notifications ?? {}) },
          sound: { ...current.sound, ...(p.sound ?? {}) },
          risk: { ...current.risk, ...(p.risk ?? {}) },
          strategies: sanitizeStrategies(current.strategies, p.strategies),
          lotSpecs: p.lotSpecs ?? {},
        }
      },
    },
  ),
)
