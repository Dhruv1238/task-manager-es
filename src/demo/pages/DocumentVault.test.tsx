import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DataCtx, STATIC_DATA } from '../data/useData'
import DocumentVault from './DocumentVault'

// Server-side render: no effects run, so the vault is in its first (loading) state.

afterEach(() => vi.restoreAllMocks())

function render(live: boolean, url: string) {
  return renderToStaticMarkup(
    <DataCtx.Provider value={{ ...STATIC_DATA, live }}>
      <MemoryRouter initialEntries={[url]}>
        <DocumentVault />
      </MemoryRouter>
    </DataCtx.Provider>,
  )
}

describe('Document Vault page', () => {
  it('static mode keeps the company profile only, and fetches nothing', () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    const html = render(false, '/demo/vault')
    expect(html).toContain('Documents on file')
    expect(html).not.toContain('role="tablist"')
    expect(html).not.toContain('Search the vault')
    expect(spy).not.toHaveBeenCalled()
  })

  it('live mode opens on the search view with the two tabs and quiet placeholders for the counts', () => {
    const html = render(true, '/demo/vault')
    expect(html).toContain('Everything the company holds for bidding')
    expect(html).toContain('Documents in the vault')
    expect(html).toContain('Past tenders')
    expect(html).toContain('Work-order documents')
    expect(html).toContain('Search the vault')
    expect(html).toContain('Company profile')
    expect(html).toMatch(/id="vault-tab-search"[^>]*aria-selected="true"/)
    expect(html).toContain('Connecting to the vault')
    expect(html).not.toContain('Standing company documents')
  })

  it('?view=company shows the company sections, with the standing documents named as such', () => {
    const html = render(true, '/demo/vault?view=company')
    expect(html).toMatch(/id="vault-tab-company"[^>]*aria-selected="true"/)
    expect(html).toContain('Standing company documents ·')
    expect(html).not.toContain('Connecting to the vault')
  })
})
