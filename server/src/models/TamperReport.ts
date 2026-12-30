import { model, Schema } from 'mongoose'
import { hubIds } from '../config/gameConfig'

const schema = new Schema({
  matchId: { type: String, required: true, index: true },
  hubId: { type: String, enum: hubIds, required: true },
  reportedBySquadId: { type: String, required: true },
  photoUrl: { type: String, required: true },
  photo: { type: Buffer, select: false },
  photoType: { type: String, select: false },
  suspectSquadId: String,
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'false_report'], default: 'pending', required: true },
  createdAt: { type: Date, default: Date.now, required: true },
})

export const TamperReport = model('TamperReport', schema)
