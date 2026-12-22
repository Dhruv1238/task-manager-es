import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {   getDoc, getDocs, onSnapshot, Timestamp } from 'firebase/firestore'
import { tenantCol, tenantDoc } from '../lib/firestore'
import type { AppConfig, FeatureKey, OrgStructure } from '../types/models'
import { DEFAULT_ORG_STRUCTURE } from '../types/models'
import type { Workflow, WorkflowRegistry } from '../types/workflow'
import { WORKFLOW_REGISTRY_ID } from '../types/workflow'
import { useAuth } from './AuthContext'
import {
  getBackendProjectWorkflow,
  getBackendProjectWorkflowVersion,
  listBackendProjectWorkflows,
  mapBackendProjectWorkflowDocument,
  mapBackendProjectWorkflowRegistry,
  type BackendProjectWorkflow,
} from '../lib/backendApi'
import { hasBackendCapability } from '../lib/backendPermissions'
import { defaultWorkflowId, selectWorkflowSource } from '../lib/workflowReadModel'

// Bumped v1→v2 when chat became enabled-by-default: invalidates any cached
// appConfig still holding the old `features.chat: false`, so the new default
// takes effect on the next load instead of waiting out the 24h cache TTL.
// Bumped v2→v3 when the org-wide feature toggles landed (FEATURE_DEFAULTS):
// forces a fresh fetch so cached configs without the new keys re-sync.
// Bumped v3→v4 with the syncGuard toggle so the new key syncs immediately —
// it's a kill switch, and a 24h-stale cache would blunt it.
// Bumped v4→v5 with the timeTracking toggle so the new key syncs immediately
// rather than waiting out a 24h-stale cache that predates it.
// Bumped v5→v6 with the techTaskStatuses toggle: a 24h-stale cache would leave
// clients on the 5-status board (and writing statuses others can't pick) after
// an admin enables the tech set.
const STORAGE_KEY = 'appConfig:v6'
const ORG_STORAGE_KEY = 'orgStructure:v1'
const REGISTRY_STORAGE_KEY = 'workflowRegistry:v1'
const TTL_MS = 24 * 60 * 60 * 1000 // 24 hours
// How long ensureWorkflow trusts a "this workflow doc doesn't exist" result
// before probing again. Bounds both the read drip and the staleness window
// for a workflow seeded by another client mid-session.
const MISSING_WORKFLOW_TTL_MS = 5 * 60 * 1000 // 5 minutes

// Per-feature fallbacks when the key is missing from the appConfig doc.
// NOT a blanket default: pre-existing capabilities must stay on for tenants
// whose doc predates the key (taskHierarchy — subtasks already exist in prod),
// while genuinely new surfaces stay off until an admin enables them.
// notifications additionally requires its composite index to be built before
// it is flipped on (see useMyNotifications).
export const FEATURE_DEFAULTS: Record<FeatureKey, boolean> = {
  taskHierarchy: true,
  descriptionPreview: true,
  notifications: false,
  taskLinking: false,
  taskDuplication: false,
  crossTeamSubtasks: false,
  corrigendumSection: false,
  // Off until smoke-tested in prod; flipping it off again is the remote kill
  // switch if the overlay ever misfires.
  syncGuard: false,
  // Genuinely new surface — off until an admin turns it on. Needs both
  // timeEntries composite indexes built first (see useTaskTimeEntries and
  // useMyTimeEntries).
  timeTracking: false,
  // Genuinely new surface — off until an admin turns it on. Existing tenants
  // keep the 5-status board with zero migration; see taskStatus.ts.
  techTaskStatuses: false,
}

// Default config — used when no Firestore doc exists yet AND no localStorage
// snapshot has been captured.
export const DEFAULT_APP_CONFIG: AppConfig = {
  version: 0,
  updatedAt: Timestamp.fromMillis(0),
  updatedBy: '',
  features: {
    // Retained for back-compat only. The features.chat flag is RETIRED: chat is
    // always on (useChatEnabled() returns true unconditionally) and the Firestore
    // rules no longer gate on it. Nothing reads this value anymore.
    chat: true,
    ...FEATURE_DEFAULTS,
  },
}

// Phase 2b: every tenant has the `basic` workflow implicitly available. When
// the registry doc is missing (fresh tenant, brand-new env), this shape is
// what callers see — the new-project form auto-pins basic, the dashboard
// shows a single basic tab, no picker is rendered.
export const COLLAB_DEFAULT_WORKFLOW_ID = 'collab-default'
export const BASIC_WORKFLOW_ID = 'basic'

// Empty default. A fresh tenant (no /workflows/_registry doc in Firestore)
// has zero active workflows — Home.tsx detects this and auto-launches the
// workflow wizard. The pre-Phase-2c default assumed `basic` was implicitly
// seeded, but post-2c we don't seed anything until the tenant explicitly
// picks a template / starts blank / clicks "I'll do this later".
export const DEFAULT_WORKFLOW_REGISTRY: WorkflowRegistry = {
  version: 0,
  updatedAt: Timestamp.fromMillis(0),
  updatedBy: '',
  activeWorkflowIds: [],
  defaultWorkflowId: null,
}

interface CachedEntry {
  config: AppConfig
  fetchedAt: number
}

// localStorage holds an opaque JSON blob. Timestamp instances don't survive
// JSON.stringify, so we serialize via { seconds, nanoseconds } and rehydrate.
interface SerializedTimestamp {
  seconds: number
  nanoseconds: number
}

interface SerializedConfig extends Omit<AppConfig, 'updatedAt'> {
  updatedAt: SerializedTimestamp
}

function serializeConfig(c: AppConfig): SerializedConfig {
  return {
    ...c,
    updatedAt: { seconds: c.updatedAt.seconds, nanoseconds: c.updatedAt.nanoseconds },
  }
}

function hydrateConfig(s: SerializedConfig): AppConfig {
  return {
    ...s,
    updatedAt: new Timestamp(s.updatedAt.seconds, s.updatedAt.nanoseconds),
  }
}

function readCache(): CachedEntry | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { config: SerializedConfig; fetchedAt: number }
    if (!parsed?.config || typeof parsed.fetchedAt !== 'number') return null
    return { config: hydrateConfig(parsed.config), fetchedAt: parsed.fetchedAt }
  } catch {
    return null
  }
}

function writeCache(config: AppConfig) {
  if (typeof window === 'undefined') return
  try {
    const payload = { config: serializeConfig(config), fetchedAt: Date.now() }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // ignore quota / private-mode errors
  }
}

// Non-React snapshot reader. Used by callers outside the component tree —
// e.g. lib/firestore.ts addProject() needs the cached config without threading
// it through every call site.
export function getAppConfigSnapshot(): AppConfig {
  const cached = readCache()
  return cached?.config ?? DEFAULT_APP_CONFIG
}

// ─── Org structure: parallel cache, independent storage key ───────────────

interface CachedOrgEntry {
  org: OrgStructure
  fetchedAt: number
}

interface SerializedOrgStructure extends Omit<OrgStructure, 'updatedAt'> {
  updatedAt: SerializedTimestamp
}

function serializeOrg(o: OrgStructure): SerializedOrgStructure {
  return {
    ...o,
    updatedAt: { seconds: o.updatedAt.seconds, nanoseconds: o.updatedAt.nanoseconds },
  }
}

function hydrateOrg(s: SerializedOrgStructure): OrgStructure {
  return {
    ...s,
    updatedAt: new Timestamp(s.updatedAt.seconds, s.updatedAt.nanoseconds),
  }
}

function readOrgCache(): CachedOrgEntry | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(ORG_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { org: SerializedOrgStructure; fetchedAt: number }
    if (!parsed?.org || typeof parsed.fetchedAt !== 'number') return null
    return { org: hydrateOrg(parsed.org), fetchedAt: parsed.fetchedAt }
  } catch {
    return null
  }
}

function writeOrgCache(org: OrgStructure) {
  if (typeof window === 'undefined') return
  try {
    const payload = { org: serializeOrg(org), fetchedAt: Date.now() }
    window.localStorage.setItem(ORG_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // ignore quota / private-mode errors
  }
}

export function getOrgStructureSnapshot(): OrgStructure {
  const cached = readOrgCache()
  return cached?.org ?? DEFAULT_ORG_STRUCTURE
}

// Phase 3: non-React accessor for the tenant's hierarchy roles. They live on the
// orgStructure doc (roleHierarchy) so they ride the existing org cache — no
// separate cache/reads. Used by lib/ code (executeOutcome, runWorkflowAction)
// to resolve `role`-kind actors without prop-threading.
export function getRolesSnapshot(): import('../types/v2').RoleDef[] {
  return getOrgStructureSnapshot().roleHierarchy ?? []
}

// ─── Workflow registry cache ──────────────────────────────────────────────
// Phase 2b: singleton at /workflows/_registry. Same 24h localStorage TTL +
// cross-tab StorageEvent sync pattern as appConfig / orgStructure. When the
// doc is missing, callers get DEFAULT_WORKFLOW_REGISTRY (basic-only).

interface CachedRegistryEntry {
  registry: WorkflowRegistry
  fetchedAt: number
}

interface SerializedRegistry extends Omit<WorkflowRegistry, 'updatedAt'> {
  updatedAt: SerializedTimestamp
}

function serializeRegistry(r: WorkflowRegistry): SerializedRegistry {
  return {
    ...r,
    updatedAt: { seconds: r.updatedAt.seconds, nanoseconds: r.updatedAt.nanoseconds },
  }
}

function hydrateRegistry(s: SerializedRegistry): WorkflowRegistry {
  return {
    ...s,
    updatedAt: new Timestamp(s.updatedAt.seconds, s.updatedAt.nanoseconds),
  }
}

function readRegistryCache(): CachedRegistryEntry | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(REGISTRY_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { registry: SerializedRegistry; fetchedAt: number }
    if (!parsed?.registry || typeof parsed.fetchedAt !== 'number') return null
    return { registry: hydrateRegistry(parsed.registry), fetchedAt: parsed.fetchedAt }
  } catch {
    return null
  }
}

function writeRegistryCache(r: WorkflowRegistry) {
  if (typeof window === 'undefined') return
  try {
    const payload = { registry: serializeRegistry(r), fetchedAt: Date.now() }
    window.localStorage.setItem(REGISTRY_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // ignore quota / private-mode errors
  }
}

export function getWorkflowRegistrySnapshot(): WorkflowRegistry {
  const cached = readRegistryCache()
  return cached?.registry ?? DEFAULT_WORKFLOW_REGISTRY
}

// ─── Per-workflow cache ───────────────────────────────────────────────────
// Each workflow doc cached under its own localStorage key with the same TTL.
// Phase 2b populates the in-memory map eagerly for active workflows at boot,
// and lazily for inactive workflows referenced by historical projects.

function workflowStorageKey(id: string): string {
  return `workflow:${id}:v1`
}

interface SerializedWorkflow extends Omit<Workflow, 'updatedAt' | 'lastEditedAt'> {
  updatedAt: SerializedTimestamp
  // Phase 2c added lastEditedAt as an optional Timestamp on Workflow. It needs
  // the same serialize/hydrate dance as updatedAt, or readers get a plain
  // {seconds, nanoseconds} object with no `.toDate()` method.
  lastEditedAt?: SerializedTimestamp
}

function serializeWorkflow(w: Workflow): SerializedWorkflow {
  return {
    ...w,
    updatedAt: { seconds: w.updatedAt.seconds, nanoseconds: w.updatedAt.nanoseconds },
    ...(w.lastEditedAt
      ? {
          lastEditedAt: {
            seconds: w.lastEditedAt.seconds,
            nanoseconds: w.lastEditedAt.nanoseconds,
          },
        }
      : {}),
  }
}

function hydrateWorkflow(s: SerializedWorkflow): Workflow {
  // Pull the serialized timestamps off explicitly so the spread doesn't carry
  // their incompatible types into the Workflow shape.
  const { updatedAt: rawUpdatedAt, lastEditedAt: rawLastEditedAt, ...rest } = s
  return {
    ...rest,
    updatedAt: new Timestamp(rawUpdatedAt.seconds, rawUpdatedAt.nanoseconds),
    ...(rawLastEditedAt
      ? {
          lastEditedAt: new Timestamp(
            rawLastEditedAt.seconds,
            rawLastEditedAt.nanoseconds,
          ),
        }
      : {}),
  }
}

interface CachedWorkflowEntry {
  workflow: Workflow
  fetchedAt: number
}

function readWorkflowCache(id: string): CachedWorkflowEntry | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(workflowStorageKey(id))
    if (!raw) return null
    const parsed = JSON.parse(raw) as { workflow: SerializedWorkflow; fetchedAt: number }
    if (!parsed?.workflow || typeof parsed.fetchedAt !== 'number') return null
    return { workflow: hydrateWorkflow(parsed.workflow), fetchedAt: parsed.fetchedAt }
  } catch {
    return null
  }
}

function writeWorkflowCache(w: Workflow) {
  if (typeof window === 'undefined') return
  try {
    const payload = { workflow: serializeWorkflow(w), fetchedAt: Date.now() }
    window.localStorage.setItem(workflowStorageKey(w.id), JSON.stringify(payload))
  } catch {
    // ignore quota / private-mode errors
  }
}

// Non-React snapshot for lib/ code (firestore.ts addProject, workflowEvaluator
// runs outside React). Returns null when the doc isn't cached yet.
export function getWorkflowSnapshot(workflowId: string): Workflow | null {
  return readWorkflowCache(workflowId)?.workflow ?? null
}

// ─── Context ──────────────────────────────────────────────────────────────

interface AppConfigContextValue {
  backendMode: boolean
  backendWorkflowCatalog: BackendProjectWorkflow[]
  backendWorkflowRegistry: WorkflowRegistry
  backendWorkflowsById: Record<string, Workflow>
  backendWorkflowVersionsByKey: Record<string, Workflow>
  backendWorkflowLoading: boolean
  backendWorkflowError: string | null
  ensureBackendWorkflow: (id: string) => Promise<Workflow | null>
  ensureBackendWorkflowVersion: (id: string, versionNo: number) => Promise<Workflow | null>
  config: AppConfig
  orgStructure: OrgStructure
  workflowRegistry: WorkflowRegistry
  // Loaded workflows keyed by id. Populated eagerly for active workflows at
  // boot; populated lazily for inactive workflows when a caller asks via
  // useWorkflow(id). Lookups are O(1) once present.
  workflowsById: Record<string, Workflow>
  // True while the initial Firestore refresh is in flight. UI doesn't need
  // to wait — the cached / default value is rendered synchronously.
  refreshing: boolean
  // True once the first boot fetch round for orgStructure + workflowRegistry
  // has finished (either from network or because both had usable localStorage
  // caches at mount). Home and similar surfaces gate their redirect decisions
  // on this so a fresh device doesn't bounce to the wizard before the data
  // has had a chance to load from Firestore.
  bootLoaded: boolean
  refresh: () => Promise<void>
  refreshOrg: () => Promise<void>
  refreshRegistry: () => Promise<void>
  refreshWorkflow: (id: string) => Promise<Workflow | null>
  // Lazy-fetch helper. Returns the workflow from the map if present, otherwise
  // kicks off a fetch and caches both in localStorage and the in-memory map.
  ensureWorkflow: (id: string) => Promise<Workflow | null>
  // One-shot scan of /workflows/ that pulls every doc into the in-memory
  // map regardless of whether it's in the registry. Admin-only surfaces
  // (WorkflowsSection) call this on mount so seeded-but-inactive workflows
  // appear in the activation list.
  discoverWorkflows: () => Promise<void>
  setConfigOptimistic: (next: AppConfig) => void
  setOrgStructureOptimistic: (next: OrgStructure) => void
  setRegistryOptimistic: (next: WorkflowRegistry) => void
  setWorkflowOptimistic: (next: Workflow) => void
}

const AppConfigContext = createContext<AppConfigContextValue | undefined>(undefined)

export function AppConfigProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading, backendAccess } = useAuth()
  const backendMode = Boolean(localStorage.getItem('es_access_token'))
  const [backendWorkflowCatalog, setBackendWorkflowCatalog] = useState<BackendProjectWorkflow[]>([])
  const [backendWorkflowsById, setBackendWorkflowsById] = useState<Record<string, Workflow>>({})
  const [backendWorkflowRegistry, setBackendWorkflowRegistry] = useState<WorkflowRegistry>(DEFAULT_WORKFLOW_REGISTRY)
  const [backendWorkflowLoading, setBackendWorkflowLoading] = useState(backendMode)
  const [backendWorkflowError, setBackendWorkflowError] = useState<string | null>(null)
  const [backendWorkflowVersionsByKey, setBackendWorkflowVersionsByKey] = useState<Record<string, Workflow>>({})
  const backendWorkflowGeneration = useRef(0)
  const backendWorkflowInFlight = useRef(new Map<string, Promise<Workflow | null>>())
  const backendWorkflowVersionCache = useRef(new Map<string, Workflow>())
  const backendWorkflowsByIdRef = useRef<Record<string, Workflow>>({})
  const [config, setConfig] = useState<AppConfig>(() => readCache()?.config ?? DEFAULT_APP_CONFIG)
  const [orgStructure, setOrgStructure] = useState<OrgStructure>(
    () => readOrgCache()?.org ?? DEFAULT_ORG_STRUCTURE,
  )
  const [workflowRegistry, setWorkflowRegistry] = useState<WorkflowRegistry>(
    () => readRegistryCache()?.registry ?? DEFAULT_WORKFLOW_REGISTRY,
  )
  // Seed the in-memory map from localStorage so caches survive a reload.
  // Each active workflow doc lives in its own localStorage key.
  const [workflowsById, setWorkflowsById] = useState<Record<string, Workflow>>(() => {
    const seed: Record<string, Workflow> = {}
    const registry = readRegistryCache()?.registry ?? DEFAULT_WORKFLOW_REGISTRY
    for (const id of registry.activeWorkflowIds) {
      const cached = readWorkflowCache(id)
      if (cached) seed[id] = cached.workflow
    }
    return seed
  })
  const [refreshing, setRefreshing] = useState<boolean>(false)
  // `bootLoaded` flips true after the first boot fetch round completes. The
  // initial value is true ONLY when both orgStructure and workflowRegistry
  // have non-stale localStorage caches at mount — otherwise we have to wait
  // on the network. Without this gate, Home renders the redirect decision
  // against DEFAULT state (setupCompleted=false, no workflows) and bounces
  // the user to the wizard on a fresh device even when Firestore has the
  // real state.
  const [bootLoaded, setBootLoaded] = useState<boolean>(() => {
    const cachedOrg = readOrgCache()
    const cachedRegistry = readRegistryCache()
    if (!cachedOrg || !cachedRegistry) return false
    if (Date.now() - cachedOrg.fetchedAt > TTL_MS) return false
    if (Date.now() - cachedRegistry.fetchedAt > TTL_MS) return false
    return true
  })

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      const snap = await getDoc(tenantDoc('config', 'appConfig'))
      if (snap.exists()) {
        const next = snap.data() as AppConfig
        setConfig(next)
        writeCache(next)
      } else {
        // No appConfig doc (sandbox / fresh tenant): apply the in-code defaults
        // to LIVE state too, not just the cache — otherwise a flipped default
        // (e.g. features.chat) never reaches the running app on this boot.
        setConfig(DEFAULT_APP_CONFIG)
        writeCache(DEFAULT_APP_CONFIG)
      }
    } finally {
      setRefreshing(false)
    }
  }, [])

  const refreshOrg = useCallback(async () => {
    const snap = await getDoc(tenantDoc('config', 'orgStructure'))
    if (snap.exists()) {
      const next = snap.data() as OrgStructure
      setOrgStructure(next)
      writeOrgCache(next)
    } else {
      writeOrgCache(DEFAULT_ORG_STRUCTURE)
    }
  }, [])

  const refreshBackendWorkflows = useCallback(async () => {
    const generation = ++backendWorkflowGeneration.current
    const token = localStorage.getItem('es_access_token')
    setBackendWorkflowLoading(true)
    setBackendWorkflowError(null)
    setBackendWorkflowCatalog([])
    setBackendWorkflowRegistry(DEFAULT_WORKFLOW_REGISTRY)
    backendWorkflowsByIdRef.current = {}
    setBackendWorkflowsById({})
    setBackendWorkflowVersionsByKey({})
    backendWorkflowVersionCache.current.clear()
    try {
      if (!backendMode || !token) throw new Error('WMS session is unavailable.')
      if (!hasBackendCapability(backendAccess, 'space_view')) throw new Error('WMS space_view permission is required to read project workflows.')
      const catalog = await listBackendProjectWorkflows(token)
      const active = catalog.filter((workflow) => workflow.active)
      const loaded = await Promise.all(active.map(async (workflow) => {
        const document = await getBackendProjectWorkflow(token, workflow.id)
        return mapBackendProjectWorkflowDocument(document)
      }))
      if (generation !== backendWorkflowGeneration.current || token !== localStorage.getItem('es_access_token')) return
      setBackendWorkflowCatalog(catalog)
      setBackendWorkflowRegistry(mapBackendProjectWorkflowRegistry(catalog))
      const loadedById = Object.fromEntries(loaded.map((workflow) => [workflow.id, workflow]))
      backendWorkflowsByIdRef.current = loadedById
      setBackendWorkflowsById(loadedById)
    } catch (error) {
      if (generation !== backendWorkflowGeneration.current) return
      setBackendWorkflowCatalog([])
      setBackendWorkflowRegistry(DEFAULT_WORKFLOW_REGISTRY)
      backendWorkflowsByIdRef.current = {}
      setBackendWorkflowsById({})
      setBackendWorkflowError(error instanceof Error ? error.message : 'Could not load WMS project workflows.')
    } finally {
      if (generation === backendWorkflowGeneration.current) setBackendWorkflowLoading(false)
    }
  }, [backendMode, backendAccess])

  const ensureBackendWorkflow = useCallback(async (id: string): Promise<Workflow | null> => {
    const cached = backendWorkflowsByIdRef.current[id]
    if (cached) return cached
    const token = localStorage.getItem('es_access_token')
    if (!backendMode || !token || !hasBackendCapability(backendAccess, 'space_view')) return null
    const key = `${token}:${id}`
    const pending = backendWorkflowInFlight.current.get(key)
    if (pending) return pending
    const request = getBackendProjectWorkflow(token, id).then((response) => {
      const workflow = mapBackendProjectWorkflowDocument(response)
      if (token !== localStorage.getItem('es_access_token')) return null
      backendWorkflowsByIdRef.current[id] = workflow
      setBackendWorkflowsById((previous) => ({ ...previous, [id]: workflow }))
      return workflow
    }).catch((error: unknown) => {
      if (token === localStorage.getItem('es_access_token')) setBackendWorkflowError(error instanceof Error ? error.message : 'Could not load WMS project workflow.')
      return null
    }).finally(() => {
      if (backendWorkflowInFlight.current.get(key) === request) backendWorkflowInFlight.current.delete(key)
    })
    backendWorkflowInFlight.current.set(key, request)
    return request
  }, [backendMode, backendAccess])

  const ensureBackendWorkflowVersion = useCallback(async (id: string, versionNo: number): Promise<Workflow | null> => {
    const cacheKey = `${id}:${versionNo}`
    const cached = backendWorkflowVersionsByKey[cacheKey]
    if (cached) return cached
    const token = localStorage.getItem('es_access_token')
    if (!backendMode || !token || !hasBackendCapability(backendAccess, 'space_view')) return null
    const cachedVersion = backendWorkflowVersionCache.current.get(cacheKey)
    if (cachedVersion) return cachedVersion
    const requestKey = `${token}:${cacheKey}`
    const pending = backendWorkflowInFlight.current.get(requestKey)
    if (pending) return pending
    const request = getBackendProjectWorkflowVersion(token, id, versionNo).then((response) => {
      const workflow = mapBackendProjectWorkflowDocument(response)
      if (token !== localStorage.getItem('es_access_token')) return null
      backendWorkflowVersionCache.current.set(cacheKey, workflow)
      setBackendWorkflowVersionsByKey((previous) => ({ ...previous, [cacheKey]: workflow }))
      return workflow
    }).catch((error: unknown) => {
      if (token === localStorage.getItem('es_access_token')) setBackendWorkflowError(error instanceof Error ? error.message : 'Could not load the pinned WMS workflow version.')
      return null
    }).finally(() => {
      if (backendWorkflowInFlight.current.get(requestKey) === request) backendWorkflowInFlight.current.delete(requestKey)
    })
    backendWorkflowInFlight.current.set(requestKey, request)
    return request
  }, [backendMode, backendAccess, backendWorkflowVersionsByKey])

  // Ids that resolved to no doc, with the time we last probed. Without this
  // negative cache, ensureWorkflow re-issued a getDoc for a dangling
  // workflowId on EVERY caller recompute (useProjectsAwaitingMyAction re-runs
  // per profile change, so one bad reference = a steady read drip from every
  // /me tab).
  //
  // TTL rather than a permanent mark: a workflow seeded by ANOTHER client
  // mid-session would otherwise stay invisible here until reload, since no
  // non-admin path calls refreshWorkflow for an id outside the registry. One
  // getDoc per id per TTL window keeps the drip fixed while letting new docs
  // surface within minutes. An explicit refreshWorkflow always re-checks now.
  const missingWorkflowIdsRef = useRef<Map<string, number>>(new Map())

  // Fetch a single workflow doc, normalise id from doc path so the in-memory
  // shape always matches the storage key, and write through both caches.
  const refreshWorkflow = useCallback(async (id: string): Promise<Workflow | null> => {
    if (backendMode) return ensureBackendWorkflow(id)
    const snap = await getDoc(tenantDoc('workflows', id))
    if (!snap.exists()) {
      missingWorkflowIdsRef.current.set(id, Date.now())
      return null
    }
    missingWorkflowIdsRef.current.delete(id)
    const data = snap.data() as Workflow
    const normalised: Workflow = { ...data, id }
    writeWorkflowCache(normalised)
    setWorkflowsById((prev) => ({ ...prev, [id]: normalised }))
    return normalised
  }, [backendMode, ensureBackendWorkflow])

  // Fetch the registry doc + every active workflow in parallel. Default to the
  // basic-only registry when no doc exists so a fresh tenant still gets a
  // usable system.
  const refreshRegistry = useCallback(async () => {
    if (backendMode) return refreshBackendWorkflows()
    const snap = await getDoc(tenantDoc('workflows', WORKFLOW_REGISTRY_ID))
    let next: WorkflowRegistry
    if (snap.exists()) {
      next = snap.data() as WorkflowRegistry
    } else {
      next = DEFAULT_WORKFLOW_REGISTRY
    }
    setWorkflowRegistry(next)
    writeRegistryCache(next)
    // Eager-load every active workflow.
    await Promise.all(next.activeWorkflowIds.map((id) => refreshWorkflow(id).catch(() => null)))
  }, [backendMode, refreshBackendWorkflows, refreshWorkflow])

  const ensureWorkflow = useCallback(
    async (id: string): Promise<Workflow | null> => {
      if (backendMode) return ensureBackendWorkflow(id)
      if (workflowsById[id]) return workflowsById[id]
      // Probed and absent within the TTL — don't re-issue the getDoc on every
      // caller recompute. Direct refreshWorkflow calls still re-check now.
      const probedAt = missingWorkflowIdsRef.current.get(id)
      if (probedAt !== undefined && Date.now() - probedAt < MISSING_WORKFLOW_TTL_MS) return null
      const cached = readWorkflowCache(id)?.workflow
      if (cached) {
        setWorkflowsById((prev) => (prev[id] ? prev : { ...prev, [id]: cached }))
        return cached
      }
      return refreshWorkflow(id)
    },
    [backendMode, ensureBackendWorkflow, workflowsById, refreshWorkflow],
  )

  // One-shot scan of /workflows/. Pulls every doc (other than the registry
  // sentinel) into the in-memory map so admin surfaces can see seeded-but-
  // inactive workflows without waiting for a registry toggle.
  const discoverWorkflows = useCallback(async () => {
    if (backendMode) return refreshBackendWorkflows()
    const snap = await getDocs(tenantCol('workflows'))
    await Promise.all(
      snap.docs
        .filter((d) => d.id !== WORKFLOW_REGISTRY_ID)
        .map((d) => refreshWorkflow(d.id).catch(() => null)),
    )
  }, [backendMode, refreshBackendWorkflows, refreshWorkflow])

  // Boot: refresh every doc whose cache is missing or stale. Run in parallel
  // so the UI's first render isn't blocked by a single slow doc. Once the
  // critical pair (orgStructure + registry) settles, flip `bootLoaded` so
  // gated UI (Home redirect) can make its decision.
  //
  // Gating on auth: Firestore rules require isSignedIn() for /config and
  // /workflows reads. If we fire before auth settles (which is the common case
  // on a fresh device — onAuthStateChanged hasn't yet had a chance to run when
  // this provider mounts), reads fail and bootLoaded flips against empty
  // DEFAULT state. Wait for auth to settle and only flip bootLoaded after the
  // critical fetches complete under an authenticated user — otherwise Home's
  // <Navigate> fires against DEFAULT state in the window between sign-in and
  // first fetch.
  useEffect(() => {
    if (authLoading) return
    if (!user) {
      // No authenticated user — login screen renders unconditionally (it
      // doesn't gate on bootLoaded), but reset the flag in case a previous
      // authenticated session flipped it: a future sign-in must wait for its
      // own fetch round before Home is allowed to make a redirect decision.
      setBootLoaded(false)
      return
    }

    let cancelled = false
    // Force-reset before the fetch so any prior `bootLoaded=true` from a
    // different session can't leak through.
    setBootLoaded(false)

    async function boot() {
      // appConfig refresh — non-critical for redirect decisions.
      const cached = readCache()
      if (!cached || Date.now() - cached.fetchedAt > TTL_MS) {
        void refresh()
      }

      // Critical pair: orgStructure + registry. Home gates on these.
      const orgPromise = (() => {
        const cachedOrg = readOrgCache()
        if (!cachedOrg || Date.now() - cachedOrg.fetchedAt > TTL_MS) {
          return refreshOrg()
        }
        return Promise.resolve()
      })()

      const registryPromise = backendMode ? refreshRegistry() : (() => {
        const cachedRegistry = readRegistryCache()
        if (!cachedRegistry || Date.now() - cachedRegistry.fetchedAt > TTL_MS) {
          return refreshRegistry()
        }
        // Even when the registry cache is fresh, individual workflow caches
        // may be stale or missing — fire-and-forget those in the background.
        for (const id of cachedRegistry.registry.activeWorkflowIds) {
          const wfCache = readWorkflowCache(id)
          if (!wfCache || Date.now() - wfCache.fetchedAt > TTL_MS) {
            void refreshWorkflow(id)
          }
        }
        return Promise.resolve()
      })()

      try {
        await Promise.allSettled([orgPromise, registryPromise])
      } finally {
        if (!cancelled) setBootLoaded(true)
      }
    }

    void boot()

    return () => {
      cancelled = true
    }
  }, [authLoading, user, backendMode, refresh, refreshOrg, refreshRegistry, refreshWorkflow])

  // Cross-tab sync. One listener handles every cache: storage events fire on
  // peer tabs when this tab writes through its optimistic setter.
  useEffect(() => {
    if (typeof window === 'undefined') return
    function handler(e: StorageEvent) {
      if (!e.newValue) return
      if (e.key === STORAGE_KEY) {
        const cached = readCache()
        if (cached) setConfig(cached.config)
      } else if (e.key === ORG_STORAGE_KEY) {
        const cachedOrg = readOrgCache()
        if (cachedOrg) setOrgStructure(cachedOrg.org)
      } else if (e.key === REGISTRY_STORAGE_KEY) {
        const cachedRegistry = readRegistryCache()
        if (cachedRegistry) setWorkflowRegistry(cachedRegistry.registry)
      } else if (e.key && e.key.startsWith('workflow:') && e.key.endsWith(':v1')) {
        const id = e.key.slice('workflow:'.length, -':v1'.length)
        if (id && id !== WORKFLOW_REGISTRY_ID) {
          const cached = readWorkflowCache(id)
          if (cached) setWorkflowsById((prev) => ({ ...prev, [id]: cached.workflow }))
        }
      }
    }
    window.addEventListener('storage', handler)
    return () => window.removeEventListener('storage', handler)
  }, [])

  const setConfigOptimistic = useCallback((next: AppConfig) => {
    setConfig(next)
    writeCache(next)
  }, [])

  const setOrgStructureOptimistic = useCallback((next: OrgStructure) => {
    setOrgStructure(next)
    writeOrgCache(next)
  }, [])

  const setRegistryOptimistic = useCallback((next: WorkflowRegistry) => {
    setWorkflowRegistry(next)
    writeRegistryCache(next)
  }, [])

  const setWorkflowOptimistic = useCallback((next: Workflow) => {
    writeWorkflowCache(next)
    setWorkflowsById((prev) => ({ ...prev, [next.id]: next }))
  }, [])

  const value = useMemo<AppConfigContextValue>(
    () => ({
      backendMode,
      backendWorkflowCatalog,
      backendWorkflowRegistry,
      backendWorkflowsById,
      backendWorkflowVersionsByKey,
      backendWorkflowLoading,
      backendWorkflowError,
      ensureBackendWorkflow,
      ensureBackendWorkflowVersion,
      config,
      orgStructure,
      workflowRegistry,
      workflowsById,
      refreshing,
      bootLoaded,
      refresh,
      refreshOrg,
      refreshRegistry,
      refreshWorkflow,
      ensureWorkflow,
      discoverWorkflows,
      setConfigOptimistic,
      setOrgStructureOptimistic,
      setRegistryOptimistic,
      setWorkflowOptimistic,
    }),
    [
      backendMode,
      backendWorkflowCatalog,
      backendWorkflowRegistry,
      backendWorkflowsById,
      backendWorkflowVersionsByKey,
      backendWorkflowLoading,
      backendWorkflowError,
      ensureBackendWorkflow,
      ensureBackendWorkflowVersion,
      config,
      orgStructure,
      workflowRegistry,
      workflowsById,
      refreshing,
      bootLoaded,
      refresh,
      refreshOrg,
      refreshRegistry,
      refreshWorkflow,
      ensureWorkflow,
      discoverWorkflows,
      setConfigOptimistic,
      setOrgStructureOptimistic,
      setRegistryOptimistic,
      setWorkflowOptimistic,
    ],
  )

  return <AppConfigContext.Provider value={value}>{children}</AppConfigContext.Provider>
}

export function useAppConfigContext(): AppConfigContextValue {
  const ctx = useContext(AppConfigContext)
  if (!ctx) throw new Error('useAppConfig must be used inside <AppConfigProvider>')
  return ctx
}

// True once orgStructure + workflowRegistry have completed their first boot
// fetch (or were already in cache at mount). Surfaces like Home use this to
// avoid redirecting against DEFAULT state on a fresh device.
export function useBootLoaded(): boolean {
  return useAppConfigContext().bootLoaded
}

export function useAppConfig(): AppConfig {
  return useAppConfigContext().config
}

export function useChatEnabled(): boolean {
  // Chat is always on — the features.chat flag is retired (no UI toggle, no
  // Firestore gate). Per-project visibility is still enforced via
  // canViewProjectChat; this just stops gating the whole feature on a flag.
  return true
}

// Org-wide feature toggle, flipped by super_admins on /admin/config.
// Missing key → FEATURE_DEFAULTS fallback (docs predating the key need no
// migration). Gates creation affordances only — never hide existing data.
export function useFeature(key: FeatureKey): boolean {
  const { config } = useAppConfigContext()
  const { backendFeatures } = useAuth()
  const remoteCandidate = backendFeatures?.features ?? backendFeatures?.featureToggles ?? backendFeatures
  const remote = isRecord(remoteCandidate) ? remoteCandidate : null
  if (typeof remote?.[key] === 'boolean') return remote[key]
  return config.features?.[key] ?? FEATURE_DEFAULTS[key]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Non-React variant for lib code (e.g. queueNotification in lib/firestore.ts).
// Reads the cached snapshot, so a flag flipped elsewhere can lag up to the
// cache TTL — callers must treat this as best-effort and gate display too.
export function isFeatureEnabled(key: FeatureKey): boolean {
  return getAppConfigSnapshot().features?.[key] ?? FEATURE_DEFAULTS[key]
}

// Live-onSnapshot variant for the admin screen ONLY. Mounts a listener while
// the screen is open so multi-editor edits show up in realtime.
export function useAppConfigLive(): { config: AppConfig | null; loading: boolean } {
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [loading, setLoading] = useState<boolean>(true)

  useEffect(() => {
    return onSnapshot(tenantDoc('config', 'appConfig'), (snap) => {
      if (snap.exists()) {
        setConfig(snap.data() as AppConfig)
      } else {
        setConfig(null)
      }
      setLoading(false)
    })
  }, [])

  return { config, loading }
}

// ─── Org structure hooks ──────────────────────────────────────────────────

export function useOrgStructure(): OrgStructure {
  return useAppConfigContext().orgStructure
}

export function useLeadRoleName(): string {
  return useAppConfigContext().orgStructure.leadRoleName
}

// Admin-configured display name for the corrigendumSection feature (absent → "Corrigendum").
export function useCorrigendumSectionName(): string {
  return useAppConfigContext().config.corrigendumSectionName?.trim() || 'Corrigendum'
}

export function useHasCoordinator(): boolean {
  return useAppConfigContext().orgStructure.teamRoles.hasCoordinator
}

export function useHasValidator(): boolean {
  return useAppConfigContext().orgStructure.teamRoles.hasValidator
}

export function useHasSpecialist(): boolean {
  return useAppConfigContext().orgStructure.teamRoles.hasSpecialist
}

export function useWorkTypes(): string[] {
  return useAppConfigContext().orgStructure.workTypes
}

export function useSetupCompleted(): boolean {
  return useAppConfigContext().orgStructure.setupCompleted
}

export function useOrgStructureLive(): { org: OrgStructure | null; loading: boolean } {
  const [org, setOrg] = useState<OrgStructure | null>(null)
  const [loading, setLoading] = useState<boolean>(true)

  useEffect(() => {
    return onSnapshot(tenantDoc('config', 'orgStructure'), (snap) => {
      if (snap.exists()) {
        setOrg(snap.data() as OrgStructure)
      } else {
        setOrg(null)
      }
      setLoading(false)
    })
  }, [])

  return { org, loading }
}

// ─── Workflow registry + workflow hooks (Phase 2b) ────────────────────────

export function useWorkflowRegistry(): WorkflowRegistry {
  const context = useAppConfigContext()
  return selectWorkflowSource(context.backendMode, context.backendWorkflowRegistry, context.workflowRegistry)
}

// The workflow set as `defaultWorkflowId`, falling back to the first active
// workflow when default is null. Returns null when no workflow is loaded yet.
export function useDefaultWorkflow(): Workflow | null {
  const context = useAppConfigContext()
  const workflowRegistry = selectWorkflowSource(context.backendMode, context.backendWorkflowRegistry, context.workflowRegistry)
  const workflowsById = selectWorkflowSource(context.backendMode, context.backendWorkflowsById, context.workflowsById)
  const id = defaultWorkflowId(context.backendMode, workflowRegistry.defaultWorkflowId, workflowRegistry.activeWorkflowIds)
  return id ? (workflowsById[id] ?? null) : null
}

// Resolve a workflow by id. Returns the loaded doc when present, otherwise
// kicks off a lazy fetch and returns null until it resolves. Use for projects
// pinned to inactive (but seeded) workflows — the active set is preloaded at
// boot so callers on active projects get a non-null return immediately.
export function useWorkflow(workflowId: string | null | undefined): Workflow | null {
  const context = useAppConfigContext()
  const workflowsById = selectWorkflowSource(context.backendMode, context.backendWorkflowsById, context.workflowsById)
  const ensureWorkflow = context.backendMode ? context.ensureBackendWorkflow : context.ensureWorkflow
  const cached = workflowId ? workflowsById[workflowId] : null

  useEffect(() => {
    if (!workflowId) return
    if (workflowsById[workflowId]) return
    void ensureWorkflow(workflowId)
  }, [workflowId, workflowsById, ensureWorkflow])

  return cached ?? null
}

// Phase 2c: resolve the workflow a project should render against. Prefers the
// snapshot pinned at creation (workflow edits never affect in-flight projects)
// and falls back to a live lookup for legacy projects that pre-date the
// snapshot-pin migration. Once the dev backfill (lib/migratePinnedWorkflow.ts)
// has been run across all tenants, the fallback path is dead code — keep it
// during the rollout window so unbackfilled projects still render.
export function useProjectWorkflow(
  project: { workflowId?: string; workflowVersionNo?: number; pinnedWorkflow?: Workflow } | null | undefined,
): Workflow | null {
  const context = useAppConfigContext()
  const backendMode = context.backendMode
  const ensureBackendWorkflowVersion = context.ensureBackendWorkflowVersion
  const liveWorkflow = useWorkflow(backendMode ? project?.workflowId : project?.pinnedWorkflow ? null : project?.workflowId)
  const versionNo = project?.workflowVersionNo
  const workflowId = project?.workflowId
  const key = workflowId && versionNo !== undefined ? `${workflowId}:${versionNo}` : ''
  const pinnedBackendWorkflow = key ? context.backendWorkflowVersionsByKey[key] ?? null : null
  useEffect(() => {
    if (!backendMode || !workflowId || versionNo === undefined || pinnedBackendWorkflow) return
    void ensureBackendWorkflowVersion(workflowId, versionNo).catch(() => null)
  }, [backendMode, ensureBackendWorkflowVersion, workflowId, versionNo, pinnedBackendWorkflow])
  if (backendMode) return project?.workflowVersionNo !== undefined ? pinnedBackendWorkflow : liveWorkflow
  if (project?.pinnedWorkflow) return project.pinnedWorkflow
  return liveWorkflow
}

// Derived label for project-creation CTAs. Reads the default workflow's
// displayName so a Sales tenant sees "New Sales Project" and a Tender tenant
// sees "New Tender". When no default is set yet, falls back to "New Project".
export function useCreateProjectLabel(): string {
  const defaultWorkflow = useDefaultWorkflow()
  if (!defaultWorkflow) return 'New Project'
  return `New ${defaultWorkflow.displayName}`
}
