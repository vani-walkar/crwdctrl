import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createGameSocket } from '../lib/gameSocket'
import type { Hub, HubId, Role } from '../lib/gameRules'
import type { IssueReport, ReviewDecision } from '../lib/issueReports'

interface Squad {
  name: string
  totalCash: number
  steals: number
  busts: number
  raids: number
}

interface WireReport extends Omit<IssueReport, 'photo'> {
  photo?: { type: string; data: string }
}

interface Room {
  code: string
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
    async function connect() {
      setConnectionError('')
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
    function disconnect() {
      setReady(false)
      setConnectionError('Disconnected from the Game API. Reconnecting…')
    }
    function connectionFailed(error: Error) {
      setReady(false)
      setConnectionError(error.message)
    }
    socket.on('connect', connect)
    socket.on('disconnect', disconnect)
    socket.on('connect_error', connectionFailed)
    socket.on('room:state', setCurrent)
    socket.on('room:left', clearRoom)
    socket.connect()
    return () => {
      active = false
      socket.off('connect', connect)
      socket.off('disconnect', disconnect)
      socket.off('connect_error', connectionFailed)
      socket.off('room:state', setCurrent)
      socket.off('room:left', clearRoom)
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

  const wireReports = room?.issueReports
  const issueReports = useMemo<IssueReport[]>(() => (wireReports ?? []).map(({ photo, ...report }) => ({
    ...report,
    photo: photo ? new Blob([Uint8Array.from(atob(photo.data), (byte) => byte.charCodeAt(0))], { type: photo.type }) : undefined,
  })), [wireReports])

  return {
    room, ready, connectionError, message, issueReports,
    hubs: room?.hubs ?? [],
    reconnect: () => { socket.disconnect(); socket.connect() },
    createRoom: () => run('room:create'),
    joinRoom: (code: string, name: string) => run('room:join', { code, name }),
    startRoom: () => run('room:start'),
    leaveRoom: async () => {
      if (await run('room:leave')) {
        sessionStorage.removeItem(roomKey)
        setRoom(undefined)
      }
    },
    scanHub: (hubId: HubId) => { void run('game:scan', { hubId }) },
    swapRoles: () => { void run('game:halftime') },
    resetCooldowns: () => { void run('game:reset') },
    reportIssue: async (hubId: HubId, photo: Blob) => {
      if (photo.size > 256 * 1024) throw new Error('Take a smaller photo and try again.')
      await request('issue:report', { hubId, photo: { type: photo.type, data: await readPhoto(photo) } })
    },
    reviewIssue: async (id: string, status: ReviewDecision) => { await request('issue:review', { id, status }) },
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
