import { model, Schema } from 'mongoose'
import { gameConfig, hubIds } from '../config/gameConfig'

export const matchStatuses = ['lobby', 'half1', 'halftime', 'half2', 'ended'] as const

const schema = new Schema({
  matchId: { type: String, required: true, unique: true },
  joinCode: { type: String, required: true, unique: true },
  status: { type: String, enum: matchStatuses, default: 'lobby', required: true },
  startedAt: Date,
  halfDurationSec: { type: Number, default: gameConfig.halfDurationSec, min: 1, required: true },
  goldenHubIds: { type: [String], enum: hubIds, default: [] },
  createdBy: { type: String, required: true },
  lobbyVersion: { type: Number, default: 0, required: true },
})

export const Match = model('Match', schema)
