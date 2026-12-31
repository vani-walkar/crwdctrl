import { useEffect, useState } from 'react'
import { remainingTime, type Hub } from '../lib/gameRules'

export function useClock() {
  const [, setTick] = useState(0)
  useEffect(() => {
    const interval = window.setInterval(() => setTick((tick) => tick + 1), 1000)
    return () => window.clearInterval(interval)
  }, [])
  return Date.now()
}

export function HubBadges({ hub, now }: { hub: Hub; now: number }) {
  const cooldown = Math.ceil((Math.max(0, ...hub.activeTimers) - now) / 1000)
  return (
    <div className="badges">
      {hub.status === 'offline' ? <span className="pill neutral">Offline</span> : <span className="pill active">Active</span>}
      {hub.activeTimerCount === undefined && cooldown > 0 && <span className="pill cooldown">Cooldown · {cooldown}s</span>}
      {(hub.activeTimerCount ?? 0) > 0 && <span className="pill cooldown">Active timers · {hub.activeTimerCount}</span>}
      {hub.isGolden && <span className="pill heat">Golden Surge</span>}
      {hub.isReserve && <span className="pill neutral">Reserve</span>}
      {(hub.raidCooldownUntil ?? 0) > now && <span className="pill cooldown">Raid cooldown · {remainingTime(hub.raidCooldownUntil, now)}</span>}
      {hub.vaultPool > 0 && <span className="pill heat">Vault heat</span>}
    </div>
  )
}
