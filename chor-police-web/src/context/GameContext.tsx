import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { hubIds, initialHubs, type Hub, type HubId, type Role } from '../lib/gameRules'
import { issueReportChannel, readIssueReports, saveIssueDecision, saveIssueReport, type IssueReport, type ReviewDecision } from '../lib/issueReports'

interface Squad {
  name: string
  totalCash: number
  steals: number
  busts: number
  raids: number
}

interface GameState {
  squad: Squad
  role: Role
  half: 1 | 2
  hubs: Hub[]
  activeClue?: { targetHubId: HubId }
  message: string
}

type Action =
  | { type: 'scan'; hubId: HubId; now: number }
  | { type: 'report'; hubId: HubId }
  | { type: 'reset' | 'halftime' }

const initialState: GameState = {
  squad: { name: 'Campus Runners', totalCash: 1200, steals: 0, busts: 0, raids: 0 },
  role: 'CHOR',
  half: 1,
  hubs: initialHubs,
  message: '',
}

function updateGame(state: GameState, action: Action): GameState {
  if (action.type === 'reset') {
    return {
      ...state,
      hubs: state.hubs.map((hub) => ({ ...hub, activeTimers: [] })),
      message: 'Hub cooldowns cleared.',
    }
  }
  if (action.type === 'halftime') {
    if (state.half === 2) return state
    return {
      ...state,
      half: 2,
      role: state.role === 'CHOR' ? 'POLICE' : 'CHOR',
      activeClue: undefined,
      message: 'Halftime complete. Your squad has switched roles.',
    }
  }
  if (!('hubId' in action)) return state
  const hub = state.hubs.find(({ id }) => id === action.hubId)
  if (!hub) return state
  if (action.type === 'report') {
    return { ...state, message: `Tamper photo submitted for ${hub.id}.` }
  }
  if (hub.status === 'offline') return { ...state, message: `${hub.id} is offline.` }
  if (hub.activeTimers.some((end) => end > action.now)) {
    return { ...state, message: `${hub.id} is on cooldown.` }
  }

  const squad = { ...state.squad }
  let activeClue = state.activeClue
  let vaultPool = hub.vaultPool
  let message: string
  if (state.role === 'POLICE') {
    const payout = vaultPool || 100
    squad.totalCash += payout
    if (vaultPool > 0) {
      squad.raids += 1
      vaultPool = 0
      message = `Vault raided at ${hub.id}. +₹${payout}`
    } else {
      squad.busts += 1
      message = `Bust recorded at ${hub.id}. +₹${payout}`
    }
  } else if (activeClue?.targetHubId === hub.id) {
    const payout = vaultPool || 200
    squad.totalCash += payout
    squad.steals += 1
    activeClue = undefined
    vaultPool = 0
    message = `Vault claimed at ${hub.id}. +₹${payout}`
  } else if (activeClue) {
    return { ...state, message: `Your clue leads to ${activeClue.targetHubId}.` }
  } else {
    const start = hubIds.indexOf(hub.id)
    const next = [...state.hubs.slice(start + 1), ...state.hubs.slice(0, start)]
    const target = next.find((candidate) => candidate.status === 'active')
    if (!target) return { ...state, message: 'No clue targets are currently available.' }
    squad.totalCash += 100
    squad.steals += 1
    vaultPool += 100
    activeClue = { targetHubId: target.id }
    message = `Steal recorded. +₹100. Your next clue leads to ${target.id}.`
  }

  return {
    ...state,
    squad,
    activeClue,
    message,
    hubs: state.hubs.map((candidate) =>
      candidate.id === hub.id
        ? { ...hub, vaultPool, activeTimers: [action.now + 30_000] }
        : candidate,
    ),
  }
}

interface GameContextValue extends GameState {
  scanHub: (hubId: HubId) => void
  issueReports: IssueReport[]
  issueReportsError: boolean
  reportIssue: (hubId: HubId, photo: Blob) => Promise<void>
  reviewIssue: (id: string, decision: ReviewDecision) => Promise<void>
  resetCooldowns: () => void
  swapRoles: () => void
}

const GameContext = createContext<GameContextValue | null>(null)

export function GameProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(initialState)
  const [issueReports, setIssueReports] = useState<IssueReport[]>([])
  const [issueReportsError, setIssueReportsError] = useState(false)
  const channel = useRef<BroadcastChannel | null>(null)
  const latestRead = useRef(0)

  const refreshReports = useCallback(async () => {
    const read = ++latestRead.current
    try {
      const reports = await readIssueReports()
      if (read !== latestRead.current) return
      setIssueReports(reports)
      setIssueReportsError(false)
    } catch {
      if (read === latestRead.current) setIssueReportsError(true)
    }
  }, [])

  useEffect(() => {
    const onChange = () => { void refreshReports() }
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel(issueReportChannel)
      channel.current.addEventListener('message', onChange)
    }
    window.addEventListener('focus', onChange)
    onChange()
    return () => {
      latestRead.current += 1
      window.removeEventListener('focus', onChange)
      channel.current?.close()
      channel.current = null
    }
  }, [refreshReports])

  function dispatch(action: Action) {
    setState((current) => updateGame(current, action))
  }

  async function reportIssue(hubId: HubId, photo: Blob) {
    await saveIssueReport(hubId, photo)
    channel.current?.postMessage('changed')
    dispatch({ type: 'report', hubId })
    await refreshReports()
  }

  async function reviewIssue(id: string, decision: ReviewDecision) {
    await saveIssueDecision(id, decision)
    channel.current?.postMessage('changed')
    await refreshReports()
  }

  return (
    <GameContext.Provider value={{
      ...state,
      issueReports,
      issueReportsError,
      scanHub: (hubId) => dispatch({ type: 'scan', hubId, now: Date.now() }),
      reportIssue,
      reviewIssue,
      resetCooldowns: () => dispatch({ type: 'reset' }),
      swapRoles: () => dispatch({ type: 'halftime' }),
    }}>
      {children}
    </GameContext.Provider>
  )
}

export function useGame() {
  const game = useContext(GameContext)
  if (!game) throw new Error('useGame requires GameProvider')
  return game
}
