import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createBackendCompanyRole,
  patchBackendCompanyRole,
  replaceBackendMemberRoles,
  setBackendCompanyRolePermissions,
} from './backendApi'

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => vi.unstubAllGlobals())

describe('WMS company role integration', () => {
  it('assigns new roles before removing old explicit roles and ignores everyone', async () => {
    const calls: Array<{ method: string; url: string }> = []
    let roleRead = 0
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      calls.push({ method, url })
      if (url.includes('?heldBy=')) {
        roleRead += 1
        return response({ data: roleRead === 1 ? [
          { id: 'old-id', key: 'old', name: 'Old', permissions: [], version: 1 },
          { id: 'everyone-id', key: 'everyone', name: 'Everyone', everyone: true, permissions: [], version: 1 },
        ] : [
          { id: 'old-id', key: 'old', name: 'Old', permissions: [], version: 1 },
          { id: 'new-id', key: 'new', name: 'New', permissions: [], version: 1 },
          { id: 'everyone-id', key: 'everyone', name: 'Everyone', everyone: true, permissions: [], version: 1 },
        ] })
      }
      return response({})
    }))

    await replaceBackendMemberRoles('role-order-token', 'user-id', ['new'], [
      { id: 'old-id', key: 'old', name: 'Old', permissions: [], version: 1 },
      { id: 'new-id', key: 'new', name: 'New', permissions: [], version: 1 },
      { id: 'everyone-id', key: 'everyone', name: 'Everyone', everyone: true, permissions: [], version: 1 },
    ])

    const assignIndex = calls.findIndex((call) => call.method === 'PUT' && call.url.includes('/new-id/holders/user-id'))
    const removeIndex = calls.findIndex((call) => call.method === 'DELETE' && call.url.includes('/old-id/holders/user-id'))
    expect(assignIndex).toBeGreaterThan(-1)
    expect(removeIndex).toBeGreaterThan(assignIndex)
    expect(calls.some((call) => call.url.includes('/everyone-id/holders/'))).toBe(false)
  })

  it('keeps current roles if adding the replacement role fails', async () => {
    const calls: Array<{ method: string; url: string }> = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      calls.push({ method, url })
      if (url.includes('?heldBy=')) return response({ data: [{ id: 'old-id', key: 'old', name: 'Old', permissions: [], version: 1 }] })
      return response({ code: 'PERMISSION_DENIED' }, 403)
    }))

    await expect(replaceBackendMemberRoles('role-failure-token', 'user-id', ['new'], [
      { id: 'old-id', key: 'old', name: 'Old', permissions: [], version: 1 },
      { id: 'new-id', key: 'new', name: 'New', permissions: [], version: 1 },
    ])).rejects.toMatchObject({ phase: 'assign' })
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false)
  })

  it('reports a partial replacement when the old role removal fails after assignment', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('?heldBy=')) return response({ data: [{ id: 'old-id', key: 'old', name: 'Old', permissions: [], version: 1 }] })
      if (init?.method === 'DELETE') return response({ code: 'PERMISSION_DENIED' }, 403)
      return response({})
    }))

    await expect(replaceBackendMemberRoles('role-partial-token', 'user-id', ['new'], [
      { id: 'old-id', key: 'old', name: 'Old', permissions: [], version: 1 },
      { id: 'new-id', key: 'new', name: 'New', permissions: [], version: 1 },
    ])).rejects.toMatchObject({ phase: 'remove' })
  })

  it('sends idempotency and quoted version headers from the documented contracts', async () => {
    const calls: Array<{ method: string; headers: Headers }> = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', headers: new Headers(init?.headers) })
      return response({ data: { id: 'role-id', name: 'Role', version: 4, permissions: [] } })
    }))

    await createBackendCompanyRole('role-headers-token', { key: 'role', name: 'Role', permissions: [] }, 'stable-create-key')
    await patchBackendCompanyRole('role-headers-token', 'role-id', 4, { name: 'Role' })
    await setBackendCompanyRolePermissions('role-headers-token', 'role-id', 4, ['portal:work:item_view'])

    expect(calls[0].headers.get('Idempotency-Key')).toBe('stable-create-key')
    expect(calls[1].headers.get('If-Match')).toBe('"4"')
    expect(calls[2].headers.get('If-Match')).toBe('"4"')
  })
})
