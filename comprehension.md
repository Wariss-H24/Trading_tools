# comprehension.md — Comprendre le code backend

Ce fichier explique le backend en langage simple, sans jargon inutile.
Chaque fichier est expliqué avec son rôle et les concepts clés.

---

## Structure du backend

```
backend/
├── run.py                   ← Lance le serveur (uvicorn)
├── stats.py                 ← Stats du journal en ligne de commande
├── backtest/                ← Rejoue l'historique Deriv à travers le moteur
└── app/
    ├── main.py              ← Point d'entrée, chef d'orchestre
    ├── deriv_client.py      ← Connexion à Deriv
    ├── tick_store.py        ← Mémoire des prix reçus
    ├── candle_store.py      ← Mémoire des bougies OHLC
    ├── assets.py            ← Catalogue des actifs
    ├── config.py            ← Variables d'environnement
    ├── connection_manager.py← Gestion des clients WebSocket
    ├── account.py           ← Connexion compte Deriv
    ├── journal.py           ← Journal de forward test (SQLite)
    ├── live_state.py        ← Capital + dernière analyse (partagés)
    ├── routers/
    │   ├── market.py        ← WebSocket, bougies, prix, scanner
    │   ├── account.py       ← Routes REST compte
    │   └── journal.py       ← Stats et trades du journal
    └── analysis/
        ├── engine.py        ← Moteur de décision (le cerveau)
        ├── indicators.py    ← Calculs mathématiques
        ├── market_context.py← Phase et structure du marché
        ├── signal_lock.py   ← Verrou de signal
        ├── confirmation.py  ← Validation sur N bougies
        ├── price_action_confirm.py ← Pattern de bougie M5
        ├── position_manager.py ← TP/SL/mise
        ├── pending_order.py ← Prix cibles si signal faible
        └── strategies/
            ├── config.py        ← Réglages du consensus (poids, seuils)
            ├── scorer.py        ← Consensus des 6 stratégies
            ├── _utils.py        ← Briques communes (ATR, swings, rejets…)
            ├── trend_pullback.py      ← Tendance + repli
            ├── breakout_retest.py     ← Cassure + retest (niveaux H4/H1)
            ├── multi_tf.py            ← Alignement H1 → M15 → M5
            ├── volatility_breakout.py ← Cassure Donchian + ATR
            ├── smc.py                 ← Smart Money (sweep → BOS → FVG/OB)
            └── p2dro.py               ← Pin bar + divergence (désactivée par défaut)
```

---

## `main.py` — Le chef d'orchestre

C'est le fichier qui démarre tout. Il crée l'application FastAPI et lance deux processus en arrière-plan au démarrage :

```python
@app.on_event("startup")
async def startup_event():
    asyncio.create_task(run_deriv_connection())  # connexion Deriv
    asyncio.create_task(_connect_account(...))   # connexion compte
```

**`run_deriv_connection()`** est une boucle infinie avec reconnexion automatique :
```python
while True:
    await deriv_client.connect()
    asyncio.create_task(deriv_client.poll_ticks(symbol, interval=0.5))
    await deriv_client.fetch_tick_history(symbol, count=30)
    for gran in TIMEFRAMES:
        await deriv_client.fetch_candles(symbol, gran, count=200)
    await listen_task  # attend jusqu'à déconnexion
    await asyncio.sleep(5)  # puis reconnecte
```

**`on_tick_received()`** est appelé à chaque nouveau prix :
```python
async def on_tick_received(tick_data):
    tick_store.add(tick)           # 1. Mémoriser le prix
    if bougie_cloturee or 1 s écoulée depuis la dernière analyse:
        result = _run_analysis()   # 2. Analyser (+ journal + cache)
    await manager.broadcast(msg)   # 3. Envoyer au frontend
```
L'analyse complète coûte ~15-20 ms de CPU : elle tourne **au plus une fois par seconde**, et
immédiatement à la clôture d'une bougie. Le prix, lui, part à chaque tick.

**Réglages des stratégies** (`GET/POST /settings/strategies`) : la page Paramètres envoie les
poids, le consensus minimum, le score minimum et le mode strict. Le serveur borne les valeurs
(`config.from_dict`) puis force une nouvelle analyse.

**Changement d'actif** (`POST /settings/symbol`) :
Vide les stores, réinitialise le verrou, ferme la connexion Deriv.
La boucle `while True` redémarre automatiquement avec le nouvel actif.

---

## `deriv_client.py` — La connexion à Deriv

Utilise la bibliothèque `websockets` pour se connecter à l'API Deriv
(`wss://api.derivws.com/trading/v1/options/ws/public`, configurable via `DERIV_WS_URL` ;
l'ancienne adresse `ws.binaryws.com` ne répond plus).

**Pourquoi du polling et pas une souscription ?**
L'`app_id=1089` (démo publique) ne supporte pas `subscribe:1`.
On simule donc un flux temps réel en demandant les 2 derniers ticks toutes les 0.5 secondes :

```python
async def poll_ticks(self, symbol, interval=0.5):
    while self.connected:
        await self._send({"ticks_history": symbol, "count": 2, "end": "latest", "style": "ticks"})
        await asyncio.sleep(interval)
```

**La boucle d'écoute `listen()`** reçoit tous les messages Deriv et les dispatche :
```python
async for raw in self.ws:
    msg = json.loads(raw)
    if msg["msg_type"] == "history":
        asyncio.create_task(_process_tick_history(msg))    # ticks historiques
        asyncio.create_task(_process_history_as_tick(msg)) # dernier tick → analyse
    elif msg["msg_type"] == "candles":
        asyncio.create_task(_process_candles_history(msg)) # bougies initiales
    elif msg["msg_type"] == "ohlc":
        asyncio.create_task(_process_ohlc(msg))            # bougie en cours
```

`create_task()` est utilisé pour ne pas bloquer la boucle d'écoute pendant le traitement.

---

## `tick_store.py` et `candle_store.py` — La mémoire

**`TickStore`** : buffer circulaire de 500 ticks.
```python
_ticks: Deque[Tick] = deque(maxlen=500)  # les 500 derniers ticks
```
Quand le buffer est plein, le plus ancien tick est automatiquement supprimé.

**`CandleStore`** : un buffer de bougies par timeframe (1min, 5min, 15min, 30min, 1h).
```python
_stores: dict[int, Deque[Candle]]  # granularity → deque de bougies
```

La méthode `add_candle()` est intelligente :
```python
def add_candle(self, candle):
    if store[-1].timestamp == candle.timestamp:
        store[-1] = candle  # même bougie → mise à jour (bougie en cours)
    else:
        store.append(candle)  # nouvelle bougie → ajout
```

---

## `analysis/indicators.py` — Les calculs mathématiques

Tous les indicateurs sont implémentés **sans bibliothèque externe** (pas de pandas, pas de ta-lib).
Ils opèrent sur des listes Python simples.

### EMA (Exponential Moving Average)
```python
def ema(prices, period):
    k = 2 / (period + 1)  # facteur de lissage
    val = sum(prices[:period]) / period  # SMA initiale
    for p in prices[period:]:
        val = p * k + val * (1 - k)  # lissage exponentiel
    return val
```
L'EMA donne plus de poids aux prix récents qu'une moyenne simple.

### RSI (Relative Strength Index)
Mesure la force du momentum sur 14 périodes.
- RSI > 70 → surachat (prix a trop monté → risque de retournement)
- RSI < 30 → survente (prix a trop baissé → rebond potentiel)
- RSI entre 45-55 → neutre

### MACD
Différence entre EMA12 et EMA26. L'histogramme (MACD - Signal) mesure l'accélération.
- Histogramme > 0 et croissant → accélération haussière
- Histogramme < 0 et décroissant → accélération baissière

### ATR (Average True Range)
Mesure la volatilité réelle en tenant compte des gaps :
```python
true_range = max(high - low, abs(high - close_prev), abs(low - close_prev))
```
Utilisé pour calibrer les TP et SL (TP = ATR × facteur, SL = ATR × 1.5).

### ADX (Average Directional Index)
Mesure la **force** de la tendance (pas sa direction) :
- ADX < 20 → marché en range (EMA/MACD peu fiables)
- ADX 20-25 → tendance faible
- ADX 25-40 → tendance modérée à forte ✓
- ADX > 40 → tendance très forte (potentiel épuisement)

### FVG (Fair Value Gap)
Détecte les zones d'imbalance entre 3 bougies consécutives :
```python
# FVG haussier : le bas de la bougie 3 est au-dessus du haut de la bougie 1
if lows[i] > highs[i-2]:
    fvg_zone = (highs[i-2], lows[i])  # zone entre les deux bougies
```
Ces zones agissent comme des aimants — le prix tend à y revenir.

---

## `analysis/market_context.py` — La phase du marché

Avant d'analyser les indicateurs, on détermine dans quel type de marché on est.

**Détection des pivots** (swing highs/lows) :
```python
# Un pivot high = le plus haut parmi ses 3 voisins de chaque côté
if all(highs[i] >= highs[j] for j in range(i-3, i+4) if j != i):
    pivot_highs.append((i, highs[i]))
```

**Structure de marché** :
- 2 derniers pivots hauts croissants + 2 derniers pivots bas croissants → **HH+HL = haussier**
- 2 derniers pivots hauts décroissants + 2 derniers pivots bas décroissants → **LH+LL = baissier**

**Garde importante** : si la structure est baissière (LH+LL) et que le signal est BUY → signal bloqué.
Un signal BUY contre une structure baissière = faux signal.

---

## `analysis/signal_lock.py` — Le verrou de signal

C'est la pièce la plus importante pour la stabilité.

**Problème sans verrou** : le signal change toutes les 24 secondes (bruit du marché).
**Solution** : on verrouille le signal à la clôture d'une bougie M15 et on ne recalcule pas avant la prochaine.

```python
def should_recalculate(self, current_candle_epoch):
    if self._tick_count < 30:
        return False  # pas encore assez de données
    if self._locked is None:
        return True   # pas de signal → calculer
    if not self._locked.is_valid:
        return True   # verrou expiré → recalculer
    if current_candle_epoch > self._last_candle_epoch:
        return True   # nouvelle bougie M15 → recalculer
    return False      # signal encore valide → garder
```

**Invalidation immédiate** : même pendant le verrou, si les conditions cassent (support rompu, EMA inversée, RSI extrême), le verrou est cassé et le signal passe à NEUTRAL.

---

## `analysis/confirmation.py` — La validation sur N bougies

Un signal n'est actionnable que si les conditions sont vraies sur **3 bougies consécutives**.

```python
for i in range(3):  # 3 bougies
    sub_closes = closes[:len(closes) - i]  # sous-série jusqu'à cette bougie
    e20 = ema(sub_closes, 20)
    e50 = ema(sub_closes, 50)
    r14 = rsi(sub_closes, 14)
    m   = macd(sub_closes)

    if direction == "BUY":
        candle_ok = (e20 > e50) and (r14 > 45) and (m["histogram"] > 0) and (plus_di > minus_di)

    if not candle_ok:
        break  # une bougie échoue → confirmation échouée
```

Si la confirmation échoue → `confirmation_ok = False` → mise = 0$ → pas de verrou.

**Profil Price Action** (étape 4b) : si un pattern de bougie fort est détecté sur M5 (Engulfing, Pinbar, Marubozu), il peut valider le signal même sans les 3 bougies indicateurs.

---

## `analysis/strategies/` — Les 6 stratégies

Chaque stratégie renvoie un `StrategySignal` : direction, score /100, conditions remplies et
ratées, et `active` (score ≥ son seuil). Elles travaillent sur M15 (H1/H4/M5 selon le cas).

| Fichier | Idée | Seuil |
|---------|------|-------|
| `trend_pullback.py` | Tendance EMA50/200 + ADX ≥ 20, repli vers l'EMA20, puis rejet / engulfing / cassure d'inside bar | 80 |
| `breakout_retest.py` | Niveau clé H4 ou H1 cassé (≥ 0,2 ATR), retour sur le niveau, bougie de rejet | 85 |
| `multi_tf.py` | Tendance H1, zone M15, déclencheur M5 (MACD, engulfing, RSI qui passe 50) | 70 |
| `volatility_breakout.py` | Clôture hors du canal Donchian 20 après compression, avec expansion de l'ATR | 80 |
| `smc.py` | Balayage de liquidité → cassure de structure (BOS/CHoCH) → 1er retour dans le FVG / order block | 80 |
| `p2dro.py` | Pin bar H1/M30 + ligne de tendance + divergence RSI (désactivée par défaut) | 75 |

`_utils.py` regroupe les briques communes : ATR de Wilder, points de swing (fractales),
bougie de rejet, engulfing, cassure d'inside bar, regroupement de bougies (H1 → H4).

---

## `analysis/strategies/config.py` — Les réglages du consensus

```python
StrategyConfig(
    enabled = {toutes: True, "p2dro": False},
    weights = {toutes: 1.0},     # ×0,5 → ×3
    min_consensus = 3,           # 3 → nombre de stratégies activées
    min_score = 80,              # 75 → 95
    strict = True,
)
```
Planchers volontairement élevés : impossible de descendre sous 3 stratégies d'accord ni sous
un score de 75, et au moins 3 stratégies doivent rester activées.

---

## `analysis/strategies/scorer.py` — Le consensus

Lance les 6 stratégies et cherche un consensus parmi celles qui sont **activées** :

```python
need = min(min_consensus, nb_activees)
if len(buy_sigs) >= need and poids_buy > poids_sell:
    final_dir = "BUY"
    score = moyenne pondérée des scores BUY
```

**Bonus / malus** :
- 4 stratégies ou plus d'accord → +8 pts ; 3 d'accord → +5 pts
- P2dro (si activée) confirme → +10 ; contredit → −5
- Trend+Pullback et Multi-TF opposées → −10

**Filtres anti-faux signaux** :
```python
# Range trop étroit → marché sans direction
if (resistance - support) / atr < 1.5:
    filtered_out = True

# Bougie trop grande → mouvement épuisé
if abs(close[-1] - open[-1]) > 2 * atr_mean:
    filtered_out = True
```

**Décision** : `enter_now = non filtré ET direction ≠ NEUTRAL ET score ≥ min_score`.

---

## `analysis/engine.py` — Le cerveau (flux complet)

La fonction `analyze()` orchestre tout dans l'ordre :

```python
def analyze(symbol, base_amount):
    # 0. Vérifier le verrou
    if not signal_lock.should_recalculate(candle_epoch):
        return signal_verrouillé + check_invalidation()

    # 1. Contexte marché (M15)
    result.context = compute_market_context(...)

    # 2. Analyse par TF
    for gran in TIMEFRAMES:
        result.timeframes[label] = _analyze_tf(gran)

    # GARDE 1 : volatilité extrême → bloquer
    if result.global_regime == "unstable":
        return signal_NEUTRAL

    # Vote MTF
    if mtf_bull >= 3: signal = "BUY"
    elif mtf_bear >= 3: signal = "SELL"

    # GARDE 2 : structure contradictoire → bloquer
    if signal == "BUY" and context.structure == "bearish":
        signal = "NEUTRAL"

    # 3. Stratégies
    result.strategies = run_strategies(...)
    # GARDE 3 : scorer bloqué → annuler
    if strategies.filtered_out:
        signal = "NEUTRAL"
    # GARDE 3b : mode strict → sans consensus validé, pas de signal
    elif strict and not strategies.enter_now:
        signal = "NEUTRAL"

    # 4. Confirmation 3 bougies
    result.confirmation = check_confirmation(...)
    if not confirmation.confirmed:
        confirmation_ok = False  # signal visible mais pas actionnable

    # 4b. Price Action M5
    result.price_action = check_price_action_confirmation(...)

    # 5. FVG
    result.fvgs = detect_fvg(...)

    # 6. Verrou
    if signal_actionnable and confidence >= 60:
        signal_lock.lock(signal, duration=900 ou 600)
```

**Les gardes** sont les filtres de sécurité qui bloquent les faux signaux :
1. Volatilité extrême (ATR ≥ 2× la moyenne de l'actif, 3× en M1) → stop
2. Structure contradictoire → stop
3. Scorer bloqué → stop
3b. Mode strict : consensus ou score minimum non atteint → stop
4. Confirmation échouée → signal visible mais mise = 0$

**Mise recommandée** (`indicators.recommended_stake`) : 4 ou 5 TF alignés → jusqu'à 3 % du
capital, 3 TF → 2 %, 2 TF → 1 %, moins → 0. La confiance module ce plafond (50 à 100 %).

---

## `assets.py` — Le catalogue des actifs

Chaque actif a un profil complet :
```python
Asset(
    symbol="R_50",
    family="volatility",
    risk_profile="high",
    volatility_factor=1.5,  # TP = ATR × 1.5
    min_duration=3,          # durée min conseillée (minutes)
    max_duration=120,        # durée max conseillée (minutes)
)
```

Le `volatility_factor` est utilisé par `position_manager.py` pour calibrer le TP selon l'actif.
Les Boom/Crash ont un facteur de 2.5 car leurs mouvements sont plus amples.

---

## `journal.py` — Le forward test

Chaque signal actionnable est enregistré dans `data/journal.db` avec son TP/SL, puis suivi
tick par tick jusqu'au TP, au SL ou à 60 minutes. Au même instant, un trade **contrôle
inverse** (direction opposée) est ouvert. Si le moteur a un vrai avantage, le signal doit
battre nettement son contrôle. Le journal compte aussi les **raisons de rejet** de chaque
analyse (`/journal/funnel`) pour comprendre pourquoi aucun signal ne sort.

---

## `backtest/` — Rejouer le passé

- `data_fetcher.py` télécharge l'historique M1 depuis Deriv (cache `data/cache/`).
- `engine.py` rejoue `analyze()`, le moteur du direct, à chaque clôture M1. Les bougies 5min → 1h
  en cours sont reconstruites minute par minute : le moteur ne voit jamais le futur.
- `report.py` compare au **test nul** (entrées aléatoires) : sans écart net, pas d'avantage.
- `campaign.py` mesure tous les actifs × 3 ratios × 3 scores et les compare au hasard et à des
  marches aléatoires (`--report` réaffiche `data/campaign.json`). Résultats dans le README.
- `run.py` : `python -m backtest.run --symbol 1HZ50V --days 60 --min-score 85 --disable p2dro`.

---

## Concepts clés à retenir

| Concept | Explication simple |
|---------|-------------------|
| `deque(maxlen=N)` | Liste circulaire — quand elle est pleine, le plus ancien élément est supprimé automatiquement |
| `asyncio.create_task()` | Lance une fonction en arrière-plan sans bloquer le reste |
| `WebSocket` | Connexion persistante bidirectionnelle (pas de requête/réponse comme HTTP) |
| `Zustand` (frontend) | Gestionnaire d'état global React — remplace Redux, plus simple |
| `EMA` | Moyenne mobile qui réagit plus vite aux prix récents |
| `ATR` | Mesure combien le prix bouge en moyenne — sert à calibrer TP/SL |
| `ADX` | Mesure si le marché est en tendance ou en range — filtre les faux signaux |
| `FVG` | Zone de prix "vide" que le marché tend à combler — niveau d'entrée optimal |
| `Signal Lock` | Le signal et son plan (entrée, TP, SL, mise) sont figés 10-15 min, au plus jusqu'à la prochaine bougie M15 ; le SL, le TP ou une invalidation le libère |
| `Confirmation` | 3 bougies consécutives doivent valider avant d'entrer — réduit les faux signaux |
| `Consensus` | Plusieurs stratégies indépendantes doivent indiquer la même direction (3 minimum) |
| `Contrôle inverse` | Trade opposé ouvert en même temps que le signal — sert à mesurer l'avantage réel |
