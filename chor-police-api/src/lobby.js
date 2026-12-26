import { randomInt, randomUUID } from 'node:crypto'
import { advanceMatch, createMatch, scanHub, startMatch, swapRoles } from './match.js'

const CODE_SPACE = 36 ** 6
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

function requireGame(condition, message) {
  if (!condition) throw new Error(message)
}

function score({ name, totalCash, steals, busts, raids }) {
  return { name, totalCash, steals, busts, raids }
}

function snapshot(room, uid) {
  const squad = room.squads.find((member) => member.uid === uid)
  return {
    code: room._id,
    status: room.status,
    half: room.half,
    deadline: room.deadline,
    isHost: room.host === uid,
    hubs: room.hubs,
    squads: room.squads.map(score),
    squad: squad && score(squad),
    role: squad?.role,
    activeClue: squad?.activeClue,
    issueReports: room.reports.map(({ photo, uid: reporter, ...report }) => ({
      ...report,
      photo: room.host === uid ? photo : undefined,
    })),
  }
}

export function registerLobby(io, store) {
  const rooms = new Map()
  let pending = Promise.resolve()

  function serialize(work) {
    const result = pending.then(work)
    pending = result.catch(() => {})
    return result
  }

  async function load(code) {
    if (!code) return null
    try {
      return rooms.get(code) ?? await store.load(code)
    } catch (error) {
      console.error('Could not load room', error.name)
      throw new Error('Game storage is temporarily unavailable.')
    }
  }

  async function save(room) {
    try {
      await store.save(room)
    } catch (error) {
      console.error('Could not save room', error.name)
      throw new Error('Game storage is temporarily unavailable.')
    }
    rooms.set(room._id, room)
  }

  function publish(room) {
    for (const id of io.sockets.adapter.rooms.get(room._id) ?? []) {
      const member = io.sockets.sockets.get(id)
      member?.emit('room:state', snapshot(room, member.data.uid))
    }
  }

  async function updateClock(room) {
    if (room.status !== 'started' || Date.now() < room.deadline) return room
    const next = structuredClone(room)
    advanceMatch(next, Date.now())
    await save(next)
    publish(next)
    return next
  }

  const timer = setInterval(() => {
    if (![...rooms.values()].some((room) => room.status === 'started' && room.deadline <= Date.now())) return
    void serialize(async () => {
      for (const room of rooms.values()) await updateClock(room)
    }).catch(() => {})
  }, 1000)
  timer.unref()

  io.on('connection', (socket) => {
    const { uid } = socket.data

    function handle(event, work) {
      socket.on(event, (input, reply) => {
        if (typeof input === 'function') {
          reply = input
          input = undefined
        }
        if (typeof reply !== 'function') return
        void serialize(async () => {
          try {
            if (socket.connected) reply({ ok: true, ...await work(input) })
          } catch (error) {
            reply({ ok: false, error: error.message })
          }
        })
      })
    }

    async function enter(room) {
      requireGame(socket.connected, 'Your connection was interrupted.')
      await socket.join(room._id)
      socket.data.code = room._id
      publish(room)
      return { room: snapshot(room, uid) }
    }

    handle('room:create', async () => {
      requireGame(!socket.data.code, 'Leave your current room first.')
      let code
      do {
        code = randomInt(CODE_SPACE).toString(36).toUpperCase().padStart(6, '0')
      } while (await load(code))
      const room = createMatch(code, uid)
      await save(room)
      return enter(room)
    })

    async function join(input, resume) {
      const code = typeof input?.code === 'string' ? input.code.trim().toUpperCase() : ''
      requireGame(/^[A-Z0-9]{6}$/.test(code), 'Enter a valid six-character room code.')
      requireGame(!socket.data.code || socket.data.code === code, 'Leave your current room first.')
      const stored = await load(code)
      requireGame(stored, 'This room is unavailable.')
      const room = await updateClock(stored)
      if (room.host === uid || room.squads.some((squad) => squad.uid === uid)) {
        rooms.set(code, room)
        return enter(room)
      }
      requireGame(!resume && room.status === 'lobby', 'This lobby is unavailable.')
      const name = typeof input?.name === 'string' ? input.name.trim() : ''
      requireGame(name && name.length <= 40, 'Enter a squad name of 1–40 characters.')
      requireGame(room.squads.length < 60, 'This lobby is full.')
      requireGame(!room.squads.some((squad) => squad.name.toLowerCase() === name.toLowerCase()), 'That squad name is already in use.')
      const next = structuredClone(room)
      next.squads.push({ uid, name, totalCash: 1200, steals: 0, busts: 0, raids: 0 })
      await save(next)
      return enter(next)
    }

    handle('room:join', (input) => join(input, false))
    handle('room:resume', (input) => join(input, true))
    handle('room:leave', async () => {
      const code = socket.data.code
      if (!code) return {}
      const room = await load(code)
      if (room?.status === 'lobby' && room.host !== uid) {
        const next = structuredClone(room)
        next.squads = next.squads.filter((squad) => squad.uid !== uid)
        await save(next)
        for (const id of io.sockets.adapter.rooms.get(code) ?? []) {
          const member = io.sockets.sockets.get(id)
          if (member?.data.uid !== uid) continue
          await member.leave(code)
          delete member.data.code
          member.emit('room:left')
        }
        publish(next)
      } else {
        await socket.leave(code)
        delete socket.data.code
      }
      return {}
    })

    function action(event, permission, apply) {
      handle(event, async (input) => {
        const stored = await load(socket.data.code)
        requireGame(stored, 'Join a room first.')
        const room = structuredClone(await updateClock(stored))
        const squad = room.squads.find((member) => member.uid === uid)
        requireGame(permission === 'host' ? room.host === uid : squad, permission === 'host' ? 'Only the host can do that.' : 'Join as a squad first.')
        const message = apply(room, squad, input)
        await save(room)
        publish(room)
        return { message }
      })
    }

    action('room:start', 'host', (room) => {
      requireGame(room.status === 'lobby' && room.squads.length >= 2, 'The lobby needs at least two squads to start.')
      startMatch(room, Date.now())
    })
    action('game:scan', 'squad', (room, squad, input) => {
      requireGame(room.status === 'started', 'The match is not in play.')
      return scanHub(room, squad, input?.hubId, Date.now())
    })
    action('game:halftime', 'host', (room) => {
      requireGame(room.status === 'started' && room.half === 1, 'Halftime is unavailable.')
      swapRoles(room, Date.now())
    })
    action('game:reset', 'host', (room) => {
      requireGame(room.status === 'started', 'The match is not in play.')
      for (const hub of room.hubs) hub.activeTimers = []
      return 'Hub cooldowns cleared.'
    })
    action('issue:report', 'squad', (room, squad, input) => {
      requireGame(room.status === 'started', 'The match is not in play.')
      requireGame(room.hubs.some((hub) => hub.id === input?.hubId), 'Unknown hub.')
      requireGame(room.reports.length < 24, 'This game has reached its report limit.')
      const { type, data } = input?.photo ?? {}
      requireGame(IMAGE_TYPES.has(type) && typeof data === 'string' && data.length <= 350_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(data), 'Upload a JPEG, PNG, or WebP photo up to 256 KB.')
      const bytes = Buffer.from(data, 'base64')
      requireGame(bytes.length > 0 && bytes.length <= 256 * 1024 && bytes.toString('base64') === data, 'Invalid photo data.')
      room.reports.unshift({ id: randomUUID(), uid: squad.uid, hubId: input.hubId, photo: { type, data }, submittedAt: Date.now(), status: 'pending' })
      return 'Tamper photo submitted.'
    })
    action('issue:review', 'host', (room, _squad, input) => {
      requireGame(input?.status === 'confirmed' || input?.status === 'dismissed', 'Choose a review decision.')
      const report = room.reports.find(({ id }) => id === input.id)
      requireGame(report?.status === 'pending', 'This report is no longer pending.')
      report.status = input.status
      if (report.status === 'confirmed') {
        room.hubs.find(({ id }) => id === report.hubId).status = 'offline'
        for (const squad of room.squads) {
          if (squad.activeClue?.targetHubId === report.hubId) delete squad.activeClue
        }
      }
    })
  })
}
