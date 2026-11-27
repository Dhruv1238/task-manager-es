import { describe, it, expect } from 'vitest'
import type { Timestamp } from 'firebase/firestore'
import type { Task, Team, User } from '../types/models'
import {
  EMPTY_FILTER,
  MAX_PEOPLE,
  OPEN_STATUS_IDS,
  addPeople,
  buildMatrix,
  buildRows,
  csvCell,
  dueBucket,
  dueDayKey,
  dueHint,
  filterRows,
  formatHoursCompact,
  groupRows,
  parsePeopleParam,
  recommendPeople,
  resolveSelection,
  serializePeople,
  sortRows,
  sumEstimates,
  summarizePerson,
  teamPeople,
  toCsv,
  type PersonTasks,
} from './workloadDerive'

function stamp(ms: number): Timestamp {
  return { toDate: () => new Date(ms) } as unknown as Timestamp
}
const utc = (iso: string) => stamp(Date.parse(`${iso}T00:00:00Z`))

const TODAY = '2026-11-27'

let seq = 0
function task(over: Partial<Task> = {}): Task {
  seq += 1
  return {
    id: `t${seq}`,
    projectId: 'p1',
    teamId: 'team1',
    parentTaskId: null,
    title: `Task ${seq}`,
    description: '',
    assigneeId: 'u1',
    status: 'todo',
    priority: 'medium',
    attachments: [],
    createdBy: 'u1',
    createdAt: stamp(0),
    updatedAt: stamp(0),
    ...over,
  }
}

function user(uid: string, over: Partial<User> = {}): User {
  return {
    uid,
    email: `${uid}@x.test`,
    displayName: uid.toUpperCase(),
    globalRole: 'user',
    teamIds: [],
    createdAt: stamp(0),
    ...over,
  }
}

function team(id: string, leadId: string, memberIds: string[]): Team {
  return { id, name: `Team ${id}`, leadId, memberIds, projectIds: [], createdAt: stamp(0), createdBy: 'x' }
}

const byId = (users: User[]) => new Map(users.map((u) => [u.uid, u]))

describe('OPEN_STATUS_IDS', () => {
  it('is every non-terminal status, regardless of the tech flag', () => {
    expect(OPEN_STATUS_IDS).toHaveLength(7)
    expect(OPEN_STATUS_IDS).toContain('in_uat')
    expect(OPEN_STATUS_IDS).not.toContain('done')
    expect(OPEN_STATUS_IDS).not.toContain('cancelled')
  })
})

describe('selection params', () => {
  it('trims, de-duplicates and drops blanks', () => {
    expect(parsePeopleParam(' a, b,,a ,c ')).toEqual(['a', 'b', 'c'])
    expect(parsePeopleParam(null)).toEqual([])
  })

  it('caps at MAX_PEOPLE', () => {
    const many = Array.from({ length: MAX_PEOPLE + 5 }, (_, i) => `u${i}`)
    expect(parsePeopleParam(many.join(','))).toHaveLength(MAX_PEOPLE)
    expect(serializePeople(many).split(',')).toHaveLength(MAX_PEOPLE)
  })

  it('addPeople appends without duplicates and reports overflow', () => {
    const full = Array.from({ length: MAX_PEOPLE - 1 }, (_, i) => `u${i}`)
    const { next, overflow } = addPeople(full, ['u0', 'x', 'y'])
    expect(next).toHaveLength(MAX_PEOPLE)
    expect(next.at(-1)).toBe('x')
    expect(overflow).toEqual(['y'])
  })
})

describe('teamPeople / resolveSelection', () => {
  const users = [user('lead'), user('m1'), user('gone', { status: 'deactivated' })]
  const t = team('t1', 'lead', ['m1', 'lead', 'gone', 'unknown'])

  it('puts the lead first, dedupes, drops known-deactivated, keeps unknown uids', () => {
    expect(teamPeople(t, byId(users))).toEqual(['lead', 'm1', 'unknown'])
  })

  it('?people= wins over ?team=, even when empty', () => {
    expect(resolveSelection('m1', 't1', [t], byId(users))).toEqual(['m1'])
    expect(resolveSelection('', 't1', [t], byId(users))).toEqual([])
  })

  it('?team= alone expands to the team', () => {
    expect(resolveSelection(null, 't1', [t], byId(users))).toEqual(['lead', 'm1', 'unknown'])
    expect(resolveSelection(null, 'nope', [t], byId(users))).toEqual([])
  })
})

describe('recommendPeople', () => {
  const users = [
    user('a'),
    user('b'),
    user('c'),
    user('lead1'),
    user('off', { status: 'deactivated' }),
    user('a2', { email: 'a@x.test' }),
    user('boss'),
  ]
  const teams = [team('t1', 'lead1', ['a', 'b', 'off']), team('t2', 'lead1', ['a', 'b', 'c'])]

  it('ranks same-email twins first, then most shared teams, never the selection or deactivated', () => {
    const recs = recommendPeople(['a'], null, users, teams)
    const uids = recs.map((r) => r.uid)
    expect(uids[0]).toBe('a2')
    expect(uids).not.toContain('a')
    expect(uids).not.toContain('off')
    // lead1 leads both shared teams, b shares both, c shares one.
    expect(uids.indexOf('lead1')).toBeLessThan(uids.indexOf('c'))
    expect(uids.indexOf('b')).toBeLessThan(uids.indexOf('c'))
    expect(recs.find((r) => r.uid === 'lead1')?.reason).toMatch(/^Leads /)
  })

  it('with nothing selected, suggests the viewer’s teammates (not the viewer)', () => {
    const recs = recommendPeople([], user('c'), users, teams)
    expect(recs.map((r) => r.uid).sort()).toEqual(['a', 'b', 'lead1'])
    expect(recs.every((r) => r.reason.startsWith('Your team'))).toBe(true)
  })

  it('for a viewer on no team (leadership), suggests team leads', () => {
    const recs = recommendPeople([], user('boss'), users, teams)
    expect(recs.map((r) => r.uid)).toEqual(['lead1'])
  })
})

describe('due buckets', () => {
  it('reads the stored UTC day, not the local one', () => {
    expect(dueDayKey({ dueDate: utc('2026-11-27') })).toBe('2026-11-27')
  })

  it('a task due today is "today" all day, not overdue', () => {
    expect(dueBucket({ dueDate: utc('2026-11-27') }, TODAY)).toBe('today')
    expect(dueBucket({ dueDate: utc('2026-11-26') }, TODAY)).toBe('overdue')
    expect(dueBucket({ dueDate: utc('2026-11-28') }, TODAY)).toBe('week')
    expect(dueBucket({ dueDate: utc('2026-12-03') }, TODAY)).toBe('week')
    expect(dueBucket({ dueDate: utc('2026-12-04') }, TODAY)).toBe('later')
    expect(dueBucket({}, TODAY)).toBe('none')
  })

  it('dueHint speaks in days', () => {
    expect(dueHint({ dueDate: utc('2026-11-24') }, TODAY)).toBe('3d late')
    expect(dueHint({ dueDate: utc('2026-11-27') }, TODAY)).toBe('today')
    expect(dueHint({ dueDate: utc('2026-11-28') }, TODAY)).toBe('tomorrow')
    expect(dueHint({ dueDate: utc('2026-12-01') }, TODAY)).toBe('in 4d')
  })
})

describe('buildRows / summarizePerson', () => {
  const statusById = new Map([
    ['p1', 'in_progress'],
    ['sub', 'submitted'],
  ])
  const data = new Map<string, PersonTasks>([
    [
      'u1',
      {
        assigned: [
          task({ id: 'late', dueDate: utc('2026-11-20'), status: 'blocked' }),
          task({ id: 'now', dueDate: utc(TODAY) }),
          task({ id: 'closed', status: 'done' }),
          task({ id: 'gone', projectId: 'sub' }),
          task({ id: 'unknownProject', projectId: 'p-missing' }),
        ],
        led: [task({ id: 'unassigned', assigneeId: null }), task({ id: 'assignedElsewhere', assigneeId: 'u9' })],
        reviews: [
          task({ id: 'rev', assigneeId: 'u2', status: 'in_review' }),
          task({ id: 'selfRev', assigneeId: 'u1', status: 'in_review' }),
        ],
      },
    ],
  ])

  const rows = buildRows(['u1'], data, TODAY, { projectStatusById: statusById, showSubmitted: false })

  it('drops terminal tasks and submitted projects, fails open on unknown projects', () => {
    const ids = rows.map((r) => r.task.id)
    expect(ids).not.toContain('closed')
    expect(ids).not.toContain('gone')
    expect(ids).toContain('unknownProject')
  })

  it('keeps only unassigned led tasks and reviews of other people’s work', () => {
    const byRole = (role: string) => rows.filter((r) => r.role === role).map((r) => r.task.id)
    expect(byRole('lead')).toEqual(['unassigned'])
    expect(byRole('review')).toEqual(['rev'])
  })

  it('summarises as arrays of rows', () => {
    const s = summarizePerson('u1', rows)
    expect(s.open.map((r) => r.task.id)).toEqual(['late', 'now', 'unknownProject'])
    expect(s.overdue.map((r) => r.task.id)).toEqual(['late'])
    expect(s.today.map((r) => r.task.id)).toEqual(['now'])
    expect(s.blocked).toHaveLength(1)
    expect(s.led).toHaveLength(1)
    expect(s.reviews).toHaveLength(1)
    expect(s.byStatus).toEqual([
      { status: 'todo', count: 2 },
      { status: 'blocked', count: 1 },
    ])
  })

  it('showSubmitted brings submitted-project tasks back', () => {
    const all = buildRows(['u1'], data, TODAY, { projectStatusById: statusById, showSubmitted: true })
    expect(all.map((r) => r.task.id)).toContain('gone')
  })

  it('a card focus filters to exactly that card’s array', () => {
    const s = summarizePerson('u1', rows)
    const focused = filterRows(rows, { ...EMPTY_FILTER, focus: { uid: 'u1', focus: 'overdue' } })
    expect(focused).toEqual(s.overdue)
  })

  it('includeIndirect=false hides lead and review rows', () => {
    const direct = filterRows(rows, { ...EMPTY_FILTER, includeIndirect: false })
    expect(direct.every((r) => r.role === 'assigned')).toBe(true)
  })
})

describe('sortRows / groupRows', () => {
  const mk = (id: string, uid: string, due?: string, priority: Task['priority'] = 'medium') => ({
    key: id,
    uid,
    role: 'assigned' as const,
    task: task({ id, title: id, priority, dueDate: due ? utc(due) : undefined }),
    bucket: dueBucket({ dueDate: due ? utc(due) : undefined }, TODAY),
  })
  const rows = [mk('none', 'b'), mk('later', 'a', '2026-12-20'), mk('late', 'b', '2026-11-01'), mk('soon', 'a', TODAY, 'high')]
  const name = (uid: string) => uid

  it('due ascending puts overdue first and undated last; descending still keeps undated last', () => {
    expect(sortRows(rows, { key: 'due', dir: 'asc' }, name).map((r) => r.key)).toEqual(['late', 'soon', 'later', 'none'])
    expect(sortRows(rows, { key: 'due', dir: 'desc' }, name).map((r) => r.key)).toEqual(['later', 'soon', 'late', 'none'])
  })

  it('person groups follow selection order; due groups follow urgency', () => {
    expect(groupRows(rows, 'person', { selection: ['b', 'a'], personName: name }).map((g) => g.key)).toEqual(['b', 'a'])
    expect(groupRows(rows, 'due', { selection: [], personName: name }).map((g) => g.key)).toEqual([
      'overdue',
      'today',
      'later',
      'none',
    ])
  })
})

describe('buildMatrix', () => {
  const mk = (id: string, uid: string, due: string | undefined, over: Partial<Task> = {}) => ({
    key: id,
    uid,
    role: 'assigned' as const,
    task: task({ id, title: id, dueDate: due ? utc(due) : undefined, ...over }),
    bucket: dueBucket({ dueDate: due ? utc(due) : undefined }, TODAY),
  })
  const rows = [
    mk('a-late', 'a', '2026-11-01', { projectId: 'p1', projectTitle: 'Expo' }),
    mk('b-late', 'b', '2026-11-02', { projectId: 'p2', projectTitle: 'Gala', status: 'blocked' }),
    mk('a-today', 'a', TODAY, { projectId: 'p2', projectTitle: 'Gala' }),
    mk('a-none', 'a', undefined, { projectId: 'p2', projectTitle: 'Gala' }),
    mk('x-late', 'x', '2026-11-03'),
  ]
  const label = (s: string) => s.toUpperCase()

  it('by due: urgency-ordered rows, people as cells, off-column people ignored', () => {
    const m = buildMatrix(rows, 'due', ['a', 'b', 'c'], label)
    expect(m.map((r) => r.key)).toEqual(['overdue', 'today', 'none'])
    expect(m[0].tone).toBe('danger')
    expect(m[1].tone).toBe('warn')
    expect(m[0].total).toBe(2)
    expect(m[0].cells.get('a')?.map((r) => r.key)).toEqual(['a-late'])
    expect(m[0].cells.get('b')?.map((r) => r.key)).toEqual(['b-late'])
    expect(m[0].cells.has('c')).toBe(false)
    expect(m[0].cells.has('x')).toBe(false)
  })

  it('by project: biggest pile first; by status: pipeline order with labels', () => {
    expect(buildMatrix(rows, 'project', ['a', 'b'], label).map((r) => r.label)).toEqual(['Gala', 'Expo'])
    const byStatus = buildMatrix(rows, 'status', ['a', 'b'], label)
    expect(byStatus.map((r) => r.label)).toEqual(['TODO', 'BLOCKED'])
  })
})

describe('effort estimates', () => {
  const mk = (id: string, est?: number, over: Partial<Task> = {}) => ({
    key: id,
    uid: 'u1',
    role: 'assigned' as const,
    task: task({ id, title: id, estimateMinutes: est, ...over }),
    bucket: 'none' as const,
  })
  const rows = [mk('big', 240), mk('none'), mk('small', 30), mk('zero', 0), mk('junk', Number.NaN)]

  it('sums only real estimates and counts the rest as missing', () => {
    expect(sumEstimates(rows)).toEqual({ minutes: 270, estimated: 2, missing: 3 })
  })

  it('summarizePerson carries the total and the unestimated rows, assigned work only', () => {
    const withLead = [...rows, { ...mk('led', 600), role: 'lead' as const }]
    const s = summarizePerson('u1', withLead)
    expect(s.estimatedMinutes).toBe(270)
    expect(s.unestimated.map((r) => r.key)).toEqual(['none', 'zero', 'junk'])
  })

  it('the "not estimated" card focus and filter pick exactly those rows', () => {
    const focused = filterRows(rows, { ...EMPTY_FILTER, focus: { uid: 'u1', focus: 'unestimated' } })
    expect(focused).toEqual(summarizePerson('u1', rows).unestimated)
    expect(filterRows(rows, { ...EMPTY_FILTER, estimate: 'missing' }).map((r) => r.key)).toEqual([
      'none',
      'zero',
      'junk',
    ])
  })

  it('sorts by estimate with unestimated rows last in both directions', () => {
    const asc = sortRows(rows, { key: 'estimate', dir: 'asc' }, (u) => u).map((r) => r.key)
    const desc = sortRows(rows, { key: 'estimate', dir: 'desc' }, (u) => u).map((r) => r.key)
    expect(asc.slice(0, 2)).toEqual(['small', 'big'])
    expect(desc.slice(0, 2)).toEqual(['big', 'small'])
    expect(asc.slice(2).sort()).toEqual(['junk', 'none', 'zero'])
  })

  it('formats compact hours', () => {
    expect(formatHoursCompact(45)).toBe('45m')
    expect(formatHoursCompact(90)).toBe('1h 30m')
    expect(formatHoursCompact(120)).toBe('2h')
    expect(formatHoursCompact(870)).toBe('15h')
  })

  it('exports the estimate in minutes, blank when missing', () => {
    const csv = toCsv([mk('big', 240), mk('none')], { personName: () => 'A', statusLabel: (s) => s })
    const [head, first, second] = csv.split('\r\n')
    const col = head.split(',').indexOf('"Estimate (minutes)"')
    expect(col).toBeGreaterThan(-1)
    expect(first.split(',')[col]).toBe('"240"')
    expect(second.split(',')[col]).toBe('""')
  })
})

describe('csvCell', () => {
  it('quotes, doubles quotes and neutralises formulas', () => {
    expect(csvCell('a "b"')).toBe('"a ""b"""')
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"')
    expect(csvCell('-5')).toBe('"\'-5"')
    expect(csvCell(null)).toBe('""')
  })
})
