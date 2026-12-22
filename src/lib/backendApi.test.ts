import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getBackendProjectWorkflow,
  getBackendProjectWorkflowVersion,
  getBackendSpace,
  getBackendTenderKpis,
  listBackendCompanyRoles,
  listBackendCompanyRoleHolderUserIdsByKey,
  listBackendTeams,
  listBackendProjectWorkflowVersions,
  listBackendProjectWorkflows,
  mapBackendProject,
  mapBackendProjectWorkflowDocument,
  mapBackendProjectWorkflowRegistry,
  mapBackendWorkItem,
  takeBackendProjectAction,
} from './backendApi'

describe('mapBackendWorkItem', () => {
  it('normalizes REST completion dates to Firebase-compatible timestamps for My Tasks charts', () => {
    const mapped = mapBackendWorkItem({
      id: 'work-item-1',
      status: 'DONE',
      completedAt: '2026-12-17T10:30:00.000Z',
    })

    expect(mapped.completedAt?.toDate().toISOString()).toBe('2026-12-17T10:30:00.000Z')
  })

  it('omits an invalid REST completion date instead of leaving an unsafe raw value', () => {
    const mapped = mapBackendWorkItem({
      id: 'work-item-2',
      completedAt: 'not-a-date',
    })

    expect(mapped.completedAt).toBeUndefined()
  })
})

describe('getBackendTenderKpis', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('unwraps the WMS data envelope and serializes only selected documented filters', async () => {
    const report = { projects: 0, tiles: { winRate: { won: 0, lost: 0, rate: null }, onTime: { month: '2026-10', submitted: 0, onTime: 0, unmeasurable: 0, rate: null }, activeUsers: null, cycleTime: { firstQuarter: null, firstMedianDays: null, latestQuarter: null, latestMedianDays: null, changePercent: null } }, cycleTime: [], onTime: [], throughput: [], rework: [], winRate: [], teamFlow: [], activeUsers: [], roster: null }
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      void input
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: report, metaData: { report: { zone: 'Asia/Kolkata' } } }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('localStorage', { getItem: () => 'token-kpi-test', removeItem: vi.fn() })

    const result = await getBackendTenderKpis('token-kpi-test', { projectWorkflowId: '00000000-0000-4000-8000-000000000001', includeEscalation: true, onTimeMonth: '2026-10', rosterMonth: '2026-12' })

    expect(result.projects).toBe(0)
    expect(result.tiles.winRate.rate).toBeNull()
    const requestedUrl = String(fetchMock.mock.calls[0]?.[0])
    expect(requestedUrl).toContain('includeEscalation=true')
    expect(requestedUrl).toContain('onTimeMonth=2026-10')
    expect(requestedUrl).toContain('rosterMonth=2026-12')
    expect(requestedUrl).toContain('projectWorkflowId=00000000-0000-4000-8000-000000000001')
  })

  it('deduplicates concurrent identical report requests', async () => {
    let resolveFetch: ((response: { ok: boolean; status: number; headers: Headers; json: () => Promise<unknown> }) => void) | undefined
    const fetchMock = vi.fn(() => new Promise((resolve) => { resolveFetch = resolve }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('localStorage', { getItem: () => 'token-kpi-dedup', removeItem: vi.fn() })
    const first = getBackendTenderKpis('token-kpi-dedup', { onTimeMonth: '2026-11' })
    const second = getBackendTenderKpis('token-kpi-dedup', { onTimeMonth: '2026-11' })
    resolveFetch?.({ ok: true, status: 200, headers: new Headers(), json: async () => ({ data: { projects: 0, tiles: {}, cycleTime: [], onTime: [], throughput: [], rework: [], winRate: [], teamFlow: [], activeUsers: [], roster: null } }) })
    await Promise.all([first, second])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('preserves WMS authorization errors for the page to render as permission denied', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 403, headers: new Headers(), json: async () => ({ code: 'FORBIDDEN', detail: 'report_view required' }) })))
    vi.stubGlobal('localStorage', { getItem: () => 'token-kpi-forbidden', removeItem: vi.fn() })
    await expect(getBackendTenderKpis('token-kpi-forbidden')).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' })
  })
})

describe('WMS project workflow reads', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('treats an empty catalogue as a successful empty list', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ st: true, msgid: 'work-ok', msg: 'OK', data: [] }) })))
    vi.stubGlobal('localStorage', { getItem: () => 'token-workflow-empty', removeItem: vi.fn() })
    await expect(listBackendProjectWorkflows('token-workflow-empty')).resolves.toEqual([])
  })

  it('preserves WMS authorization errors instead of turning them into an empty catalogue', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 403, headers: new Headers(), json: async () => ({ code: 'FORBIDDEN', detail: 'space_view required' }) })))
    vi.stubGlobal('localStorage', { getItem: () => 'token-workflow-forbidden', removeItem: vi.fn() })
    await expect(listBackendProjectWorkflows('token-workflow-forbidden')).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' })
  })

  it('maps WMS identity and version metadata while preserving compatible workflow document fields', () => {
    const id = '3e1bafc7-9476-427e-9e2d-62209e21f8f4'
    const mapped = mapBackendProjectWorkflowDocument({
      workflow: { id, key: 'tender', name: 'Tender', active: true, defaultWorkflow: true, currentVersionNo: 3 },
      version: { id: 'version-3', workflowId: id, versionNo: 3, publishedAt: '2026-12-01T00:00:00Z' },
      document: { displayName: 'Old name', flowType: 'collaborative', stages: [{ id: 'start', displayName: 'Created', order: 1, isTerminal: false }] },
    })
    expect(mapped).toMatchObject({ id, backendWorkflowKey: 'tender', displayName: 'Tender', flowType: 'collaborative', version: 3, stages: [{ id: 'start' }] })
    expect(mapped.updatedAt.toDate().toISOString()).toBe('2026-12-01T00:00:00.000Z')
  })

  it('selects only active WMS workflows and the active default', () => {
    const registry = mapBackendProjectWorkflowRegistry([
      { id: 'inactive', key: 'inactive', name: 'Inactive', active: false, defaultWorkflow: true },
      { id: 'active', key: 'active', name: 'Active', active: true, defaultWorkflow: true },
      { id: 'other', key: 'other', name: 'Other', active: true, defaultWorkflow: false },
    ])
    expect(registry.activeWorkflowIds).toEqual(['active', 'other'])
    expect(registry.defaultWorkflowId).toBe('active')
    expect(mapBackendProjectWorkflowRegistry([]).defaultWorkflowId).toBeNull()
  })

  it('maps a project pinned to the WMS workflow version number', () => {
    const id = '3e1bafc7-9476-427e-9e2d-62209e21f8f4'
    const project = mapBackendProject({ id: 'space-1', projectWorkflow: { id, key: 'tender', name: 'Tender', versionId: 'v2', versionNo: 2 } })
    expect(project.workflowId).toBe(id)
    expect(project.workflowVersionNo).toBe(2)
    expect(project.workflowVersionId).toBe('v2')
  })

  it('selects the project-workflow version number independently of the space task-workflow pin', () => {
    const project = mapBackendProject({
      id: 'tender-space',
      projectWorkflow: {
        id: 'tender-project-workflow-id',
        key: 'tender',
        name: 'Tender',
        versionId: 'tender-project-workflow-version-id',
        versionNo: 1,
      },
    }, {
      id: 'tender-space',
      name: 'Tender',
      pinnedWorkflowVersionId: 'unrelated-space-task-workflow-version-id',
    })

    expect(project.workflowId).toBe('tender-project-workflow-id')
    expect(project.workflowVersionId).toBe('tender-project-workflow-version-id')
    expect(project.workflowVersionNo).toBe(1)
    expect(project.pinnedWorkflowVersionId).toBe('unrelated-space-task-workflow-version-id')
  })

  it('maps createdByUserId independently from the project lead', () => {
    const mapped = mapBackendProject({ id: 'space-creator-test', createdByUserId: 'creator-user-id', leadUserId: 'lead-user-id' })
    expect(mapped.createdByUserId).toBe('creator-user-id')
    expect(mapped.createdBy).toBe('creator-user-id')
    expect(mapped.leadUid).toBe('lead-user-id')
  })

  it('does not substitute the lead or a legacy value when createdByUserId is explicitly null', () => {
    const mapped = mapBackendProject({ id: 'space-no-creator', createdByUserId: null, createdBy: 'legacy-user-id', leadUserId: 'lead-user-id' })
    expect(mapped.createdByUserId).toBeNull()
    expect(mapped.createdBy).toBe('')
    expect(mapped.leadUid).toBe('lead-user-id')
  })

  it('combines verified space metadata with project workflow state without inventing a creator', () => {
    const workflowId = '3e1bafc7-9476-427e-9e2d-62209e21f8f4'
    const mapped = mapBackendProject({
      spaceId: 'space-verified',
      projectWorkflow: { id: workflowId, key: 'tender', name: 'Tender', versionId: 'project-workflow-version-id', versionNo: 4 },
      stage: { id: 'in_execution', name: 'In Execution' },
      status: { id: 'submitted', name: 'Submitted' },
      leadUserId: 'ums-lead-user',
      teamIds: ['team-one'],
      roles: [{ id: 'admin_head', multiple: false, userIds: ['ums-role-holder'] }],
      fields: { lead_category: 'indian' },
      counters: { iteration: 2 },
      version: 9,
    }, {
      id: 'space-verified',
      name: 'WMS Tender Test Project',
      description: 'A live WMS project.',
      startsAt: '2026-12-01T10:00:00Z',
      endsAt: '2027-01-15T10:00:00Z',
      lifecycle: 'ACTIVE',
      version: 12,
      pinnedWorkflowVersionId: 'space-pinned-workflow-version-id',
    })

    expect(mapped.title).toBe('WMS Tender Test Project')
    expect(mapped.description).toBe('A live WMS project.')
    expect(mapped.submissionDate?.toDate().toISOString()).toBe('2026-12-01T10:00:00.000Z')
    expect(mapped.deadline?.toDate().toISOString()).toBe('2027-01-15T10:00:00.000Z')
    expect(mapped.currentStageId).toBe('in_execution')
    expect(mapped.status).toBe('submitted')
    expect(mapped.teamIds).toEqual(['team-one'])
    expect(mapped.roleAssignments).toEqual({ admin_head: 'ums-role-holder' })
    expect(mapped.fields).toEqual({ lead_category: 'indian' })
    expect(mapped.counters).toEqual({ iteration: 2 })
    expect(mapped.backendSpaceVersion).toBe(12)
    expect(mapped.backendProjectVersion).toBe(9)
    expect(mapped.workflowVersionId).toBe('project-workflow-version-id')
    expect(mapped.pinnedWorkflowVersionId).toBe('space-pinned-workflow-version-id')
    expect(mapped.createdBy).toBe('')
    expect(mapped.leadUid).toBe('ums-lead-user')
  })

  it('reads space metadata from the documented space endpoint', async () => {
    const body = { st: true, data: { id: 'space-verified', name: 'WMS Tender Test Project', version: 12 } }
    const requestedUrls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input))
      return { ok: true, status: 200, headers: new Headers(), json: async () => body }
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('localStorage', { getItem: () => 'token-space-read', removeItem: vi.fn() })
    await expect(getBackendSpace('token-space-read', 'space-verified')).resolves.toMatchObject(body.data)
    expect(requestedUrls[0]).toContain('/api/v1/spaces/space-verified')
  })

  it('reads current, version-list and exact-version contracts using the documented paths', async () => {
    const id = '3e1bafc7-9476-427e-9e2d-62209e21f8f4'
    const doc = { workflow: { id, key: 'tender', name: 'Tender', active: true, defaultWorkflow: true }, version: { id: 'v2', workflowId: id, versionNo: 2 }, document: { stages: [] } }
    const requestedUrls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      requestedUrls.push(url)
      const data = url.endsWith('/versions') ? [] : doc
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ st: true, data }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('localStorage', { getItem: () => 'token-workflow-read', removeItem: vi.fn() })
    await getBackendProjectWorkflow('token-workflow-read', id)
    await listBackendProjectWorkflowVersions('token-workflow-read', id)
    await getBackendProjectWorkflowVersion('token-workflow-read', id, 2)
    expect(requestedUrls[0]).toContain(`/api/v1/project-workflows/${id}`)
    expect(requestedUrls[1]).toContain(`/api/v1/project-workflows/${id}/versions`)
    expect(requestedUrls[2]).toContain(`/api/v1/project-workflows/${id}/versions/2`)
  })
})

describe('WMS project workflow actions', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('posts an allocation action with the project version, leadUid, bearer token and required idempotency key', async () => {
    let requestedUrl = ''
    let requestedInit: RequestInit | undefined
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestedUrl = String(input)
      requestedInit = init
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: { version: 8, leadUserId: 'ums-user-42', stage: { id: 'allocated' } } }) }
    }))
    vi.stubGlobal('localStorage', { getItem: () => 'allocation-access-token', removeItem: vi.fn() })

    await takeBackendProjectAction('allocation-access-token', 'space-42', 'allocate', 7, { leadUid: 'ums-user-42' }, 'allocation-operation-1')

    expect(requestedUrl).toContain('/api/v1/spaces/space-42/project/actions/allocate')
    const headers = new Headers(requestedInit?.headers)
    expect(headers.get('Authorization')).toBe('Bearer allocation-access-token')
    expect(headers.get('Idempotency-Key')).toBe('allocation-operation-1')
    expect(JSON.parse(String(requestedInit?.body))).toEqual({ version: 7, inputs: { leadUid: 'ums-user-42' } })
  })

  it('posts any declared workflow action inputs without Firebase date objects', async () => {
    let requestedUrl = ''
    let requestedInit: RequestInit | undefined
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestedUrl = String(input)
      requestedInit = init
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: { version: 9 } }) }
    }))
    vi.stubGlobal('localStorage', { getItem: () => 'workflow-access-token', removeItem: vi.fn() })

    const inputs = { feedback: 'Please revise', eta: '2026-12-30', priority: 'high' }
    await takeBackendProjectAction('workflow-access-token', 'space-42', 'request_rework', 8, inputs, 'workflow-action-1')

    expect(requestedUrl).toContain('/api/v1/spaces/space-42/project/actions/request_rework')
    expect(JSON.parse(String(requestedInit?.body))).toEqual({ version: 8, inputs })
  })
})

describe('WMS held company roles', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('loads the authenticated user role keys through the documented heldBy query', async () => {
    let requestedUrl = ''
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      requestedUrl = String(input)
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: [
        { id: 'role-1', key: 'super_admin', name: 'Super Admin', permissions: [], version: 1 },
      ] }) }
    }))
    vi.stubGlobal('localStorage', { getItem: () => 'role-access-token', removeItem: vi.fn() })

    const roles = await listBackendCompanyRoles('role-access-token', 'ums-user-1')

    expect(requestedUrl).toContain('/api/v1/company-roles?heldBy=ums-user-1')
    expect(roles.map((role) => role.key)).toEqual(['super_admin'])
  })

  it('resolves exact global_role holders by company-role key without treating super_admin as admin', async () => {
    const requestedUrls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      requestedUrls.push(url)
      const data = url.endsWith('/company-roles')
        ? [
            { id: 'admin-role-id', key: 'admin', name: 'Admin', permissions: [], version: 1 },
            { id: 'super-admin-role-id', key: 'super_admin', name: 'Super Admin', permissions: [], version: 1 },
          ]
        : [{ userId: 'admin-user-id' }]
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data }) }
    }))
    vi.stubGlobal('localStorage', { getItem: () => 'token-role-holder-test', removeItem: vi.fn() })

    await expect(listBackendCompanyRoleHolderUserIdsByKey('token-role-holder-test', 'admin'))
      .resolves.toEqual(['admin-user-id'])
    expect(requestedUrls).toHaveLength(2)
    expect(requestedUrls[1]).toContain('/api/v1/company-roles/admin-role-id/holders')
    expect(requestedUrls.some((url) => url.includes('super-admin-role-id'))).toBe(false)
  })
})

describe('WMS workflow team-role resolution', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('maps documented team-role ids and read-only rosters onto external team ids', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      const data = url.includes('/api/v1/team-roles')
        ? [{ id: 'validator', label: 'Validator', teamIds: ['team-external'] }]
        : url.includes('/api/v1/teams/team-external/members')
          ? [{ userId: 'team-member-1' }]
          : [{ teamId: 'team-external', name: 'Review Team', leadUserId: 'team-lead-1' }]
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data }) }
    }))
    vi.stubGlobal('localStorage', { getItem: () => 'team-view-token', removeItem: vi.fn() })

    const teams = await listBackendTeams('team-view-token')

    expect(urls.some((url) => url.includes('/api/v1/team-roles'))).toBe(true)
    expect(teams[0]).toMatchObject({
      id: 'team-external',
      teamRoleId: 'validator',
      leadId: 'team-lead-1',
      memberIds: ['team-lead-1', 'team-member-1'],
    })
  })
})
