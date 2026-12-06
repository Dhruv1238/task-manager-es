import { describe, expect, it, vi } from 'vitest'
import type { PackFiles, PackGenerateResult } from '../api/types'
import { createPackFileStore, type PackFileStore } from './packFileState'
import { CLOSE_BLANK_MS, runDownload, type DownloadDeps, type TabHandle } from './packOutcome'

// The download buttons: a file made in this session opens at once; otherwise the tab opens at the
// click (a browser blocks one opened seconds later) and is sent to the file once it is made.

const URL = 'http://hive.test/api/tenders/t/pack/files/pdf'
const made: PackGenerateResult = { generatedAt: 'g', pdf: { documentId: 'doc-2', pages: 198, bytes: 10, manifest: [] }, docx: { documentId: 'w-2', bytes: 5 } }
const shown: PackFiles = { generatedAt: 'g0', pdf: { documentId: 'doc-1', pages: 190, bytes: 10, manifest: [] }, docx: { documentId: 'w-1', bytes: 5 } }

function fakeTab(): TabHandle & { close: ReturnType<typeof vi.fn> } {
  const tab = {
    opener: {} as unknown,
    closed: false,
    location: { href: 'about:blank' },
    document: { title: '', body: { textContent: '' as string | null } },
    close: vi.fn(() => {
      tab.closed = true
    }),
  }
  return tab
}

function setup(over: Partial<DownloadDeps> & { store?: PackFileStore } = {}) {
  const log: string[] = []
  const tabs: ReturnType<typeof fakeTab>[] = []
  const later: { fn: () => void; ms: number }[] = []
  const store = over.store ?? createPackFileStore()
  const d: DownloadDeps = {
    slug: 't',
    fmt: 'pdf',
    files: shown,
    url: URL,
    store,
    open: (url) => {
      log.push(`open ${url}`)
      const tab = fakeTab()
      tab.location.href = url
      tabs.push(tab)
      return tab
    },
    generate: async () => {
      log.push('generate')
      return made
    },
    fetchManifest: async () => ({ generatedAt: made.generatedAt, pdf: made.pdf ?? null, docx: made.docx ?? null }),
    patchFiles: () => log.push('patch'),
    later: (fn, ms) => later.push({ fn, ms }),
    ...over,
  }
  return { d, log, tabs, later, store }
}

describe('runDownload', () => {
  it('opens the tab before the file is made, sends it to the file, and closes it if it stays blank', async () => {
    const { d, log, tabs, later, store } = setup()
    const r = await runDownload(d)
    expect(log.slice(0, 2)).toEqual(['open about:blank', 'generate'])
    expect(r).toMatchObject({ outcome: 'made', blocked: false })
    expect(tabs).toHaveLength(1)
    expect(tabs[0].opener).toBeNull()
    expect(tabs[0].location.href).toBe(URL)
    expect(store.get('t').madeId).toBe('doc-2')
    // the file downloaded and the tab stayed blank: it closes itself
    expect(later[0].ms).toBe(CLOSE_BLANK_MS)
    tabs[0].location.href = 'about:blank'
    later[0].fn()
    expect(tabs[0].close).toHaveBeenCalled()
  })

  it('leaves the tab open when it shows the file', async () => {
    const { d, tabs, later } = setup()
    await runDownload(d)
    later[0].fn() // still on the file's address
    expect(tabs[0].close).not.toHaveBeenCalled()
  })

  it('opens a file made in this session from the pack as it stands straight away, without making it again', async () => {
    const store = createPackFileStore()
    store.made('t', store.mark('t'), 'doc-1')
    const { d, log } = setup({ store })
    expect(await runDownload(d)).toEqual({ outcome: 'opened' })
    expect(log).toEqual([`open ${URL}`])
    // after a change it is made again
    store.change('t', 'approved', '[]', '["x"]')
    const again = setup({ store })
    await runDownload(again.d)
    expect(again.log).toContain('generate')
  })

  it('closes the waiting tab when the file could not be made', async () => {
    const { d, tabs } = setup({
      generate: async () => {
        throw new Error('render failed')
      },
    })
    expect(await runDownload(d)).toEqual({ outcome: 'failed', error: 'render failed' })
    expect(tabs[0].close).toHaveBeenCalled()
  })

  it('a blocked tab still makes the file and says so', async () => {
    const opened: string[] = []
    const { d } = setup({
      open: (url) => {
        opened.push(url)
        return null
      },
    })
    expect(await runDownload(d)).toMatchObject({ outcome: 'made', blocked: true })
    expect(opened).toEqual(['about:blank', URL])
  })

  it('does nothing while another file is being made', async () => {
    const store = createPackFileStore()
    store.setBusy('t', true)
    const { d, log } = setup({ store })
    expect(await runDownload(d)).toEqual({ outcome: 'busy' })
    expect(log).toEqual([])
  })
})
