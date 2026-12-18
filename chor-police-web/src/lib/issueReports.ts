import type { HubId } from './gameRules'

export type ReviewDecision = 'confirmed' | 'dismissed'

export interface IssueReport {
  id: string
  hubId: HubId
  photo: Blob
  submittedAt: number
  status: 'pending' | ReviewDecision
}

export const issueReportLabels: Record<IssueReport['status'], string> = {
  pending: 'Pending review',
  confirmed: 'Confirmed',
  dismissed: 'Dismissed',
}

export const issueReportChannel = 'chor-police-issue-reports'
const storeName = 'reports'

let database: Promise<IDBDatabase> | undefined

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(issueReportChannel, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  }).catch((error) => {
    database = undefined
    throw error
  })
  return database
}

export async function readIssueReports(): Promise<IssueReport[]> {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName).objectStore(storeName).getAll()
    request.onsuccess = () => resolve(request.result.sort((a, b) => b.submittedAt - a.submittedAt))
    request.onerror = () => reject(request.error)
  })
}

async function writeReports(write: (store: IDBObjectStore) => void) {
  const db = await openDatabase()
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    write(transaction.objectStore(storeName))
  })
}

export function saveIssueReport(hubId: HubId, photo: Blob) {
  const report: IssueReport = {
    id: crypto.randomUUID(),
    hubId,
    photo,
    submittedAt: Date.now(),
    status: 'pending',
  }
  return writeReports((store) => store.add(report))
}

export function saveIssueDecision(id: string, status: ReviewDecision) {
  return writeReports((store) => {
    // Read and update in the same transaction so two host tabs cannot overwrite a decision.
    const request = store.get(id)
    request.onsuccess = () => {
      const report: IssueReport | undefined = request.result
      if (report?.status === 'pending') store.put({ ...report, status })
    }
  })
}
