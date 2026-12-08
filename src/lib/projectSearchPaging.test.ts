import { describe, expect, it, vi } from 'vitest'
import { searchUntilFound, type ProjectSearchCursor, type ProjectSearchPage } from './projectSearchPaging'

const cursor = (n: number): ProjectSearchCursor => ({ titleLower: `t${n}`, id: `id${n}` })

// Fake callable: page i returns pages[i]; the cursor passed in is recorded.
function fakeCallable(pages: Array<ProjectSearchPage<string>>) {
  const seen: Array<ProjectSearchCursor | null> = []
  const fn = vi.fn(async (c: ProjectSearchCursor | null) => {
    seen.push(c)
    return pages[seen.length - 1]
  })
  return { fn, seen }
}

describe('searchUntilFound', () => {
  it('keeps calling through empty batches until one has a project', async () => {
    const { fn, seen } = fakeCallable([
      { projects: [], nextCursor: cursor(1), hasMore: true },
      { projects: [], nextCursor: cursor(2), hasMore: true },
      { projects: ['india chem'], nextCursor: cursor(3), hasMore: true },
    ])
    const page = await searchUntilFound(fn, null, () => true)
    expect(page).toEqual({ projects: ['india chem'], nextCursor: cursor(3), hasMore: true })
    expect(seen).toEqual([null, cursor(1), cursor(2)])
  })

  it('stops at the end of the candidates with no result', async () => {
    const { fn } = fakeCallable([
      { projects: [], nextCursor: cursor(1), hasMore: true },
      { projects: [], nextCursor: null, hasMore: false },
    ])
    const page = await searchUntilFound(fn, null, () => true)
    expect(page).toEqual({ projects: [], nextCursor: null, hasMore: false })
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('makes one call when the first batch already has results', async () => {
    const { fn } = fakeCallable([{ projects: ['a'], nextCursor: cursor(1), hasMore: true }])
    await searchUntilFound(fn, null, () => true)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('continues from the given cursor for "load more"', async () => {
    const { fn, seen } = fakeCallable([
      { projects: [], nextCursor: cursor(6), hasMore: true },
      { projects: ['b'], nextCursor: null, hasMore: false },
    ])
    await searchUntilFound(fn, cursor(5), () => true)
    expect(seen).toEqual([cursor(5), cursor(6)])
  })

  it('returns null and stops when a newer search replaced it', async () => {
    let current = true
    const fn = vi.fn(async () => {
      current = false
      return { projects: [], nextCursor: cursor(1), hasMore: true }
    })
    expect(await searchUntilFound(fn, null, () => current)).toBeNull()
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('stops at the call cap and leaves "Continue search" available', async () => {
    let n = 0
    const fn = vi.fn(async () => ({ projects: [], nextCursor: cursor(++n), hasMore: true }))
    const page = await searchUntilFound(fn, null, () => true, 3)
    expect(fn).toHaveBeenCalledTimes(3)
    expect(page).toEqual({ projects: [], nextCursor: cursor(3), hasMore: true })
  })

  it('stops when the cursor does not move, instead of looping forever', async () => {
    const fn = vi.fn(async () => ({ projects: [], nextCursor: cursor(1), hasMore: true }))
    const page = await searchUntilFound(fn, cursor(1), () => true)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(page?.hasMore).toBe(false)
  })
})
