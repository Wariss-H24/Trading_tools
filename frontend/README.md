# Frontend — Trading Tools

Interface React de l'assistant de trading Deriv. Vue d'ensemble du projet : [README principal](../README.md).

## Stack

React 19 · TypeScript · Vite · Tailwind CSS v4 · Zustand · Lightweight Charts v4 · vite-plugin-pwa · oxlint

## Démarrage

```bash
npm install
copy .env.example .env.local     # VITE_WS_URL=ws://localhost:8000
npm run dev                      # http://localhost:5173
```

Le backend doit tourner sur l'URL indiquée par `VITE_WS_URL` (sans `/market/ws`).

| Script | Rôle |
|--------|------|
| `npm run dev` | Serveur de développement |
| `npm run build` | Vérification TypeScript (`tsc -b`) + build de production + service worker PWA |
| `npm run lint` | oxlint |
| `npm run preview` | Prévisualiser le build |

## Organisation de `src/`

| Dossier | Contenu |
|---------|---------|
| `App.tsx` | Coque : barre latérale, en-tête, routage par `#hash`, vues chargées à la demande (`lazy`) |
| `views/` | Accueil, Dashboard, Terminal, Scanner, Analyse, Positions, Historique, Paramètres, Guide |
| `components/` | Bannière de décision, panneaux d'analyse (`StrategiesPanel`, `FVGPanel`, `MTFPanel`…), `chart/TradingChart`, `dashboard/*`, `history/*`, `ui/*` |
| `store/` | `marketStore` (ticks, analyse, bougies, vue courante), `settingsStore` (réglages persistés), `alertsStore`, `positionTracker` |
| `hooks/` | `useWebSocket`, `useStrategySync`, `useJournal`, `useMarketStats`, `useNotifications`, `usePriceAlerts`, `useOnlineStatus` |
| `utils/` | Appels API, formatage, indicateurs côté client (EMA, Bollinger…), catalogue d'actifs |

## Flux de données

- `useWebSocket` se connecte à `${VITE_WS_URL}/market/ws` (reconnexion automatique, détection des connexions mortes) et reçoit :
  - `candles_snapshot` : toutes les bougies à la connexion ;
  - `tick` : prix, bougie en cours de chaque TF et analyse quand elle vient d'être recalculée ;
  - `symbol_changed` : remise à zéro de l'état.
- Les composants lisent le store avec des sélecteurs (`useShallow`) pour ne se re-rendre que si leur donnée change.

## Réglages (`settingsStore`)

Persistés dans `localStorage` (clé `tt-settings`, version 2) : thème, graphiques, disposition du Terminal, notifications, son, risque et **stratégies**.

- Les stratégies (6 clés : `trend_pullback`, `breakout_retest`, `multi_timeframe`, `volatility_breakout`, `smc`, `p2dro`) sont envoyées au backend par `useStrategySync` (`POST /settings/strategies`, 400 ms après une modification et à chaque reconnexion).
- Bornes identiques au backend (`backend/app/analysis/strategies/config.py`) : consensus 3 → nombre de stratégies activées, score 75 → 95, poids ×0,5 → ×3, au moins 3 stratégies activées.
- Passage à la version 2 : les anciens réglages de stratégies (4 stratégies, P2dro ×2) sont remplacés par les valeurs recommandées ; les autres réglages sont conservés.

## Compte Deriv et volumes MT5

- `store/accountStore.ts` + `hooks/useAccountPolling.ts` : solde, positions ouvertes et derniers contrats (`/account/info|positions|transactions`), rafraîchis toutes les 15 s quand l'onglet est visible. Affichés par `AccountWidget` (en-tête) et `AccountPanel` (page Positions).
- `utils/lots.ts` : volume minimum, pas, maximum et taille de contrat MT5 par actif, `sizeLots()` (volume conseillé) et `lotError()` (volume refusé par MT5). Réglages utilisateur dans `settingsStore.lotSpecs` (Paramètres → Volumes MT5), lus via `hooks/useLotSpec.ts`.

## Déploiement

Vercel (`vercel.json`). Définir `VITE_WS_URL` avec l'URL du backend de production.
