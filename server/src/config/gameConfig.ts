export const hubIds = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6'] as const
export type HubId = (typeof hubIds)[number]

export const gameConfig = {
  playersPerSquad: 2,
  minQuorumScans: 2,
  quorumWindowMs: 10_000,
  chorRatio: 0.6,
  stealDurationMs: 15_000,
  stealBaseCash: 300,
  reserveMultiplier: 1.5,
  goldenMultiplier: 2,
  depositDurationMs: 20_000,
  minimumDepositHubGap: 2,
  getawayWindowMs: 10_000,
  hubCooldownMs: 4 * 60_000,
  duplicateBustCooldownMs: 8 * 60_000,
  raidCooldownMs: 5 * 60_000,
  raidMaxCash: 400,
  policeFreezeMs: 45_000,
  baitBustPenaltyCash: 100,
  halfDurationSec: 2100,
  goldenSurgeDurationMs: 10 * 60_000,
  tamperLookbackMs: 60_000,
  approvedTamperPenaltyRatio: 0.5,
  falseReportPenaltyRatio: 0.25,
} as const

type HubAvailability = { hubId: HubId; status: 'active' | 'offline' }

export function depositHubs<T extends HubAvailability>(hubs: T[], source: HubId) {
  const position = hubIds.indexOf(source)
  return hubs.filter(({ status, hubId }) => status === 'active' && Math.abs(hubIds.indexOf(hubId) - position) >= gameConfig.minimumDepositHubGap)
}

export function hasPlayableHubPair(hubs: HubAvailability[]) {
  return hubs.some((hub) => hub.status === 'active' && depositHubs(hubs, hub.hubId).length > 0)
}
