import { Timestamp } from 'firebase/firestore'
import type { Attachment, Project, Task, Team, TimeEntry, User } from '../types/models'
import type { FlowType, Stage, Workflow, WorkflowRegistry } from '../types/workflow'
import { MAX_TIME_ENTRY_MINUTES } from './duration'

const UMS_URL = import.meta.env.VITE_UMS_BASE_URL ?? 'https://user-mgt-svc-stg.eventstrat.ai'
const WMS_URL = import.meta.env.VITE_WMS_BASE_URL ?? 'https://work-mgt-service-stg.eventstrat.ai'
const UPS_URL = import.meta.env.VITE_UPS_BASE_URL ?? 'https://user-profile-service-stg.eventstrat.ai'
const CLIENT_ID = import.meta.env.VITE_TENANT_ID ?? ''
const UMS_TENANT_ID = import.meta.env.VITE_TENANT_ID ?? ''
const EVENT_ID = import.meta.env.VITE_EVENT_ID ?? ''
const TENANT_CODE = import.meta.env.VITE_TENANT_CODE ?? ''
const requestKeys = new Map<string, string>()
const inFlightGetRequests = new Map<string, Promise<unknown>>()
const profileSearchCache = new Map<string, { expiresAt: number; profiles: BackendProfile[] }>()
const profileSearchInFlight = new Map<string, Promise<BackendProfile[]>>()
const knownUserCache = new Map<string, { expiresAt: number; users: BackendProfile[] }>()
const knownUserInFlight = new Map<string, Promise<BackendProfile[]>>()
const memberDirectoryCache = new Map<string, { expiresAt: number; page: BackendMemberPage }>()
const memberDirectoryInFlight = new Map<string, Promise<BackendMemberPage>>()
const principalDirectoryCache = new Map<string, { expiresAt: number; principals: BackendPrincipal[] }>()
const principalDirectoryInFlight = new Map<string, Promise<BackendPrincipal[]>>()
const principalProfilesCache = new Map<string, { expiresAt: number; profiles: BackendProfile[] }>()
const principalProfilesInFlight = new Map<string, Promise<BackendProfile[]>>()
const tenantMembershipCache = new Map<string, { expiresAt: number; memberships: BackendTenantMembership[] }>()
const tenantMembershipInFlight = new Map<string, Promise<BackendTenantMembership[]>>()
const umsUserCache = new Map<string, { expiresAt: number; user: UMSUser }>()
const umsUserInFlight = new Map<string, Promise<UMSUser>>()
const umsUserUnavailableCache = new Map<string, { expiresAt: number }>()
const effectiveAccessCache = new Map<string, { expiresAt: number; access: Record<string, unknown> }>()
const MAX_SAFE_GET_RETRIES = 2
const MAX_PARALLEL_GROUP_MEMBER_REQUESTS = 4

export function invalidateBackendMemberDirectory(accessToken: string): void {
  for (const key of memberDirectoryCache.keys()) if (key.startsWith(`${accessToken}:`)) memberDirectoryCache.delete(key)
  for (const key of memberDirectoryInFlight.keys()) if (key.startsWith(`${accessToken}:`)) memberDirectoryInFlight.delete(key)
  for (const key of profileSearchCache.keys()) if (key.startsWith(`${accessToken}:`)) profileSearchCache.delete(key)
  for (const key of profileSearchInFlight.keys()) if (key.startsWith(`${accessToken}:`)) profileSearchInFlight.delete(key)
  principalDirectoryCache.delete(accessToken)
  principalDirectoryInFlight.delete(accessToken)
  principalProfilesCache.delete(accessToken)
  principalProfilesInFlight.delete(accessToken)
  tenantMembershipCache.delete(accessToken)
  tenantMembershipInFlight.delete(accessToken)
  for (const key of knownUserCache.keys()) if (key.startsWith(`${accessToken}:`)) knownUserCache.delete(key)
  for (const key of knownUserInFlight.keys()) if (key.startsWith(`${accessToken}:`)) knownUserInFlight.delete(key)
  for (const key of umsUserUnavailableCache.keys()) if (key.startsWith(`${accessToken}:`)) umsUserUnavailableCache.delete(key)
}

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
export interface BackendRoleLevel extends Record<string, unknown> { level?: number; name: string; roles: string[] }
export interface BackendCompanyRoleHolder extends Record<string, unknown> { userId: string }
export interface BackendProfile extends User {
  userId: string
  profileStatus?: string
  designation?: string
  attributes?: Record<string, unknown>
  [field: string]: unknown
}

export interface BackendStatus { id?: string; key?: string; name?: string }
export interface BackendNamedType { id?: string; key?: string; name?: string; versionId?: string; versionNo?: number }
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
  reporterUserId?: string; createdBy?: string; createdByUserId?: string | null; createdAt?: BackendDate; createdDate?: BackendDate; completedAt?: BackendDate
  updatedAt?: BackendDate; updatedDate?: BackendDate; dueAt?: BackendDate; dueDate?: BackendDate
  minutes?: number; startedAt?: BackendDate; spentOn?: string; reversesEntryId?: string; billable?: boolean
  startsAt?: BackendDate; endsAt?: BackendDate; version?: number
  estimateMinutes?: number; estimate?: { minutes?: number }; fields?: Record<string, unknown>
  points?: number | null
  reviewerUserId?: string; reviewerId?: string | null; reviewerName?: string
  reviewer?: { displayName?: string }; attachments?: BackendApiRecord[]
  commentId?: string; authorUserId?: string; authorId?: string; authorName?: string; author?: { displayName?: string }; body?: string
  userName?: string; taskTitle?: string; projectTitle?: string
  entryId?: string; principalId?: string; principalName?: string; note?: string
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
export interface BackendProject extends BackendApiRecord { id?: string; spaceId?: string; createdByUserId?: string | null }
export interface BackendSpaceMetadata extends BackendApiRecord {
  id: string
  name: string
  description?: string
  startsAt?: BackendDate
  endsAt?: BackendDate
  lifecycle?: string
  version?: number
  pinnedWorkflowVersionId?: string | null
}
export interface BackendProjectWorkflow extends Record<string, unknown> {
  id: string
  key: string
  name: string
  active: boolean
  defaultWorkflow: boolean
  currentVersionId?: string
  currentVersionNo?: number
  description?: string
  flowType?: string
}
export interface BackendProjectWorkflowVersion extends Record<string, unknown> {
  id: string
  workflowId: string
  versionNo: number
  publishedAt?: string
  contentHash?: string
}
export interface BackendProjectWorkflowDocument extends Record<string, unknown> {
  workflow: BackendProjectWorkflow
  version: BackendProjectWorkflowVersion
  document: unknown
}

export function mapBackendProjectWorkflowRegistry(workflows: BackendProjectWorkflow[]): WorkflowRegistry {
  const activeWorkflowIds = workflows.filter((workflow) => workflow.active).map((workflow) => workflow.id)
  return {
    version: 0,
    updatedAt: Timestamp.fromMillis(0),
    updatedBy: '',
    activeWorkflowIds,
    defaultWorkflowId: workflows.find((workflow) => workflow.active && workflow.defaultWorkflow)?.id ?? null,
  }
}

export function mapBackendProjectWorkflowDocument(response: BackendProjectWorkflowDocument): Workflow {
  const document = isRecord(response.document) && isRecord(response.document.workflow)
    ? response.document.workflow
    : response.document
  if (!isRecord(document) || !Array.isArray(document.stages)) {
    throw new Error(`WMS workflow ${response.workflow.key} has no compatible stage document.`)
  }
  const rawFlowType = document.flowType ?? response.workflow.flowType
  if (rawFlowType !== 'collaborative' && rawFlowType !== 'individual' && rawFlowType !== 'basic') {
    throw new Error(`WMS workflow ${response.workflow.key} has an unsupported flow type.`)
  }
  const flowType: FlowType = rawFlowType
  const publishedAt = response.version.publishedAt ? Date.parse(response.version.publishedAt) : Number.NaN
  return {
    ...(document as Partial<Workflow>),
    id: response.workflow.id,
    backendWorkflowKey: response.workflow.key,
    displayName: response.workflow.name,
    flowType,
    leadRoleName: typeof document.leadRoleName === 'string' ? document.leadRoleName : '',
    isSystemDefined: false,
    stages: document.stages as Stage[],
    version: response.version.versionNo,
    updatedAt: Number.isFinite(publishedAt) ? Timestamp.fromMillis(publishedAt) : Timestamp.fromMillis(0),
    updatedBy: typeof document.updatedBy === 'string' ? document.updatedBy : '',
    description: typeof document.description === 'string' ? document.description : response.workflow.description,
  }
}
/** Principal.id is internal; externalSubject is the group/team ID accepted by team routes. */
export interface BackendGroup extends BackendApiRecord { id: string; externalSubject: string }
export interface BackendTeamViewRecord extends BackendApiRecord { teamId: string; name: string; leadUserId?: string | null; status?: string }
export interface BackendCreatedGroup { principalId: string; teamId: string }
export interface BackendPrincipal extends BackendApiRecord { id: string; externalSubject: string; kind: 'USER' }
export interface BackendTenantMembership extends BackendApiRecord { id: string; userId: string; tenantId: string; roleId?: string; status?: string; createdDate?: BackendDate }
export interface UMSUser extends BackendApiRecord { id: string; name?: string; email?: string; status?: string; created?: boolean; createdDate?: BackendDate }
export interface BackendAuthenticatedIdentity { userId: string; displayName?: string; email?: string }
export interface BackendMemberPage { members: BackendProfile[]; page: number; size: number; totalElements: number; totalPages: number; last: boolean }
export interface BackendReview extends BackendApiRecord { workItemId: string }
export interface BackendTimeEntryPatch {
  minutes?: number
  spentOn?: string
  note?: string
  billable?: boolean
}

export interface TenderCycleTimePoint { quarter: string; projects: number; medianDays: number | null }
export interface TenderOnTimePoint { month: string; submitted: number; onTime: number; unmeasurable: number; rate: number | null }
export interface TenderThroughputPoint { quarter: string; closed: number; activePeople: number; perHead: number | null }
export interface TenderReworkPoint { quarter: string; closed: number; averageRounds: number | null }
export interface TenderWinRatePoint { quarter: string; won: number; lost: number; rate: number | null }
export interface TenderTeamFlowPoint { teamId: string; name: string; projects: number; activeDays: number; totalDays: number; efficiency: number | null }
export interface TenderActiveUsersPoint { month: string; active: number; onboarded: number; rate: number | null }
export interface TenderKpiReport {
  zone?: string; from?: string; to?: string; projects?: number; metaData?: { report?: { zone?: string } };
  tiles: { winRate: { won: number; lost: number; rate: number | null }; onTime: { month: string; submitted: number; onTime: number; unmeasurable: number; rate: number | null }; activeUsers: { month: string; active: number; onboarded: number; rate: number | null } | null; cycleTime: { firstQuarter: string | null; firstMedianDays: number | null; latestQuarter: string | null; latestMedianDays: number | null; changePercent: number | null } };
  cycleTime: TenderCycleTimePoint[]; onTime: TenderOnTimePoint[]; throughput: TenderThroughputPoint[]; rework: TenderReworkPoint[]; winRate: TenderWinRatePoint[]; teamFlow: TenderTeamFlowPoint[]; activeUsers: TenderActiveUsersPoint[];
  roster: { month: string; userIds: string[] } | null;
}

export interface TenderKpiFilters { projectWorkflowId?: string; includeEscalation?: boolean; onTimeMonth?: string; rosterMonth?: string }
export interface BackendProjectHistoryEvent extends BackendApiRecord { kind?: string; occurredAt?: BackendDate; actorUserId?: string; detail?: unknown }
export interface BackendMappedTask extends Task { version?: number; fields?: Record<string, unknown> }
export interface BackendMappedProject extends Project {
  createdByUserId?: string | null
  stageId?: string
  stageName?: string
  counters?: Record<string, number>
  backendSpaceVersion?: number
  backendProjectVersion?: number
  pinnedWorkflowVersionId?: string | null
  backendSpaceLifecycle?: string
}
export interface BackendMappedTeam extends Team { backendPrincipalId: string; parentTeamId?: string | null; backendTeamRoleId?: string | null }

function stableRequestKey(scope: string, value: unknown): string {
  const identity = `${scope}:${JSON.stringify(value)}`
  let key = requestKeys.get(identity)
  if (!key) { key = crypto.randomUUID(); requestKeys.set(identity, key) }
  return key
}

export type BackendSession = { accessToken: string; refreshToken?: string; tokenType?: string }

export class BackendHttpError extends Error {
  readonly status: number
  readonly code?: string
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'BackendHttpError'
    this.status = status
    this.code = code
  }
}

export function invalidateBackendEffectiveAccess(accessToken: string, itemId?: string): void {
  const prefix = `${accessToken}:`
  const target = itemId ? `${prefix}${itemId}` : null
  for (const key of effectiveAccessCache.keys()) {
    if (target ? key === target : key.startsWith(prefix)) effectiveAccessCache.delete(key)
  }
}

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
        throw new BackendHttpError([code, detail].filter(Boolean).join(': ') || `Request failed (${response.status})`, response.status, typeof code === 'string' ? code : undefined)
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

function requireUpsTenantCode(): string {
  if (!TENANT_CODE.trim()) throw new Error('VITE_TENANT_CODE is required for UPS profile requests.')
  return TENANT_CODE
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

export function mapBackendTimeEntry(row: BackendApiRecord, taskId: string): TimeEntry | null {
  const id = row.id ?? row.entryId
  const minutes = row.minutes
  const spentOn = row.spentOn ?? row.startedAt ?? row.createdDate ?? row.createdAt
  if (
    typeof id !== 'string' ||
    typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_TIME_ENTRY_MINUTES ||
    typeof spentOn !== 'string' && typeof spentOn !== 'number' ||
    typeof row.reversesEntryId === 'string'
  ) return null

  const createdAt = timestampFrom(row.createdDate ?? row.createdAt ?? row.startedAt) ?? Timestamp.now()
  return {
    id,
    taskId,
    uid: typeof row.userId === 'string' ? row.userId : typeof row.principalId === 'string' ? row.principalId : '',
    userName: typeof row.userName === 'string' ? row.userName : typeof row.principalName === 'string' ? row.principalName : '',
    taskTitle: typeof row.taskTitle === 'string' ? row.taskTitle : '',
    projectId: typeof row.projectId === 'string' ? row.projectId : '',
    projectTitle: typeof row.projectTitle === 'string' ? row.projectTitle : '',
    teamId: typeof row.teamId === 'string' ? row.teamId : '',
    minutes,
    dateKey: String(spentOn).slice(0, 10),
    createdAt,
    note: typeof row.note === 'string' ? row.note : '',
    ...(typeof row.billable === 'boolean' ? { billable: row.billable } : {}),
  }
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
    completedAt: timestampFrom(item.completedAt),
    status: mappedStatus,
    priority,
    estimateMinutes: item.estimateMinutes ?? item.estimate?.minutes,
    points: typeof item.points === 'number' || item.points === null ? item.points : undefined,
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

export function mapBackendProject(project: BackendProject): BackendMappedProject
export function mapBackendProject(project: BackendProject, space: BackendSpaceMetadata): BackendMappedProject
export function mapBackendProject(project: BackendProject, space?: BackendSpaceMetadata): BackendMappedProject {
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
    title: project.title ?? project.name ?? space?.name ?? project.key ?? 'Untitled project',
    description: project.description ?? space?.description ?? '',
    status: String(statusObject?.id ?? statusObject?.key ?? project.status ?? 'in_progress').toLowerCase(),
    workflowId: project.projectWorkflow?.id ?? project.workflowId ?? '',
    workflowVersionId: project.projectWorkflow?.versionId,
    workflowVersionNo: project.projectWorkflow?.versionNo,
    currentStageId: project.stage?.id ?? project.currentStageId ?? '',
    createdBy: project.createdByUserId === null ? '' : project.createdByUserId ?? project.createdBy ?? '',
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
    ...(timestampFrom(project.startsAt ?? space?.startsAt) ? { submissionDate: timestampFrom(project.startsAt ?? space?.startsAt) } : {}),
    ...(timestampFrom(project.endsAt ?? space?.endsAt) ? { deadline: timestampFrom(project.endsAt ?? space?.endsAt), presentationDate: timestampFrom(project.endsAt ?? space?.endsAt) } : {}),
    backendSpaceVersion: space?.version,
    backendProjectVersion: project.version,
    pinnedWorkflowVersionId: space?.pinnedWorkflowVersionId,
    backendSpaceLifecycle: space?.lifecycle,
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
    teamRoleId: group.teamRoleId ?? null,
    backendTeamRoleId: group.teamRoleId,
  }
}

function mapBackendTeamView(team: BackendTeamViewRecord, principalId = '', teamRoleId?: string): BackendMappedTeam {
  return mapBackendGroup({
    id: principalId,
    externalSubject: team.teamId,
    displayName: team.name,
    leadUserId: team.leadUserId ?? undefined,
    status: team.status,
    createdAt: team.createdAt,
    teamRoleId: teamRoleId ?? null,
  })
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

export async function getUMSUser(accessToken: string, userId: string): Promise<UMSUser> {
  const key = `${accessToken}:${userId}`
  const cached = umsUserCache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.user
  const pending = umsUserInFlight.get(key)
  if (pending) return pending
  const requestPromise = request<unknown>(UMS_URL, `/users/${encodeURIComponent(userId)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }, true).then((response) => {
    const data = payload<unknown>(response)
    if (!isRecord(data) || typeof data.id !== 'string') throw new Error('UMS user response did not include an ID.')
    const user: UMSUser = {
      ...data,
      id: data.id,
      ...(typeof data.name === 'string' ? { name: data.name } : {}),
      ...(typeof data.email === 'string' ? { email: data.email } : {}),
      ...(typeof data.status === 'string' ? { status: data.status } : {}),
      ...(typeof data.createdDate === 'string' || typeof data.createdDate === 'number' ? { createdDate: data.createdDate } : {}),
    }
    umsUserCache.set(key, { user, expiresAt: Date.now() + 300_000 })
    return user
  }).finally(() => { umsUserInFlight.delete(key) })
  umsUserInFlight.set(key, requestPromise)
  return requestPromise
}

async function getUMSUserIfAvailable(accessToken: string, userId: string): Promise<UMSUser | null> {
  const key = `${accessToken}:${userId}`
  const unavailable = umsUserUnavailableCache.get(key)
  if (unavailable && unavailable.expiresAt > Date.now()) return null
  try {
    return await getUMSUser(accessToken, userId)
  } catch (error) {
    if (error instanceof BackendHttpError && (error.status === 403 || error.status === 404)) {
      umsUserUnavailableCache.set(key, { expiresAt: Date.now() + 300_000 })
      return null
    }
    throw error
  }
}

export async function resolveAuthenticatedIdentity(
  accessToken: string,
  currentUser: BackendApiRecord,
  fallbackEmail = '',
): Promise<{ userId: string; email: string; displayName: string }> {
  const rawUserId = currentUser.userId ?? currentUser.uid ?? currentUser.id
  const userId = typeof rawUserId === 'string' ? rawUserId : ''
  if (!userId) throw new Error('WMS current-user response did not contain a user ID.')
  let umsUser: UMSUser | null = null
  try {
    umsUser = await getUMSUser(accessToken, userId)
  } catch (error) {
    if (!(error instanceof BackendHttpError && error.status === 404)) throw error
  }
  const email = umsUser?.email || currentUser.email || fallbackEmail || ''
  const identity = umsUser ? { ...currentUser, ...umsUser } : currentUser
  return { userId, email, displayName: getAuthenticatedDisplayName(identity, email) }
}

export async function createUMSUser(accessToken: string, input: { identifier: string; name: string }): Promise<UMSUser> {
  const response = await request<unknown>(UMS_URL, '/users', {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify(input),
  }, true)
  const data = payload<unknown>(response)
  if (!isRecord(data) || typeof data.id !== 'string') throw new Error('UMS create-user response did not include a user ID.')
  return { ...data, id: data.id, name: typeof data.name === 'string' ? data.name : input.name, email: typeof data.email === 'string' ? data.email : input.identifier, created: typeof data.created === 'boolean' ? data.created : undefined }
}

export async function addUMSTenantMember(accessToken: string, email: string): Promise<void> {
  if (!UMS_TENANT_ID) throw new Error('VITE_TENANT_ID is required to add a user to the tenant.')
  try {
    await request<unknown>(UMS_URL, `/tenants/${encodeURIComponent(UMS_TENANT_ID)}/members`, {
      method: 'POST', headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ identifier: email, roleName: 'USER' }),
    }, true)
  } catch (error) {
    if (error instanceof BackendHttpError && error.status === 409 && /already|duplicate|exists/i.test(error.message)) {
      invalidateBackendMemberDirectory(accessToken)
      return
    }
    throw error
  }
  invalidateBackendMemberDirectory(accessToken)
}

export async function updateUMSUserName(accessToken: string, userId: string, name: string): Promise<UMSUser> {
  const response = await request<unknown>(UMS_URL, `/users/${encodeURIComponent(userId)}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ name }),
  }, true)
  const data = payload<unknown>(response)
  umsUserCache.delete(`${accessToken}:${userId}`)
  invalidateBackendMemberDirectory(accessToken)
  if (!isRecord(data)) return { id: userId, name }
  return { ...data, id: typeof data.id === 'string' ? data.id : userId, name: typeof data.name === 'string' ? data.name : name }
}

export async function getEffectiveAccess(accessToken: string, itemId?: string): Promise<Record<string, unknown>> {
  const key = `${accessToken}:${itemId ?? 'global'}`
  const cached = effectiveAccessCache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.access
  const query = itemId ? `?itemId=${encodeURIComponent(itemId)}` : ''
  const access = payload(await request<Record<string, unknown>>(WMS_URL, `/api/v1/me/effective-access${query}`, { headers: { Authorization: `Bearer ${accessToken}` } }))
  effectiveAccessCache.set(key, { access, expiresAt: Date.now() + 10_000 })
  return access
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

export async function createBackendCompanyRole(accessToken: string, role: { key?: string; name: string; description?: string; permissions?: string[]; everyone?: boolean; allPermissions?: boolean }, idempotencyKey: string = crypto.randomUUID()): Promise<BackendCompanyRole> {
  const result = payload(await request<BackendCompanyRole>(WMS_URL, '/api/v1/company-roles', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(role) }))
  invalidateBackendEffectiveAccess(accessToken)
  return result
}

export async function patchBackendCompanyRole(accessToken: string, roleId: string, version: number, patch: { name: string; description?: string; everyone?: boolean; allPermissions?: boolean }): Promise<BackendCompanyRole> {
  const result = payload(await request<BackendCompanyRole>(WMS_URL, `/api/v1/company-roles/${encodeURIComponent(roleId)}`, { method: 'PATCH', headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': `"${version}"` }, body: JSON.stringify(patch) }))
  invalidateBackendEffectiveAccess(accessToken)
  return result
}

export async function setBackendCompanyRolePermissions(accessToken: string, roleId: string, version: number, permissions: string[]): Promise<BackendCompanyRole> {
  const result = payload(await request<BackendCompanyRole>(WMS_URL, `/api/v1/company-roles/${encodeURIComponent(roleId)}/permissions`, { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': `"${version}"` }, body: JSON.stringify({ permissions }) }))
  invalidateBackendEffectiveAccess(accessToken)
  return result
}

export async function retireBackendCompanyRole(accessToken: string, roleId: string): Promise<void> {
  await request<unknown>(WMS_URL, `/api/v1/company-roles/${encodeURIComponent(roleId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` } })
  invalidateBackendEffectiveAccess(accessToken)
}

export async function listBackendCompanyRoleHolders(accessToken: string, roleId: string): Promise<BackendCompanyRoleHolder[]> {
  const data = payload<unknown>(await request<unknown>(WMS_URL, `/api/v1/company-roles/${encodeURIComponent(roleId)}/holders`, { headers: { Authorization: `Bearer ${accessToken}` } }))
  const rows = Array.isArray(data) ? data : isRecord(data) ? data.items ?? data.holders : []
  return asRecordArray(rows).filter((row): row is BackendCompanyRoleHolder => typeof row.userId === 'string')
}

/** Resolve all UMS user IDs held by the active company role with this exact key. */
export async function listBackendCompanyRoleHolderUserIdsByKey(accessToken: string, roleKey: string): Promise<string[]> {
  const roles = await listBackendCompanyRoles(accessToken)
  const matchingRoles = roles.filter((role) => role.key === roleKey)
  const holders = await Promise.all(matchingRoles.map((role) => listBackendCompanyRoleHolders(accessToken, role.id)))
  return [...new Set(holders.flatMap((rows) => rows.map((holder) => holder.userId)))]
}

export async function setBackendCompanyRoleHolder(accessToken: string, roleId: string, userId: string, add: boolean): Promise<void> {
  await request<unknown>(WMS_URL, `/api/v1/company-roles/${encodeURIComponent(roleId)}/holders/${encodeURIComponent(userId)}`, { method: add ? 'PUT' : 'DELETE', headers: { Authorization: `Bearer ${accessToken}` } })
  invalidateBackendEffectiveAccess(accessToken)
}

export class BackendRoleAssignmentError extends Error {
  readonly phase: 'assign' | 'remove'
  readonly originalError: unknown

  constructor(phase: 'assign' | 'remove', originalError: unknown) {
    super(phase === 'remove'
      ? 'The new role was assigned, but an old role could not be removed.'
      : 'The new role could not be assigned; existing roles were kept.')
    this.name = 'BackendRoleAssignmentError'
    this.phase = phase
    this.originalError = originalError
  }
}

/** Applies an explicit role selection without assigning/removing the automatic everyone role. */
export async function replaceBackendMemberRoles(
  accessToken: string,
  userId: string,
  selectedRoleIds: string[],
  availableRoles: BackendCompanyRole[],
): Promise<BackendCompanyRole[]> {
  const selected = [...new Set(selectedRoleIds)]
  const roleFor = (id: string) => availableRoles.find((role) => !role.everyone && (role.id === id || role.key === id))
  const desired = selected.map((id) => {
    const role = roleFor(id)
    if (!role) throw new Error('A selected role is no longer available in WMS. Reload and try again.')
    return role
  })
  const current = (await listBackendCompanyRoles(accessToken, userId)).filter((role) =>
    !role.everyone && availableRoles.some((known) => known.id === role.id),
  )
  const currentIds = new Set(current.map((role) => role.id))
  const desiredIds = new Set(desired.map((role) => role.id))

  try {
    for (const role of desired) {
      if (!currentIds.has(role.id)) await setBackendCompanyRoleHolder(accessToken, role.id, userId, true)
    }
  } catch (error) {
    throw new BackendRoleAssignmentError('assign', error)
  }
  try {
    for (const role of current) {
      if (!desiredIds.has(role.id)) await setBackendCompanyRoleHolder(accessToken, role.id, userId, false)
    }
  } catch (error) {
    throw new BackendRoleAssignmentError('remove', error)
  }
  return listBackendCompanyRoles(accessToken, userId)
}

export function formatBackendRoleError(error: unknown): string {
  const original = error instanceof BackendRoleAssignmentError ? error.originalError : error
  const detail = !(original instanceof BackendHttpError)
    ? original instanceof Error ? original.message : 'The WMS role operation failed.'
    : (() => {
  switch (original.code) {
    case 'PERMISSION_DENIED': return 'You cannot assign this role because you lack permission or do not hold all of its rights.'
    case 'COMPANY_ROLES_NEED_AN_ADMIN': return 'At least one person must keep an all-permissions administrator role.'
    case 'ROLE_IN_USE': return 'This role is still assigned. Remove it from its holders before retiring it.'
    case 'ROLE_NAME_ALREADY_EXISTS': return 'A role with this name already exists.'
    case 'COMPANY_ROLE_EVERYONE_TAKEN': return 'Another role is already the automatic everyone role.'
    case 'COMPANY_ROLE_INVALID': return 'The role configuration is invalid; an everyone role cannot have every permission.'
    case 'COMPANY_ROLE_HOLDER_NOT_A_PERSON': return 'Company roles can only be assigned to a person, not a team.'
    case 'ROLE_PERMISSION_UNKNOWN': return 'The role contains a permission key that is not in the WMS permission catalogue.'
    default:
      if (original.status === 412 || original.status === 428) return 'The role changed or its version is missing. Reload the role and try again.'
      return original.message
  }
    })()
  if (error instanceof BackendRoleAssignmentError) return `${error.message} ${detail}`
  return detail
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

export async function listBackendTeamMembers(accessToken: string, teamId: string): Promise<string[]> {
  const ids: string[] = []
  let cursor: string | null = null
  do {
    const query = new URLSearchParams({ limit: '50' })
    if (cursor) query.set('cursor', cursor)
    const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/teams/${encodeURIComponent(teamId)}/members?${query}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    const data = payload(response)
    ids.push(...recordsFrom(data, 'items', 'members').flatMap((member) => typeof member.userId === 'string' ? [member.userId] : []))
    const page: BackendPage = !Array.isArray(response)
      ? response.metaData?.page ?? (isRecord(data) && isRecord(data.page) ? data.page : undefined) ?? {}
      : {}
    cursor = page.hasMore ? page.nextCursor ?? null : null
  } while (cursor)
  return [...new Set(ids)]
}

async function listBackendGroupPrincipalIds(accessToken: string): Promise<Map<string, string>> {
  const principals = new Map<string, string>()
  let cursor: string | null = null
  let more = true
  while (more) {
    const query = new URLSearchParams({ kind: 'GROUP', limit: '200' })
    if (cursor) query.set('cursor', cursor)
    const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/principals?${query}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    const data = payload(response)
    for (const row of recordsFrom(data, 'items', 'principals')) {
      if (typeof row.id === 'string' && typeof row.externalSubject === 'string') principals.set(row.externalSubject, row.id)
    }
    const page: BackendPage = !Array.isArray(response)
      ? response.metaData?.page ?? (isRecord(data) && isRecord(data.page) ? data.page : undefined) ?? {}
      : {}
    cursor = page.nextCursor ?? null
    more = Boolean(page.hasMore && cursor)
  }
  return principals
}

/** Readable by team_view or role_assign. Principal IDs are fetched only for managers that need rename operations. */
export async function listBackendTeams(accessToken: string, options: { includePrincipalIds?: boolean } = {}): Promise<BackendMappedTeam[]> {
  const rows: BackendTeamViewRecord[] = []
  let cursor: string | null = null
  let more = true
  while (more) {
    const query = new URLSearchParams({ limit: '50' })
    if (cursor) query.set('cursor', cursor)
    const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/teams?${query}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    const data = payload(response)
    rows.push(...recordsFrom(data, 'items', 'teams').filter((row): row is BackendTeamViewRecord =>
      typeof row.teamId === 'string' && typeof row.name === 'string',
    ))
    const page: BackendPage = !Array.isArray(response)
      ? response.metaData?.page ?? (isRecord(data) && isRecord(data.page) ? data.page : undefined) ?? {}
      : {}
    cursor = page.nextCursor ?? null
    more = Boolean(page.hasMore && cursor)
  }

  const [principalIds, treeRows, roleRows] = await Promise.all([
    options.includePrincipalIds ? listBackendGroupPrincipalIds(accessToken) : Promise.resolve(new Map<string, string>()),
    options.includePrincipalIds
      ? request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, '/api/v1/team-tree', { headers: { Authorization: `Bearer ${accessToken}` } })
        .then((response) => recordsFrom(payload(response), 'items'))
      : Promise.resolve([] as BackendApiRecord[]),
    // The WMS template actor names the exact team-role id. Load this read-only
    // mapping for viewers of teams as well as managers. If the backend denies
    // the endpoint, team listing remains available and team-role actions fail closed.
    request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, '/api/v1/team-roles', { headers: { Authorization: `Bearer ${accessToken}` } })
      .then((response) => recordsFrom(payload(response), 'items'))
      .catch(() => [] as BackendApiRecord[]),
  ])
  const parentByTeamId = new Map<string, string | null>()
  for (const row of treeRows) {
    if (typeof row.teamId === 'string') parentByTeamId.set(row.teamId, typeof row.parentTeamId === 'string' ? row.parentTeamId : null)
  }
  return mapWithConcurrency(rows, MAX_PARALLEL_GROUP_MEMBER_REQUESTS, async (row) => {
    const role = roleRows.find((candidate) => Array.isArray(candidate.teamIds) && candidate.teamIds.includes(row.teamId))
    const team = mapBackendTeamView(row, principalIds.get(row.teamId) ?? '', typeof role?.id === 'string' ? role.id : undefined)
    const memberIds = await listBackendTeamMembers(accessToken, team.id)
    return {
      ...team,
      memberIds: Array.from(new Set([...team.memberIds, ...memberIds])),
      ...(options.includePrincipalIds ? {
        parentTeamId: parentByTeamId.get(row.teamId) ?? null,
        backendTeamRoleId: typeof role?.id === 'string' ? role.id : null,
      } : {}),
    }
  })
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

export async function patchBackendPrincipal(accessToken: string, principalId: string, update: { displayName?: string; email?: string; status?: 'ACTIVE' | 'SUSPENDED' | 'DELETED' }): Promise<void> {
  await request<unknown>(WMS_URL, `/api/v1/principals/${encodeURIComponent(principalId)}`, { method: 'PATCH', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': stableRequestKey(`principal:${principalId}`, update) }, body: JSON.stringify(update) })
}

export async function patchBackendGroup(accessToken: string, principalId: string, update: { displayName?: string; email?: string; status?: 'ACTIVE' | 'SUSPENDED' | 'DELETED' }): Promise<void> {
  await patchBackendPrincipal(accessToken, principalId, update)
  window.dispatchEvent(new Event('backend-teams-changed'))
}

export async function resolveBackendPrincipal(accessToken: string, member: { externalSubject: string; displayName?: string; email?: string }): Promise<{ id: string; created: boolean }> {
  const response = await request<unknown>(WMS_URL, '/api/v1/principals:resolve', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      externalSubject: member.externalSubject,
      ...(member.displayName ? { displayName: member.displayName } : {}),
      ...(member.email ? { email: member.email } : {}),
    }),
  })
  const result = payload<unknown>(response)
  if (!isRecord(result) || typeof result.id !== 'string') throw new Error('WMS principal resolution response did not include an ID.')
  return { id: result.id, created: result.created === true }
}

async function listBackendUserPrincipals(accessToken: string): Promise<BackendPrincipal[]> {
  const cached = principalDirectoryCache.get(accessToken)
  if (cached && cached.expiresAt > Date.now()) return cached.principals
  const pendingExisting = principalDirectoryInFlight.get(accessToken)
  if (pendingExisting) return pendingExisting
  const pending = (async () => {
    const principals: BackendPrincipal[] = []
    let cursor: string | null = null
    let more = true
    while (more) {
      const query = new URLSearchParams({ kind: 'USER', limit: '200' })
      if (cursor) query.set('cursor', cursor)
      const response = await request<BackendApiRecord | BackendApiRecord[]>(WMS_URL, `/api/v1/principals?${query}`, { headers: { Authorization: `Bearer ${accessToken}` } })
      const data = payload(response)
      principals.push(...recordsFrom(data, 'items', 'principals').filter((row): row is BackendPrincipal => row.kind === 'USER' && typeof row.id === 'string' && typeof row.externalSubject === 'string'))
      const page = !Array.isArray(response) ? response.metaData?.page ?? (isRecord(data) && isRecord(data.page) ? data.page : undefined) ?? {} : {}
      cursor = typeof page.nextCursor === 'string' ? page.nextCursor : null
      more = typeof page.hasMore === 'boolean' ? page.hasMore : Boolean(cursor)
      if (!cursor) more = false
    }
    principalDirectoryCache.set(accessToken, { principals, expiresAt: Date.now() + 15_000 })
    return principals
  })().finally(() => { principalDirectoryInFlight.delete(accessToken) })
  principalDirectoryInFlight.set(accessToken, pending)
  return pending
}

export async function getBackendUserPrincipalByUserId(accessToken: string, userId: string): Promise<BackendPrincipal | null> {
  const principals = await listBackendUserPrincipals(accessToken)
  return principals.find((principal) => principal.externalSubject === userId) ?? null
}

async function listBackendTenantMemberships(accessToken: string): Promise<BackendTenantMembership[]> {
  if (!UMS_TENANT_ID) throw new Error('VITE_TENANT_ID is required to load tenant members.')
  const cached = tenantMembershipCache.get(accessToken)
  if (cached && cached.expiresAt > Date.now()) return cached.memberships
  const pendingExisting = tenantMembershipInFlight.get(accessToken)
  if (pendingExisting) return pendingExisting
  const pending = request<unknown>(UMS_URL, `/tenants/${encodeURIComponent(UMS_TENANT_ID)}/members`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }, true).then((response) => {
    const data = payload<unknown>(response)
    const memberships = recordsFrom(data, 'items', 'members', 'content')
      .filter((row): row is BackendTenantMembership => typeof row.id === 'string' && typeof row.userId === 'string' && row.tenantId === UMS_TENANT_ID)
      .map((row) => ({
        ...row,
        id: row.id,
        userId: row.userId,
        tenantId: row.tenantId,
        ...(typeof row.roleId === 'string' ? { roleId: row.roleId } : {}),
        ...(typeof row.status === 'string' ? { status: row.status } : {}),
        ...(typeof row.createdDate === 'string' || typeof row.createdDate === 'number' ? { createdDate: row.createdDate } : {}),
      }))
    tenantMembershipCache.set(accessToken, { memberships, expiresAt: Date.now() + 15_000 })
    return memberships
  }).finally(() => { tenantMembershipInFlight.delete(accessToken) })
  tenantMembershipInFlight.set(accessToken, pending)
  return pending
}

async function listProfilesForPrincipals(accessToken: string, userIds: string[]): Promise<BackendProfile[]> {
  if (!userIds.length) return []
  const cacheKey = accessToken
  const cached = principalProfilesCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.profiles
  const pendingExisting = principalProfilesInFlight.get(cacheKey)
  if (pendingExisting) return pendingExisting
  const pending = (async () => {
    const profiles: BackendProfile[] = []
    for (let page = 0; ; page += 1) {
      const query = new URLSearchParams({ page: String(page), size: '20' })
      const response = await request<unknown>(UPS_URL, `/api/v1/profiles/search?${query}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, x_tenant_code: requireUpsTenantCode() },
        body: JSON.stringify({ eventId: EVENT_ID, userIds }),
      })
      const data = payload<unknown>(response)
      const pageProfiles = extractBackendProfiles(data)
      profiles.push(...pageProfiles)
      const last = isRecord(data) && typeof data.last === 'boolean' ? data.last : pageProfiles.length < 20
      if (last) break
    }
    principalProfilesCache.set(cacheKey, { profiles, expiresAt: Date.now() + 15_000 })
    return profiles
  })().finally(() => { principalProfilesInFlight.delete(cacheKey) })
  principalProfilesInFlight.set(cacheKey, pending)
  return pending
}

/** Resolve the supplied identities only; this never enumerates WMS principals or tenant members. */
export async function getBackendUsersByIds(accessToken: string, userIds: string[]): Promise<BackendProfile[]> {
  const ids = [...new Set(userIds.filter((id) => id.trim()))]
  if (!ids.length) return []
  if (!EVENT_ID) throw new Error('VITE_EVENT_ID is required to load profiles.')
  const cacheKey = `${accessToken}:${JSON.stringify(ids.slice().sort())}`
  const cached = knownUserCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.users
  const pendingExisting = knownUserInFlight.get(cacheKey)
  if (pendingExisting) return pendingExisting

  const pending = (async () => {
    const profiles: BackendProfile[] = []
    try {
      for (let page = 0; ; page += 1) {
        const query = new URLSearchParams({ page: String(page), size: '20' })
        const response = await request<unknown>(UPS_URL, `/api/v1/profiles/search?${query}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, x_tenant_code: requireUpsTenantCode() },
          body: JSON.stringify({ eventId: EVENT_ID, userIds: ids }),
        })
        const data = payload<unknown>(response)
        profiles.push(...extractBackendProfiles(data).filter((profile) => ids.includes(profile.userId)))
        const last = isRecord(data) && typeof data.last === 'boolean' ? data.last : profiles.length < 20
        if (last) break
      }
    } catch (error) {
      if (!(error instanceof BackendHttpError && (error.status === 403 || error.status === 404))) throw error
    }

    const byUserId = new Map(profiles.map((profile) => [profile.userId, profile]))
    const missingIds = ids.filter((id) => {
      const profile = byUserId.get(id)
      return !profile || identityNameMissing(profile) || !profile.email.trim()
    })
    const identities = await mapWithConcurrency(missingIds, 4, async (id) => ({ id, user: await getUMSUserIfAvailable(accessToken, id) }))
    for (const { id, user } of identities) {
      const profile = byUserId.get(id)
      if (profile) {
        if (user) byUserId.set(id, {
          ...profile,
          displayName: identityNameMissing(profile) && user.name?.trim() ? user.name.trim() : profile.displayName,
          email: profile.email.trim() || user.email?.trim() || '',
          ...(user.status && user.status.toUpperCase() !== 'ACTIVE' ? { status: 'deactivated' } : {}),
        })
      } else if (user) {
        byUserId.set(id, {
          uid: id,
          userId: id,
          displayName: user.name?.trim() || user.email?.trim() || 'User',
          email: user.email?.trim() || '',
          globalRole: 'user',
          teamIds: [],
          roleIds: [],
          status: user.status && user.status.toUpperCase() !== 'ACTIVE' ? 'deactivated' : 'active',
          createdAt: timestampFrom(user.createdDate) ?? Timestamp.now(),
        })
      }
    }
    return ids.flatMap((id) => {
      const identity = byUserId.get(id)
      return identity ? [identity] : []
    })
  })().then((users) => {
    knownUserCache.set(cacheKey, { users, expiresAt: Date.now() + 30_000 })
    return users
  }).finally(() => { knownUserInFlight.delete(cacheKey) })
  knownUserInFlight.set(cacheKey, pending)
  return pending
}

function mapBackendUserPrincipal(principal: BackendPrincipal, profile?: BackendProfile, membership?: BackendTenantMembership): BackendProfile {
  const principalStatus = typeof principal.status === 'string' ? principal.status : 'ACTIVE'
  const membershipStatus = membership?.status?.toUpperCase()
  const tenantInactive = Boolean(membership && membershipStatus !== 'ACTIVE')
  const principalInactive = principalStatus !== 'ACTIVE'
  if (profile) return {
    ...profile,
    backendPrincipalId: principal.id,
    backendStatus: principalStatus,
    ...(membership ? { tenantMembershipId: membership.id, tenantMembershipRoleId: membership.roleId, tenantMembershipStatus: membership.status } : {}),
    ...(principalInactive || tenantInactive ? { status: 'deactivated' } : {}),
  }
  const principalName = typeof principal.displayName === 'string' ? principal.displayName.trim() : ''
  return {
    uid: principal.externalSubject,
    userId: principal.externalSubject,
    backendPrincipalId: principal.id,
    email: typeof principal.email === 'string' ? principal.email : '',
    displayName: principalName && principalName !== principal.externalSubject && !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(principalName)
      ? principalName
      : typeof principal.email === 'string' && principal.email ? principal.email : 'User',
    globalRole: 'user',
    teamIds: stringArray(principal.teamIds),
    roleIds: [],
    ...(membership ? { tenantMembershipId: membership.id, tenantMembershipRoleId: membership.roleId, tenantMembershipStatus: membership.status } : {}),
    status: principalInactive || tenantInactive ? 'deactivated' : 'active',
    backendStatus: principalStatus,
    createdAt: timestampFrom(principal.createdAt ?? membership?.createdDate) ?? Timestamp.now(),
  }
}

function mergeBackendMembers(profiles: BackendProfile[], principals: BackendPrincipal[], linkedProfiles: BackendProfile[], memberships: BackendTenantMembership[], userIds?: string[], authenticatedUser?: BackendAuthenticatedIdentity, includeTenantOnly = true): BackendProfile[] {
  const allowedIds = userIds ? new Set(userIds) : null
  const profileByUserId = new Map(linkedProfiles.map((profile) => [profile.userId, profile]))
  const membershipByUserId = new Map(memberships.map((membership) => [membership.userId, membership]))
  for (const profile of profiles) profileByUserId.set(profile.userId, profile)
  const result = new Map<string, BackendProfile>()
  for (const profile of profiles) {
    const principal = principals.find((item) => item.externalSubject === profile.userId)
    const membership = membershipByUserId.get(profile.userId)
    result.set(profile.userId, principal
      ? mapBackendUserPrincipal(principal, profile, membership)
      : membership
        ? { ...profile, tenantMembershipId: membership.id, tenantMembershipRoleId: membership.roleId, tenantMembershipStatus: membership.status, ...(membership.status?.toUpperCase() !== 'ACTIVE' ? { status: 'deactivated' } : {}) }
        : profile)
  }
  for (const principal of principals) {
    if (allowedIds && !allowedIds.has(principal.externalSubject)) continue
    const linkedProfile = profileByUserId.get(principal.externalSubject)
    const existing = result.get(principal.externalSubject)
    if (existing) {
      result.set(principal.externalSubject, mapBackendUserPrincipal(principal, existing, membershipByUserId.get(principal.externalSubject)))
      continue
    }
    if (linkedProfile) continue
    const membership = membershipByUserId.get(principal.externalSubject)
    const explicitlyRequested = allowedIds?.has(principal.externalSubject) ?? false
    const isAuthenticatedUser = principal.externalSubject === authenticatedUser?.userId
    if ((!membership && !explicitlyRequested && !isAuthenticatedUser) ||
      (Boolean(membership) && !includeTenantOnly && !explicitlyRequested && !isAuthenticatedUser)) continue
    const member = mapBackendUserPrincipal(principal, undefined, membership)
    result.set(member.userId, member)
  }
  if (authenticatedUser?.userId && (!allowedIds || allowedIds.has(authenticatedUser.userId)) && !result.has(authenticatedUser.userId)) {
    const principal = principals.find((item) => item.externalSubject === authenticatedUser.userId)
    const membership = membershipByUserId.get(authenticatedUser.userId)
    const authenticatedProfile = profileByUserId.get(authenticatedUser.userId)
    if (authenticatedProfile) {
      result.set(authenticatedUser.userId, principal ? mapBackendUserPrincipal(principal, authenticatedProfile, membership) : authenticatedProfile)
    } else if (principal && membership) {
      result.set(authenticatedUser.userId, mapBackendUserPrincipal(principal, undefined, membership))
    } else {
      const member: BackendProfile = {
        uid: authenticatedUser.userId,
        userId: authenticatedUser.userId,
        ...(principal ? { backendPrincipalId: principal.id, backendStatus: typeof principal.status === 'string' ? principal.status : undefined } : {}),
        email: authenticatedUser.email ?? '',
        displayName: authenticatedUser.displayName && authenticatedUser.displayName !== authenticatedUser.userId && !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(authenticatedUser.displayName)
          ? authenticatedUser.displayName
          : authenticatedUser.email || 'User',
        globalRole: 'user',
        teamIds: [],
        roleIds: [],
        status: principal?.status === 'SUSPENDED' || principal?.status === 'DELETED' ? 'deactivated' : 'active',
        createdAt: timestampFrom(principal?.createdAt) ?? Timestamp.now(),
      }
      result.set(member.userId, member)
    }
  }
  return [...result.values()]
}

function identityNameMissing(member: BackendProfile): boolean {
  const name = member.displayName.trim().toLowerCase()
  const email = member.email.trim().toLowerCase()
  return !name || name === 'user' || name === member.userId.toLowerCase() ||
    /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(name) || name === email ||
    Boolean(email && name === email.split('@')[0])
}

async function enrichBackendMemberIdentities(accessToken: string, members: BackendProfile[]): Promise<BackendProfile[]> {
  return mapWithConcurrency(members, 4, async (member) => {
    if (!identityNameMissing(member) && member.email.trim()) return member
    try {
      const identity = await getUMSUser(accessToken, member.userId)
      return {
        ...member,
        ...((identityNameMissing(member) || !member.email.trim()) && identity.name?.trim() ? { displayName: identity.name.trim() } : {}),
        ...(!member.email.trim() && identity.email?.trim() ? { email: identity.email.trim() } : {}),
        ...(!member.createdAt && identity.createdDate ? { createdAt: timestampFrom(identity.createdDate) } : {}),
      }
    } catch (error) {
      if (error instanceof BackendHttpError && error.status === 404) return member
      throw error
    }
  })
}

async function mergeBackendMemberDirectory(accessToken: string, profiles: BackendProfile[], searchQuery = '', userIds?: string[], authenticatedUser?: BackendAuthenticatedIdentity): Promise<BackendProfile[]> {
  const [principals, memberships] = await Promise.all([listBackendUserPrincipals(accessToken), listBackendTenantMemberships(accessToken)])
  const ids = principals.map((principal) => principal.externalSubject)
  const linkedProfiles = await listProfilesForPrincipals(accessToken, ids)
  const merged = await enrichBackendMemberIdentities(accessToken, mergeBackendMembers(profiles, principals, linkedProfiles, memberships, userIds, authenticatedUser))
  const query = searchQuery.trim().toLowerCase()
  return query ? merged.filter((member) => `${member.displayName} ${member.email}`.toLowerCase().includes(query)) : merged
}

export async function listBackendMembers(accessToken: string, options: { page?: number; size?: number; searchQuery?: string; authenticatedUser?: BackendAuthenticatedIdentity } = {}): Promise<BackendMemberPage> {
  if (!EVENT_ID) throw new Error('VITE_EVENT_ID is required to load profiles.')
  const pageNumber = Math.max(0, options.page ?? 0)
  const size = Math.max(1, options.size ?? 20)
  const searchQuery = options.searchQuery?.trim() ?? ''
  const cacheKey = `${accessToken}:${pageNumber}:${size}:${searchQuery}:${options.authenticatedUser?.userId ?? ''}`
  const cached = memberDirectoryCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.page
  const pendingExisting = memberDirectoryInFlight.get(cacheKey)
  if (pendingExisting) return pendingExisting
  const pending = (async () => {
    const query = new URLSearchParams({ page: String(pageNumber), size: String(size) })
    const response = await request<unknown>(UPS_URL, `/api/v1/profiles/search?${query}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, x_tenant_code: requireUpsTenantCode() },
      body: JSON.stringify({ eventId: EVENT_ID, ...(searchQuery ? { searchQuery } : {}) }),
    })
    const data = payload<unknown>(response)
    const profiles = extractBackendProfiles(data)
    const envelope = isRecord(data) ? data : {}
    const [principals, memberships] = await Promise.all([listBackendUserPrincipals(accessToken), listBackendTenantMemberships(accessToken)])
    const linkedProfiles = await listProfilesForPrincipals(accessToken, principals.map((principal) => principal.externalSubject))
    const merged = await enrichBackendMemberIdentities(accessToken, mergeBackendMembers(
      profiles,
      principals,
      linkedProfiles,
      memberships,
      undefined,
      options.authenticatedUser,
      true,
    ))
    const matches = (member: BackendProfile) => !searchQuery || `${member.displayName} ${member.email}`.toLowerCase().includes(searchQuery)
    const tenantOnlyMembers = merged.filter((member) => Boolean(member.tenantMembershipId) && !member.profileId && member.userId !== options.authenticatedUser?.userId && matches(member))
    const authenticatedRow = options.authenticatedUser?.userId
      ? merged.find((member) => member.userId === options.authenticatedUser?.userId && !profiles.some((profile) => profile.userId === member.userId) && matches(member))
      : undefined
    const profilePageMembers = merged.filter((member) => profiles.some((profile) => profile.userId === member.userId))
    const pageMembers = pageNumber === 0 ? [...profilePageMembers, ...tenantOnlyMembers, ...(authenticatedRow ? [authenticatedRow] : [])] : profilePageMembers
    const authenticatedExtraCount = authenticatedRow && !linkedProfiles.some((profile) => profile.userId === authenticatedRow.userId) ? 1 : 0
    const responsePage = typeof envelope.page === 'number' ? envelope.page : pageNumber
    const responseSize = typeof envelope.size === 'number' ? envelope.size : size
    const totalElements = (typeof envelope.totalElements === 'number' ? envelope.totalElements : profiles.length) + tenantOnlyMembers.length + authenticatedExtraCount
    const totalPages = Math.max(1, typeof envelope.totalPages === 'number' ? envelope.totalPages : Math.ceil((typeof envelope.totalElements === 'number' ? envelope.totalElements : profiles.length) / responseSize))
    const last = typeof envelope.last === 'boolean' ? envelope.last : responsePage >= totalPages - 1
    const page = { members: pageMembers, page: responsePage, size: responseSize, totalElements, totalPages, last }
    memberDirectoryCache.set(cacheKey, { page, expiresAt: Date.now() + 15_000 })
    return page
  })().finally(() => { memberDirectoryInFlight.delete(cacheKey) })
  memberDirectoryInFlight.set(cacheKey, pending)
  return pending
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
    profileId: typeof profile.id === 'string' ? profile.id : undefined,
    designation: typeof attributes.designation === 'string' ? attributes.designation : undefined,
    profileStatus: typeof profile.status === 'string' ? profile.status : undefined,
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

/** Prefer a genuine authenticated name; a login identifier/email is only a fallback. */
export function getAuthenticatedDisplayName(identity: BackendApiRecord, email: string, profileName = ''): string {
  const firstLast = [identity.firstName, identity.lastName]
    .filter((part): part is string => typeof part === 'string' && Boolean(part.trim()))
    .join(' ')
  const emailLower = email.trim().toLowerCase()
  const localPart = emailLower.split('@')[0]
  const name = [identity.name, identity.fullName, firstLast, identity.displayName, identity.username, identity.userName]
    .find((value): value is string => {
      if (typeof value !== 'string' || !value.trim()) return false
      const normalized = value.trim().toLowerCase()
      const userId = typeof identity.userId === 'string' ? identity.userId.toLowerCase() : typeof identity.id === 'string' ? identity.id.toLowerCase() : ''
      return normalized !== emailLower && normalized !== localPart && normalized !== userId && !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(normalized) && !['user', 'unknown'].includes(normalized)
    })
  return profileName.trim() || name?.trim() || email || 'User'
}

/** Accept the UPS response envelope documented by the service (`content`). */
export function extractBackendProfiles(response: unknown): BackendProfile[] {
  const data = isRecord(response) && 'data' in response ? response.data : response
  return recordsFrom(data, 'content', 'items', 'profiles')
    .map(mapBackendProfile)
    .filter((profile): profile is BackendProfile => profile !== null)
}

export async function searchBackendProfiles(accessToken: string, searchQuery: string, userIds?: string[], authenticatedUser?: BackendAuthenticatedIdentity): Promise<BackendProfile[]> {
  if (!EVENT_ID) throw new Error('VITE_EVENT_ID is required to load profiles.')
  const query = searchQuery.trim()
  const requestBody = { eventId: EVENT_ID, ...(userIds?.length ? { userIds } : query ? { searchQuery: query } : {}) }
  const key = `${accessToken}:${JSON.stringify(requestBody)}:${authenticatedUser?.userId ?? ''}`
  const cached = profileSearchCache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.profiles
  const existing = profileSearchInFlight.get(key)
  if (existing) return existing
  const pending = request<unknown>(UPS_URL, '/api/v1/profiles/search?page=0&size=20', {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, x_tenant_code: requireUpsTenantCode() },
    body: JSON.stringify(requestBody),
  }).then((response) => {
    const profiles = extractBackendProfiles(response)
    return mergeBackendMemberDirectory(accessToken, profiles, query, userIds, authenticatedUser)
  }).then((profiles) => {
    profileSearchCache.set(key, { profiles, expiresAt: Date.now() + 15_000 })
    return profiles
  }).finally(() => { profileSearchInFlight.delete(key) })
  profileSearchInFlight.set(key, pending)
  return pending
}

/** Fetch server-calculated tender KPIs. The shared request layer deduplicates GETs and handles bounded safe retries. */
export async function getBackendTenderKpis(accessToken: string, filters: TenderKpiFilters = {}): Promise<TenderKpiReport> {
  if (filters.projectWorkflowId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(filters.projectWorkflowId)) {
    throw new Error('projectWorkflowId must be a WMS workflow UUID.')
  }
  const query = new URLSearchParams()
  if (filters.projectWorkflowId) query.set('projectWorkflowId', filters.projectWorkflowId)
  if (filters.includeEscalation !== undefined) query.set('includeEscalation', String(filters.includeEscalation))
  if (filters.onTimeMonth) query.set('onTimeMonth', filters.onTimeMonth)
  if (filters.rosterMonth) query.set('rosterMonth', filters.rosterMonth)
  const response = await request<unknown>(WMS_URL, `/api/v1/reports/tender-kpis${query.size ? `?${query}` : ''}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  const envelope = isRecord(response) ? response : null
  const data = envelope && 'data' in envelope ? envelope.data : response
  if (!isRecord(data)) throw new Error('The tender KPI report response was invalid.')
  return { ...data, ...(envelope?.metaData ? { metaData: envelope.metaData } : {}) } as unknown as TenderKpiReport
}

/** Reads the authenticated user's UPS profile using the documented self endpoint. */
export async function getMyBackendProfile(accessToken: string): Promise<BackendProfile | null> {
  if (!EVENT_ID) throw new Error('VITE_EVENT_ID is required to load profiles.')
  let response: unknown
  try {
    response = await request<unknown>(UPS_URL, `/api/v1/profiles/my?eventId=${encodeURIComponent(EVENT_ID)}`, {
      headers: { Authorization: `Bearer ${accessToken}`, x_tenant_code: requireUpsTenantCode() },
    })
  } catch (error) {
    if (error instanceof BackendHttpError && error.status === 404) return null
    throw error
  }
  const body = payload(response)
  const record = isRecord(body) && isRecord(body.profile) ? body.profile : body
  return isRecord(record) ? mapBackendProfile(record) : null
}

/** Updates a profile row while retaining its cohort, status, and unedited attributes. */
export function buildBackendProfileUpdate(profile: BackendProfile, update: { displayName?: string; email?: string }): {
  cohort: unknown
  status: unknown
  attributes: Record<string, unknown>
} {
  const attributes = { ...(profile.attributes ?? {}) }
  if (update.displayName !== undefined) {
    const displayName = update.displayName.trim()
    const parts = displayName.split(/\s+/).filter(Boolean)
    attributes.firstName = parts[0] ?? ''
    attributes.lastName = parts.slice(1).join(' ')
    if (typeof attributes.name === 'string') attributes.name = displayName
    if (typeof attributes.fullName === 'string') attributes.fullName = displayName
  }
  if (update.email !== undefined) attributes.email = update.email.trim()
  return { cohort: profile.cohort, status: profile.profileStatus ?? profile.status, attributes }
}

export async function updateBackendProfile(
  accessToken: string,
  profile: BackendProfile,
  update: { displayName?: string; email?: string },
): Promise<BackendProfile | null> {
  requireUpsTenantCode()
  if (typeof profile.id !== 'string' || !profile.id) throw new Error('UPS profile ID is required to update a profile.')
  const response = await request<unknown>(UPS_URL, `/api/v1/profiles/${encodeURIComponent(profile.id)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${accessToken}`, x_tenant_code: TENANT_CODE },
    body: JSON.stringify(buildBackendProfileUpdate(profile, update)),
  })
  const body = payload(response)
  const record = isRecord(body) && isRecord(body.profile) ? body.profile : body
  for (const key of memberDirectoryCache.keys()) if (key.startsWith(`${accessToken}:`)) memberDirectoryCache.delete(key)
  for (const key of profileSearchCache.keys()) if (key.startsWith(`${accessToken}:`)) profileSearchCache.delete(key)
  principalProfilesCache.delete(accessToken)
  return isRecord(record) ? mapBackendProfile(record) : null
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

export async function listBackendProjectWorkflows(accessToken: string): Promise<BackendProjectWorkflow[]> {
  const data = payload<unknown>(await request<unknown>(WMS_URL, '/api/v1/project-workflows', { headers: { Authorization: `Bearer ${accessToken}` } }))
  if (!Array.isArray(data)) throw new Error('WMS returned an invalid project workflow catalogue.')
  const rows = asRecordArray(data).filter((row): row is BackendProjectWorkflow =>
    typeof row.id === 'string' && typeof row.key === 'string' && typeof row.name === 'string' &&
    typeof row.active === 'boolean' && typeof row.defaultWorkflow === 'boolean',
  )
  if (rows.length !== data.length) throw new Error('WMS returned incomplete project workflow metadata.')
  return rows
}

export async function getBackendProjectWorkflow(accessToken: string, workflowId: string): Promise<BackendProjectWorkflowDocument> {
  const data = payload<unknown>(await request<unknown>(WMS_URL, `/api/v1/project-workflows/${encodeURIComponent(workflowId)}`, { headers: { Authorization: `Bearer ${accessToken}` } }))
  if (!isRecord(data) || !isRecord(data.workflow) || !isRecord(data.version) || !('document' in data)) {
    throw new Error('WMS returned an invalid project workflow document response.')
  }
  return data as unknown as BackendProjectWorkflowDocument
}

export async function listBackendProjectWorkflowVersions(accessToken: string, workflowId: string): Promise<BackendProjectWorkflowVersion[]> {
  const data = payload<unknown>(await request<unknown>(WMS_URL, `/api/v1/project-workflows/${encodeURIComponent(workflowId)}/versions`, { headers: { Authorization: `Bearer ${accessToken}` } }))
  if (!Array.isArray(data)) throw new Error('WMS returned an invalid project workflow version list.')
  const rows = asRecordArray(data).filter((row): row is BackendProjectWorkflowVersion =>
    typeof row.id === 'string' && typeof row.workflowId === 'string' && typeof row.versionNo === 'number',
  )
  if (rows.length !== data.length) throw new Error('WMS returned incomplete project workflow version metadata.')
  return rows
}

export async function getBackendProjectWorkflowVersion(accessToken: string, workflowId: string, versionNo: number): Promise<BackendProjectWorkflowDocument> {
  if (!Number.isInteger(versionNo) || versionNo < 1) throw new Error('Workflow version must be a positive integer.')
  const data = payload<unknown>(await request<unknown>(WMS_URL, `/api/v1/project-workflows/${encodeURIComponent(workflowId)}/versions/${versionNo}`, { headers: { Authorization: `Bearer ${accessToken}` } }))
  if (!isRecord(data) || !isRecord(data.workflow) || !isRecord(data.version) || !('document' in data)) {
    throw new Error('WMS returned an invalid project workflow version response.')
  }
  return data as unknown as BackendProjectWorkflowDocument
}

export async function getBackendProject(accessToken: string, spaceId: string): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }))
}

export async function getBackendSpace(accessToken: string, spaceId: string): Promise<BackendSpaceMetadata> {
  return payload<BackendSpaceMetadata>(await request<BackendSpaceMetadata>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }))
}

export async function createBackendSpace(accessToken: string, input: { name: string; key?: string; keyPrefix?: string; kind: string; description?: string; defaultTypeId?: string; startsAt?: string; endsAt?: string }, idempotencyKey: string = crypto.randomUUID()): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, '/api/v1/spaces', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(input) }))
}

export async function setBackendProjectLead(accessToken: string, spaceId: string, leadUserId: string | null): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/lead`, { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ leadUserId }) }))
}

export async function takeBackendProjectAction(
  accessToken: string,
  spaceId: string,
  actionId: string,
  version: number,
  inputs: Record<string, unknown>,
  idempotencyKey: string = crypto.randomUUID(),
): Promise<BackendApiRecord> {
  if (!Number.isSafeInteger(version) || version < 0) throw new Error('A valid WMS project version is required to run this action.')
  if (!idempotencyKey.trim()) throw new Error('An Idempotency-Key is required to run this project action.')
  return payload<BackendApiRecord>(await request<BackendApiRecord>(
    WMS_URL,
    `/api/v1/spaces/${encodeURIComponent(spaceId)}/project/actions/${encodeURIComponent(actionId)}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ version, inputs }),
    },
  ))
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

export async function setBackendWorkItemEstimate(accessToken: string, itemId: string, version: number | undefined, points: number | null | undefined, estimateMinutes: number | null): Promise<BackendApiRecord> {
  return payload<BackendApiRecord>(await request<BackendApiRecord>(WMS_URL, `/api/v1/work-items/${encodeURIComponent(itemId)}/estimate`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${accessToken}`, ...(version !== undefined ? { 'If-Match': `"${version}"` } : {}) },
    body: JSON.stringify({ ...(points != null ? { points } : {}), ...(estimateMinutes != null ? { estimateMinutes } : {}) }),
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
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_TIME_ENTRY_MINUTES) {
    throw new Error(`Time must be between 1 and ${MAX_TIME_ENTRY_MINUTES} minutes.`)
  }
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
    const query = new URLSearchParams({ limit: '100', current: 'true' })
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

export async function patchBackendTimeEntry(accessToken: string, entryId: string, patch: BackendTimeEntryPatch): Promise<BackendApiRecord> {
  if (patch.minutes !== undefined && (!Number.isInteger(patch.minutes) || patch.minutes < 1 || patch.minutes > MAX_TIME_ENTRY_MINUTES)) {
    throw new Error(`Time must be between 1 and ${MAX_TIME_ENTRY_MINUTES} minutes.`)
  }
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
