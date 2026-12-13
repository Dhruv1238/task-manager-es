import { Timestamp } from 'firebase/firestore'
import type { Attachment, Project, Task, Team, User } from '../types/models'

const UMS_URL = import.meta.env.VITE_UMS_BASE_URL ?? 'https://user-mgt-svc-stg.eventstrat.ai'
const WMS_URL = import.meta.env.VITE_WMS_BASE_URL ?? 'https://work-mgt-service-stg.eventstrat.ai'
const UPS_URL = import.meta.env.VITE_UPS_BASE_URL ?? 'https://user-profile-service-stg.eventstrat.ai'
const CLIENT_ID = import.meta.env.VITE_TENANT_ID ?? ''
const EVENT_ID = import.meta.env.VITE_EVENT_ID ?? ''
const requestKeys = new Map<string, string>()
const inFlightGetRequests = new Map<string, Promise<unknown>>()
const profileSearchCache = new Map<string, { expiresAt: number; profiles: BackendProfile[] }>()
const profileSearchInFlight = new Map<string, Promise<BackendProfile[]>>()
const MAX_SAFE_GET_RETRIES = 2
const MAX_PARALLEL_GROUP_MEMBER_REQUESTS = 4

export interface BackendCompanyRole extends Record<string, unknown> {
  id: string
  key?: string
  name: string
  description?: string
  permissions: string[]
  everyone?: boolean
  allPermissions?: boolean
  version: number
  status?: string
}

export interface BackendPermission extends Record<string, unknown> { key: string; name?: string; description?: string }
export interface BackendRoleLevel extends Record<string, unknown> { name: string; roles: string[] }
export interface BackendCompanyRoleHolder extends Record<string, unknown> { userId: string }
export interface BackendProfile extends User {
  userId: string
  attributes?: Record<string, unknown>
  [field: string]: unknown
}

export interface BackendStatus { id?: string; key?: string; name?: string }
export interface BackendNamedType { id?: string; key?: string; name?: string }
export interface BackendMemberReference extends Record<string, unknown> { id?: string; userId?: string; displayName?: string }
export interface BackendRoleAssignment extends Record<string, unknown> { id?: string; multiple?: boolean; userIds?: string[]; teamIds?: string[] }
export interface BackendPage { next?: string | null; nextCursor?: string | null; nextBefore?: string | null; hasMore?: boolean }
type BackendDate = string | number
export interface BackendApiRecord extends Record<string, unknown> {
  id?: string; workItemId?: string; key?: string; name?: string; title?: string; description?: string; leadUid?: string
  displayName?: string; email?: string; userId?: string; uid?: string; globalRole?: string
  status?: string | BackendStatus; statusKey?: string; priority?: string | number
  kind?: string; typeKey?: string; typeId?: string; type?: BackendNamedType
  spaceId?: string; projectId?: string; teamId?: string; teamName?: string
  parentId?: string | null; parentTaskId?: string | null; parentTeamId?: string | null
  assigneeUserId?: string | null; assigneeId?: string | null; assigneeName?: string
  assignee?: BackendMemberReference & { displayName?: string }
  reporterUserId?: string; createdBy?: string; createdAt?: BackendDate; createdDate?: BackendDate
  updatedAt?: BackendDate; updatedDate?: BackendDate; dueAt?: BackendDate; dueDate?: BackendDate
  startsAt?: BackendDate; endsAt?: BackendDate; version?: number
  estimateMinutes?: number; estimate?: { minutes?: number }; fields?: Record<string, unknown>
  reviewerUserId?: string; reviewerId?: string | null; reviewerName?: string
  reviewer?: { displayName?: string }; attachments?: BackendApiRecord[]
  commentId?: string; authorUserId?: string; authorId?: string; authorName?: string; author?: { displayName?: string }; body?: string
  userName?: string; taskTitle?: string; projectTitle?: string
  entryId?: string; principalId?: string; principalName?: string; startedAt?: BackendDate; minutes?: number; note?: string
  roles?: BackendRoleAssignment[]; roleAssignments?: Record<string, string | string[]>
  multiple?: boolean; userIds?: string[]; teamIds?: string[]; memberIds?: string[]
  memberUserIds?: string[]; members?: BackendMemberReference[]; leadUserId?: string | null
  lead?: BackendMemberReference; teamRoleId?: string | null; externalSubject?: string
  projectWorkflow?: BackendNamedType; workflowId?: string; stage?: BackendNamedType; currentStageId?: string
  content?: string | BackendApiRecord[]; items?: BackendApiRecord[]; principals?: BackendApiRecord[]
  permissions?: BackendPermission[]; levels?: BackendRoleLevel[]; holders?: BackendCompanyRoleHolder[]
  rolesList?: BackendApiRecord[]; features?: Record<string, unknown>; attributes?: Record<string, unknown>
  data?: unknown; page?: BackendPage; metaData?: { page?: BackendPage; nextBefore?: string }
  nextCursor?: string | null; nextBefore?: string; hasMore?: boolean
  history?: BackendApiRecord[]; files?: BackendApiRecord[]; columns?: BackendApiRecord[]
  workItems?: BackendApiRecord[]; comments?: BackendApiRecord[]; reviews?: BackendApiRecord[]
  entries?: BackendApiRecord[]; types?: BackendApiRecord[]; attachmentsList?: BackendApiRecord[]
  url?: string; uploadUrl?: string; fileName?: string; attachmentId?: string; downloadUrl?: string; s3Key?: string
  contentType?: string; sizeBytes?: number; uploadedByUserId?: string; uploadedBy?: string; uploadedAt?: BackendDate
  teamIdsByRole?: string[]
}

export interface BackendWorkItem extends BackendApiRecord { id: string; title?: string; name?: string }
export interface BackendProject extends BackendApiRecord { id?: string; spaceId?: string }
/** Principal.id is internal; externalSubject is the group/team ID accepted by team routes. */
export interface BackendGroup extends BackendApiRecord { id: string; externalSubject: string }
export interface BackendCreatedGroup { principalId: string; teamId: string }
export interface BackendReview extends BackendApiRecord { workItemId: string }
export interface BackendProjectHistoryEvent extends BackendApiRecord { kind?: string; occurredAt?: BackendDate; actorUserId?: string; detail?: unknown }
export interface BackendMappedTask extends Task { version?: number; fields?: Record<string, unknown> }
export interface BackendMappedProject extends Project { stageId?: string; stageName?: string; backendVersion?: number }
export interface BackendMappedTeam extends Team { backendPrincipalId: string; parentTeamId?: string | null; backendTeamRoleId?: string | null }

function stableRequestKey(scope: string, value: unknown): string {
  const identity = `${scope}:${JSON.stringify(value)}`
  let key = requestKeys.get(identity)
  if (!key) { key = crypto.randomUUID(); requestKeys.set(identity, key) }
  return key
}

export type BackendSession = { accessToken: string; refreshToken?: string; tokenType?: string }

async function request<T>(base: string, path: string, init: RequestInit = {}, clientId = false): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase()
  const storedToken = localStorage.getItem('es_access_token') ?? undefined
  const suppliedAuthorization = new Headers(init.headers).get('Authorization')
  const authorization = suppliedAuthorization ?? (storedToken ? `Bearer ${storedToken}` : '')
  const requestKey = `${base}${path}|${authorization}|${clientId ? CLIENT_ID : ''}`
  if (method === 'GET') {
    const inFlight = inFlightGetRequests.get(requestKey)
    if (inFlight) return inFlight as Promise<T>
  }

  const run = async (): Promise<T> => {
    for (let attempt = 0; ; attempt += 1) {
      let response: Response
      try {
        response = await fetch(`${base}${path}`, {
          ...init,
          headers: {
            Accept: 'application/json',
            ...(init.body ? { 'Content-Type': 'application/json' } : {}),
            ...(clientId && CLIENT_ID ? { x_client_id: CLIENT_ID } : {}),
            ...(storedToken ? { Authorization: `Bearer ${storedToken}` } : {}),
            ...(init.headers ?? {}),
          },
        })
      } catch (error) {
        if (method === 'GET' && attempt < MAX_SAFE_GET_RETRIES) {
          await wait(500 * 2 ** attempt)
          continue
        }
        throw error
      }

      if (response.status === 401 && base !== UMS_URL) {
        localStorage.removeItem('es_access_token')
        localStorage.removeItem('es_refresh_token')
        window.dispatchEvent(new Event('backend-session-expired'))
      }
      const body = await response.json().catch(() => null)
      if (response.status === 429 && method === 'GET' && attempt < MAX_SAFE_GET_RETRIES) {
        await wait(retryAfterMilliseconds(response.headers.get('Retry-After'), attempt))
        continue
      }
      if ([502, 503, 504].includes(response.status) && method === 'GET' && attempt < MAX_SAFE_GET_RETRIES) {
        await wait(500 * 2 ** attempt)
        continue
      }
      if (!response.ok) {
        const code = body?.code ?? body?.msgid
        const detail = body?.detail ?? body?.msg ?? body?.message
        throw new Error([code, detail].filter(Boolean).join(': ') || `Request failed (${response.status})`)
      }
      return body as T
    }
  }

  if (method !== 'GET') return run()
  const pending = run()
  inFlightGetRequests.set(requestKey, pending)
  try {
    return await pending
  } finally {
    if (inFlightGetRequests.get(requestKey) === pending) inFlightGetRequests.delete(requestKey)
  }
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function retryAfterMilliseconds(header: string | null, attempt: number): number {
  if (header !== null) {
    const seconds = Number(header)
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
    const dateMilliseconds = Date.parse(header)
    if (Number.isFinite(dateMilliseconds)) return Math.max(0, dateMilliseconds - Date.now())
  }
  return 500 * 2 ** attempt
}

function payload<T>(response: T | { data?: T }): T {
  return (response && typeof response === 'object' && 'data' in response ? response.data : response) as T
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function recordsFrom(value: unknown, ...keys: string[]): BackendApiRecord[] {
  let rows = value
  if (isRecord(value)) {
    for (const key of keys) {
      if (Array.isArray(value[key])) { rows = value[key]; break }
    }
  }
  return asRecordArray(rows)
}

function timestampFrom(value: BackendDate | undefined): Timestamp | undefined {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : Timestamp.fromDate(date)
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

async function mapWithConcurrency<T, U>(items: T[], concurrency: number, mapper: (item: T) => Promise<U>): Promise<U[]> {
  const results = new Array<U>(items.length)
  let nextIndex = 0
  let failed = false
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      if (failed) return
      const index = nextIndex++
      if (index >= items.length) return
      try {
        results[index] = await mapper(items[index])
      } catch (error) {
        failed = true
        throw error
      }
    }
  })
  await Promise.all(workers)
  return results
}

function mapBackendAttachment(value: BackendApiRecord): Attachment | null {
  const id = value.id ?? value.attachmentId
  const name = value.fileName ?? value.name
  const url = value.downloadUrl ?? value.url
  const uploadedAt = timestampFrom(value.createdAt ?? value.createdDate ?? value.uploadedAt)
  if (typeof id !== 'string' || typeof name !== 'string' || !uploadedAt) return null
  return {
    id,
    name,
    url: typeof url === 'string' ? url : '',
    key: typeof value.s3Key === 'string' ? value.s3Key : '',
    mimeType: typeof value.contentType === 'string' ? value.contentType : '',
    sizeBytes: typeof value.sizeBytes === 'number' ? value.sizeBytes : 0,
    uploadedBy: typeof value.uploadedByUserId === 'string' ? value.uploadedByUserId : typeof value.uploadedBy === 'string' ? value.uploadedBy : '',
    uploadedAt,
  }
}

export function mapBackendWorkItem(item: BackendApiRecord, fallbackSpaceId = ''): BackendMappedTask {
  const statusObject = typeof item.status === 'object' && item.status !== null ? item.status : undefined
  const status = item.statusKey ?? statusObject?.key ?? statusObject?.id ?? item.status ?? 'TODO'
  const statusMap = { TODO: 'todo', IN_PROGRESS: 'in_progress', BLOCKED: 'blocked', IN_REVIEW: 'in_review', DONE: 'done', CANCELLED: 'cancelled', DEV_DONE: 'dev_done', IN_UAT: 'in_uat', READY_FOR_PROD: 'ready_for_prod' } as const
  const priorityValue = item.priority
  const priority = typeof priorityValue === 'number'
    ? (priorityValue >= 3 ? 'high' : priorityValue <= 1 ? 'low' : 'medium')
    : (() => {
      const value = String(priorityValue).toUpperCase()
      return value === 'HIGH' ? 'high' : value === 'LOW' ? 'low' : 'medium'
    })()
  const typeKind = String(item.kind ?? item.typeKey ?? item.type?.key ?? item.type?.name ?? '').toLowerCase()
  const kind = (['epic', 'story', 'task', 'subtask'] as const).find((value) => value === typeKind) ?? (item.parentId ?? item.parentTaskId ? 'subtask' : 'task')
  const rawStatus = String(status).toUpperCase()
  const mappedStatus = Object.entries(statusMap).find(([key]) => key === rawStatus)?.[1] ?? 'todo'
  const mappedAttachments = (item.attachments ?? []).flatMap((attachment) => {
    const mapped = mapBackendAttachment(attachment)
    return mapped ? [mapped] : []
  })
  return {
    ...item,
    id: item.id ?? item.workItemId ?? '',
    projectId: item.spaceId ?? item.projectId ?? fallbackSpaceId,
    teamId: item.teamId ?? '',
    teamName: item.teamName ?? '',
    parentTaskId: item.parentId ?? item.parentTaskId ?? null,
    title: item.title ?? item.name ?? '',
    description: item.description ?? '',
    assigneeId: item.assigneeUserId ?? item.assigneeId ?? null,
    assigneeName: item.assigneeName ?? item.assignee?.displayName,
    createdBy: item.reporterUserId ?? item.createdBy ?? '',
    dueDate: timestampFrom(item.dueAt ?? item.dueDate),
    createdAt: timestampFrom(item.createdAt ?? item.createdDate) ?? Timestamp.now(),
    updatedAt: timestampFrom(item.updatedAt ?? item.updatedDate) ?? Timestamp.now(),
    status: mappedStatus,
    priority,
    estimateMinutes: item.estimateMinutes ?? item.estimate?.minutes,
    fields: item.fields ?? {},
    kind,
    reviewerId: item.reviewerUserId ?? item.reviewerId ?? null,
    reviewerName: item.reviewerName ?? item.reviewer?.displayName,
    attachments: mappedAttachments,
    version: item.version,
  }
}

let cachedWorkItemTypesToken: string | null = null
let cachedWorkItemTypes: BackendApiRecord[] | null = null
let cachedWorkItemTypesPromise: Promise<BackendApiRecord[]> | null = null

export async function mapBackendWorkItems(accessToken: string, items: BackendApiRecord[], fallbackSpaceId = ''): Promise<BackendMappedTask[]> {
  const types = await listBackendWorkItemTypes(accessToken)
  const byId = new Map(types.map((type: BackendApiRecord) => [type.id, String(type.key ?? type.name ?? '').toLowerCase()]))
  return items.map((item) => {
    const typeKey = byId.get(item.typeId)
    return mapBackendWorkItem({ ...item, typeKey: typeKey ?? item.typeKey }, fallbackSpaceId)
  })
}

export function mapBackendProject(project: BackendProject): BackendMappedProject {
  const roles = project.roles ?? []
  const roleAssignments = project.roleAssignments ?? roles.reduce<Record<string, string | string[]>>((assignments, role) => {
    if (typeof role.id !== 'string') return assignments
    const assignedUsers = role.userIds ?? []
    if (role.multiple) assignments[role.id] = assignedUsers
    else if (assignedUsers[0]) assignments[role.id] = assignedUsers[0]
    return assignments
  }, {})
  const statusObject = typeof project.status === 'object' && project.status !== null ? project.status : undefined
  const createdAt = timestampFrom(project.createdAt ?? project.createdDate) ?? Timestamp.now()
  const updatedAt = timestampFrom(project.updatedAt ?? project.createdDate) ?? Timestamp.now()
  return {
    ...project,
    id: project.id ?? project.spaceId ?? '',
    title: project.title ?? project.name ?? project.key ?? 'Untitled project',
    description: project.description ?? '',
    status: String(statusObject?.id ?? statusObject?.key ?? project.status ?? 'in_progress').toLowerCase(),
    workflowId: project.projectWorkflow?.id ?? project.workflowId ?? '',
    currentStageId: project.stage?.id ?? project.currentStageId ?? '',
    createdBy: project.createdBy ?? project.leadUserId ?? '',
    teamIds: project.teamIds ?? [],
    createdAt,
    updatedAt,
    leadUid: project.leadUserId ?? '',
    roleAssignments,
    fields: project.fields ?? {},
    attachments: (project.attachments ?? []).flatMap((attachment) => {
      const mapped = mapBackendAttachment(attachment)
      return mapped ? [mapped] : []
    }),
    stageId: project.stage?.id ?? project.currentStageId ?? '',
    stageName: project.stage?.name ?? '',
    ...(timestampFrom(project.startsAt) ? { submissionDate: timestampFrom(project.startsAt) } : {}),
    ...(timestampFrom(project.endsAt) ? { deadline: timestampFrom(project.endsAt), presentationDate: timestampFrom(project.endsAt) } : {}),
    backendVersion: project.version,
    projectHistory: [],
  }
}

export function mapBackendGroup(group: BackendGroup): BackendMappedTeam {
  const memberIds = [...stringArray(group.memberUserIds ?? group.memberIds), ...(group.members ?? []).flatMap((member) => [member.userId, member.id].filter((id): id is string => typeof id === 'string')), ...(group.leadUserId ? [group.leadUserId] : []), ...(typeof group.lead?.userId === 'string' ? [group.lead.userId] : [])]
  return {
    id: group.externalSubject,
    backendPrincipalId: group.id,
    name: group.displayName ?? group.name ?? 'Team',
    description: group.description ?? '',
    status: String(group.status ?? 'ACTIVE').toLowerCase() === 'active' ? 'active' : 'deactivated',
    leadId: group.leadUserId ?? group.lead?.userId ?? '',
    memberIds: Array.from(new Set(memberIds)),
    projectIds: [],
    createdBy: group.createdBy ?? '',
    createdAt: timestampFrom(group.createdAt) ?? Timestamp.now(),
    parentTeamId: group.parentTeamId,
    backendTeamRoleId: group.teamRoleId,
  }
}

export async function sendOtp(identifier: string): Promise<void> {
  await request(UMS_URL, '/auth/send-otp', { method: 'POST', body: JSON.stringify({ identifier }) }, true)
}

export async function verifyOtp(identifier: string, otp: string): Promise<BackendSession> {
  const result = await request<BackendSession | { data?: BackendSession }>(UMS_URL, '/auth/verify-otp', {
    method: 'POST', body: JSON.stringify({ identifier, otp }),
  }, true)
  const session = payload(result)
  const accessToken = session?.accessToken
  if (!accessToken) throw new Error('OTP verify response did not contain an access token.')
  return { ...session, accessToken }
}

export async function getCurrentUser(accessToken: string): Promise<BackendApiRecord> {
  return payload(await request<Record<string, unknown>>(WMS_URL, '/api/v1/me', { headers: { Authorization: `Bearer ${accessToken}` } }))
}

export async function getEffectiveAccess(accessToken: string, itemId?: string): Promise<Record<string, unknown>> {
  const query = itemId ? `?itemId=${encodeURIComponent(itemId)}` : ''
  return payload(await request<Record<string, unknown>>(WMS_URL, `/api/v1/me/effective-access${query}`, { headers: { Authorization: `Bearer ${accessToken}` } }))
}

export async function listBackendPermissions(accessToken: string): Promise<BackendPermission[]> {
  const data = payload<unknown>(await request<unknown>(WMS_URL, '/api/v1/permissions', { headers: { Authorization: `Bearer ${accessToken}` } }))
  const rows = Array.isArray(data) ? data : isRecord(data) ? data.items ?? data.permissions : []
  return asRecordArray(rows).filter((row): row is BackendPermission => typeof row.key === 'string')
}

export async function listBackendCompanyRoles(accessToken: string, heldBy?: string): Promise<BackendCompanyRole[]> {
  const query = heldBy ? `?heldBy=${encodeURIComponent(heldBy)}` : ''
  const data = payload<unknown>(await request<unknown>(WMS_URL, `/api/v1/company-roles${query}`, { headers: { Authorization: `Bearer ${accessToken}` } }))
  const rows = Array.isArray(data) ? data : isRecord(data) ? data.items ?? data.roles : []
  return asRecordArray(rows).filter((row): row is BackendCompanyRole => typeof row.id === 'string' && typeof row.name === 'string')
}

export async function createBackendCompanyRole(accessToken: string, role: { key?: string; name: string; description?: string; permissions: string[]; everyone?: boolean; allPermissions?: boolean }, idempotencyKey?: string): Promise<BackendCompanyRole> {
  const requestKey = idempotencyKey ?? stableRequestKey('company-role-create', role)
  return payload(await request<BackendCompanyRole>(WMS_URL, '/api/v1/company-roles', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': requestKey }, body: JSON.stringify(role) }))
}

export async function patchBackendCompanyRole(accessToken: string, roleId: string, version: number, patch: { name: string; description?: string; everyone?: boolean; allPermissions?: boolean }): Promise<BackendCompanyRole> {
  return payload(await request<BackendCompanyRole>(WMS_URL, `/api/v1/company-roles/${encodeURIComponent(roleId)}`, { method: 'PATCH', headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': `"${version}"` }, body: JSON.stringify(patch) }))
}

export async function setBackendCompanyRolePermissions(accessToken: string, roleId: string, version: number, permissions: string[]): Promise<BackendCompanyRole> {
  return payload(await request<BackendCompanyRole>(WMS_URL, `/api/v1/company-roles/${encodeURIComponent(roleId)}/permissions`, { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': `"${version}"` }, body: JSON.stringify({ permissions }) }))
}

export async function retireBackendCompanyRole(accessToken: string, roleId: string): Promise<void> {
  await request<unknown>(WMS_URL, `/api/v1/company-roles/${encodeURIComponent(roleId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` } })
}

export async function listBackendCompanyRoleHolders(accessToken: string, roleId: string): Promise<BackendCompanyRoleHolder[]> {
  const data = payload<unknown>(await request<unknown>(WMS_URL, `/api/v1/company-roles/${encodeURIComponent(roleId)}/holders`, { headers: { Authorization: `Bearer ${accessToken}` } }))
  const rows = Array.isArray(data) ? data : isRecord(data) ? data.items ?? data.holders : []
  return asRecordArray(rows).filter((row): row is BackendCompanyRoleHolder => typeof row.userId === 'string')
}

export async function setBackendCompanyRoleHolder(accessToken: string, roleId: string, userId: string, add: boolean): Promise<void> {
  await request<unknown>(WMS_URL, `/api/v1/company-roles/${encodeURIComponent(roleId)}/holders/${encodeURIComponent(userId)}`, { method: add ? 'PUT' : 'DELETE', headers: { Authorization: `Bearer ${accessToken}` } })
}

export async function setBackendRoleLevels(accessToken: string, levels: Array<{ name: string; roles: string[] }>): Promise<void> {
  await request<unknown>(WMS_URL, '/api/v1/role-levels', { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ levels }) })
}

export async function listBackendRoleLevels(accessToken: string): Promise<BackendRoleLevel[]> {
  const data = payload<unknown>(await request<unknown>(WMS_URL, '/api/v1/role-levels', { headers: { Authorization: `Bearer ${accessToken}` } }))
  const rows = Array.isArray(data) ? data : isRecord(data) ? data.levels : []
  return asRecordArray(rows).filter((row): row is BackendRoleLevel => typeof row.name === 'string' && Array.isArray(row.roles) && row.roles.every((name) => typeof name === 'string'))
}


export async function getBackendFeatures(accessToken: string): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, '/api/v1/me/features', { headers: { Authorization: `Bearer ${accessToken}` } }))
}

async function listGroupMembers(accessToken: string, teamId: string): Promise<string[]> {
  const ids: string[] = []
  let cursor: string | null = null
  do {
    const query = new URLSearchParams({ limit: '200' })
    if (cursor) query.set('cursor', cursor)
    const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/principals/${encodeURIComponent(teamId)}/members?${query}`, { headers: { Authorization: `Bearer ${accessToken}` } })
    const data = payload(response)
    ids.push(...recordsFrom(data, 'items', 'members').flatMap((member) => typeof member.userId === 'string' ? [member.userId] : []))
    const page: BackendPage = !Array.isArray(response) ? response.metaData?.page ?? (isRecord(data) && isRecord(data.page) ? data.page : undefined) ?? {} : {}
    cursor = page.nextCursor ?? null
    if (!page.hasMore) cursor = null
  } while (cursor)
  return ids.filter(Boolean)
}

export async function listBackendGroups(accessToken: string): Promise<BackendMappedTeam[]> {
  const all: BackendGroup[] = []
  let cursor: string | null = null
  let more = true
  while (more) {
    const query = new URLSearchParams({ kind: 'GROUP', limit: '200' })
    if (cursor) query.set('cursor', cursor)
    const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/principals?${query}`, { headers: { Authorization: `Bearer ${accessToken}` } })
    const data = payload(response)
    all.push(...recordsFrom(data, 'items', 'principals').filter((group): group is BackendGroup => typeof group.id === 'string' && typeof group.externalSubject === 'string'))
    const page: BackendPage = !Array.isArray(response) ? response.metaData?.page ?? (isRecord(data) && isRecord(data.page) ? data.page : undefined) ?? {} : {}
    cursor = page.nextCursor ?? null
    more = page.hasMore ?? !!cursor
    if (!cursor) more = false
  }
  const [treeResponse, rolesResponse] = await Promise.all([
    request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, '/api/v1/team-tree', { headers: { Authorization: `Bearer ${accessToken}` } }),
    request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, '/api/v1/team-roles', { headers: { Authorization: `Bearer ${accessToken}` } }),
  ])
  const tree = recordsFrom(payload(treeResponse), 'items')
  const roleRows = recordsFrom(payload(rolesResponse), 'items')
  const parentById = new Map<string, string | null>()
  for (const row of tree) if (typeof row.teamId === 'string') parentById.set(row.teamId, typeof row.parentTeamId === 'string' ? row.parentTeamId : null)
  return mapWithConcurrency(all, MAX_PARALLEL_GROUP_MEMBER_REQUESTS, async (group) => {
    const teamId = group.externalSubject
    const role = roleRows.find((row) => row.teamIds?.includes(teamId))
    const memberUserIds = await listGroupMembers(accessToken, teamId)
    return mapBackendGroup({ ...group, memberUserIds, parentTeamId: parentById.get(teamId) ?? null, teamRoleId: role?.id ?? null })
  })
}

export async function createBackendGroup(accessToken: string, name: string, externalSubject: string, idempotencyKey: string = stableRequestKey('group-create', externalSubject)): Promise<BackendCreatedGroup> {
  const created = payload<BackendGroup>(await request<BackendGroup>(WMS_URL, '/api/v1/principals', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': idempotencyKey }, body: JSON.stringify({ kind: 'GROUP', displayName: name, externalSubject }) }))
  if (typeof created?.id !== 'string' || typeof created.externalSubject !== 'string') {
    throw new Error('WMS team creation response must include principal id and externalSubject.')
  }
  window.dispatchEvent(new Event('backend-teams-changed'))
  return { principalId: created.id, teamId: created.externalSubject }
}

export async function setBackendGroupLead(accessToken: string, teamId: string, leadUserId: string | null): Promise<BackendApiRecord> {
  const result = payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/principals/${encodeURIComponent(teamId)}/lead`, { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ leadUserId }) }))
  window.dispatchEvent(new Event('backend-teams-changed'))
  return result
}

export async function setBackendGroupMember(accessToken: string, teamId: string, userId: string, add: boolean): Promise<void> {
  await request<unknown>(WMS_URL, `/api/v1/principals/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`, { method: add ? 'PUT' : 'DELETE', headers: { Authorization: `Bearer ${accessToken}` } })
  window.dispatchEvent(new Event('backend-teams-changed'))
}

export async function patchBackendGroup(accessToken: string, principalId: string, update: { displayName?: string; status?: 'ACTIVE' | 'SUSPENDED' | 'DELETED' }): Promise<void> {
  await request<unknown>(WMS_URL, `/api/v1/principals/${encodeURIComponent(principalId)}`, { method: 'PATCH', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': stableRequestKey(`principal:${principalId}`, update) }, body: JSON.stringify(update) })
  window.dispatchEvent(new Event('backend-teams-changed'))
}

export async function setBackendTeamParent(accessToken: string, teamId: string, parentTeamId: string | null): Promise<void> {
  await request<unknown>(WMS_URL, `/api/v1/principals/${encodeURIComponent(teamId)}/parent-team`, { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ parentTeamId }) })
  window.dispatchEvent(new Event('backend-teams-changed'))
}

export async function setBackendTeamRole(accessToken: string, teamId: string, teamRoleId: string | null): Promise<void> {
  await request<unknown>(WMS_URL, `/api/v1/principals/${encodeURIComponent(teamId)}/team-role`, { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ teamRoleId }) })
  window.dispatchEvent(new Event('backend-teams-changed'))
}

export async function setBackendTeamRoles(accessToken: string, teamRoles: Array<{ id: string; label: string }>): Promise<void> {
  await request<unknown>(WMS_URL, '/api/v1/team-roles', { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': stableRequestKey('team-roles', teamRoles) }, body: JSON.stringify({ teamRoles }) })
  window.dispatchEvent(new Event('backend-teams-changed'))
}

/** UPS profiles identify a person by userId; profile id is only the profile row. */
export function mapBackendProfile(profile: BackendApiRecord): BackendProfile | null {
  const userId = typeof profile?.userId === 'string' ? profile.userId : ''
  if (!userId) return null
  const attributes = profile.attributes ?? {}
  const email = String(attributes.email ?? profile.email ?? '')
  const displayName = [getBackendProfileName(profile), email]
    .find((name) => typeof name === 'string' && name.trim()) ?? 'User'
  return {
    ...profile,
    userId,
    uid: userId,
    email,
    displayName: String(displayName),
    status: typeof profile.status === 'string' && profile.status.toLowerCase() === 'deactivated' ? 'deactivated' : 'active',
    teamIds: stringArray(profile.teamIds),
    globalRole: profile.globalRole === 'super_admin' || profile.globalRole === 'admin' || profile.globalRole === 'horizontal_lead' ? profile.globalRole : 'user',
    createdAt: timestampFrom(profile.createdAt) ?? Timestamp.now(),
  }
}

/** Returns only an actual UPS name; unlike picker displayName this never uses email. */
export function getBackendProfileName(profile: { attributes?: Record<string, unknown> } | null): string {
  const attributes = profile?.attributes ?? {}
  const firstLast = [attributes.firstName, attributes.lastName]
    .filter((part: unknown): part is string => typeof part === 'string' && Boolean(part.trim()))
    .join(' ')
  const name = [attributes.name, attributes.fullName, firstLast]
    .find((value) => typeof value === 'string' && value.trim())
  return typeof name === 'string' ? name.trim() : ''
}

/** Accept the UPS response envelope documented by the service (`content`). */
export function extractBackendProfiles(response: unknown): BackendProfile[] {
  const data = isRecord(response) && 'data' in response ? response.data : response
  return recordsFrom(data, 'content', 'items', 'profiles')
    .map(mapBackendProfile)
    .filter((profile): profile is BackendProfile => profile !== null)
}

export async function searchBackendProfiles(accessToken: string, searchQuery: string, userIds?: string[]): Promise<BackendProfile[]> {
  if (!EVENT_ID) throw new Error('VITE_EVENT_ID is required to load profiles.')
  const query = searchQuery.trim()
  const requestBody = { eventId: EVENT_ID, ...(userIds?.length ? { userIds } : query ? { searchQuery: query } : {}) }
  const key = `${accessToken}:${JSON.stringify(requestBody)}`
  const cached = profileSearchCache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.profiles
  const existing = profileSearchInFlight.get(key)
  if (existing) return existing
  const pending = request<unknown>(UPS_URL, '/api/v1/profiles/search', {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(requestBody),
  }).then((response) => {
    const profiles = extractBackendProfiles(response)
    profileSearchCache.set(key, { profiles, expiresAt: Date.now() + 15_000 })
    return profiles
  }).finally(() => { profileSearchInFlight.delete(key) })
  profileSearchInFlight.set(key, pending)
  return pending
}

export async function listBackendProjects(accessToken: string, options: { q?: string; status?: string; stage?: string; leadUserId?: string; projectWorkflowId?: string; cursor?: string; limit?: number } = {}): Promise<{ projects: BackendProject[]; nextCursor: string | null }> {
  const query = new URLSearchParams()
  for (const key of ['q', 'status', 'stage', 'leadUserId', 'projectWorkflowId'] as const) if (options[key]) query.set(key, options[key]!)
  query.set('limit', String(options.limit ?? 100))
  if (options.cursor) query.set('cursor', options.cursor)
  const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/projects?${query}`, { headers: { Authorization: `Bearer ${accessToken}` } })
  const data = payload(response)
  const projects = recordsFrom(data, 'items', 'projects').filter((project): project is BackendProject => typeof project.id === 'string' || typeof project.spaceId === 'string')
  const meta: BackendPage = !Array.isArray(response) ? response.metaData?.page ?? (isRecord(data) && isRecord(data.page) ? data.page : undefined) ?? {} : {}
  const cursorValue = meta.nextCursor ?? meta.next ?? (!Array.isArray(data) && isRecord(data) ? data.nextCursor : null)
  const nextCursor = typeof cursorValue === 'string' ? cursorValue : null
  return { projects, nextCursor }
}

export async function getBackendProject(accessToken: string, spaceId: string): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }))
}

export async function createBackendSpace(accessToken: string, input: { name: string; key?: string; keyPrefix?: string; kind: string; description?: string; defaultTypeId?: string; startsAt?: string; endsAt?: string }, idempotencyKey: string = crypto.randomUUID()): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, '/api/v1/spaces', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(input) }))
}

export async function setBackendProjectLead(accessToken: string, spaceId: string, leadUserId: string | null): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/lead`, { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ leadUserId }) }))
}

export async function setBackendProjectRole(accessToken: string, spaceId: string, roleId: string, userIds: string[]): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/roles/${encodeURIComponent(roleId)}`, { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ userIds }) }))
}

export async function startBackendProjectWorkflow(accessToken: string, spaceId: string, input: { projectWorkflowId: string; leadUserId?: string; roles?: Record<string, string[]>; fields?: Record<string, unknown> }): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/workflow`, { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify(input) }))
}

export async function getBackendProjectHistory(accessToken: string, spaceId: string): Promise<BackendProjectHistoryEvent[]> {
  const all: BackendProjectHistoryEvent[] = []
  let before: string | undefined
  do {
    const query = new URLSearchParams({ limit: '100' })
    if (before) query.set('before', before)
    const response = await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/history?${query}`, { headers: { Authorization: `Bearer ${accessToken}` } })
    const data = payload<BackendApiRecord>(response)
    all.push(...(Array.isArray(data) ? data : data?.items ?? data?.history ?? []))
    before = (response as BackendApiRecord)?.metaData?.nextBefore ?? data?.nextBefore ?? undefined
  } while (before)
  return all
}

export async function listBackendProjectFiles(accessToken: string, spaceId: string): Promise<Attachment[]> {
  const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/files`, { headers: { Authorization: `Bearer ${accessToken}` } })
  return recordsFrom(payload(response), 'items', 'files').flatMap((file) => {
    const mapped = mapBackendAttachment(file)
    return mapped ? [mapped] : []
  })
}

export async function presignBackendProjectFile(accessToken: string, spaceId: string, file: File): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/files:presign`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ contentType: file.type || 'application/octet-stream', fileName: file.name, sizeBytes: file.size }) }))
}

export async function registerBackendProjectFile(accessToken: string, spaceId: string, input: Record<string, unknown>): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/files`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(input) }))
}

export async function deleteBackendProjectFile(accessToken: string, spaceId: string, fileId: string): Promise<void> {
  await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/files/${encodeURIComponent(fileId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` } })
}

export async function getBackendProjectFileDownload(accessToken: string, spaceId: string, fileId: string): Promise<string> {
  const data = payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/files/${encodeURIComponent(fileId)}/download`, { headers: { Authorization: `Bearer ${accessToken}` } }))
  if (!data?.url) throw new Error('WMS did not return a download URL.')
  return data.url
}

export async function updateBackendProject(accessToken: string, spaceId: string, version: number, patch: Record<string, unknown>): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/details`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': `"${version}"`, 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(patch),
  }))
}

export async function setBackendProjectStatus(accessToken: string, spaceId: string, status: string, note: string): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/status`, {
    method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ status, note }),
  }))
}

export async function setBackendProjectTeams(accessToken: string, spaceId: string, teamIds: string[]): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/teams`, {
    method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ teamIds }),
  }))
}

export async function setBackendProjectField(accessToken: string, spaceId: string, fieldId: string, value: unknown): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/fields/${encodeURIComponent(fieldId)}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ value }),
  }))
}

export async function getBackendSpaceBoard(accessToken: string, spaceId: string): Promise<BackendApiRecord[]> {
  const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/board`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  const data = payload(response)
  const columns = Array.isArray(data) ? data : recordsFrom(data, 'columns')
  if (columns.length) return columns.flatMap((column) => recordsFrom(column, 'items', 'workItems'))
  return recordsFrom(data, 'items', 'workItems')
}

export async function getBackendWorkItem(accessToken: string, itemId: string): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }))
}

export async function getBackendWorkItemSubtree(accessToken: string, itemId: string): Promise<BackendApiRecord[]> {
  const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/subtree`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  return recordsFrom(payload(response), 'items', 'workItems')
}

export async function getMappedBackendWorkItemSubtree(accessToken: string, itemId: string): Promise<BackendMappedTask[]> {
  const rows = await getBackendWorkItemSubtree(accessToken, itemId)
  return mapBackendWorkItems(accessToken, rows)
}

export async function listBackendWorkItems(accessToken: string, filters: Record<string, string | undefined> = {}): Promise<{ items: BackendApiRecord[]; nextCursor: string | null; hasMore: boolean }> {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value)
  const cursor = filters.cursor
  query.delete('cursor')
  query.set('limit', filters.limit ?? '200')
  if (cursor) query.set('cursor', cursor)
  const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/work-items?${query}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  const data = payload(response)
  const page: BackendPage = !Array.isArray(response) ? response.metaData?.page ?? (isRecord(data) && isRecord(data.page) ? data.page : undefined) ?? {} : {}
  return {
    items: recordsFrom(data, 'items', 'workItems'),
    nextCursor: page.nextCursor ?? null,
    hasMore: page.hasMore ?? !!page.nextCursor,
  }
}

export async function listBackendMyReviews(accessToken: string): Promise<BackendReview[]> {
  const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, '/api/v1/me/reviews', { headers: { Authorization: `Bearer ${accessToken}` } })
  return recordsFrom(payload(response), 'items', 'reviews').filter((review): review is BackendReview => typeof review.workItemId === 'string')
}

export async function createBackendWorkItem(accessToken: string, input: Record<string, unknown>): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, '/api/v1/work-items', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': String(input.idempotencyKey ?? crypto.randomUUID()) },
    body: JSON.stringify(Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'idempotencyKey'))),
  }))
}

export async function listBackendWorkItemTypes(accessToken: string): Promise<BackendApiRecord[]> {
  if (cachedWorkItemTypesToken === accessToken && cachedWorkItemTypes) return cachedWorkItemTypes
  if (cachedWorkItemTypesToken === accessToken && cachedWorkItemTypesPromise) return cachedWorkItemTypesPromise
  cachedWorkItemTypesToken = accessToken
  cachedWorkItemTypesPromise = request<BackendApiRecord>(WMS_URL, '/api/v1/work-item-types', { headers: { Authorization: `Bearer ${accessToken}` } })
    .then((response) => {
      const data = payload<BackendApiRecord>(response)
      cachedWorkItemTypes = Array.isArray(data) ? data : data?.items ?? data?.types ?? []
      return cachedWorkItemTypes!
    })
    .finally(() => { cachedWorkItemTypesPromise = null })
  return cachedWorkItemTypesPromise!
}

export async function transitionBackendWorkItem(accessToken: string, itemId: string, version: number, toStatusKey: string): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/transition`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': `"${version}"`, 'Idempotency-Key': stableRequestKey('transition', { itemId, version, toStatusKey }) },
    body: JSON.stringify({ toStatusKey: toStatusKey.toUpperCase() }),
  }))
}

export async function patchBackendWorkItem(accessToken: string, itemId: string, version: number, patch: Record<string, unknown>): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': `"${version}"`, 'Idempotency-Key': stableRequestKey('patch', { itemId, version, patch }) },
    body: JSON.stringify(patch),
  }))
}

export async function deleteBackendWorkItem(accessToken: string, itemId: string, version: number): Promise<void> {
  await request<unknown>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': `"${version}"` },
  })
}

export async function assignBackendWorkItem(accessToken: string, itemId: string, version: number, assigneeUserId: string | null): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/assign`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': `"${version}"`, 'Idempotency-Key': stableRequestKey('assign', { itemId, version, assigneeUserId }) },
    body: JSON.stringify({ assigneeUserId }),
  }))
}

export async function addBackendWorkItemComment(accessToken: string, itemId: string, body: string, mentions: string[] = [], idempotencyKey?: string): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/comments`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': idempotencyKey ?? stableRequestKey('comment', { itemId, body, mentions }) },
    body: JSON.stringify({ body, mentions }),
  }))
}

export async function listBackendWorkItemComments(accessToken: string, itemId: string): Promise<BackendApiRecord[]> {
  const all: BackendApiRecord[] = []
  let cursor: string | null = null
  let more = true
  while (more) {
    const query = new URLSearchParams({ limit: '100' })
    if (cursor) query.set('cursor', cursor)
    const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/comments?${query}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    const data = payload(response)
    all.push(...recordsFrom(data, 'items', 'comments'))
    const page: BackendPage = !Array.isArray(response) ? response.metaData?.page ?? (isRecord(data) && isRecord(data.page) ? data.page : undefined) ?? {} : {}
    cursor = page.nextCursor ?? null
    more = page.hasMore ?? !!cursor
    if (!cursor) more = false
  }
  return all.reverse()
}

export async function submitBackendWorkItemReview(accessToken: string, itemId: string, version: number, reviewerUserId: string, toStatusKey: string): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/review`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': `"${version}"`, 'Idempotency-Key': stableRequestKey('review', { itemId, version, reviewerUserId, toStatusKey }) },
    body: JSON.stringify({ reviewerUserId, toStatusKey: toStatusKey.toUpperCase() }),
  }))
}

export async function decideBackendWorkItemReview(accessToken: string, itemId: string, version: number, decision: 'approve' | 'send-back', reason?: string): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/review/${decision === 'approve' ? 'approve' : 'send-back'}`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': `"${version}"`, 'Idempotency-Key': stableRequestKey('review-decision', { itemId, version, decision, reason }) },
    ...(decision === 'send-back' ? { body: JSON.stringify({ reason }) } : {}),
  }))
}

export async function logBackendWorkItemTime(accessToken: string, itemId: string, minutes: number, startedAt: string, note?: string): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/time-entries`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ minutes, startedAt, billable: true, ...(note ? { note } : {}) }),
  }))
}

export async function listBackendWorkItemTime(accessToken: string, itemId: string): Promise<BackendApiRecord[]> {
  const all: BackendApiRecord[] = []
  let cursor: string | null = null
  let more = true
  while (more) {
    const query = new URLSearchParams({ limit: '100' })
    if (cursor) query.set('cursor', cursor)
    const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/time-entries?${query}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    const data = payload(response)
    all.push(...recordsFrom(data, 'items', 'entries'))
    const page: BackendPage = !Array.isArray(response) ? response.metaData?.page ?? (isRecord(data) && isRecord(data.page) ? data.page : undefined) ?? {} : {}
    cursor = page.nextCursor ?? null
    more = page.hasMore ?? !!cursor
    if (!cursor) more = false
  }
  return all
}

export async function patchBackendTimeEntry(accessToken: string, entryId: string, patch: Record<string, unknown>): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/time-entries/${encodeURIComponent(entryId)}`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(patch),
  }))
}

export async function reverseBackendTimeEntry(accessToken: string, entryId: string, note?: string): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/time-entries/${encodeURIComponent(entryId)}`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify(note ? { note } : {}),
  }))
}

export async function presignBackendAttachment(accessToken: string, itemId: string, file: File): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/attachments:presign`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ contentType: file.type || 'application/octet-stream', fileName: file.name, sizeBytes: file.size }),
  }))
}

export async function registerBackendAttachment(accessToken: string, itemId: string, input: Record<string, unknown>): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/attachments`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(input),
  }))
}

export async function deleteBackendAttachment(accessToken: string, attachmentId: string): Promise<void> {
  await request<unknown>(WMS_URL, `/api/v1/attachments/${encodeURIComponent(attachmentId)}`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` },
  })
}

export async function listBackendAttachments(accessToken: string, itemId: string): Promise<Attachment[]> {
  const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/attachments?limit=100`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  return recordsFrom(payload(response), 'items', 'attachments').flatMap((file) => {
    const mapped = mapBackendAttachment(file)
    return mapped ? [mapped] : []
  })
}

export async function getBackendAttachmentDownload(accessToken: string, attachmentId: string): Promise<string> {
  const data = payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/attachments/${encodeURIComponent(attachmentId)}/download`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }))
  if (!data?.url) throw new Error('WMS did not return a download URL.')
  return data.url
}
