import { gameApiUrl, gameIdentity } from './gameSocket'
import type { Hub, HubId } from './gameRules'

interface DuoSquad {
  name: string
  totalCash: number
  stats: { steals: number; busts: number; raids: number }
  memberCount?: number
  members?: { displayName: string }[]
  role?: 'chor' | 'police'
  activeClue?: { targetHubId: HubId } | null
}

export interface DuoState {
  matchId: string
  joinCode: string
  status: 'lobby' | 'half1' | 'halftime' | 'half2' | 'ended'
  startedAt?: string
  halfDurationSec: number
  lobbyVersion: number
  isHost: boolean
  hubs: (Pick<Hub, 'name' | 'zone' | 'coordinates' | 'status' | 'vaultPool'> & {
    hubId: HubId
    activeTimerCount: number
    activeTimers: { endsAt: string }[]
  })[]
  squads: DuoSquad[]
  squad?: DuoSquad
}

export class DuoApiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export async function requestDuoState(path: string, method: 'GET' | 'POST', body?: object): Promise<DuoState> {
  const { token, devUserId } = await gameIdentity()
  const headers = new Headers()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (devUserId) headers.set('x-dev-user-id', devUserId)
  if (body) headers.set('Content-Type', 'application/json')

  let response: Response
  try {
    response = await fetch(`${gameApiUrl}/api/matches${path}`, {
      method, headers, body: body && JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(7000),
    })
  } catch {
    throw new Error('Could not reach the Duo API. Check that the server is running and that its client origin matches this page.')
  }
  const state = await response.json().catch(() => null)
  if (!response.ok) throw new DuoApiError(response.status, state?.error ?? `Duo API request failed (${response.status}).`)
  if (typeof state?.matchId !== 'string' || !Array.isArray(state.hubs) || !Array.isArray(state.squads)) {
    throw new Error('The configured URL did not return a Duo match.')
  }
  return state
}
