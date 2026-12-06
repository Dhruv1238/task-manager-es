import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DataCtx, STATIC_DATA } from '../data/useData'
import { Ctx, EMPTY, type DemoStore, type PackState } from '../state/store'
import { ToastCtx } from '../ui/useToast'
import { approvedAfter, usePackActions } from './feedback'
import { isStale, packFileStore } from './packFileState'

// Pack edits and "changed since this file was made": live mode notes each edit as what the pack
// now is, so an undo makes the file current again; static mode never touches the file state.

type Actions = ReturnType<typeof usePackActions>

/** The hook's actions over a fake walkthrough store holding `pack` for the tender. */
function actions(live: boolean, id: string, pack: PackState): Actions {
  let out: Actions | null = null
  const store = {
    tender: () => ({ ...EMPTY, pack }),
    setPackOrder: (_: string, order: string[] | undefined) => {
      pack.order = order
    },
    setApproved: (_: string, keys: string[], on: boolean) => {
      pack.approved = approvedAfter(pack.approved ?? [], keys, on).filter((k, i, a) => a.indexOf(k) === i)
    },
  } as unknown as DemoStore
  function Harness() {
    out = usePackActions(id)
    return null
  }
  renderToStaticMarkup(
    <DataCtx.Provider value={{ ...STATIC_DATA, live }}>
      <Ctx.Provider value={store}>
        <ToastCtx.Provider value={() => {}}>
          <Harness />
        </ToastCtx.Provider>
      </Ctx.Provider>
    </DataCtx.Provider>,
  )
  if (!out) throw new Error('harness did not render')
  return out
}

describe('usePackActions', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('static mode: edits leave the file state alone', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const a = actions(false, 'fb-static', { order: ['a', 'b'] })
    a.setOrder(['b', 'a'], ['a', 'b'])
    a.setApproved(['d1'], true)
    expect(packFileStore.get('fb-static').seen).toEqual({})
    expect(fetch).not.toHaveBeenCalled()
  })

  it('live: approve then undo, and move down then back up, leave the file current', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"id":"f","createdAt":"x"}', { status: 200 })))
    const pack: PackState = { order: ['a', 'b', 'c'], approved: [] }
    const a = actions(true, 'fb-live', pack)
    a.setApproved(['d1'], true)
    expect(isStale(packFileStore.get('fb-live'), true)).toBe(true)
    a.setApproved(['d1'], false)
    expect(isStale(packFileStore.get('fb-live'), true)).toBe(false)
    a.setOrder(['a', 'c', 'b'], ['a', 'b', 'c'])
    expect(isStale(packFileStore.get('fb-live'), true)).toBe(true)
    a.setOrder(['a', 'b', 'c'], ['a', 'c', 'b'])
    expect(isStale(packFileStore.get('fb-live'), true)).toBe(false)
    // Reset to the default order counts as a change unless the default is what was there
    a.setOrder(undefined, ['a', 'b', 'c'], ['c', 'b', 'a'])
    expect(isStale(packFileStore.get('fb-live'), true)).toBe(true)
  })
})

describe('approvedAfter', () => {
  it('adds or takes back keys', () => {
    expect(approvedAfter(['a'], ['b'], true)).toEqual(['a', 'b'])
    expect(approvedAfter(['a', 'b'], ['a'], false)).toEqual(['b'])
  })
})
