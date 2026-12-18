export const hubIds = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6'] as const
export type HubId = (typeof hubIds)[number]
export type Role = 'CHOR' | 'POLICE'

export interface Hub {
  id: HubId
  name: string
  status: 'active' | 'offline'
  activeTimers: number[]
  vaultPool: number
}

export const halfMinutes = 35
export const money = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})

export const initialHubs: Hub[] = [
  { id: 'H1', name: 'Main Gate', status: 'active', activeTimers: [], vaultPool: 0 },
  { id: 'H2', name: 'Library Steps', status: 'active', activeTimers: [], vaultPool: 250 },
  { id: 'H3', name: 'Student Centre', status: 'active', activeTimers: [], vaultPool: 0 },
  { id: 'H4', name: 'West Courtyard', status: 'offline', activeTimers: [], vaultPool: 0 },
  { id: 'H5', name: 'Sports Pavilion', status: 'active', activeTimers: [], vaultPool: 400 },
  { id: 'H6', name: 'Auditorium', status: 'active', activeTimers: [], vaultPool: 0 },
]

export function parseHubCode(value: string): HubId | undefined {
  return hubIds.find((id) => value.trim() === `CHORPOLICE:${id}`)
}
