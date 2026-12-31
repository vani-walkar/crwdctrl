export const hubIds = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6'] as const
export type HubId = (typeof hubIds)[number]
export type Role = 'CHOR' | 'POLICE'

export interface SquadTimerState {
  freezeUntil?: number
  getawayUntil?: number
  getawayHubId?: HubId
  pendingScans?: Partial<Record<HubId, number>>
  hubCooldowns?: Partial<Record<HubId, number>>
  bustCooldowns?: number[]
}

export interface Hub {
  id: HubId
  name: string
  zone?: string
  coordinates?: { latitude: number; longitude: number }
  status: 'active' | 'offline'
  activeTimers: number[]
  activeTimerCount?: number
  gameTimers?: { timerId: string; squadId: string; kind: 'steal' | 'deposit'; endsAt: number }[]
  raidCooldownUntil?: number
  isReserve?: boolean
  isGolden?: boolean
  vaultPool: number
}

export const money = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})

export function remainingTime(deadline: number | undefined, now: number) {
  const seconds = Math.max(0, Math.ceil(((deadline ?? now) - now) / 1000))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export function parseHubCode(value: string): HubId | undefined {
  return hubIds.find((id) => value.trim() === `CHORPOLICE:${id}`)
}
