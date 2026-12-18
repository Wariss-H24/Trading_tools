/**
 * Paramètres : apparence, marché & risque, volumes MT5, stratégies, graphiques, notifications & son,
 * sauvegarde (export / import / réinitialisation), état du système.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useMarketStore } from '../store/marketStore'
import {
  useSettings, DEFAULT_SETTINGS, STRATEGY_KEYS, STRATEGY_LIMITS,
  type ChartPrefs, type PersistedSettings, type StrategyKey,
} from '../store/settingsStore'
import { useStrategySyncStatus } from '../hooks/useStrategySync'
import { AssetSelector } from '../components/AssetSelector'
import { CapitalSettings } from '../components/CapitalSettings'
import { playBeep } from '../hooks/useNotifications'
import { API_URL, apiFetch, getAccessKey, setAccessKey } from '../utils/api'
import { changeSymbol } from '../utils/assets'
import { LotSpecsSection } from '../components/settings/LotSpecsSection'

// ── Briques UI ────────────────────────────────────────────────────────────────
function Section({ id, title, desc, children }: { id: string; title: string; desc?: string; children: ReactNode }) {
  return (
    <section id={id} className="surface-solid p-5 sm:p-6 scroll-mt-20">
      <div className="mb-5">
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>{title}</h2>
        {desc && <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>{desc}</p>}
      </div>
      <div className="space-y-1">{children}</div>
    </section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6 py-3"
      style={{ borderTop: '1px solid var(--border-subtle)' }}>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{label}</p>
        {hint && <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className="relative w-11 h-6 rounded-full transition-colors"
      style={{ background: checked ? 'var(--accent)' : 'var(--border-strong)' }}>
      <span className="keep-white absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform"
        style={{ transform: checked ? 'translateX(20px)' : 'none' }} />
    </button>
  )
}

function Slider({ value, min, max, step, onChange, format, label }: {
  value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string; label: string
}) {
  return (
    <div className="flex items-center gap-3">
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label}
        onChange={e => onChange(Number(e.target.value))}
        className="w-40 accent-emerald-400" />
      <span className="w-14 text-right font-mono text-sm tabular-nums" style={{ color: 'var(--text-primary)' }}>{format(value)}</span>
    </div>
  )
}

// ── Sections ──────────────────────────────────────────────────────────────────
const CHART_ITEMS: { key: keyof ChartPrefs; label: string; hint: string }[] = [
  { key: 'ema',               label: 'Moyennes mobiles (EMA 20 / 50)', hint: 'Tendance de fond sur chaque graphique' },
  { key: 'bollinger',         label: 'Bandes de Bollinger',            hint: 'Zones de surachat / survente' },
  { key: 'rsi',               label: 'RSI 14',                         hint: 'Panneau oscillateur sous les bougies' },
  { key: 'supportResistance', label: 'Supports / Résistances',         hint: 'Niveaux calculés par le moteur, par timeframe' },
  { key: 'tradeLevels',       label: 'Niveaux de trade',               hint: "Entrée, Take Profit et Stop Loss du plan en cours" },
  { key: 'fvg',               label: 'Fair Value Gaps (M15)',          hint: 'Zones de déséquilibre non comblées' },
]

const STRATEGY_INFO: Record<StrategyKey, { label: string; hint: string }> = {
  trend_pullback:      { label: 'Trend + Pullback',     hint: 'Tendance EMA50/200 + ADX, repli sur EMA20 puis rejet, engulfing ou inside bar (active dès 80/100)' },
  breakout_retest:     { label: 'Breakout + Retest',    hint: 'Cassure d’un niveau clé H4/H1 puis retest confirmé (active dès 85/100)' },
  multi_timeframe:     { label: 'Multi-TF H1/M15/M5',   hint: 'Alignement H1 → M15 → déclencheur M5 (MACD, RSI 50) (active dès 70/100)' },
  volatility_breakout: { label: 'Cassure de volatilité', hint: 'Sortie du canal Donchian 20 avec expansion de l’ATR après compression (active dès 80/100)' },
  smc:                 { label: 'Smart Money (SMC)',    hint: 'Balayage de liquidité → BOS/CHoCH → retour dans le FVG ou l’order block (active dès 80/100)' },
  p2dro:               { label: 'P2dro',                hint: 'Pin bar + ligne de tendance + divergence RSI — désactivée par défaut (active dès 75/100)' },
}
const WEIGHTS = [0.5, 1, 1.5, 2, 3]
const PROXIMITY_STEPS = [0.5, 1, 1.5, 2]
const RR_STEPS = [1.5, 2, 3]

function SyncBadge() {
  const { status, error } = useStrategySyncStatus()
  const isConnected = useMarketStore(st => st.isConnected)
  const [text, color] =
    !isConnected        ? ['En attente du serveur — appliqué à la reconnexion', 'var(--text-muted)'] :
    status === 'saving' ? ['Envoi au serveur…', 'var(--text-muted)'] :
    status === 'saved'  ? ['✓ Appliqué au moteur d’analyse', 'var(--accent)'] :
    status === 'error'  ? [`Non appliqué : ${error}`, 'var(--color-down)'] :
                          ['', 'var(--text-muted)']
  if (!text) return null
  return <p className="text-xs font-medium" role="status" style={{ color }}>{text}</p>
}

function StrategySection() {
  const { cfg, set } = useSettings(useShallow(st => ({ cfg: st.strategies, set: st.setStrategies })))
  const nEnabled = STRATEGY_KEYS.filter(k => cfg.enabled[k]).length
  const need = Math.min(cfg.min_consensus, nEnabled)

  return (
    <Section id="strategies" title="Stratégies"
      desc="Règles qui décident si un signal est assez solide pour entrer. Les minimums sont volontairement élevés : moins de signaux, mais plus fiables.">
      <div className="pb-3"><SyncBadge /></div>

      <Row label="Consensus minimum"
        hint={need < cfg.min_consensus
          ? `Plafonné à ${need}/${nEnabled} car une stratégie est ignorée : toutes les stratégies actives doivent être d’accord`
          : cfg.min_consensus >= nEnabled
            ? `Unanimité : les ${nEnabled} stratégies actives doivent être d’accord — signaux très rares`
            : `${cfg.min_consensus} stratégies sur ${nEnabled} doivent indiquer la même direction (3 recommandé)`}>
        <div className="seg" role="group" aria-label="Consensus minimum">
          {Array.from({ length: Math.max(nEnabled, STRATEGY_LIMITS.consensus.min) - STRATEGY_LIMITS.consensus.min + 1 },
            (_, i) => STRATEGY_LIMITS.consensus.min + i).map(n => (
            <button key={n} aria-pressed={cfg.min_consensus === n} onClick={() => set({ min_consensus: n })}>
              {n} sur {nEnabled}
            </button>
          ))}
        </div>
      </Row>

      <Row label="Score minimum pour entrer"
        hint={`Score du consensus après bonus/malus. Plancher : ${STRATEGY_LIMITS.score.min} — 80 recommandé`}>
        <Slider label="Score minimum" value={cfg.min_score}
          min={STRATEGY_LIMITS.score.min} max={STRATEGY_LIMITS.score.max} step={1}
          onChange={v => set({ min_score: v })} format={v => `${v}`} />
      </Row>

      <Row label="Ratio gain / risque minimum"
        hint={`Le Take Profit est placé au moins à ${cfg.min_rr.toLocaleString('fr-FR')} fois la distance du Stop Loss. Il suffit de gagner ${Math.round(100 / (1 + cfg.min_rr))} % des trades pour ne pas perdre d'argent. 1:2 recommandé ; plus haut = TP plus loin, atteint moins souvent.`}>
        <div className="seg" role="group" aria-label="Ratio gain / risque minimum">
          {RR_STEPS.map(v => (
            <button key={v} aria-pressed={cfg.min_rr === v} onClick={() => set({ min_rr: v })}>
              1:{v.toLocaleString('fr-FR')}
            </button>
          ))}
        </div>
      </Row>

      <Row label="Mode strict"
        hint={cfg.strict
          ? 'Aucun signal tant que le consensus et le score minimum ne sont pas atteints'
          : 'Le vote des timeframes peut produire un signal même sans consensus des stratégies'}>
        <Switch label="Mode strict" checked={cfg.strict} onChange={v => set({ strict: v })} />
      </Row>

      <div className="pt-4 pb-1" style={{ borderTop: '1px solid var(--border-subtle)' }}>
        <p className="section-label">Stratégies et poids</p>
        <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
          Le poids compte dans la moyenne du score et départage BUY / SELL. Au moins {STRATEGY_LIMITS.minEnabled} stratégies restent actives.
        </p>
      </div>
      {STRATEGY_KEYS.map(k => {
        const on = cfg.enabled[k]
        const locked = on && nEnabled <= STRATEGY_LIMITS.minEnabled
        return (
          <Row key={k} label={STRATEGY_INFO[k].label} hint={STRATEGY_INFO[k].hint}>
            <div className="flex items-center gap-3">
              <div className="seg" role="group" aria-label={`Poids ${STRATEGY_INFO[k].label}`}
                style={{ opacity: on ? 1 : 0.4 }}>
                {WEIGHTS.map(w => (
                  <button key={w} aria-pressed={cfg.weights[k] === w} disabled={!on}
                    onClick={() => set({ weights: { ...cfg.weights, [k]: w } })}>
                    ×{w}
                  </button>
                ))}
              </div>
              <span title={locked ? `Minimum ${STRATEGY_LIMITS.minEnabled} stratégies actives` : undefined}
                style={{ opacity: locked ? 0.5 : 1, pointerEvents: locked ? 'none' : undefined }}>
                <Switch label={`Activer ${STRATEGY_INFO[k].label}`} checked={on}
                  onChange={v => set({ enabled: { ...cfg.enabled, [k]: v } })} />
              </span>
            </div>
          </Row>
        )
      })}

      <div className="pt-3 flex justify-end" style={{ borderTop: '1px solid var(--border-subtle)' }}>
        <button onClick={() => set(DEFAULT_SETTINGS.strategies)}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg"
          style={{ color: 'var(--text-secondary)', background: 'var(--bg-stat)', border: '1px solid var(--border-base)' }}>
          Valeurs recommandées
        </button>
      </div>
    </Section>
  )
}

function NotificationPermissionRow() {
  const supported = typeof window !== 'undefined' && 'Notification' in window
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(supported ? Notification.permission : 'unsupported')
  const label = { granted: 'Autorisées', denied: 'Bloquées par le navigateur', default: 'Non demandées', unsupported: 'Non supportées' }[perm]
  return (
    <Row label="Notifications du navigateur" hint={perm === 'denied' ? 'Réautorisez-les dans les réglages du site de votre navigateur.' : undefined}>
      <div className="flex items-center gap-3">
        <span className={`chip ${perm === 'granted' ? 'chip-success' : perm === 'denied' ? 'chip-danger' : ''}`}>{label}</span>
        {perm === 'default' && (
          <button className="btn py-1.5 text-xs" onClick={async () => setPerm(await Notification.requestPermission())}>Autoriser</button>
        )}
      </div>
    </Row>
  )
}

function AccessKeyRow() {
  const [key, setKey] = useState(getAccessKey)
  const [state, setState] = useState<'idle' | 'checking' | 'ok' | 'refused' | 'offline'>('idle')
  const save = async () => {
    setAccessKey(key.trim())
    setState('checking')
    try {
      const res = await apiFetch('/account/status')
      setState(res.ok ? 'ok' : 'refused')
    } catch {
      setState('offline')
    }
  }
  const msg = { idle: null, checking: '…', ok: 'Accès autorisé', refused: 'Clé refusée', offline: 'Serveur injoignable' }[state]
  return (
    <Row label="Clé d'accès du serveur"
      hint="Nécessaire seulement si le serveur est en ligne (APP_ACCESS_KEY). Gardée dans ce navigateur, jamais exportée.">
      <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); void save() }}>
        <input type="password" autoComplete="off" value={key} onChange={e => { setKey(e.target.value); setState('idle') }}
          className="input-base w-48" aria-label="Clé d'accès du serveur" placeholder="Aucune" />
        <button type="submit" className="btn py-2 text-xs">Enregistrer</button>
        {msg && <span role="status" className={`chip ${state === 'ok' ? 'chip-success' : state === 'checking' ? '' : 'chip-danger'}`}>{msg}</span>}
      </form>
    </Row>
  )
}

type Health = { deriv_connected: boolean; clients_connected: number; ticks_stored: number; candles: Record<string, number> }

function SystemStatus() {
  const isConnected = useMarketStore(s => s.isConnected)
  const [health, setHealth] = useState<Health | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => {
    let alive = true
    const load = () => fetch(`${API_URL}/health`).then(r => r.json()).then(h => { if (alive) { setHealth(h); setErr(false) } }).catch(() => alive && setErr(true))
    load()
    const t = setInterval(load, 10_000)
    return () => { alive = false; clearInterval(t) }
  }, [])
  const Stat = ({ k, v, ok }: { k: string; v: ReactNode; ok?: boolean }) => (
    <div className="stat-cell">
      <p className="stat-label">{k}</p>
      <p className="stat-value text-sm" style={ok === undefined ? undefined : { color: ok ? 'var(--color-up)' : 'var(--color-down)' }}>{v}</p>
    </div>
  )
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3" style={{ borderTop: '1px solid var(--border-subtle)' }}>
      <Stat k="Flux temps réel" v={isConnected ? 'Connecté' : 'Déconnecté'} ok={isConnected} />
      <Stat k="Serveur → Deriv" v={err ? 'Injoignable' : health ? (health.deriv_connected ? 'Connecté' : 'Déconnecté') : '…'} ok={err ? false : health?.deriv_connected} />
      <Stat k="Ticks en mémoire" v={health?.ticks_stored ?? '—'} />
      <Stat k="Clients connectés" v={health?.clients_connected ?? '—'} />
      {health && Object.entries(health.candles).map(([tf, n]) => <Stat key={tf} k={`Bougies ${tf}`} v={n} />)}
    </div>
  )
}

// ── Vue ───────────────────────────────────────────────────────────────────────
export function SettingsView() {
  const s = useSettings(useShallow(st => ({
    theme: st.theme, setTheme: st.setTheme,
    chart: st.chart, setChart: st.setChart,
    layout: st.terminalLayout, setLayout: st.setTerminalLayout,
    notifications: st.notifications, setNotifications: st.setNotifications,
    sound: st.sound, setSound: st.setSound,
    risk: st.risk, setRisk: st.setRisk,
    proximityAtr: st.strategies.proximity_atr, setStrategies: st.setStrategies,
    importSettings: st.importSettings, reset: st.reset,
  })))
  const { baseAmount, setCurrentSymbol } = useMarketStore(useShallow(st => ({ baseAmount: st.baseAmount, setCurrentSymbol: st.setCurrentSymbol })))
  const fileRef = useRef<HTMLInputElement>(null)
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2500)
    return () => clearTimeout(t)
  }, [toast])

  const exportSettings = () => {
    const { currentSymbol, baseAmount: amount } = useMarketStore.getState()
    const st = useSettings.getState()
    const data: PersistedSettings & { market: { currentSymbol: string; baseAmount: number }; version: number } = {
      version: 1,
      theme: st.theme, chart: st.chart, terminalLayout: st.terminalLayout, terminalTimeframe: st.terminalTimeframe,
      notifications: st.notifications, sound: st.sound, risk: st.risk, strategies: st.strategies, lotSpecs: st.lotSpecs,
      market: { currentSymbol, baseAmount: amount },
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'trading-tools-parametres.json' })
    a.click()
    URL.revokeObjectURL(url)
    setToast('Paramètres exportés')
  }

  const importFile = async (file: File) => {
    try {
      const data = JSON.parse(await file.text())
      if (typeof data !== 'object' || !data) throw new Error()
      s.importSettings(data)
      const amount = Number(data.market?.baseAmount)
      if (amount >= 1) {
        useMarketStore.getState().setBaseAmount(amount)
        apiFetch(`/settings/amount?amount=${amount}`, { method: 'POST' }).catch(() => {})
      }
      if (typeof data.market?.currentSymbol === 'string') await changeSymbol(data.market.currentSymbol)
      setToast('Paramètres importés')
    } catch {
      setToast('Fichier invalide')
    }
  }

  const risked = (baseAmount * s.risk.riskPerTradePct) / 100

  const NAV = [
    ['apparence', 'Apparence'], ['marche', 'Marché & risque'], ['volumes', 'Volumes MT5'], ['strategies', 'Stratégies'], ['graphiques', 'Graphiques'],
    ['alertes', 'Notifications & son'], ['donnees', 'Sauvegarde'], ['systeme', 'Système'],
  ]

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[200px_1fr] gap-6">
      {/* Sommaire */}
      <nav className="hidden lg:block">
        <div className="sticky top-20 space-y-1">
          <p className="section-label px-3 mb-2">Paramètres</p>
          {NAV.map(([id, label]) => (
            <a key={id} href={`#${id}`}
              className="block rounded-lg px-3 py-2 text-sm font-medium transition-colors"
              style={{ color: 'var(--text-secondary)' }}
              onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-stat)'; e.currentTarget.style.color = 'var(--text-primary)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-secondary)' }}
            >{label}</a>
          ))}
        </div>
      </nav>

      <div className="space-y-5 min-w-0">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>Paramètres</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>Enregistrés automatiquement sur cet appareil.</p>
        </div>

        <Section id="apparence" title="Apparence">
          <Row label="Thème" hint="Le thème clair est plus lisible en plein jour">
            <div className="seg">
              <button aria-pressed={s.theme === 'dark'} onClick={() => s.setTheme('dark')}>Sombre</button>
              <button aria-pressed={s.theme === 'light'} onClick={() => s.setTheme('light')}>Clair</button>
            </div>
          </Row>
          <Row label="Disposition du Terminal" hint="Focus : un grand graphique · Grille : tous les timeframes">
            <div className="seg">
              <button aria-pressed={s.layout === 'focus'} onClick={() => s.setLayout('focus')}>Focus</button>
              <button aria-pressed={s.layout === 'grid'} onClick={() => s.setLayout('grid')}>Grille</button>
            </div>
          </Row>
        </Section>

        <Section id="marche" title="Marché & risque" desc="Actif surveillé, capital et risque par trade.">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 pb-3">
            <AssetSelector onSelect={setCurrentSymbol} />
            <CapitalSettings />
          </div>
          <Row label="Risque par trade" hint={`Soit ${risked.toFixed(2)} $ sur un capital de ${baseAmount} $ — 1 à 2 % est la norme prudente`}>
            <Slider label="Risque par trade" value={s.risk.riskPerTradePct} min={0.25} max={5} step={0.25}
              onChange={v => s.setRisk({ riskPerTradePct: v })} format={v => `${v}%`} />
          </Row>
        </Section>

        <LotSpecsSection Section={Section} />

        <StrategySection />

        <Section id="graphiques" title="Graphiques" desc="Indicateurs affichés par défaut (aussi modifiables depuis le Terminal).">
          {CHART_ITEMS.map(it => (
            <Row key={it.key} label={it.label} hint={it.hint}>
              <Switch label={it.label} checked={s.chart[it.key]} onChange={v => s.setChart({ [it.key]: v })} />
            </Row>
          ))}
        </Section>

        <Section id="alertes" title="Notifications & son">
          <NotificationPermissionRow />
          <Row label="Signaux d'achat / vente" hint="Alerte quand un signal est confirmé">
            <Switch label="Signaux" checked={s.notifications.signals} onChange={v => s.setNotifications({ signals: v })} />
          </Row>
          <Row label="Confiance minimale" hint="Seuls les signaux au-dessus de ce seuil déclenchent une alerte">
            <Slider label="Confiance minimale" value={s.notifications.minConfidence} min={50} max={95} step={5}
              onChange={v => s.setNotifications({ minConfidence: v })} format={v => `${v}%`} />
          </Row>
          <Row label="Prix cibles d'attente" hint="Alerte quand le prix s'approche d'un prix cible recommandé (signal trop faible pour entrer tout de suite)">
            <Switch label="Prix cibles d'attente" checked={s.notifications.pendingLevels} onChange={v => s.setNotifications({ pendingLevels: v })} />
          </Row>
          <Row label="Distance « Niveau proche »"
            hint={`Un prix cible devient « Proche » (badge + alerte) quand le prix en est à moins de ${s.proximityAtr.toLocaleString('fr-FR')} ATR M15, c'est-à-dire le mouvement moyen d'une bougie de 15 min sur l'actif : le réglage a le même sens sur tous les actifs. 1 ATR recommandé ; plus petit = alerte plus tardive.`}>
            <div className="seg" role="group" aria-label="Distance niveau proche">
              {PROXIMITY_STEPS.map(v => (
                <button key={v} aria-pressed={s.proximityAtr === v} onClick={() => s.setStrategies({ proximity_atr: v })}>
                  {v.toLocaleString('fr-FR')} ATR
                </button>
              ))}
            </div>
          </Row>
          <Row label="Suivi des positions" hint="Proche du TP / SL, signal invalidé, retournement">
            <Switch label="Positions" checked={s.notifications.positions} onChange={v => s.setNotifications({ positions: v })} />
          </Row>
          <Row label="Sons" hint="Bip distinct pour achat, vente et urgence">
            <div className="flex items-center gap-3">
              <button className="btn py-1.5 text-xs" onClick={() => playBeep('buy', true)}>Tester</button>
              <Switch label="Sons" checked={s.sound.enabled} onChange={v => s.setSound({ enabled: v })} />
            </div>
          </Row>
          {s.sound.enabled && (
            <Row label="Volume">
              <Slider label="Volume" value={Math.round(s.sound.volume * 100)} min={5} max={100} step={5}
                onChange={v => s.setSound({ volume: v / 100 })} format={v => `${v}%`} />
            </Row>
          )}
        </Section>

        <Section id="donnees" title="Sauvegarde" desc="Transférez vos réglages vers un autre appareil.">
          <div className="flex flex-wrap gap-2 pt-3" style={{ borderTop: '1px solid var(--border-subtle)' }}>
            <button className="btn btn-strong" onClick={exportSettings}>Exporter (.json)</button>
            <button className="btn" onClick={() => fileRef.current?.click()}>Importer…</button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden
              onChange={e => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = '' }} />
            <div className="flex-1" />
            <button className="btn" style={{ color: 'var(--color-down)' }}
              onClick={() => { if (confirm('Réinitialiser tous les paramètres ?')) { s.reset(); setToast('Paramètres réinitialisés') } }}>
              Réinitialiser
            </button>
          </div>
          <p className="text-xs pt-2" style={{ color: 'var(--text-faint)' }}>
            Valeurs par défaut : confiance {DEFAULT_SETTINGS.notifications.minConfidence} %, risque {DEFAULT_SETTINGS.risk.riskPerTradePct} %.
          </p>
        </Section>

        <Section id="systeme" title="Système" desc={`Serveur : ${API_URL}`}>
          <SystemStatus />
          <AccessKeyRow />
        </Section>
      </div>

      {toast && (
        <div role="status" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[100] surface-raised px-4 py-2.5 text-sm font-semibold"
          style={{ color: 'var(--text-primary)' }}>
          {toast}
        </div>
      )}
    </div>
  )
}
