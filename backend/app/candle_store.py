"""
Stockage des bougies OHLC par timeframe.
Chaque timeframe a son propre buffer circulaire.
"""

from collections import deque
from dataclasses import dataclass, field
from typing import Deque, Optional


# Timeframes supportés (secondes → label)
TIMEFRAMES: dict[int, str] = {
    60:   "1min",
    300:  "5min",
    900:  "15min",
    1800: "30min",   # M30 — requis par P2droStrategy
    3600: "1h",
}


@dataclass
class Candle:
    timestamp: int   # epoch de début de bougie
    open: float
    high: float
    low: float
    close: float
    granularity: int  # en secondes


@dataclass
class CandleStore:
    """Stocke les N dernières bougies pour chaque timeframe."""

    max_candles: int = 250

    # granularity → deque de Candles
    _stores: dict[int, Deque[Candle]] = field(default_factory=dict)

    def __post_init__(self):
        for gran in TIMEFRAMES:
            self._stores[gran] = deque(maxlen=self.max_candles)
    def add_candle(self, candle: Candle):
        store = self._stores.get(candle.granularity)
        if store is None:
            return
        # Mise à jour si même timestamp (bougie en cours), sinon ajout
        if store and store[-1].timestamp == candle.timestamp:
            store[-1] = candle
        else:
            store.append(candle)

    def merge_history(self, granularity: int, candles: list[Candle]):
        """
        Fusionne un historique avec ce qui est déjà en mémoire (bougies live
        construites depuis les ticks). Trié + dédoublonné par timestamp ;
        en cas de conflit, la bougie live (plus récente) est conservée.
        """
        store = self._stores.get(granularity)
        if store is None:
            return
        merged: dict[int, Candle] = {c.timestamp: c for c in candles}
        for c in store:
            merged[c.timestamp] = c
        store.clear()
        store.extend(merged[ts] for ts in sorted(merged))

    def update_from_tick(self, price: float, ts: float) -> list[int]:
        """
        Met à jour la bougie en cours de chaque TF avec un tick.
        Les flux OHLC (subscribe) n'étant pas disponibles, c'est ce qui rend
        le graphique et les indicateurs « live ».

        Retourne la liste des granularités pour lesquelles une NOUVELLE bougie
        vient de s'ouvrir (= la précédente vient de clôturer).
        """
        opened: list[int] = []
        for gran, store in self._stores.items():
            if not store:
                continue  # historique pas encore chargé : on n'invente rien
            start = int(ts // gran) * gran
            last = store[-1]
            if start == last.timestamp:
                if price > last.high:
                    last.high = price
                if price < last.low:
                    last.low = price
                last.close = price
            elif start > last.timestamp:
                store.append(Candle(start, price, price, price, price, gran))
                opened.append(gran)
            # start < last.timestamp → tick en retard, ignoré
        return opened

    def get_candles(self, granularity: int) -> list[Candle]:
        return list(self._stores.get(granularity, []))

    def get_closes(self, granularity: int) -> list[float]:
        return [c.close for c in self._stores.get(granularity, [])]

    def get_highs(self, granularity: int) -> list[float]:
        return [c.high for c in self._stores.get(granularity, [])]

    def get_lows(self, granularity: int) -> list[float]:
        return [c.low for c in self._stores.get(granularity, [])]

    def get_opens(self, granularity: int) -> list[float]:
        return [c.open for c in self._stores.get(granularity, [])]

    def count(self, granularity: int) -> int:
        return len(self._stores.get(granularity, []))

    def last_candle(self, granularity: int) -> Optional[Candle]:
        store = self._stores.get(granularity)
        if store:
            return store[-1]
        return None

    def clear(self):
        for store in self._stores.values():
            store.clear()


# Instance globale partagée
candle_store = CandleStore()
