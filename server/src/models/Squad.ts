import { model, Schema } from 'mongoose'
import { gameConfig, hubIds } from '../config/gameConfig'

export const squadRoles = ['chor', 'police'] as const

const member = new Schema({
  userId: { type: String, required: true },
  displayName: { type: String, required: true },
}, { _id: false })

const clue = new Schema({
  targetHubId: { type: String, enum: hubIds, required: true },
  clueText: { type: String, required: true },
  clueId: String,
  riddle: String,
  solvedAt: Date,
  pinHash: { type: String, required: true },
  pinNonce: String,
  pinExpiresAt: { type: Date, required: true },
}, { _id: false })

const schema = new Schema({
  matchId: { type: String, required: true },
  squadId: { type: String, required: true },
  name: { type: String, required: true },
  nameKey: String,
  role: { type: String, enum: squadRoles },
  members: {
    type: [member],
    validate: {
      validator: (members: { userId: string }[]) => (
        members.length >= 1 && members.length <= gameConfig.playersPerSquad &&
        new Set(members.map(({ userId }) => userId)).size === members.length
      ),
      message: 'A squad must have one or two distinct members.',
    },
  },
  soloOverride: { type: Boolean, default: false, required: true },
  totalCash: { type: Number, default: 0, min: 0, required: true },
  unbankedCash: { type: Number, default: 0, min: 0, required: true },
  activeClue: { type: clue, default: null },
  getawayUntil: Date,
  getawayHubId: { type: String, enum: hubIds },
  freezeUntil: Date,
  hubCooldowns: { type: Map, of: Number, default: () => ({}) },
  pendingScans: { type: Map, of: Number, default: () => ({}) },
  recentBusts: { type: Map, of: Number, default: () => ({}) },
  stats: {
    steals: { type: Number, default: 0, min: 0 },
    busts: { type: Number, default: 0, min: 0 },
    raids: { type: Number, default: 0, min: 0 },
  },
})

schema.index({ matchId: 1, squadId: 1 }, { unique: true })
schema.index({ matchId: 1, 'members.userId': 1 }, { unique: true })
schema.index({ matchId: 1, nameKey: 1 }, { unique: true, partialFilterExpression: { nameKey: { $type: 'string' } } })

export const Squad = model('Squad', schema)
