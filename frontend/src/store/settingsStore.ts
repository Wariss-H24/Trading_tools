/**
 * Préférences utilisateur — persistées dans localStorage.
 * Lu par : thème (App), graphiques (TradingChart / Terminal), notifications, Paramètres.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Timeframe } from './marketStore'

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

export interface SettingsState {
  theme: ThemeMode
  chart: ChartPrefs
  terminalLayout: TerminalLayout
  terminalTimeframe: Timeframe
  notifications: {
    signals: boolean
    positions: boolean
    minConfidence: number     // % minimum pour notifier un signal
  }
  sound: {
    enabled: boolean
    volume: number            // 0..1
  }
  risk: {
    riskPerTradePct: number   // % du capital risqué par trade (calculateur)
  }

  setTheme: (t: ThemeMode) => void
  toggleTheme: () => void
  setChart: (patch: Partial<ChartPrefs>) => void
  setTerminalLayout: (l: TerminalLayout) => void
  setTerminalTimeframe: (tf: Timeframe) => void
  setNotifications: (patch: Partial<SettingsState['notifications']>) => void
  setSound: (patch: Partial<SettingsState['sound']>) => void
  setRisk: (patch: Partial<SettingsState['risk']>) => void
  importSettings: (data: Partial<PersistedSettings>) => void
  reset: () => void
}

export type PersistedSettings = Pick<SettingsState,
  'theme' | 'chart' | 'terminalLayout' | 'terminalTimeframe' | 'notifications' | 'sound' | 'risk'>

const legacyTheme = (): ThemeMode =>
  (typeof localStorage !== 'undefined' && localStorage.getItem('theme') === 'light') ? 'light' : 'dark'

export const DEFAULT_SETTINGS: PersistedSettings = {
  theme: 'dark',
  chart: { ema: true, bollinger: true, fvg: true, supportResistance: true, tradeLevels: true, rsi: false },
  terminalLayout: 'focus',
  terminalTimeframe: '5min',
  notifications: { signals: true, positions: true, minConfidence: 60 },
  sound: { enabled: true, volume: 0.6 },
  risk: { riskPerTradePct: 1 },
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
      importSettings: (data) => set((s) => ({
        theme: data.theme === 'light' || data.theme === 'dark' ? data.theme : s.theme,
        chart: { ...s.chart, ...(data.chart ?? {}) },
        terminalLayout: data.terminalLayout ?? s.terminalLayout,
        terminalTimeframe: data.terminalTimeframe ?? s.terminalTimeframe,
        notifications: { ...s.notifications, ...(data.notifications ?? {}) },
        sound: { ...s.sound, ...(data.sound ?? {}) },
        risk: { ...s.risk, ...(data.risk ?? {}) },
      })),
      reset: () => set({ ...DEFAULT_SETTINGS }),
    }),
    {
      name: 'tt-settings',
      version: 1,
      partialize: (s): PersistedSettings => ({
        theme: s.theme, chart: s.chart, terminalLayout: s.terminalLayout,
        terminalTimeframe: s.terminalTimeframe, notifications: s.notifications,
        sound: s.sound, risk: s.risk,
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
        }
      },
    },
  ),
)
