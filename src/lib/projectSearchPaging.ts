export interface ProjectSearchCursor {
  titleLower: string
  id: string
}

export interface ProjectSearchPage<T> {
  projects: T[]
  nextCursor: ProjectSearchCursor | null
  hasMore: boolean
}

// Upper bound on automatic calls for one search or one "load more". 50 calls
// scan up to 5,000 candidate projects, more than the collection holds today.
// If it is ever reached, hasMore stays true and the page offers
// "Continue search" so the user can carry on by hand.
export const MAX_AUTO_SEARCH_CALLS = 50

/**
 * The search callable checks at most 100 candidate projects per call, so a call
 * can come back empty while later candidates still match. Keep calling until a
 * call returns at least one project or the candidates run out.
 *
 * Returns null when `isCurrent` reports that a newer search replaced this one.
 */
export async function searchUntilFound<T>(
  fetchPage: (cursor: ProjectSearchCursor | null) => Promise<ProjectSearchPage<T>>,
  startCursor: ProjectSearchCursor | null,
  isCurrent: () => boolean,
  maxCalls = MAX_AUTO_SEARCH_CALLS,
): Promise<ProjectSearchPage<T> | null> {
  let cursor = startCursor
  for (let call = 1; ; call += 1) {
    const page = await fetchPage(cursor)
    if (!isCurrent()) return null
    const next = page.nextCursor
    // A cursor that did not move would repeat the same call forever.
    const advanced =
      next !== null && !(cursor && next.id === cursor.id && next.titleLower === cursor.titleLower)
    if (page.projects.length > 0 || !page.hasMore || !advanced || call >= maxCalls) {
      return { ...page, hasMore: page.hasMore && advanced }
    }
    cursor = next
  }
}
