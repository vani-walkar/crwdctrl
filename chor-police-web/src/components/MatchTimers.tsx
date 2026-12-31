import { remainingTime, type Hub, type SquadTimerState } from '../lib/gameRules'

export interface CountdownEntry {
  key?: string
  label: string
  endsAt?: number
}

export function CountdownList({ entries, now, heading }: { entries: CountdownEntry[]; now: number; heading?: string }) {
  const active = entries.filter(({ endsAt }) => (endsAt ?? 0) > now)
  if (!active.length) return null

  const list = <dl className="match-timers">
    {active.map(({ key, label, endsAt }) => <div key={key ?? label}>
      <dt>{label}</dt>
      <dd role="timer" aria-label={label}>{remainingTime(endsAt, now)}</dd>
    </div>)}
  </dl>
  return heading ? <section className="card" aria-label={heading}><h2>{heading}</h2>{list}</section> : list
}

export function squadCountdowns(squad: SquadTimerState): CountdownEntry[] {
  const bustCounts = new Map<number, number>()
  for (const endsAt of squad.bustCooldowns ?? []) bustCounts.set(endsAt, (bustCounts.get(endsAt) ?? 0) + 1)
  return [
    ...Object.entries(squad.pendingScans ?? {}).map(([hub, endsAt]) => ({ label: `Teammate scan window at ${hub}`, endsAt })),
    { label: 'Scanner frozen', endsAt: squad.freezeUntil },
    { label: squad.getawayHubId ? `Getaway at ${squad.getawayHubId}` : 'Getaway', endsAt: squad.getawayUntil },
    ...Object.entries(squad.hubCooldowns ?? {}).map(([hub, endsAt]) => ({ label: `Squad cooldown at ${hub}`, endsAt })),
    ...Array.from(bustCounts, ([endsAt, count]) => ({
      key: `bust-${endsAt}`, label: count > 1 ? `Repeat bust cooldown (${count} squads)` : 'Repeat bust cooldown', endsAt,
    })),
  ]
}

export function actionCountdowns(hub: Hub, nameBySquad?: ReadonlyMap<string, string>): CountdownEntry[] {
  return (hub.gameTimers ?? []).map(({ timerId, squadId, kind, endsAt }) => {
    const action = kind === 'steal' ? 'Steal' : 'Deposit'
    const squad = nameBySquad?.get(squadId)
    return { key: timerId, label: squad ? `${action} at ${hub.id} (${squad})` : `${action} at ${hub.id}`, endsAt }
  })
}

export function surgeCountdown(startsAt: number | undefined, halfEndsAt: number | undefined, now: number): CountdownEntry {
  if (startsAt === undefined) return { label: 'Golden Surge' }
  return now < startsAt ? { label: 'Golden Surge starts in', endsAt: startsAt } : { label: 'Golden Surge ends in', endsAt: halfEndsAt }
}
