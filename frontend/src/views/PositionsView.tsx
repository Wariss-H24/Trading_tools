import { AccountPanel } from '../components/AccountPanel'
import { AssetSelector } from '../components/AssetSelector'
import { CapitalSettings } from '../components/CapitalSettings'
import { DecisionBanner } from '../components/DecisionBanner'
import { PendingOrdersCard } from '../components/PendingOrdersCard'
import { PositionCard } from '../components/PositionCard'
import { PositionTracker } from '../components/PositionTracker'
import { useMarketStore } from '../store/marketStore'
import { useSettings } from '../store/settingsStore'
import { useShallow } from 'zustand/react/shallow'

export function PositionsView() {
  const { analysis, setCurrentSymbol } = useMarketStore(useShallow(s => ({ analysis: s.analysis, setCurrentSymbol: s.setCurrentSymbol })))
  const minScore = useSettings(s => s.strategies.min_score)

  const sigType = analysis?.signal.type ?? 'WAIT'
  const signalWeak = !analysis || sigType === 'NEUTRAL' || sigType === 'WAIT' || analysis.signal.confidence < minScore

  return (
    <div className="space-y-4">
      <DecisionBanner />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <AssetSelector onSelect={setCurrentSymbol} />
        <CapitalSettings />
      </div>

      <AccountPanel />

      <PositionTracker />

      {signalWeak && <PendingOrdersCard />}

      <PositionCard />
    </div>
  )
}

