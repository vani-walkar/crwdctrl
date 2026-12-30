import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { env } from '../config/env'
import type { HubId } from '../config/gameConfig'

const secret = env.GAME_PIN_SECRET ?? 'chor-police-local-development-pin-key'
const digest = (purpose: string, value: string) => createHmac('sha256', secret).update(`${purpose}:${value}`).digest()

export function cluePin(nonce: string) {
  return String(digest('pin', nonce).readUInt32BE(0) % 10_000).padStart(4, '0')
}

export function createClue(targetHubId: HubId, hubName: string, pinExpiresAt: Date) {
  const pinNonce = randomUUID()
  return { targetHubId, clueText: `Deposit at ${targetHubId} · ${hubName}.`, pinNonce, pinExpiresAt,
    pinHash: digest('verify', `${pinNonce}:${cluePin(pinNonce)}`).toString('hex') }
}

export function verifyCluePin(clue: { pinNonce?: string | null; pinHash: string }, pin: string | undefined) {
  if (!clue.pinNonce || !pin || !/^\d{4}$/.test(pin) || !/^[a-f\d]{64}$/i.test(clue.pinHash)) return false
  return timingSafeEqual(digest('verify', `${clue.pinNonce}:${pin}`), Buffer.from(clue.pinHash, 'hex'))
}
