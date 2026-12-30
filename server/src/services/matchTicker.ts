import mongoose from 'mongoose'
import { Match } from '../models/Match'
import { changeGame } from './gameEngine'
import type { MatchState } from './matches'

export function startMatchTicker(publish: (state: MatchState) => void) {
  let ticking = false
  const timer = setInterval(async () => {
    if (ticking || mongoose.connection.readyState !== 1) return
    ticking = true
    try {
      const due = await Match.find({ status: { $in: ['half1', 'halftime', 'half2'] },
        $or: [{ nextTickAt: { $lte: new Date() } }, { nextTickAt: null }] }).select('matchId').lean()
      const results = await Promise.allSettled(due.map(async ({ matchId }) => publish((await changeGame(matchId, () => {})).state)))
      for (const result of results) {
        if (result.status === 'rejected') console.error('Match tick failed.', result.reason instanceof Error ? result.reason.name : 'Unknown error')
      }
    } catch (error) {
      console.error('Match ticker could not read storage.', error instanceof Error ? error.name : 'Unknown error')
    } finally {
      ticking = false
    }
  }, 400)
  timer.unref()
}
