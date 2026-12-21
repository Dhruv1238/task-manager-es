import { describe, expect, it } from 'vitest'
import { teamsVisibleToBackendViewer } from './useAllTeams'
import type { Team } from '../types/models'

describe('teamsVisibleToBackendViewer', () => {
  it('keeps the no-access team list referentially stable across renders', () => {
    const first = teamsVisibleToBackendViewer(false, [])
    const second = teamsVisibleToBackendViewer(false, [])

    expect(first).toEqual([])
    expect(first).toBe(second)
  })

  it('returns the loaded team list for an authorized viewer', () => {
    const loaded: Team[] = []

    expect(teamsVisibleToBackendViewer(true, loaded)).toBe(loaded)
  })
})
