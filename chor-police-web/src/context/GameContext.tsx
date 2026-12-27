import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createGameSocket, gameApiUrl, isDuoApi } from '../lib/gameSocket'
import { DuoApiError, requestDuoState, type DuoState } from '../lib/duoApi'
import type { Hub, HubId, Role } from '../lib/gameRules'
import type { IssueReport, ReviewDecision } from '../lib/issueReports'

interface Squad {
  name: string
  totalCash: number
  steals: number
  busts: number
  raids: number
  memberCount?: number
  members?: { displayName: string }[]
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
  isHost: boolean
  hubs: Hub[]
  squads: Squad[]
  squad?: Squad
  role?: Role
  activeClue?: { targetHubId: HubId }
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
const duoGameplayMessage = 'Duo gameplay is unavailable. The Duo API currently supports the lobby.'

function duoScore(squad: DuoState['squads'][number]): Squad {
  return { name: squad.name, totalCash: squad.totalCash, ...squad.stats, memberCount: squad.memberCount, members: squad.members }
}

function duoRoom(state: DuoState): Room {
  const half = state.status === 'half2' || state.status === 'ended' ? 2 : 1
  return {
    code: state.joinCode, matchId: state.matchId, lobbyVersion: state.lobbyVersion,
    status: state.status === 'lobby' ? 'lobby' : state.status === 'ended' ? 'finished' : 'started',
    half,
    isHost: state.isHost,
    hubs: state.hubs.map(({ hubId, activeTimers, ...hub }) => ({ ...hub, id: hubId, activeTimers: activeTimers.map(({ endsAt }) => Date.parse(endsAt)) })),
    squads: state.squads.map(duoScore),
    squad: state.squad && duoScore(state.squad),
    role: state.squad?.role === 'chor' ? 'CHOR' : state.squad?.role === 'police' ? 'POLICE' : undefined,
    activeClue: state.squad?.activeClue ?? undefined,
    issueReports: [],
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

  function playableAction(event: string, body?: object) {
    if (!isDuoApi) return run(event, body)
    setMessage(duoGameplayMessage)
    return Promise.resolve(false)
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
    startRoom: () => playableAction('room:start'),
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
    scanHub: (hubId: HubId) => { void playableAction('game:scan', { hubId }) },
    swapRoles: () => { void playableAction('game:halftime') },
    resetCooldowns: () => { void playableAction('game:reset') },
    reportIssue: async (hubId: HubId, photo: Blob) => {
      if (isDuoApi) throw new Error(duoGameplayMessage)
      if (photo.size > 256 * 1024) throw new Error('Take a smaller photo and try again.')
      await request('issue:report', { hubId, photo: { type: photo.type, data: await readPhoto(photo) } })
    },
    reviewIssue: async (id: string, status: ReviewDecision) => {
      if (isDuoApi) throw new Error(duoGameplayMessage)
      await request('issue:review', { id, status })
    },
  }
}

const GameContext = createContext<ReturnType<typeof useLiveGame> | null>(null)

export function GameProvider({ children }: { children: ReactNode }) {
  return <GameContext.Provider value={useLiveGame()}>{children}</GameContext.Provider>
}

export function useGame() {
  const game = useContext(GameContext)
  if (!game) throw new Error('useGame requires GameProvider')
  return game
}
