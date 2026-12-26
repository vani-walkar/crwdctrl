import { model, Schema } from 'mongoose'
import { hubIds } from '../config/gameConfig'
import { squadRoles } from './Squad'

const schema = new Schema({
  matchId: { type: String, required: true },
  hubId: { type: String, enum: hubIds, required: true },
  squadId: { type: String, required: true },
  userId: { type: String, required: true },
  role: { type: String, enum: squadRoles, required: true },
  action: { type: String, enum: ['quorum_ping', 'steal_start', 'deposit_start', 'bust', 'raid', 'freeze'], required: true },
  createdAt: { type: Date, default: Date.now, required: true },
  meta: Schema.Types.Mixed,
})

schema.index({ matchId: 1, hubId: 1, createdAt: -1 })
schema.index({ matchId: 1, squadId: 1, hubId: 1, action: 1, createdAt: -1 })

export const ScanLog = model('ScanLog', schema)
