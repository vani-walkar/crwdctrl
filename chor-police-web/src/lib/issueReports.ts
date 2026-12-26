import type { HubId } from './gameRules'

export type ReviewDecision = 'confirmed' | 'dismissed'

export interface IssueReport {
  id: string
  hubId: HubId
  photo?: Blob
  submittedAt: number
  status: 'pending' | ReviewDecision
}

export const issueReportLabels: Record<IssueReport['status'], string> = {
  pending: 'Pending review',
  confirmed: 'Confirmed',
  dismissed: 'Dismissed',
}
