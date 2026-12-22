import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import {
  and,
  limit,
  or,
  orderBy,
  query,
  startAfter,
  where,
  type QueryDocumentSnapshot,
  type DocumentData,
  type QueryFieldFilterConstraint,
  type QueryNonFilterConstraint,
} from 'firebase/firestore'
import { IS_SANDBOX, tenantCol } from '../lib/firestore'
import { useAllUsers } from '../hooks/useAllUsers'
import { useAuth } from '../contexts/AuthContext'
import { usePermissions } from '../hooks/usePermissions'
import {
  useCreateProjectLabel,
  useProjectWorkflow,
  useWorkflow,
  useFeature,
  useCorrigendumSectionName,
} from '../contexts/AppConfigContext'
import { useActiveWorkflows } from '../hooks/useActiveWorkflows'
import { usePaginatedQuery } from '../hooks/usePaginatedQuery'
import AdminActionBar from '../components/admin/AdminActionBar'
import SearchInput from '../components/ui/SearchInput'
import Dropdown, { type DropdownOption } from '../components/ui/Dropdown'
import ProjectStatusPill from '../components/workflow/ProjectStatusPill'
import UnreadChatBadge from '../components/projects/UnreadChatBadge'
import CorrigendumBadge from '../components/projects/CorrigendumBadge'
import ProjectsTable, { type ProjectSortField } from '../components/projects/ProjectsTable'
import ProjectHeadsCell from '../components/projects/ProjectHeadsCell'
import ProjectFilterBar from '../components/projects/ProjectFilterBar'
import {
  hasActiveFilters,
  matchesCustomFilters,
  type FieldFilters,
} from '../components/projects/projectFilterUtils'
import StagePill from '../components/projects/StagePill'
import WorkflowBadge from '../components/projects/WorkflowBadge'
import {
  formatDeadline,
  deadlineHasTime,
  isOverdue,
  submissionDeadline,
} from '../components/projects/projectListUtils'
import { useChatEnabled } from '../contexts/AppConfigContext'
import { STATUS_DISPLAY, STATUS_OPTIONS } from '../lib/projectStatus'
import type { Project, ProjectStatus, User } from '../types/models'
import type { CustomFieldDef } from '../types/workflow'
import { projectSourceLabel } from '../lib/projectSource'
import { normalizeProjectSearchTerm } from '../lib/normalizeProjectSearch'
import { listBackendProjects, mapBackendProject } from '../lib/backendApi'

const PAGE_SIZE = 24

function initialsFor(u: User): string {
  const src = u.displayName || u.email || '?'
  const parts = src.split(/[\s@._-]+/).filter(Boolean)
  return parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?'
}

function Avatar({ user, size = 22 }: { user: User; size?: number }) {
  return (
    <div
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-brand-gradient-br font-semibold text-white"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}
      aria-hidden
    >
      {initialsFor(user)}
    </div>
  )
}

type ViewMode = 'grid' | 'table'
const VIEW_MODE_KEY = 'projects:viewMode'
const FILTERS_STORAGE_PREFIX = 'projects:filters:'
// Filters kept in the URL (?workflows=, ?stage=, ?head=) so shared links and the
// Back button carry them. They are saved with the rest too, because the navbar
// and the "All projects" link open a bare /projects.
const URL_FILTER_KEYS = ['workflows', 'stage', 'head'] as const
type UrlFilters = Partial<Record<(typeof URL_FILTER_KEYS)[number], string>>

interface StoredProjectFilters {
  search: string
  statusFilter: ProjectStatus | 'all'
  sortField: ProjectSortField
  sortDir: 'asc' | 'desc'
  deadlineSort: 'asc' | 'desc' | null
  fieldFilters: FieldFilters
  urlFilters: UrlFilters
}

function readStoredFilters(uid: string | undefined): StoredProjectFilters {
  const defaults: StoredProjectFilters = {
    search: '',
    statusFilter: 'all',
    sortField: 'createdAt',
    sortDir: 'desc',
    deadlineSort: null,
    fieldFilters: {},
    urlFilters: {},
  }
  if (!uid || typeof window === 'undefined') return defaults
  try {
    const raw = window.localStorage.getItem(`${FILTERS_STORAGE_PREFIX}${uid}`)
    if (!raw) return defaults
    const stored = JSON.parse(raw) as Partial<StoredProjectFilters>
    const urlFilters: UrlFilters = {}
    for (const key of URL_FILTER_KEYS) {
      const value = stored.urlFilters?.[key]
      if (typeof value === 'string' && value) urlFilters[key] = value
    }
    return {
      search: typeof stored.search === 'string' ? stored.search : defaults.search,
      statusFilter: stored.statusFilter ?? defaults.statusFilter,
      sortField: stored.sortField ?? defaults.sortField,
      sortDir: stored.sortDir ?? defaults.sortDir,
      deadlineSort: stored.deadlineSort ?? defaults.deadlineSort,
      fieldFilters: stored.fieldFilters ?? defaults.fieldFilters,
      urlFilters,
    }
  } catch {
    return defaults
  }
}

function readStoredViewMode(): ViewMode {
  if (typeof window === 'undefined') return 'table'
  const v = window.localStorage.getItem(VIEW_MODE_KEY)
  if (v === 'table' || v === 'grid') return v
  return 'table'
}

function GridIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="3" width="7" height="7" />
      <rect x="14" y="3" width="7" height="7" />
      <rect x="3" y="14" width="7" height="7" />
      <rect x="14" y="14" width="7" height="7" />
    </svg>
  )
}

function TableIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  )
}

function ViewModeToggle({ value, onChange }: { value: ViewMode; onChange: (v: ViewMode) => void }) {
  return (
    <div
      role="group"
      aria-label="View mode"
      className="inline-flex items-center rounded-lg border border-line bg-fill-2 p-0.5"
    >
      {(
        [
          { v: 'grid', label: 'Grid view', icon: <GridIcon /> },
          { v: 'table', label: 'Table view', icon: <TableIcon /> },
        ] as const
      ).map((opt) => {
        const active = value === opt.v
        return (
          <button
            key={opt.v}
            type="button"
            aria-pressed={active}
            aria-label={opt.label}
            title={opt.label}
            onClick={() => onChange(opt.v)}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
              active
                ? 'bg-fill-4 text-fg shadow-sm'
                : 'text-fg-subtle hover:text-fg-muted'
            }`}
          >
            {opt.icon}
            <span className="hidden sm:inline">{opt.v === 'grid' ? 'Grid' : 'Table'}</span>
          </button>
        )
      })}
    </div>
  )
}

export default function Projects() {
  const { user } = useAuth()
  const uid = user?.uid
  const [searchParams] = useSearchParams()
  const hasUrlFilters = URL_FILTER_KEYS.some((key) => searchParams.has(key))
  // Saved filters seed the list once per visit (re-read only if the account changes).
  const stored = useMemo(() => readStoredFilters(uid), [uid])
  // Arriving at a bare /projects puts the saved URL filters back before the list
  // mounts, so it never runs an unfiltered query first. Decided once per visit:
  // filters the user clears afterwards stay cleared. A URL that already carries
  // filters (a shared link, the Back button) wins over the saved ones.
  const [restoring, setRestoring] = useState(
    () => !hasUrlFilters && Object.keys(stored.urlFilters).length > 0,
  )
  if (restoring && hasUrlFilters) setRestoring(false)
  if (restoring && !hasUrlFilters) {
    const params = new URLSearchParams(searchParams)
    for (const [key, value] of Object.entries(stored.urlFilters)) params.set(key, value)
    return <Navigate replace to={{ search: `?${params}` }} />
  }
  // Keyed by account so a different user never starts from someone else's filters.
  return <ProjectsList key={uid} uid={uid} initial={stored} />
}

function ProjectsList({ uid, initial }: { uid: string | undefined; initial: StoredProjectFilters }) {
  const { profile, user } = useAuth()
  const [search, setSearch] = useState(initial.search)
  // Seeded already settled so a restored search runs at once, not after the debounce.
  const [debouncedSearch, setDebouncedSearch] = useState(() => initial.search.trim().toLowerCase())
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | 'all'>(initial.statusFilter)
  const [sortField, setSortField] = useState<ProjectSortField>(initial.sortField)
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>(initial.sortDir)
  // Client-only sort for the derived Deadline column (submissionDate ?? deadline
  // has no single stored field to orderBy server-side). Sorts loaded rows only;
  // mutually exclusive with the server sorts above.
  const [deadlineSort, setDeadlineSort] = useState<'asc' | 'desc' | null>(initial.deadlineSort)
  const [viewMode, setViewMode] = useState<ViewMode>(() => readStoredViewMode())

  function setServerSort(field: ProjectSortField, dir: 'asc' | 'desc') {
    setSortField(field)
    setSortDir(dir)
    setDeadlineSort(null)
  }

  function handleHeaderSort(field: ProjectSortField | 'deadline') {
    if (field === 'deadline') {
      setDeadlineSort((d) => (d === 'asc' ? 'desc' : 'asc'))
      return
    }
    if (field === sortField && deadlineSort === null) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      // Text-ish columns activate ascending; recency activates newest-first.
      setServerSort(field, field === 'createdAt' ? 'desc' : 'asc')
    }
  }

  // URL-bound filters (Phase 2b). `?workflows=collab-default,sales-default`
  // tracks the workflow multi-select; `?stage=in_execution` tracks the
  // workflow-scoped stage filter. State survives navigation and refresh.
  const [searchParams, setSearchParams] = useSearchParams()
  const { workflows: activeWorkflows } = useActiveWorkflows()

  const selectedWorkflowIds = useMemo<string[]>(() => {
    const raw = searchParams.get('workflows')
    if (!raw) return activeWorkflows.map((w) => w.id)
    const ids = raw.split(',').map((s) => s.trim()).filter(Boolean)
    // Drop any ids that aren't in the active set so a stale URL doesn't
    // produce a query that returns zero results forever.
    return ids.filter((id) => activeWorkflows.some((w) => w.id === id))
  }, [searchParams, activeWorkflows])

  const allSelected = selectedWorkflowIds.length === activeWorkflows.length
  const singleSelectedWorkflowId =
    selectedWorkflowIds.length === 1 ? selectedWorkflowIds[0] : null
  const singleSelectedWorkflow = useWorkflow(singleSelectedWorkflowId)
  const stageFilter = searchParams.get('stage') ?? 'all'

  function setSelectedWorkflowIds(next: string[]) {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev)
        if (next.length === 0 || next.length === activeWorkflows.length) {
          params.delete('workflows')
        } else {
          params.set('workflows', next.join(','))
        }
        // Stage filter only valid when exactly one workflow selected.
        if (next.length !== 1) params.delete('stage')
        return params
      },
      { replace: true },
    )
  }

  function setStageFilter(next: string) {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev)
        if (next === 'all') params.delete('stage')
        else params.set('stage', next)
        return params
      },
      { replace: true },
    )
  }

  // Status, workflow and stage narrow the query itself (head and search have
  // their own empty states below).
  const listFiltersActive =
    statusFilter !== 'all' ||
    stageFilter !== 'all' ||
    (!allSelected && selectedWorkflowIds.length > 0)

  function clearListFilters() {
    setStatusFilter('all')
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev)
        params.delete('workflows')
        params.delete('stage')
        return params
      },
      { replace: true },
    )
  }

  // Filter by project "head" (Vertical Head OR Admin Head), a uid. Not validated
  // against `users` — that list loads async, so validating would transiently drop
  // a valid filter on refresh; a stale uid just yields the head-aware empty state.
  const headFilter = searchParams.get('head')

  function setHeadFilter(next: string) {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev)
        if (next === 'all') params.delete('head')
        else params.set('head', next)
        return params
      },
      { replace: true },
    )
  }

  useEffect(() => {
    if (typeof window === 'undefined') return
    window.localStorage.setItem(VIEW_MODE_KEY, viewMode)
  }, [viewMode])
  const { users, loading: usersLoading } = useAllUsers()
  const chatEnabled = useChatEnabled()
  const corrigendumEnabled = useFeature('corrigendumSection')
  const corrigendumSectionName = useCorrigendumSectionName()
  const createLabel = useCreateProjectLabel()
  const { isAdmin } = usePermissions()

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(normalizeProjectSearchTerm(search)), 600)
    return () => clearTimeout(t)
  }, [search])

  // Access is denormalised onto each project's `accessKeys` as a flat set of
  // user uids (creator ∪ lead ∪ role-holders ∪ attached-team leads ∪ task
  // assignees). A single-value `array-contains <uid>` resolves list visibility —
  // team membership is no longer an access vector, so no team-id expansion and
  // no 30-disjunct cap.
  const accessUid = profile?.uid ?? null
  const backendConnected = Boolean(localStorage.getItem('es_access_token'))

  const buildQuery = useCallback(
    (cursor: QueryDocumentSnapshot<DocumentData> | null) => {
      if (backendConnected || !IS_SANDBOX) return null
      if (!profile) return null
      const projectsRef = tenantCol('projects')
      // Field filters (where) and non-filter constraints (orderBy/startAfter/
      // limit) are kept apart: the composite-filter query overload requires
      // every where() inside and(), with the rest outside it.
      const filters: QueryFieldFilterConstraint[] = []
      const tail: QueryNonFilterConstraint[] = []
      if (!isAdmin) {
        if (!accessUid) return null
        filters.push(where('accessKeys', 'array-contains', accessUid))
      }
      if (statusFilter !== 'all') {
        filters.push(where('status', '==', statusFilter))
      }
      // Workflow filter — server-side when narrowed, no filter when "all".
      if (!allSelected && selectedWorkflowIds.length > 0) {
        if (selectedWorkflowIds.length === 1) {
          filters.push(where('workflowId', '==', selectedWorkflowIds[0]))
          if (stageFilter !== 'all') {
            filters.push(where('currentStageId', '==', stageFilter))
          }
        } else {
          // Firestore caps at 30 disjunctions after normalization. When the head
          // filter is active its or(2) multiplies the workflow `in` (2 × k), so
          // halve the slice to 15. Ten active workflows is the soft cap by
          // design, so neither bound bites.
          filters.push(where('workflowId', 'in', selectedWorkflowIds.slice(0, headFilter ? 15 : 30)))
        }
      }
      if (debouncedSearch) {
        // Sandbox builds retain the Firestore prefix query. Production search
        // uses the WMS `q` filter.
        filters.push(where('titleLower', '>=', debouncedSearch))
        filters.push(where('titleLower', '<=', debouncedSearch + '\uf8ff'))
        tail.push(orderBy('titleLower'))
      } else {
        // Firestore forbids orderBy on an equality-filtered field, so sorting
        // by status falls back to createdAt while a status filter is active
        // (the Status header is disabled in that state too).
        const effectiveSortField =
          sortField === 'status' && statusFilter !== 'all' ? 'createdAt' : sortField
        tail.push(orderBy(effectiveSortField, sortDir))
      }
      if (cursor) tail.push(startAfter(cursor))
      tail.push(limit(PAGE_SIZE))
      if (headFilter) {
        // "Head" = Vertical Head (leadUid, scalar) OR Admin Head
        // (roleAssignments.admin_head). We match admin_head by scalar equality:
        // it's single-cardinality in the seeded workflow (multiple:false), so
        // this covers all real data. If an author reconfigures admin_head to
        // multiple, array-valued holders won't match here \u2014 a documented
        // limitation, not fixable with array-contains because accessKeys already
        // uses the query's one-and-only array clause (a second would be illegal).
        // accessKeys' array-contains distributes legally into each OR branch.
        // Every where() must sit inside and(); the tail stays outside.
        return query(
          projectsRef,
          and(
            or(
              where('leadUid', '==', headFilter),
              where('roleAssignments.admin_head', '==', headFilter),
            ),
            ...filters,
          ),
          ...tail,
        )
      }
      return query(projectsRef, ...filters, ...tail)
    },
    [
      accessUid,
      allSelected,
      debouncedSearch,
      headFilter,
      isAdmin,
      backendConnected,
      profile,
      selectedWorkflowIds,
      sortDir,
      sortField,
      stageFilter,
      statusFilter,
    ],
  )

  const firestoreResults = usePaginatedQuery<Project>(
    buildQuery,
    PAGE_SIZE,
    [
      isAdmin,
      debouncedSearch,
      headFilter,
      statusFilter,
      sortDir,
      sortField,
      profile?.uid,
      (profile?.teamIds ?? []).join('|'),
      selectedWorkflowIds.join('|'),
      stageFilter,
    ],
    (snap) => ({ ...(snap.data() as Project), id: snap.id }),
  )
  const [backendItems, setBackendItems] = useState<Project[]>([])
  const [backendLoadedKey, setBackendLoadedKey] = useState<string | null>(null)
  const [backendLoadingMore, setBackendLoadingMore] = useState(false)
  const [backendPage, setBackendPage] = useState<{ key: string; cursor: string | null; hasMore: boolean }>({ key: '', cursor: null, hasMore: false })
  const [backendError, setBackendError] = useState<Error | null>(null)
  const backendQueryKey = JSON.stringify([debouncedSearch, statusFilter, stageFilter, selectedWorkflowIds, headFilter, allSelected])
  const backendLoading = backendConnected && backendLoadedKey !== backendQueryKey
  const backendCursor = backendPage.key === backendQueryKey ? backendPage.cursor : null
  const backendHasMore = backendPage.key === backendQueryKey && backendPage.hasMore
  useEffect(() => {
    const token = localStorage.getItem('es_access_token')
    if (!token || !user) return
    let cancelled = false
    listBackendProjects(token, {
      q: debouncedSearch || undefined,
      status: statusFilter === 'all' ? undefined : statusFilter,
      stage: stageFilter === 'all' || selectedWorkflowIds.length !== 1 ? undefined : stageFilter,
      leadUserId: headFilter ?? undefined,
      projectWorkflowId: selectedWorkflowIds.length === 1 && !allSelected ? selectedWorkflowIds[0] : undefined,
      limit: PAGE_SIZE,
    }).then(({ projects, nextCursor }) => {
        if (cancelled) return
        const mapped = projects.map((p) => mapBackendProject(p))
        setBackendItems(mapped)
        setBackendPage({ key: backendQueryKey, cursor: nextCursor, hasMore: Boolean(nextCursor) })
        setBackendError(null)
        setBackendLoadedKey(backendQueryKey)
      })
      .catch((e) => { if (!cancelled) { setBackendError(e instanceof Error ? e : new Error('Could not load projects')); setBackendLoadedKey(backendQueryKey) } })
    return () => { cancelled = true }
  }, [user, debouncedSearch, statusFilter, stageFilter, selectedWorkflowIds, headFilter, allSelected, backendQueryKey])
  const loadBackendMore = useCallback(async () => {
    const token = localStorage.getItem('es_access_token')
    if (!token || !backendCursor || backendLoadingMore) return
    setBackendLoadingMore(true)
    try {
      const { projects, nextCursor } = await listBackendProjects(token, {
        q: debouncedSearch || undefined,
        status: statusFilter === 'all' ? undefined : statusFilter,
        stage: stageFilter === 'all' || selectedWorkflowIds.length !== 1 ? undefined : stageFilter,
        leadUserId: headFilter ?? undefined,
        projectWorkflowId: selectedWorkflowIds.length === 1 && !allSelected ? selectedWorkflowIds[0] : undefined,
        cursor: backendCursor,
        limit: PAGE_SIZE,
      })
      const mapped = projects.map((p) => mapBackendProject(p))
      setBackendItems((prev) => [...prev, ...mapped])
      setBackendPage({ key: backendQueryKey, cursor: nextCursor, hasMore: Boolean(nextCursor) })
    } catch (e) { setBackendError(e instanceof Error ? e : new Error('Could not load more projects')) }
    finally { setBackendLoadingMore(false) }
  }, [backendCursor, backendLoadingMore, debouncedSearch, statusFilter, stageFilter, selectedWorkflowIds, headFilter, allSelected, backendQueryKey])
  const items = backendConnected ? backendItems : firestoreResults.items
  const loading = backendConnected ? backendLoading : firestoreResults.loading
  const loadingMore = backendConnected ? backendLoadingMore : firestoreResults.loadingMore
  const hasMore = backendConnected ? backendHasMore : firestoreResults.hasMore
  const loadMore = backendConnected ? loadBackendMore : firestoreResults.loadMore
  const error = backendConnected ? backendError : firestoreResults.error

  const statusOptions: DropdownOption[] = useMemo(
    () => [
      { value: 'all', label: 'All statuses' },
      ...STATUS_OPTIONS.map((s) => ({
        value: s,
        label: STATUS_DISPLAY[s].label,
        leading: (
          <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DISPLAY[s].dot}`} aria-hidden />
        ),
      })),
    ],
    [],
  )

  // Head filter: matches projects where the user is Vertical Head or Admin Head.
  // Members are already in memory (zero extra reads); "All heads" is the reset.
  const headOptions: DropdownOption[] = useMemo(
    () => [
      { value: 'all', label: 'All heads' },
      ...users.map((u) => ({
        value: u.uid,
        label: u.displayName || u.email,
        leading: <Avatar user={u} size={16} />,
      })),
    ],
    [users],
  )

  // Workflow filter dropdown options. The first option toggles between "All
  // workflows" and the narrowed set; subsequent options each toggle one
  // workflow on/off.
  const workflowFilterLabel = useMemo(() => {
    if (allSelected) return 'All workflows'
    if (selectedWorkflowIds.length === 1) {
      const wf = activeWorkflows.find((w) => w.id === selectedWorkflowIds[0])
      return wf?.displayName ?? 'Workflow'
    }
    return `${selectedWorkflowIds.length} workflows`
  }, [allSelected, selectedWorkflowIds, activeWorkflows])

  const workflowOptions: DropdownOption[] = useMemo(
    () => [
      { value: 'all', label: 'All workflows' },
      ...activeWorkflows.map((wf) => ({
        value: wf.id,
        label: wf.displayName,
      })),
    ],
    [activeWorkflows],
  )

  function handleWorkflowOptionPick(value: string) {
    if (value === 'all') {
      setSelectedWorkflowIds(activeWorkflows.map((w) => w.id))
      return
    }
    // Single-select dropdown: picking a workflow switches to just that one.
    // To broaden back to multiple, pick "All workflows" and start over.
    setSelectedWorkflowIds([value])
  }

  // Stage filter options derived from the single selected workflow. Disabled
  // tooltip when a different number of workflows is selected.
  const stageOptions: DropdownOption[] = useMemo(() => {
    if (!singleSelectedWorkflow) return [{ value: 'all', label: 'All stages' }]
    return [
      { value: 'all', label: 'All stages' },
      ...[...singleSelectedWorkflow.stages]
        .sort((a, b) => a.order - b.order)
        .map((s) => ({ value: s.id, label: s.displayName })),
    ]
  }, [singleSelectedWorkflow])

  const userById = useMemo(() => {
    const m = new Map<string, User>()
    for (const u of users) m.set(u.uid, u)
    return m
  }, [users])

  // Phase 2d: custom-field filters (client-side over the loaded page) + dynamic
  // list columns. filterFields come from the active workflows (stable controls);
  // listColumnFields union over the loaded projects' pinned snapshots.
  const [fieldFilters, setFieldFilters] = useState<FieldFilters>(initial.fieldFilters)

  // Save on every change so the same view is back after navigating away.
  useEffect(() => {
    if (!uid) return
    const urlFilters: UrlFilters = {}
    for (const key of URL_FILTER_KEYS) {
      const value = searchParams.get(key)
      if (value) urlFilters[key] = value
    }
    try {
      const stored: StoredProjectFilters = {
        search,
        statusFilter,
        sortField,
        sortDir,
        deadlineSort,
        fieldFilters,
        urlFilters,
      }
      window.localStorage.setItem(`${FILTERS_STORAGE_PREFIX}${uid}`, JSON.stringify(stored))
    } catch {
      // Storage can be unavailable in private browsing; filters still work in memory.
    }
  }, [uid, search, statusFilter, sortField, sortDir, deadlineSort, fieldFilters, searchParams])
  const filterFields = useMemo(() => {
    const seen = new Map<string, CustomFieldDef>()
    for (const wf of activeWorkflows) {
      for (const f of wf.projectFields?.customFields ?? []) {
        if (!f.deprecated && f.surfaces.includes('filter') && !seen.has(f.id)) seen.set(f.id, f)
      }
    }
    return [...seen.values()].sort((a, b) => a.order - b.order)
  }, [activeWorkflows])
  const listColumnFields = useMemo(() => {
    const seen = new Map<string, CustomFieldDef>()
    for (const p of items) {
      for (const f of p.pinnedWorkflow?.projectFields?.customFields ?? []) {
        if (!f.deprecated && f.surfaces.includes('listColumn') && !seen.has(f.id)) seen.set(f.id, f)
      }
    }
    return [...seen.values()].sort((a, b) => a.order - b.order)
  }, [items])
  const displayedItems = useMemo(() => {
    let filtered = items.filter((p) => matchesCustomFilters(p, filterFields, fieldFilters))
    if (backendConnected) {
      if (!allSelected && selectedWorkflowIds.length > 1) filtered = filtered.filter((p) => selectedWorkflowIds.includes(p.workflowId ?? ''))
      if (selectedWorkflowIds.length > 1 && stageFilter !== 'all') filtered = filtered.filter((p) => p.currentStageId === stageFilter)
    }
    if (!deadlineSort) {
      if (backendConnected) filtered = [...filtered].sort((a, b) => {
        const direction = sortDir === 'asc' ? 1 : -1
        if (sortField === 'titleLower') return direction * (a.title.localeCompare(b.title))
        if (sortField === 'status') return direction * (a.status.localeCompare(b.status))
        return direction * ((a.createdAt?.toMillis() ?? 0) - (b.createdAt?.toMillis() ?? 0))
      })
      return filtered
    }
    // Deadline is derived (submissionDate ?? deadline), so this sorts the
    // LOADED rows only — the header tooltip says as much. Missing deadlines
    // always sort last regardless of direction.
    return [...filtered].sort((a, b) => {
      const am = submissionDeadline(a)?.toMillis() ?? Number.POSITIVE_INFINITY
      const bm = submissionDeadline(b)?.toMillis() ?? Number.POSITIVE_INFINITY
      if (am === bm) return 0
      if (am === Number.POSITIVE_INFINITY) return 1
      if (bm === Number.POSITIVE_INFINITY) return -1
      return deadlineSort === 'asc' ? am - bm : bm - am
    })
  }, [items, filterFields, fieldFilters, deadlineSort, backendConnected, allSelected, selectedWorkflowIds, stageFilter, sortField, sortDir])
  const filtersActive = hasActiveFilters(filterFields, fieldFilters)
  useEffect(() => {
    if (filtersActive && hasMore) {
      console.warn(
        '[Projects] Custom-field filters are applied within the loaded page only; more results exist — load more to widen the filter.',
      )
    }
  }, [filtersActive, hasMore])

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-fg">Projects</h1>
          <p className="mt-1 flex items-center gap-2 text-sm text-fg-subtle">
            {loading && items.length === 0 ? (
              'Loading…'
            ) : (
              <>
                <span>
                  Showing {items.length} project{items.length === 1 ? '' : 's'}
                  {hasMore ? '+' : ''}
                </span>
                {loading && (
                  <span
                    className="inline-block h-3 w-3 animate-spin rounded-full border-[1.5px] border-line-strong border-t-fg-strong"
                    aria-label="Refreshing"
                  />
                )}
              </>
            )}
          </p>
        </div>
        <AdminActionBar />
      </div>

      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search projects"
          infoText="Searches project names for matching text, case-insensitively. With 2 or more characters, matches anywhere in the name."
          className="sm:max-w-sm sm:flex-1"
        />
        {activeWorkflows.length > 1 && (
          <Dropdown
            value={singleSelectedWorkflowId ?? 'all'}
            displayValue={workflowFilterLabel}
            onChange={handleWorkflowOptionPick}
            options={workflowOptions}
            className="sm:w-44"
          />
        )}
        <Dropdown
          value={stageFilter}
          onChange={setStageFilter}
          options={stageOptions}
          disabled={!singleSelectedWorkflow}
          disabledTooltip="Select a single workflow to filter by stage"
          className="sm:w-44"
        />
        <Dropdown
          value={statusFilter}
          onChange={(v) => setStatusFilter(v as ProjectStatus | 'all')}
          options={statusOptions}
          className="sm:w-44"
        />
        <Dropdown
          value={headFilter ?? 'all'}
          displayValue={
            // Don't flash "Unknown user" for a valid uid while the users list
            // is still loading (e.g. a shared/refreshed ?head= URL).
            headFilter && !usersLoading && !userById.has(headFilter) ? 'Unknown user' : undefined
          }
          onChange={setHeadFilter}
          options={headOptions}
          searchable
          searchPlaceholder="Search people…"
          className="sm:w-44"
        />
        <Dropdown
          value={deadlineSort ? 'deadline' : `${sortField}:${sortDir}`}
          displayValue={
            deadlineSort
              ? `Deadline ${deadlineSort === 'asc' ? '(soonest)' : '(latest)'}`
              : undefined
          }
          onChange={(v) => {
            const [field, dir] = v.split(':') as [ProjectSortField, 'asc' | 'desc']
            setServerSort(field, dir)
          }}
          options={[
            { value: 'createdAt:desc', label: 'Newest first' },
            { value: 'createdAt:asc', label: 'Oldest first' },
            { value: 'titleLower:asc', label: 'Title A–Z' },
            { value: 'titleLower:desc', label: 'Title Z–A' },
            { value: 'status:asc', label: 'Status A–Z' },
            { value: 'status:desc', label: 'Status Z–A' },
          ]}
          disabled={!!debouncedSearch}
          disabledTooltip="Alphabetical order while searching"
          className="sm:w-44"
        />
        <div className="sm:ml-auto">
          <ViewModeToggle value={viewMode} onChange={setViewMode} />
        </div>
      </div>

      <ProjectFilterBar fields={filterFields} filters={fieldFilters} onChange={setFieldFilters} />

      {loading && items.length === 0 ? (
        <div className="rounded-2xl border border-line bg-card p-12 text-center text-fg-subtle">
          Loading projects…
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-tone-danger-bd bg-tone-danger-bg p-12 text-center text-tone-danger-fg/80">
          Couldn't load projects. {error.message}
        </div>
      ) : items.length === 0 ? (
        backendConnected && hasMore ? (
          <div className="rounded-2xl border border-line bg-card p-12 text-center text-fg-subtle">
            No matching projects found yet.
            <div className="mt-4">
              <button
                type="button"
                onClick={loadMore}
                disabled={loadingMore}
                className="inline-flex items-center gap-2 rounded-lg border border-line bg-fill-2 px-4 py-2 text-sm font-medium text-fg-muted transition hover:bg-fill-4 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loadingMore ? 'Searching…' : 'Continue search'}
              </button>
            </div>
          </div>
        ) : headFilter ? (
          <div className="rounded-2xl border border-line bg-card p-12 text-center text-fg-subtle">
            {debouncedSearch
              ? // Both filters active — don't claim the person heads nothing; the
                // search may be what excluded them.
                `No projects match your search where ${
                  userById.get(headFilter)?.displayName ?? 'this person'
                } is a head.`
              : `No projects where ${
                  userById.get(headFilter)?.displayName ?? 'this person'
                } is a head.`}{' '}
            <button
              type="button"
              onClick={() => {
                // Clear both so the list can actually come back (clearing head
                // alone would leave a still-empty search result).
                setHeadFilter('all')
                setSearch('')
              }}
              className="text-brand transition hover:underline"
            >
              Clear filters
            </button>
          </div>
        ) : debouncedSearch ? (
          <div className="rounded-2xl border border-line bg-card p-12 text-center text-fg-subtle">
            No projects match your search.
          </div>
        ) : listFiltersActive ? (
          // Filters are saved between visits, so an empty result here is usually
          // a leftover filter, not an empty project list.
          <div className="rounded-2xl border border-line bg-card p-12 text-center text-fg-subtle">
            No projects match the current filters.{' '}
            <button
              type="button"
              onClick={clearListFilters}
              className="text-brand transition hover:underline"
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-line bg-card p-12 text-center">
            <h2 className="text-lg font-medium text-fg">
              {isAdmin ? 'No projects yet' : 'No projects to show'}
            </h2>
            <p className="mt-2 text-sm text-fg-subtle">
              {isAdmin ? (
                <>
                  Click <span className="font-medium text-fg-muted">+ {createLabel}</span> to start one.
                </>
              ) : (
                'Projects you own, or projects where one of your teams is assigned, will show up here.'
              )}
            </p>
          </div>
        )
      ) : displayedItems.length === 0 ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-line bg-card p-12 text-center text-fg-subtle">
            No projects match the current filters
            {hasMore ? ' on the loaded page' : ''}.
          </div>
          {hasMore && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={loadMore}
                disabled={loadingMore}
                className="inline-flex items-center gap-2 rounded-lg border border-line bg-fill-2 px-4 py-2 text-sm font-medium text-fg-muted transition hover:bg-fill-4 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loadingMore ? 'Loading…' : 'Load more to widen the filter'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {filtersActive && hasMore && (
            <div className="mb-4 rounded-lg border border-tone-warn-bd bg-tone-warn-bg px-4 py-2.5 text-xs text-tone-warn-fg">
              Filtered within the {items.length} loaded project{items.length === 1 ? '' : 's'}.
              Load more to widen the filter.
            </div>
          )}
          {viewMode === 'table' ? (
            <ProjectsTable
              projects={displayedItems}
              userById={userById}
              showWorkflowColumn={activeWorkflows.length > 1}
              chatEnabled={chatEnabled}
              chatLastReadAt={profile?.chatLastReadAt}
              corrigendumEnabled={corrigendumEnabled}
              corrigendumSectionName={corrigendumSectionName}
              corrigendumSeenAt={profile?.corrigendumSeenAt}
              listColumnFields={listColumnFields}
              sort={
                deadlineSort
                  ? { field: 'deadline', dir: deadlineSort }
                  : { field: sortField, dir: sortDir }
              }
              onSort={handleHeaderSort}
              statusSortDisabled={statusFilter !== 'all'}
              searching={!!debouncedSearch}
            />
          ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {displayedItems.map((p) => {
              const creator = userById.get(p.createdBy)
              const overdue = isOverdue(p)

              return (
                <Link
                  key={p.id}
                  to={`/projects/${p.id}`}
                  className="group flex flex-col rounded-2xl border border-line bg-card p-5 transition hover:border-line-strong hover:bg-fill-2"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="min-w-0 truncate text-lg font-semibold text-fg">{p.title}</h3>
                    <div className="flex shrink-0 items-center gap-2">
                      {chatEnabled && (
                        <UnreadChatBadge
                          chatLastMessageAt={p.chatLastMessageAt}
                          lastReadAt={profile?.chatLastReadAt?.[p.id]}
                        />
                      )}
                      {corrigendumEnabled && (
                        <CorrigendumBadge
                          corrigendumLastUploadAt={p.corrigendumLastUploadAt}
                          seenAt={profile?.corrigendumSeenAt?.[p.id]}
                          label={corrigendumSectionName}
                        />
                      )}
                      <ProjectStatusPill status={p.status} workflow={p.pinnedWorkflow} size="sm" />
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <ProjectWorkflowChip project={p} />
                    <StagePill project={p} />
                    {(p.iterationCount ?? 0) > 0 && (
                      <span className="inline-flex items-center rounded-full border border-tone-accent-bd bg-tone-accent-bg px-2 py-0.5 text-[11px] font-medium text-tone-accent-fg">
                        Iter {(p.iterationCount ?? 0) + 1}
                      </span>
                    )}
                  </div>

                  {p.description && (
                    <p className="mt-1 line-clamp-2 text-sm text-fg-subtle">{p.description}</p>
                  )}

                  <div className="mt-4 flex items-center gap-2 text-xs text-fg-muted">
                    {creator ? (
                      <>
                        <Avatar user={creator} size={22} />
                        <span className="truncate">
                          <span className="text-fg-muted">{creator.displayName}</span>
                          <span className="ml-1 text-fg-subtle">· Created by</span>
                        </span>
                      </>
                    ) : projectSourceLabel(p) ? (
                      // Came from another Eventstrat app — no avatar, because
                      // there is no person to show.
                      <span className="truncate">
                        <span className="text-fg-muted">{projectSourceLabel(p)}</span>
                        <span className="ml-1 text-fg-subtle">· Created by</span>
                      </span>
                    ) : (
                      <span className="text-fg-subtle">—</span>
                    )}
                  </div>

                  <ProjectHeadsCell project={p} userById={userById} className="mt-2" />

                  <div className="mt-5 flex items-center justify-between border-t border-line-subtle pt-4 text-xs">
                    <span className={overdue ? 'text-tone-danger-fg' : 'text-fg-subtle'}>
                      {overdue ? 'Overdue · ' : ''}
                      {formatDeadline(submissionDeadline(p), deadlineHasTime(p))}
                    </span>
                    <div className="flex items-center gap-3 text-fg-subtle">
                      {p.attachments && p.attachments.length > 0 && (
                        <span
                          className="inline-flex items-center gap-1"
                          title={`${p.attachments.length} attachment${p.attachments.length === 1 ? '' : 's'}`}
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                          </svg>
                          {p.attachments.length}
                        </span>
                      )}
                      <span>
                        {p.teamIds?.length ?? 0} team
                        {(p.teamIds?.length ?? 0) === 1 ? '' : 's'}
                      </span>
                    </div>
                  </div>
                </Link>
              )
            })}
          </div>
          )}

          {hasMore && (
            <div className="mt-8 flex justify-center">
              <button
                type="button"
                onClick={loadMore}
                disabled={loadingMore}
                className="inline-flex items-center gap-2 rounded-lg border border-line bg-fill-2 px-4 py-2 text-sm font-medium text-fg-muted transition hover:bg-fill-4 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loadingMore ? (
                  <>
                    <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-[1.5px] border-line-strong border-t-fg-strong" />
                    Loading…
                  </>
                ) : (
                  'Load more'
                )}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

// Grid-card workflow chip. Prefers the snapshot pinned on the project at
// creation so workflow edits don't affect labelling on in-flight projects.
function ProjectWorkflowChip({ project }: { project: Project }) {
  const workflow = useProjectWorkflow(project)
  if (!workflow) return null
  return <WorkflowBadge workflow={workflow} compact />
}
