import { useEffect, useState } from 'react'
import type { Hub } from '../lib/gameRules'

export function useClock() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [])
  return now
}

export function HubBadges({ hub, now }: { hub: Hub; now: number }) {
  const cooldown = Math.ceil((Math.max(0, ...hub.activeTimers) - now) / 1000)
  return (
    <div className="badges">
      {hub.status === 'offline' ? <span className="pill neutral">Offline</span> : <span className="pill active">Active</span>}
      {hub.activeTimerCount === undefined && cooldown > 0 && <span className="pill cooldown">Cooldown · {cooldown}s</span>}
      {(hub.activeTimerCount ?? 0) > 0 && <span className="pill cooldown">Active timers · {hub.activeTimerCount}</span>}
      {hub.vaultPool > 0 && <span className="pill heat">Vault heat</span>}
    </div>
  )
}
