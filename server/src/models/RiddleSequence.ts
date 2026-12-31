import { model, Schema } from 'mongoose'
import { hubIds } from '../config/gameConfig'

const schema = new Schema({
  _id: { type: String, enum: hubIds, required: true },
  issued: { type: Number, required: true },
  order: { type: [Number], required: true },
}, { versionKey: false })

export const RiddleSequence = model('RiddleSequence', schema)
