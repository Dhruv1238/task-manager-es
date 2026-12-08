import { getFirestore, Filter, FieldPath, Timestamp } from 'firebase-admin/firestore'
import { HttpsError, onCall } from 'firebase-functions/v2/https'

const RESULT_PAGE_SIZE = 24
const CANDIDATE_PAGE_SIZE = 100
const MAX_CANDIDATES_PER_CALL = 500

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

export const searchProjects = onCall({ region: 'us-central1', maxInstances: 20 }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to search projects.')

  const data = request.data as SearchRequest
  const searchTerm = cleanString(data?.searchTerm, 100)?.toLowerCase()
  if (!searchTerm || Array.from(searchTerm).length < 2) {
    throw new HttpsError('invalid-argument', 'Search for at least two characters.')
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

  let base = db.collection('projects').where('searchKeywords', 'array-contains', searchTerm)
  if (status) base = base.where('status', '==', status)
  if (workflowIds.length === 1) {
    base = base.where('workflowId', '==', workflowIds[0])
    if (stageId) base = base.where('currentStageId', '==', stageId)
  } else if (workflowIds.length > 1) {
    base = base.where('workflowId', 'in', workflowIds.slice(0, headUid ? 15 : 30))
  }
  if (headUid) {
    base = base.where(
      Filter.or(
        Filter.where('leadUid', '==', headUid),
        Filter.where('roleAssignments.admin_head', '==', headUid),
      ),
    )
  }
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
      const accessKeys = doc.get('accessKeys')
      const hasAccess = isAdmin || (Array.isArray(accessKeys) && accessKeys.includes(request.auth.uid))
      if (hasAccess) projects.push({ id: doc.id, data: serialize(doc.data()) })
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
