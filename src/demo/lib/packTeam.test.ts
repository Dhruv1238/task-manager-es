import { describe, expect, it, vi } from 'vitest'
import { KEY_FAMILIES, NO_PACK_TEAM, createTeamPicks, packTeamFromRoles, packTeamSignature, sectionOrder, yearsText } from './packTeam'
import { normalizeTeam } from './team'
import { SENSITIVE, wireListing, wirePerson, wireRole } from './teamFixtures'

// Which picked people the bid pack's team section holds, as the service builds it (`TeamSection`
// in hive_intel/bidpack/house_types.py): each person once, key roles first, print-fit lines only.

const roles = (...wire: ReturnType<typeof wireRole>[]) => normalizeTeam(wireListing({ roles: wire })).roles

describe('the team section from the listing', () => {
  it('lists every picked person once, under the first role they are picked for, key roles first', () => {
    const sel = packTeamFromRoles(
      roles(
        wireRole('w1', { role: 'Content Writer', family: 'content_writer', picks: [wirePerson('P4'), wirePerson('P1')] }),
        wireRole('pm', { role: 'Project Manager', family: 'project_manager', picks: [wirePerson('P2')] }),
        wireRole('tl', { role: 'Team Leader', family: 'team_leader', picks: [wirePerson('P1')] }),
        wireRole('gd', { role: 'Graphic Designer', family: 'graphic_design', picks: [] }),
        wireRole('w2', { role: 'Social Media Lead', family: 'social_media', picks: [wirePerson('P2'), wirePerson('P5')] }),
      ),
    )
    expect(sel.members.map((m) => [m.personId, m.position])).toEqual([
      ['P1', 'Team Leader'],
      ['P2', 'Project Manager'],
      ['P4', 'Content Writer'],
      ['P5', 'Social Media Lead'],
    ])
    expect(KEY_FAMILIES).toEqual(['team_leader', 'project_manager'])
  })

  it('keeps the listing order among the other roles', () => {
    const order = sectionOrder([{ family: 'video_photo' }, { family: 'project_manager' }, { family: 'content_writer' }, { family: 'team_leader' }, { family: 'other' }])
    expect(order.map((r) => r.family)).toEqual(['team_leader', 'project_manager', 'video_photo', 'content_writer', 'other'])
  })

  it('prints the table lines: name, the role as the tender words it, designation, qualification, years', () => {
    const sel = packTeamFromRoles(
      roles(
        wireRole('tl', {
          role: '  Project Head\ncum Team Leader ',
          picks: [wirePerson('P1', { name: ' Asha  Rao ', designation: 'Senior Manager,  Events', years: { value: 12.5, basis: 'stated' }, degree: { text: 'MBA (Marketing)', proofed: true } })],
        }),
      ),
    )
    expect(sel.members).toEqual([{ personId: 'P1', name: 'Asha Rao', position: 'Project Head cum Team Leader', designation: 'Senior Manager, Events', qualification: 'MBA (Marketing)', years: '12+' }])
  })

  it('leaves out a line the records do not give rather than guessing it', () => {
    const sel = packTeamFromRoles(roles(wireRole('tl', { picks: [wirePerson('P1', { designation: '', degree: null, years: { value: null, basis: 'no years on file' } })] })))
    expect(sel.members[0]).toMatchObject({ designation: '', qualification: '', years: '' })
  })

  it('names the people whose CV is still to collect, for the screen', () => {
    const sel = packTeamFromRoles(
      roles(wireRole('tl', { picks: [wirePerson('P1'), wirePerson('U2', { name: 'Bid-only Person', cv: { source: 'none' } }), wirePerson('P3', { cv: { source: 'past bid' } })] })),
    )
    expect(sel.toCollect).toEqual(['Bid-only Person'])
  })

  it('is empty without picks', () => {
    expect(packTeamFromRoles(null)).toBe(NO_PACK_TEAM)
    expect(packTeamFromRoles([])).toBe(NO_PACK_TEAM)
    expect(packTeamFromRoles(roles(wireRole('tl', { picks: [] })))).toBe(NO_PACK_TEAM)
  })

  it("never carries the picker's reasons, warnings, bid history, confidence, documents or any staff detail", () => {
    const listingRoles = normalizeTeam(wireListing()).roles
    const sel = packTeamFromRoles(listingRoles)
    for (const m of sel.members) expect(Object.keys(m).sort()).toEqual(['designation', 'name', 'personId', 'position', 'qualification', 'years'])
    const text = JSON.stringify(sel)
    for (const p of listingRoles.flatMap((r) => r.picks)) {
      for (const line of [...p.reasons, ...p.warnings, ...p.history.last.map((b) => b.tender), p.years.basis, ...p.docs.map((d) => d.title)]) expect(text).not.toContain(line)
    }
    expect(text).not.toContain('https://')
    for (const value of Object.values(SENSITIVE)) expect(text).not.toContain(value)
  })
})

describe('years as the team table prints them', () => {
  it('prints whole years, a part year with "+", under a year in words, and nothing when unknown', () => {
    expect([yearsText(12), yearsText(12.5), yearsText(1), yearsText(0.4), yearsText(0), yearsText(null), yearsText(undefined), yearsText(-2), yearsText(Number.NaN)]).toEqual([
      '12',
      '12+',
      '1',
      'Less than 1',
      'Less than 1',
      '',
      '',
      '',
      '',
    ])
  })
})

describe('the signature', () => {
  const base = packTeamFromRoles(roles(wireRole('tl'), wireRole('cw', { role: 'Content Writer', family: 'content_writer', picks: [wirePerson('P4')] })))

  it('is equal for the same section and differs when a person, their role or a printed line changes', () => {
    const again = packTeamFromRoles(roles(wireRole('tl'), wireRole('cw', { role: 'Content Writer', family: 'content_writer', picks: [wirePerson('P4')] })))
    expect(packTeamSignature(again)).toBe(packTeamSignature(base))
    const swapped = packTeamFromRoles(roles(wireRole('tl'), wireRole('cw', { role: 'Content Writer', family: 'content_writer', picks: [wirePerson('P5')] })))
    expect(packTeamSignature(swapped)).not.toBe(packTeamSignature(base))
    const reworded = packTeamFromRoles(roles(wireRole('tl'), wireRole('cw', { role: 'Copywriter', family: 'content_writer', picks: [wirePerson('P4')] })))
    expect(packTeamSignature(reworded)).not.toBe(packTeamSignature(base))
    const collect = packTeamFromRoles(roles(wireRole('tl'), wireRole('cw', { role: 'Content Writer', family: 'content_writer', picks: [wirePerson('P4', { cv: { source: 'none' } })] })))
    expect(packTeamSignature(collect)).not.toBe(packTeamSignature(base))
  })

  it("does not change when only the screen's lines change (warnings, reasons, history)", () => {
    const noisy = packTeamFromRoles(
      roles(
        wireRole('tl', { picks: [wirePerson('P001', { warnings: ['Years could not be confirmed'], reasons: [], history: { count: 9, last: [] } })] }),
        wireRole('cw', { role: 'Content Writer', family: 'content_writer', picks: [wirePerson('P4')] }),
      ),
    )
    expect(packTeamSignature(noisy)).toBe(packTeamSignature(base))
  })
})

describe('the published roles', () => {
  it('keeps the latest roles per tender and tells listeners only when they change', () => {
    const picks = createTeamPicks()
    const fn = vi.fn()
    const off = picks.subscribe(fn)
    const r = roles(wireRole('tl'))
    picks.set('estic', r)
    picks.set('estic', r)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(picks.get('estic')).toBe(r)
    expect(picks.get('psb')).toBeNull()
    off()
    picks.set('estic', null)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(picks.get('estic')).toBeNull()
  })
})
