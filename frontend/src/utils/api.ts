/**
 * URLs backend — lues depuis les variables d'environnement Vite.
 * En production : VITE_WS_URL=wss://deriv-ai-trading-assistant-1.onrender.com
 * En local      : fallback sur localhost
 */
import { create } from 'zustand'

const WS_BASE = import.meta.env.VITE_WS_URL ?? 'ws://localhost:8000'

// Convertir ws:// → http://, wss:// → https://
const HTTP_BASE = WS_BASE.replace(/^ws:\/\//, 'http://').replace(/^wss:\/\//, 'https://')

export const API_URL = HTTP_BASE
export const WS_URL  = WS_BASE + '/market/ws'

// ── Clé d'accès ───────────────────────────────────────────────────────────────
// Saisie dans Paramètres → Système, gardée dans ce navigateur et jamais exportée.
// Ne pas la mettre dans une variable VITE_* : elle finirait dans le JS public.
const KEY_STORAGE = 'tt-access-key'

export function getAccessKey(): string {
  try { return localStorage.getItem(KEY_STORAGE) ?? '' } catch { return '' }
}

export function setAccessKey(key: string) {
  try {
    if (key) localStorage.setItem(KEY_STORAGE, key)
    else localStorage.removeItem(KEY_STORAGE)
  } catch { /* stockage bloqué : la clé ne sera pas retenue */ }
}

/** Motif du dernier refus (403) — affiché par AccessBanner, effacé dès qu'un appel passe. */
export const useAccess = create<{ denied: string | null }>(() => ({ denied: null }))

/** fetch vers une route protégée du backend : ajoute la clé d'accès si elle existe. */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  const key = getAccessKey()
  if (key) headers.set('X-Access-Key', key)
  const res = await fetch(`${API_URL}${path}`, { ...init, headers })
  if (res.status === 403) {
    const body = await res.clone().json().catch(() => null)
    useAccess.setState({ denied: typeof body?.detail === 'string' ? body.detail : 'Accès refusé par le serveur' })
  } else if (res.ok && useAccess.getState().denied) {
    useAccess.setState({ denied: null })
  }
  return res
}
