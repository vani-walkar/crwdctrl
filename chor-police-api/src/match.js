import { randomInt } from 'node:crypto'

const HALF_DURATION = 35 * 60_000
const HUB_NAMES = ['Main Gate', 'Library Steps', 'Student Centre', 'West Courtyard', 'Sports Pavilion', 'Auditorium']

export function createMatch(code, host) {
  return {
    _id: code,
    host,
    status: 'lobby',
    half: 1,
    squads: [],
    reports: [],
    hubs: HUB_NAMES.map((name, index) => ({
      id: 'H' + (index + 1),
      name,
      status: index === 3 ? 'offline' : 'active',
      activeTimers: [],
      vaultPool: index === 1 ? 250 : index === 4 ? 400 : 0,
    })),
  }
}

export function startMatch(room, now) {
  const unassigned = [...room.squads]
  const chorCount = Math.round(unassigned.length * 0.6)
  for (let index = 0; index < chorCount; index += 1) {
    const [squad] = unassigned.splice(randomInt(unassigned.length), 1)
    squad.role = 'CHOR'
  }
  for (const squad of unassigned) squad.role = 'POLICE'
  room.status = 'started'
  room.deadline = now + HALF_DURATION
}

export function swapRoles(room, now) {
  room.half = 2
  room.deadline = now + HALF_DURATION
  for (const squad of room.squads) {
    squad.role = squad.role === 'CHOR' ? 'POLICE' : 'CHOR'
    delete squad.activeClue
  }
}

export function advanceMatch(room, now) {
  if (room.half === 1 && now >= room.deadline) swapRoles(room, room.deadline)
  if (now >= room.deadline) room.status = 'finished'
}

export function scanHub(room, squad, hubId, now) {
  const index = room.hubs.findIndex(({ id }) => id === hubId)
  const hub = room.hubs[index]
  if (!hub) throw new Error('Unknown hub.')
  if (hub.status === 'offline') throw new Error(hub.id + ' is offline.')
  if (hub.activeTimers.some((end) => end > now)) throw new Error(hub.id + ' is on cooldown.')

  let message
  if (squad.role === 'POLICE') {
    const payout = hub.vaultPool || 100
    squad.totalCash += payout
    if (hub.vaultPool) {
      squad.raids += 1
      hub.vaultPool = 0
      message = 'Vault raided'
    } else {
      squad.busts += 1
      message = 'Bust recorded'
    }
    message += ' at ' + hub.id + '. +₹' + payout
  } else if (squad.activeClue) {
    if (squad.activeClue.targetHubId !== hub.id) throw new Error('Your clue leads to ' + squad.activeClue.targetHubId + '.')
    const payout = hub.vaultPool || 200
    squad.totalCash += payout
    squad.steals += 1
    delete squad.activeClue
    hub.vaultPool = 0
    message = 'Vault claimed at ' + hub.id + '. +₹' + payout
  } else {
    const ordered = [...room.hubs.slice(index + 1), ...room.hubs.slice(0, index)]
    const target = ordered.find((candidate) => candidate.status === 'active')
    if (!target) throw new Error('No clue targets are currently available.')
    squad.totalCash += 100
    squad.steals += 1
    hub.vaultPool += 100
    squad.activeClue = { targetHubId: target.id }
    message = 'Steal recorded. +₹100. Your next clue leads to ' + target.id + '.'
  }
  hub.activeTimers = [now + 30_000]
  return message
}
