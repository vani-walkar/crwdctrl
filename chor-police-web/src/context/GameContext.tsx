import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createGameSocket, gameApiUrl, isDuoApi, isLocalDemo } from '../lib/gameSocket'
import { DuoApiError, requestDuoState, type DuoState } from '../lib/duoApi'
import { hubIds, type Hub, type HubId, type Role, type SquadTimerState } from '../lib/gameRules'
import type { IssueReport, ReviewDecision } from '../lib/issueReports'

interface Squad extends SquadTimerState {
  squadId?: string
  name: string
  totalCash: number
  steals: number
  busts: number
  raids: number
  memberCount?: number
  members?: { displayName: string }[]
  soloOverride?: boolean
  unbankedCash?: number
}

interface WireReport extends Omit<IssueReport, 'photo'> {
  photo?: { type: string; data: string }
}

interface Room {
  code: string
  matchId?: string
  lobbyVersion?: number
  status: 'lobby' | 'started' | 'finished'
  half: 1 | 2
  deadline?: number
  goldenSurgeStartsAt?: number
  hasPlayableHubPair?: boolean
  isHost: boolean
  hubs: Hub[]
  squads: Squad[]
  squad?: Squad
  role?: Role
  activeClue?: { clueId?: string; targetHubId?: HubId; clueText?: string; riddle?: string; pinExpiresAt?: string }
  issueReports: WireReport[]
}

interface Reply {
  ok: boolean
  error?: string
  room?: Room
  message?: string
}

const roomKey = 'chor-police-room'
const duoRoomKey = `chor-police-duo:${gameApiUrl}`
const dateMs = (value?: string) => value ? Date.parse(value) : undefined

function duoScore(squad: DuoState['squads'][number]): Squad {
  return { squadId: squad.squadId, name: squad.name, totalCash: squad.totalCash, ...squad.stats,
    memberCount: squad.memberCount, members: squad.members, soloOverride: squad.soloOverride, unbankedCash: squad.unbankedCash,
    freezeUntil: dateMs(squad.freezeUntil), getawayUntil: dateMs(squad.getawayUntil), getawayHubId: squad.getawayHubId,
    pendingScans: squad.pendingScans, hubCooldowns: squad.hubCooldowns, bustCooldowns: squad.bustCooldowns }
}

function duoRoom(state: DuoState): Room {
  const half = state.status === 'half2' || state.status === 'ended' ? 2 : 1
  return {
    code: state.joinCode, matchId: state.matchId, lobbyVersion: state.lobbyVersion,
    status: state.status === 'lobby' ? 'lobby' : state.status === 'ended' ? 'finished' : 'started',
    half,
    deadline: dateMs(state.phaseEndsAt),
    goldenSurgeStartsAt: state.goldenSurgeStartsAt,
    hasPlayableHubPair: state.hasPlayableHubPair,
    isHost: state.isHost,
    hubs: state.hubs.map(({ hubId, activeTimers, raidCooldownUntil, ...hub }) => ({ ...hub, id: hubId,
      activeTimers: activeTimers.map(({ endsAt }) => Date.parse(endsAt)), raidCooldownUntil: dateMs(raidCooldownUntil),
      gameTimers: activeTimers.map(({ endsAt, ...timer }) => ({ ...timer, endsAt: Date.parse(endsAt) })),
    })),
    squads: state.squads.map(duoScore),
    squad: state.squad && duoScore(state.squad),
    role: state.squad?.role === 'chor' ? 'CHOR' : state.squad?.role === 'police' ? 'POLICE' : undefined,
    activeClue: state.squad?.activeClue ?? undefined,
    issueReports: (state.reports ?? []).map(({ createdAt, status, ...report }) => ({ ...report, submittedAt: Date.parse(createdAt),
      status: status === 'approved' ? 'confirmed' : status === 'rejected' ? 'dismissed' : status })),
  }
}

async function bindDuoMatch(socket: ReturnType<typeof createGameSocket>, matchId: string) {
  const reply: { ok: boolean; state?: DuoState; error?: string } = await socket.timeout(7000).emitWithAck('join_match', { matchId })
  if (!reply.ok || !reply.state) throw new Error(reply.error ?? 'Could not subscribe to the match.')
  return reply.state
}

function isUnavailableMatch(error: unknown) {
  return error instanceof DuoApiError && [403, 404].includes(error.status)
}

function readPhoto(photo: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('Could not read the photo.'))
    reader.readAsDataURL(photo)
  })
}

function useLiveGame() {
  const [message, setMessage] = useState('')
  const [connectionError, setConnectionError] = useState('')
  const [ready, setReady] = useState(false)
  const [room, setRoom] = useState<Room>()
  const [serverTimeOffset, setServerTimeOffset] = useState(0)
  const [socket] = useState(() => createGameSocket(setConnectionError))

  useEffect(() => {
    let active = true
    function setCurrent(next: Room) {
      sessionStorage.setItem(roomKey, next.code)
      setRoom(next)
    }
    function clearRoom() {
      sessionStorage.removeItem(roomKey)
      setRoom(undefined)
    }
    function setServerTime({ now }: { now: number }) {
      if (Number.isFinite(now)) setServerTimeOffset(now - Date.now())
    }
    function setDuoCurrent(state: DuoState) {
      if (sessionStorage.getItem(duoRoomKey) !== state.matchId) return
      setRoom((current) => current?.matchId === state.matchId && (current.lobbyVersion ?? 0) > state.lobbyVersion ? current : duoRoom(state))
    }
    function notify({ message: text }: { message: string }) { setMessage(text) }
    async function resumeDuo(matchId: string) {
      const socketId = socket.id
      const isCurrent = () => active && socket.connected && socket.id === socketId && sessionStorage.getItem(duoRoomKey) === matchId
      try {
        const snapshot = await requestDuoState(`/${encodeURIComponent(matchId)}/state`, 'GET')
        if (!isCurrent()) return
        setDuoCurrent(snapshot)
        await bindDuoMatch(socket, matchId)
        if (isCurrent()) setReady(true)
      } catch (error) {
        if (!isCurrent()) return
        if (isUnavailableMatch(error)) {
          sessionStorage.removeItem(duoRoomKey)
          setRoom(undefined)
          setReady(true)
        } else {
          setConnectionError(error instanceof Error ? error.message : 'Could not restore your Duo match.')
        }
      }
    }
    async function connect() {
      setConnectionError('')
      if (isDuoApi) {
        const matchId = sessionStorage.getItem(duoRoomKey)
        if (matchId) await resumeDuo(matchId)
        else if (active) setReady(true)
        return
      }
      const code = sessionStorage.getItem(roomKey)
      if (code) {
        try {
          const reply: Reply = await socket.timeout(7000).emitWithAck('room:resume', { code })
          if (!active || !socket.connected) return
          if (reply.room) setCurrent(reply.room)
          else if (reply.error === 'This room is unavailable.' || reply.error === 'This lobby is unavailable.') clearRoom()
          else throw new Error(reply.error)
        } catch {
          if (active) setConnectionError('Could not restore your room. Reconnect to try again.')
          return
        }
      }
      if (active) setReady(true)
    }
    function disconnect(reason: string) {
      setReady(false)
      setConnectionError(reason === 'io server disconnect'
        ? 'The server closed this connection. Select Reconnect to continue here.'
        : 'Disconnected from the Game API. Reconnecting…')
    }
    function connectionFailed(error: Error) {
      setReady(false)
      setConnectionError(error.message === 'xhr poll error' || error.message === 'websocket error'
        ? `Could not connect to the ${isDuoApi ? 'Duo API' : 'Game API'} at ${gameApiUrl}. Check that the server is running and that its client origin matches this page.`
        : error.message)
    }
    socket.on('connect', connect)
    socket.on('disconnect', disconnect)
    socket.on('connect_error', connectionFailed)
    if (isDuoApi) {
      socket.on('match_state', setDuoCurrent)
      socket.on('server_time', setServerTime)
      socket.on('notification', notify)
    } else {
      socket.on('room:state', setCurrent)
      socket.on('room:left', clearRoom)
    }
    socket.connect()
    return () => {
      active = false
      socket.off('connect', connect)
      socket.off('disconnect', disconnect)
      socket.off('connect_error', connectionFailed)
      socket.off('room:state', setCurrent)
      socket.off('room:left', clearRoom)
      socket.off('match_state', setDuoCurrent)
      socket.off('server_time', setServerTime)
      socket.off('notification', notify)
      socket.disconnect()
    }
  }, [socket])

  async function request(event: string, body?: object) {
    if (!ready || !socket.connected) throw new Error('Connect to the Game API first.')
    let reply: Reply
    try {
      reply = await socket.timeout(7000).emitWithAck(event, body)
    } catch {
      throw new Error('The server did not respond. Check the current room state before retrying.')
    }
    if (!reply.ok) throw new Error(reply.error ?? 'The request failed.')
    return reply
  }

  async function run(event: string, body?: object) {
    setMessage('')
    try {
      const result = await request(event, body)
      if (result.message) setMessage(result.message)
      return true
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The request failed.')
      return false
    }
  }

  async function openDuoMatch(path: string, body?: object) {
    setMessage('')
    try {
      if (!ready || !socket.connected) throw new Error('Connect to the Duo API first.')
      const state = await requestDuoState(path, 'POST', body)
      sessionStorage.setItem(duoRoomKey, state.matchId)
      setRoom(duoRoom(state))
      setReady(false)
      try {
        if (!socket.connected) throw new Error('Reconnect to receive live lobby updates.')
        const socketId = socket.id
        await bindDuoMatch(socket, state.matchId)
        if (socket.connected && socket.id === socketId) setReady(true)
      } catch (error) {
        setConnectionError(error instanceof Error ? error.message : 'Could not subscribe to live lobby updates.')
      }
      return true
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The request failed.')
      return false
    }
  }

  async function hostDuoAction(path: string, body?: object) {
    if (!ready || !room?.matchId) throw new Error('Connect to the Duo API first.')
    const matchId = room.matchId
    const state = await requestDuoState(`/${encodeURIComponent(matchId)}/host/${path}`, 'POST', body)
    if (sessionStorage.getItem(duoRoomKey) === matchId) {
      setRoom((current) => current?.matchId === matchId && (current.lobbyVersion ?? 0) > state.lobbyVersion ? current : duoRoom(state))
    }
  }

  async function hostAction(path: string, legacyEvent: string, body?: object) {
    if (!isDuoApi) return run(legacyEvent, body)
    setMessage('')
    try { await hostDuoAction(path, body); return true }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Host action failed.'); return false }
  }

  const wireReports = room?.issueReports
  const issueReports = useMemo<IssueReport[]>(() => (wireReports ?? []).map(({ photo, ...report }) => ({
    ...report,
    photo: photo ? new Blob([Uint8Array.from(atob(photo.data), (byte) => byte.charCodeAt(0))], { type: photo.type }) : undefined,
  })), [wireReports])

  return {
    room, ready, connectionError, message, issueReports, isDuoApi, serverTimeOffset,
    hubs: room?.hubs ?? [],
    reconnect: () => { socket.disconnect(); socket.connect() },
    createRoom: () => isDuoApi ? openDuoMatch('') : run('room:create'),
    joinRoom: (code: string, name: string, displayName?: string) => isDuoApi
      ? openDuoMatch(`/${encodeURIComponent(code.trim().toUpperCase())}/join`, { squadName: name, displayName })
      : run('room:join', { code, name }),
    startRoom: () => hostAction('start', 'room:start'),
    setSoloOverride: (squadId: string, enabled: boolean) => hostAction(`squads/${encodeURIComponent(squadId)}/solo-override`, '', { enabled }),
    leaveRoom: async () => {
      if (isDuoApi) {
        sessionStorage.removeItem(duoRoomKey)
        setRoom(undefined)
        setMessage('')
        socket.disconnect().connect()
        return
      }
      if (await run('room:leave')) {
        sessionStorage.removeItem(roomKey)
        setRoom(undefined)
      }
    },
    scanHub: (hubId: HubId) => run(isDuoApi ? 'scan_hub' : 'game:scan', { hubId }),
    submitRiddle: async (clueId: string, answer: string) => {
      const result = await request('solve_clue', { clueId, answer })
      if (result.message) setMessage(result.message)
    },
    swapRoles: () => { void hostAction('halftime', 'game:halftime') },
    resetCooldowns: () => { void hostAction('reset-cooldowns', 'game:reset') },
    reopenHub: (hubId: HubId) => hostAction(`hubs/${hubId}/reopen`, ''),
    reportIssue: async (hubId: HubId, photo: Blob) => {
      if (photo.size > 256 * 1024) throw new Error('Take a smaller photo and try again.')
      const result = await request(isDuoApi ? 'report_issue' : 'issue:report', { hubId, photo: { type: photo.type, data: await readPhoto(photo) } })
      if (result.message) setMessage(result.message)
    },
    reviewIssue: async (id: string, status: ReviewDecision) => {
      if (isDuoApi) await hostDuoAction(`reports/${encodeURIComponent(id)}/resolve`, { status: status === 'confirmed' ? 'approved' : 'rejected' })
      else await request('issue:review', { id, status })
    },
  }
}

const GameContext = createContext<ReturnType<typeof useLiveGame> | null>(null)

function LiveGameProvider({ children }: { children: ReactNode }) {
  return <GameContext.Provider value={useLiveGame()}>{children}</GameContext.Provider>
}

function DemoGameProvider({ children }: { children: ReactNode }) {
  const [room, setRoom] = useState<Room>()
  const [message, setMessage] = useState('')
  const [issueReports, setReports] = useState<IssueReport[]>([])
  const halfMs = 35 * 60_000

  function open(isHost: boolean, name: string) {
    const squad = { name: name || 'Campus Runners', totalCash: 1200, steals: 0, busts: 0, raids: 0 }
    setRoom({ code: 'DEMO01', status: isHost ? 'lobby' : 'started', deadline: isHost ? undefined : Date.now() + halfMs,
      half: 1, isHost, squad, role: 'CHOR', squads: [squad, { ...squad, name: 'Demo Rivals', totalCash: 0 }], issueReports: [],
      hubs: hubIds.map((id, index) => ({ id, name: ['Main Gate', 'Library Steps', 'Student Centre', 'West Courtyard', 'Sports Pavilion', 'Auditorium'][index],
        status: id === 'H4' ? 'offline' : 'active', activeTimers: [], vaultPool: id === 'H2' ? 250 : id === 'H5' ? 400 : 0 })),
    })
    setReports([])
    setMessage('')
    return true
  }

  function changeHalf() {
    setRoom((current) => current?.status === 'started' && current.half === 1
      ? { ...current, half: 2, role: current.role === 'CHOR' ? 'POLICE' : 'CHOR', deadline: Date.now() + halfMs, activeClue: undefined }
      : current)
  }

  useEffect(() => {
    if (room?.status !== 'started' || !room.deadline) return
    const timer = window.setTimeout(() => {
      setRoom((current) => {
        if (!current || current.status !== 'started' || current.deadline !== room.deadline) return current
        return current.half === 1 ? { ...current, half: 2, role: current.role === 'CHOR' ? 'POLICE' : 'CHOR', deadline: room.deadline! + halfMs, activeClue: undefined }
          : { ...current, status: 'finished', activeClue: undefined }
      })
    }, Math.max(0, room.deadline - Date.now()))
    return () => window.clearTimeout(timer)
  }, [room?.deadline, room?.status, halfMs])

  const local: ReturnType<typeof useLiveGame> = {
    room, message, issueReports, hubs: room?.hubs ?? [], ready: true, connectionError: '', isDuoApi: false, serverTimeOffset: 0,
    reconnect: () => {}, createRoom: async () => open(true, ''), joinRoom: async (_code, name) => open(false, name),
    startRoom: async () => { setRoom((current) => current && { ...current, status: 'started', deadline: Date.now() + halfMs }); return true },
    setSoloOverride: async () => false,
    leaveRoom: async () => { setRoom(undefined); setMessage(''); setReports([]) },
    submitRiddle: async () => {},
    scanHub: async (hubId) => {
      const hub = room?.hubs.find(({ id }) => id === hubId)
      if (!room?.squad || room.status !== 'started' || !hub) return false
      if (hub.status === 'offline' || hub.activeTimers.some((end) => end > Date.now())) {
        setMessage(`${hubId} ${hub.status === 'offline' ? 'is offline.' : 'is on cooldown.'}`)
        return false
      }
      const squad = { ...room.squad }
      const police = room.role === 'POLICE'
      const clue = room.activeClue
      if (!police && clue && clue.targetHubId !== hubId) { setMessage(`Your clue leads to ${clue.targetHubId}.`); return false }
      const collect = police || Boolean(clue)
      const target = room.hubs.find((entry) => entry.status === 'active' && entry.id !== hubId)
      const cash = collect ? hub.vaultPool || (police ? 100 : 200) : 100
      squad.totalCash += cash
      if (police) { if (hub.vaultPool) squad.raids += 1; else squad.busts += 1 }
      else squad.steals += 1
      setRoom({ ...room, squad, squads: room.squads.map((entry) => entry === room.squad ? squad : entry),
        activeClue: !collect && target ? { targetHubId: target.id } : undefined,
        hubs: room.hubs.map((entry) => entry.id === hubId ? { ...hub, vaultPool: collect ? 0 : hub.vaultPool + 100, activeTimers: [Date.now() + 30_000] } : entry),
      })
      setMessage(`${hubId} scanned. +₹${cash}${!collect && target ? ` · Clue leads to ${target.id}` : ''}`)
      return true
    },
    swapRoles: changeHalf,
    resetCooldowns: () => setRoom((current) => current && { ...current, hubs: current.hubs.map((hub) => ({ ...hub, activeTimers: [] })) }),
    reopenHub: async () => false,
    reportIssue: async (hubId, photo) => setReports((reports) => [{ id: crypto.randomUUID(), hubId, photo, status: 'pending', submittedAt: Date.now() }, ...reports]),
    reviewIssue: async (id, status) => {
      const report = issueReports.find((entry) => entry.id === id)
      setReports((reports) => reports.map((entry) => entry.id === id ? { ...entry, status } : entry))
      if (status === 'confirmed' && report) setRoom((current) => current && { ...current,
        hubs: current.hubs.map((hub) => hub.id === report.hubId ? { ...hub, status: 'offline' } : hub),
        activeClue: current.activeClue?.targetHubId === report.hubId ? undefined : current.activeClue,
      })
    },
  }
  return <GameContext.Provider value={local}>{children}</GameContext.Provider>
}

export function GameProvider({ children }: { children: ReactNode }) {
  return isLocalDemo ? <DemoGameProvider>{children}</DemoGameProvider> : <LiveGameProvider>{children}</LiveGameProvider>
}

export function useGame() {
  const game = useContext(GameContext)
  if (!game) throw new Error('useGame requires GameProvider')
  return game
}
