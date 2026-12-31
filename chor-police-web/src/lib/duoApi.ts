import { gameApiUrl, gameIdentity } from './gameSocket'
import type { Hub, HubId, SquadTimerState } from './gameRules'

interface DuoSquad extends Omit<SquadTimerState, 'freezeUntil' | 'getawayUntil'> {
  squadId: string
  name: string
  totalCash: number
  stats: { steals: number; busts: number; raids: number }
  memberCount?: number
  members?: { displayName: string }[]
  role?: 'chor' | 'police'
  soloOverride?: boolean
  unbankedCash?: number
  freezeUntil?: string
  getawayUntil?: string
  activeClue?: { clueId: string; targetHubId?: HubId; clueText?: string; riddle?: string; pinExpiresAt?: string } | null
}

export interface DuoState {
  matchId: string
  joinCode: string
  status: 'lobby' | 'half1' | 'halftime' | 'half2' | 'ended'
  startedAt?: string
  phaseEndsAt?: string
  goldenSurgeStartsAt?: number
  halfDurationSec: number
  hasPlayableHubPair?: boolean
  lobbyVersion: number
  isHost: boolean
  hubs: (Pick<Hub, 'name' | 'zone' | 'coordinates' | 'status' | 'vaultPool'> & {
    hubId: HubId
    activeTimerCount: number
    activeTimers: { timerId: string; squadId: string; endsAt: string; kind: 'steal' | 'deposit' }[]
    isGolden: boolean
    isReserve: boolean
    raidCooldownUntil?: string
  })[]
  squads: DuoSquad[]
  squad?: DuoSquad
  reports?: { id: string; hubId: HubId; status: 'pending' | 'approved' | 'rejected' | 'false_report'; createdAt: string;
    photoUrl?: string; reporter?: string; suspect?: string; verificationEndsAt?: number }[]
}

export class DuoApiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

async function authHeaders() {
  const { token, devUserId } = await gameIdentity()
  const headers = new Headers()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (devUserId) headers.set('x-dev-user-id', devUserId)
  return headers
}

export async function requestDuoState(path: string, method: 'GET' | 'POST', body?: object): Promise<DuoState> {
  const headers = await authHeaders()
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

export async function fetchDuoPhoto(path: string, signal: AbortSignal) {
  if (!/^\/api\/matches\/[a-f\d-]+\/host\/reports\/[a-f\d]+\/photo$/i.test(path)) throw new Error('Invalid photo reference.')
  const response = await fetch(`${gameApiUrl}${path}`, { headers: await authHeaders(), signal, cache: 'no-store' })
  if (!response.ok) throw new Error('Could not load the report photo.')
  return response.blob()
}
