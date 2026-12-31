import type { HubId } from './gameRules'

export type ReviewDecision = 'confirmed' | 'dismissed'

export interface IssueReport {
  id: string
  hubId: HubId
  photo?: Blob
  photoUrl?: string
  reporter?: string
  suspect?: string
  submittedAt: number
  verificationEndsAt?: number
  status: 'pending' | 'false_report' | ReviewDecision
}

export const issueReportLabels: Record<IssueReport['status'], string> = {
  pending: 'Pending review',
  confirmed: 'Confirmed',
  dismissed: 'Dismissed',
  false_report: 'False report',
}
