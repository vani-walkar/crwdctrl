import { model, Schema } from 'mongoose'
import { hubIds } from '../config/gameConfig'

const lastScan = new Schema({
  squadId: { type: String, required: true },
  at: { type: Date, required: true },
}, { _id: false })

const timer = new Schema({
  timerId: { type: String, required: true },
  squadId: { type: String, required: true },
  kind: { type: String, enum: ['steal', 'deposit'], required: true },
  endsAt: { type: Date, required: true },
  payoutPreview: { type: Number, min: 0, required: true },
  targetHubId: { type: String, enum: hubIds },
  pinHash: String,
}, { _id: false })

const coordinates = new Schema({
  latitude: { type: Number, required: true, min: -90, max: 90 },
  longitude: { type: Number, required: true, min: -180, max: 180 },
}, { _id: false })

const schema = new Schema({
  matchId: { type: String, required: true },
  hubId: { type: String, enum: hubIds, required: true },
  name: { type: String, required: true },
  zone: { type: String, required: true },
  coordinates,
  status: { type: String, enum: ['active', 'offline'], default: 'active', required: true },
  isReserve: { type: Boolean, default: false, required: true },
  isGolden: { type: Boolean, default: false, required: true },
  vaultPool: { type: Number, min: 0, default: 0, required: true },
  raidCooldownUntil: Date,
  lastScan,
  activeTimers: { type: [timer], default: [] },
})

schema.index({ matchId: 1, hubId: 1 }, { unique: true })

export const Hub = model('Hub', schema)
