import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import type { ClientSession } from 'mongoose'
import { env } from '../config/env'
import { hubIds, type HubId } from '../config/gameConfig'
import { renderRiddle, riddleTemplates } from '../config/riddles'
import { RiddleSequence } from '../models/RiddleSequence'

const secret = env.GAME_PIN_SECRET ?? 'chor-police-local-development-pin-key'
const digest = (purpose: string, value: string) => createHmac('sha256', secret).update(`${purpose}:${value}`).digest()

export async function initializeRiddleSequences() {
  await RiddleSequence.init()
  await RiddleSequence.bulkWrite(hubIds.map((_id) => ({
    updateOne: { filter: { _id }, update: { $setOnInsert: { issued: 0, order: [] } }, upsert: true },
  })))
}

export async function createClue(sourceHubId: HubId, targetHubId: HubId, hubName: string, pinExpiresAt: Date, session: ClientSession) {
  const sequence = await RiddleSequence.findByIdAndUpdate(sourceHubId, { $inc: { issued: 1 } }, { session, returnDocument: 'after' })
  if (!sequence || !Number.isSafeInteger(sequence.issued)) throw new Error('Riddle sequence unavailable.')
  const offset = (sequence.issued - 1) % riddleTemplates.length
  if (offset === 0) {
    const order = riddleTemplates.map((_, index) => index)
    for (let index = order.length - 1; index > 0; index--) {
      const selected = randomInt(index + 1)
      const previous = order[index]
      order[index] = order[selected]
      order[selected] = previous
    }
    sequence.order = order
    await sequence.save({ session })
  }
  // Reserve the prompt in the same transaction as the clue so concurrent matches cannot reuse it.
  const round = Math.floor((sequence.issued - 1) / riddleTemplates.length)
  const { question, answer } = renderRiddle(sourceHubId, sequence.order[offset], round)
  const pinNonce = randomUUID()
  return { targetHubId, clueText: `Deposit at ${targetHubId} · ${hubName}.`, clueId: randomUUID(), riddle: question, pinNonce, pinExpiresAt,
    pinHash: digest('riddle', `${pinNonce}:${answer}`).toString('hex') }
}

export function verifyClueAnswer(clue: { pinNonce?: string | null; pinHash: string }, answer: string) {
  if (!clue.pinNonce || !/^\d{1,16}$/.test(answer) || !/^[a-f\d]{64}$/i.test(clue.pinHash)) return false
  return timingSafeEqual(digest('riddle', `${clue.pinNonce}:${BigInt(answer)}`), Buffer.from(clue.pinHash, 'hex'))
}
