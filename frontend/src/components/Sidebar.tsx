import { IconBarChart, IconBolt, IconInfo, IconX, IconHelpCircle, IconSettings, IconGrid } from './Icon'
import type { AppView } from '../store/marketStore'
export type { AppView }

function IconHistory({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l4 2" />
    </svg>
  )
}

function IconCandles({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 3v3M7 16v5M17 3v6M17 17v4" />
      <rect x="4.5" y="6" width="5" height="10" rx="1" />
      <rect x="14.5" y="9" width="5" height="8" rx="1" />
    </svg>
  )
}

const NAV: Array<{ key: AppView; label: string; Icon: (props: any) => any; badge?: string }> = [
  { key: 'dashboard', label: 'Dashboard', Icon: IconBolt,        badge: 'Live' },
  { key: 'terminal',  label: 'Terminal',  Icon: IconCandles,     badge: 'Nouveau' },
  { key: 'scanner',   label: 'Scanner',   Icon: IconGrid,        badge: 'Nouveau' },
  { key: 'analysis',  label: 'Analyse',   Icon: IconInfo },
  { key: 'positions', label: 'Positions', Icon: IconBarChart },
  { key: 'history',   label: 'Historique', Icon: IconHistory },
  { key: 'support',   label: 'Guide',     Icon: IconHelpCircle },
]

const NAV_BOTTOM: typeof NAV = [
  { key: 'settings',  label: 'Paramètres', Icon: IconSettings },
]

type NavItem = (typeof NAV)[number]

function NavButton({ item, active, onNavigate, onClose }: {
  item: NavItem; active: AppView; onNavigate: (view: AppView) => void; onClose?: () => void
}) {
  const isActive = item.key === active
  return (
    <button
      onClick={() => { onNavigate(item.key); onClose?.() }}
      className={`
        relative group w-full flex items-center gap-3 px-3 py-2.5 rounded-xl
        text-sm font-medium transition-all duration-150
      `}
      style={isActive ? {
        background: 'rgba(78,222,163,0.12)',
        border: '1px solid rgba(78,222,163,0.2)',
        color: '#4edea3',
      } : {
        border: '1px solid transparent',
        color: 'var(--text-secondary)',
      }}
    >
      <span className={`shrink-0 transition-colors ${isActive ? 'text-emerald-400' : 'text-zinc-600 group-hover:text-zinc-400'}`}>
        <item.Icon size={16} />
      </span>
      <span className="flex-1 text-left">{item.label}</span>
      {item.badge && (
        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full leading-none border
          ${isActive
            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
            : 'bg-white/[0.05] text-zinc-600 border-white/[0.06]'
          }`}>
          {item.badge}
        </span>
      )}
      {/* Barre droite active */}
      {isActive && (
        <span className="absolute right-0 top-1/2 -translate-y-1/2 w-0.5 h-5 rounded-full bg-emerald-400" />
      )}
    </button>
  )
}

function SidebarContent({
  active,
  onNavigate,
  onClose,
}: {
  active: AppView
  onNavigate: (view: AppView) => void
  onClose?: () => void
}) {
  return (
    <div className="flex flex-col h-full">

      {/* ── Logo cliquable → accueil ── */}
      <div className="flex items-center justify-between px-5 py-5" style={{ borderBottom: '1px solid var(--border-sidebar)' }}>
        <button
          onClick={() => { onNavigate('home'); onClose?.() }}
          className="flex items-center gap-3 group"
          style={{ background: 'none', border: 'none', cursor: 'pointer' }}
          aria-label="Accueil"
        >
          {/* Icône verte grande comme la capture */}
          <div
            className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 transition-all group-hover:scale-105"
            style={{
              background: 'linear-gradient(135deg, #4edea3 0%, #059669 100%)',
              boxShadow: '0 0 20px rgba(78,222,163,0.3)',
              color: '#003824',
            }}
          >
            <IconBarChart size={20} />
          </div>
          <div className="leading-tight text-left">
            <p className="font-bold text-[15px] leading-none" style={{ color: 'var(--text-primary)' }}>Trading Tools</p>
          </div>
        </button>
        {onClose && (
          <button onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors ml-2"
            aria-label="Fermer">
            <IconX size={16} />
          </button>
        )}
      </div>

      {/* ── Nav ── */}
      <div className="px-3 pt-5 pb-2">
        <p className="text-[10px] font-bold tracking-[0.14em] uppercase px-2 mb-3" style={{ color: 'var(--text-faint)' }}>
          Navigation
        </p>
        <nav className="space-y-1">
          {NAV.map(item => <NavButton key={item.key} item={item} active={active} onNavigate={onNavigate} onClose={onClose} />)}
        </nav>
      </div>

      {/* ── Spacer ── */}
      <div className="flex-1" />

      {/* ── Liens du bas ── */}
      <nav className="px-3 pb-4 pt-3 space-y-1" style={{ borderTop: '1px solid var(--border-sidebar)' }}>
        {NAV_BOTTOM.map(item => <NavButton key={item.key} item={item} active={active} onNavigate={onNavigate} onClose={onClose} />)}
      </nav>

      {/* ── Power Mode card ── À réafficher quand l'outil sera fiable et performant
      <div className="mx-3 mb-4 p-4 rounded-2xl"
        style={{ background: 'rgba(78,222,163,0.08)', border: '1px solid rgba(78,222,163,0.2)' }}>
        <p className="font-bold text-[13px] mb-1 text-emerald-300" style={{ fontFamily: 'JetBrains Mono, monospace' }}>
          Power Mode
        </p>
        <p className="text-xs text-zinc-400 mb-3 leading-relaxed">
          Accédez à des analyses de marché avancées et des signaux temps réel.
        </p>
        <button
          className="w-full py-2.5 rounded-xl font-bold text-sm transition-all"
          style={{ background: '#4edea3', color: '#003824', border: 'none', cursor: 'pointer', boxShadow: '0 0 12px rgba(78,222,163,0.25)' }}
          onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 0 22px rgba(78,222,163,0.45)' }}
          onMouseLeave={e => { e.currentTarget.style.boxShadow = '0 0 12px rgba(78,222,163,0.25)' }}
        >
          Upgrade to Pro
        </button>
      </div>
      ── */}

    </div>
  )
}

export function Sidebar({
  active, onNavigate, isOpen, onClose,
}: {
  active: AppView; onNavigate: (view: AppView) => void; isOpen: boolean; onClose: () => void
}) {
  return (
    <>
      {/* Desktop permanent */}
      <aside className="hidden lg:flex flex-col fixed inset-y-0 left-0 w-60 z-40"
        style={{ background: 'var(--bg-sidebar)', borderRight: '1px solid var(--border-sidebar)' }}>
        <SidebarContent active={active} onNavigate={onNavigate} />
      </aside>

      {/* Overlay mobile */}
      <div
        className={`fixed inset-0 bg-black/50 backdrop-blur-sm z-40 transition-opacity duration-300 lg:hidden ${
          isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        onClick={onClose}
      />

      {/* Drawer mobile */}
      <aside
        className={`fixed z-50 inset-y-0 left-0 w-60
          transform transition-transform duration-300 ease-in-out lg:hidden ${
          isOpen ? 'translate-x-0' : '-translate-x-full pointer-events-none'
        }`}
        style={{ background: 'var(--bg-sidebar)', borderRight: '1px solid var(--border-sidebar)' }}
      >
        <SidebarContent active={active} onNavigate={onNavigate} onClose={onClose} />
      </aside>
    </>
  )
}
