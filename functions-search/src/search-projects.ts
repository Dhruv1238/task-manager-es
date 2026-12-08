import { getFirestore, FieldPath, Timestamp } from 'firebase-admin/firestore'
import { HttpsError, onCall } from 'firebase-functions/v2/https'

const RESULT_PAGE_SIZE = 24
const CANDIDATE_PAGE_SIZE = 100
const MAX_CANDIDATES_PER_CALL = 100

interface SearchRequest {
  searchTerm: string
  status?: string
  workflowIds?: string[]
  stageId?: string
  headUid?: string
  cursor?: { titleLower: string; id: string } | null
}

function cleanString(value: unknown, maxLength = 200): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed && trimmed.length <= maxLength ? trimmed : undefined
}

function serialize(value: unknown): unknown {
  if (value instanceof Timestamp) {
    return { __firestoreTimestamp: { seconds: value.seconds, nanoseconds: value.nanoseconds } }
  }
  if (Array.isArray(value)) return value.map(serialize)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, serialize(child)]))
  }
  return value
}

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/gu, ' ')
}

export const searchProjects = onCall({ region: 'us-central1', maxInstances: 20 }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to search projects.')

  const data = request.data as SearchRequest
  const searchTerm = cleanString(data?.searchTerm, 200)
  const normalizedSearch = searchTerm ? normalize(searchTerm) : ''
  const searchTokens = normalizedSearch.split(' ').filter(Boolean)
  const candidateToken = searchTokens.find((token) => Array.from(token).length >= 2)
  if (!normalizedSearch || !candidateToken) {
    throw new HttpsError('invalid-argument', 'Include a search word with at least two consecutive characters.')
  }

  const status = cleanString(data.status)
  const headUid = cleanString(data.headUid, 128)
  const stageId = cleanString(data.stageId, 128)
  const workflowIds = Array.isArray(data.workflowIds)
    ? data.workflowIds.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, 30)
    : []
  const cursor = data.cursor
  if (cursor && (typeof cursor.titleLower !== 'string' || typeof cursor.id !== 'string')) {
    throw new HttpsError('invalid-argument', 'Invalid search cursor.')
  }

  const db = getFirestore()
  const userSnapshot = await db.doc(`users/${request.auth.uid}`).get()
  const role = userSnapshot.data()?.globalRole
  const isAdmin = role === 'admin' || role === 'super_admin'

  const candidateChars = Array.from(candidateToken)
  const candidateBigram = candidateChars[0] + candidateChars[1]
  let base = db.collection('projects').where('searchKeywords', 'array-contains', candidateBigram)
  base = base.orderBy('titleLower').orderBy(FieldPath.documentId())

  let scanCursor = cursor ?? null
  const projects: Array<{ id: string; data: unknown }> = []
  let scanned = 0
  let exhausted = false
  let lastScanned: { titleLower: string; id: string } | null = null

  while (projects.length < RESULT_PAGE_SIZE && scanned < MAX_CANDIDATES_PER_CALL) {
    let pageQuery = base.limit(Math.min(CANDIDATE_PAGE_SIZE, MAX_CANDIDATES_PER_CALL - scanned))
    if (scanCursor) pageQuery = pageQuery.startAfter(scanCursor.titleLower, scanCursor.id)
    const page = await pageQuery.get()
    if (page.empty) {
      exhausted = true
      break
    }

    for (const doc of page.docs) {
      scanned += 1
      const titleLower = doc.get('titleLower')
      lastScanned = {
        titleLower: typeof titleLower === 'string' ? titleLower : '',
        id: doc.id,
      }
      const data = doc.data()
      const accessKeys = data.accessKeys
      const hasAccess = isAdmin || (Array.isArray(accessKeys) && accessKeys.includes(request.auth.uid))
      const title = typeof data.title === 'string' ? normalize(data.title) : ''
      const matchesText = searchTokens.every((token) => title.includes(token))
      const matchesStatus = !status || data.status === status
      const matchesWorkflow = workflowIds.length === 0 || workflowIds.includes(String(data.workflowId ?? ''))
      const matchesStage = !stageId || data.currentStageId === stageId
      const matchesHead = !headUid || data.leadUid === headUid || data.roleAssignments?.admin_head === headUid
      if (hasAccess && matchesText && matchesStatus && matchesWorkflow && matchesStage && matchesHead) {
        const publicData = { ...data }
        delete publicData.searchKeywords
        projects.push({ id: doc.id, data: serialize(publicData) })
      }
      scanCursor = lastScanned
      if (projects.length === RESULT_PAGE_SIZE || scanned === MAX_CANDIDATES_PER_CALL) break
    }

    if (projects.length === RESULT_PAGE_SIZE || scanned === MAX_CANDIDATES_PER_CALL) break
    if (page.size < CANDIDATE_PAGE_SIZE) {
      exhausted = true
      break
    }
  }

  return {
    projects,
    nextCursor: exhausted || !lastScanned ? null : scanCursor,
    hasMore: !exhausted && !!lastScanned,
  }
})
