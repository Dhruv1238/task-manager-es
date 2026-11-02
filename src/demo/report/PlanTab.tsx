import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Bell,
  Box,
  Check,
  CircleX,
  Crown,
  FileText,
  Hammer,
  Link2,
  Palette,
  PenLine,
  Presentation,
  Send,
  ThumbsDown,
  Trophy,
  Users,
  Video,
  Wallet,
} from 'lucide-react'
import { submissionDeadline } from '../data'
import type { PlannedTask, TaskKind, TenderBundle } from '../data/types'
import { useData } from '../data/useData'
import { daysUntil, fmtDate } from '../lib/format'
import { OutcomeSection } from '../live/Outcome'
import { useDemoStore, type TaskStatus } from '../state/store'
import { Avatar, Button, Cell, Clamp, Countdown, Pill, Row, Section, TableWrap, VerdictBadge } from '../ui/primitives'
import { TD, TH, type Tone } from '../ui/tones'
import { useToast } from '../ui/useToast'

const KIND_ICON: Record<TaskKind, React.ReactNode> = {
  documentation: <FileText size={13} />,
  finance: <Wallet size={13} />,
  creative: <Palette size={13} />,
  '3d': <Box size={13} />,
  video: <Video size={13} />,
  copy: <PenLine size={13} />,
  presentation: <Presentation size={13} />,
  submission: <Send size={13} />,
  coordination: <Users size={13} />,
  production: <Hammer size={13} />,
}
const PRIORITY_TONE: Record<PlannedTask['priority'], Tone> = { critical: 'danger', high: 'warn', normal: 'neutral' }
const STATUS_LABEL: Record<TaskStatus, string> = { todo: 'To do', in_progress: 'In progress', in_review: 'In review', done: 'Done' }
const NEXT_STATUS: Record<TaskStatus, TaskStatus> = { todo: 'in_progress', in_progress: 'in_review', in_review: 'done', done: 'todo' }

function TaskCard({ task, status, created, onCycle }: { task: PlannedTask; status?: TaskStatus; created: boolean; onCycle?: () => void }) {
  const d = daysUntil(task.due)
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className={`min-w-0 rounded-xl border p-3.5 ${created ? 'border-line bg-card' : 'border-dashed border-line bg-fill-1'}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-wider text-fg-subtle">
          <span className="text-brand">{KIND_ICON[task.kind]}</span>
          {task.kind}
        </div>
        <Pill tone={PRIORITY_TONE[task.priority]} size="xs" dot>
          {task.priority}
        </Pill>
      </div>
      <div className="mt-1.5 line-clamp-2 text-sm font-medium leading-snug text-fg" title={task.title}>
        {task.title}
      </div>
      <p className="mt-1 line-clamp-2 text-xs leading-snug text-fg-subtle" title={task.description}>
        {task.description}
      </p>
      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-1.5">
        <Pill tone="neutral" size="xs">
          due {fmtDate(task.due)}
        </Pill>
        {d !== null && (
          <Pill tone={d < 0 ? 'danger' : d <= 3 ? 'warn' : 'neutral'} size="xs">
            {d < 0 ? `${-d}d overdue` : d === 0 ? 'today' : `in ${d}d`}
          </Pill>
        )}
        {task.dependsOn.length > 0 && (
          <Pill tone="neutral" size="xs" title={`Depends on ${task.dependsOn.join(', ')}`}>
            <Link2 size={10} />
            {task.dependsOn.length}
          </Pill>
        )}
      </div>
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-line-subtle pt-2.5">
        <div className="flex min-w-0 items-center gap-2 text-xs text-fg-muted">
          <Avatar name={task.assigneeRole} size={20} />
          <span className="truncate">{task.assigneeRole}</span>
        </div>
        {created && status && (
          <button
            type="button"
            onClick={onCycle}
            title="Advance status"
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition hover:opacity-80 ${
              status === 'done' ? 'pill-success' : status === 'in_review' ? 'pill-accent' : status === 'in_progress' ? 'pill-info' : 'pill-neutral'
            }`}
          >
            {status === 'done' && <Check size={10} />}
            {STATUS_LABEL[status]}
          </button>
        )}
      </div>
    </motion.div>
  )
}

export default function PlanTab({ bundle }: { bundle: TenderBundle }) {
  const { assessment: a } = bundle
  const id = bundle.feed.id
  const store = useDemoStore()
  const toast = useToast()
  const { live } = useData()
  const t = store.tender(id)
  const created = Boolean(t.tasksCreatedAt)
  const [creating, setCreating] = useState(false)
  const [createdCount, setCreatedCount] = useState(0)
  const [outcomeOpen, setOutcomeOpen] = useState(false)
  const [outcome, setOutcome] = useState<'won' | 'lost' | 'dropped'>('won')
  const [reason, setReason] = useState('')

  const byTeam = useMemo(() => {
    const m = new Map<string, PlannedTask[]>()
    a.tasks.forEach((task) => m.set(task.team, [...(m.get(task.team) ?? []), task]))
    return [...m.entries()]
  }, [a.tasks])

  // Staggered "creation" animation: tasks flip from dashed drafts to live cards,
  // one every 140 ms, then the store commits them and the leads get notified.
  useEffect(() => {
    if (!creating) return
    const timer = window.setTimeout(() => {
      if (createdCount + 1 >= a.tasks.length) {
        store.createTasks(id, a.tasks.map((x) => x.id))
        setCreating(false)
        setCreatedCount(a.tasks.length)
        toast(`${a.tasks.length} tasks created · ${byTeam.length} team leads and the ${a.vertical.name} head notified.`, 'ok')
      } else {
        setCreatedCount(createdCount + 1)
      }
    }, 140)
    return () => window.clearTimeout(timer)
  }, [creating, createdCount, a.tasks, a.vertical.name, byTeam.length, id, store, toast])

  const done = Object.values(t.taskStatus).filter((s) => s === 'done').length
  const deadline = submissionDeadline(bundle)
  const timeline = [...a.timeline].sort((x, y) => x.date.localeCompare(y.date))
  const upcoming = timeline.filter((m) => m.daysFromNow >= 0).slice(0, 2)

  return (
    <div className="space-y-3">
      {/* Live: the outcome is recorded on the service, which draws lessons from it. */}
      {live && <OutcomeSection slug={id} />}

      {/* Allocation */}
      <Section
        id="allocation"
        number="18"
        title="Allocation"
        navLabel="Allocation"
        defaultOpen
        description="Kieth routes the tender to a vertical and pre-assigns every team that will touch it. Leads delegate from here."
        summary={
          <>
            <Pill tone="brandtone">
              <Crown size={11} />
              {a.vertical.name}
            </Pill>
            <Pill tone="neutral">{byTeam.length} teams</Pill>
          </>
        }
      >
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 rounded-2xl border border-brand-edge bg-brand-soft p-4 lg:col-span-1">
            <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-brand">
              <Crown size={12} />
              Vertical head
            </div>
            <div className="mt-2 flex items-center gap-3">
              <Avatar name={a.vertical.name} size={40} />
              <div className="min-w-0">
                <div className="text-base font-semibold text-fg">{a.vertical.name}</div>
                <div className="line-clamp-2 text-xs text-fg-subtle" title={a.vertical.projectType}>
                  {a.vertical.projectType}
                </div>
              </div>
            </div>
            <Clamp text={a.vertical.rationale} lines={2} className="mt-3 text-xs leading-snug text-fg-muted" />
            <div className="mt-3 flex flex-wrap gap-1.5">
              {a.vertical.workType.map((wt) => (
                <Pill key={wt} tone="accent" size="xs">
                  {wt}
                </Pill>
              ))}
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:col-span-2">
            {byTeam.map(([team, tasks]) => {
              const first = [...tasks].sort((x, y) => x.due.localeCompare(y.due))[0]
              return (
                <div key={team} className="flex min-w-0 items-center gap-3 rounded-xl border border-line-subtle bg-fill-1 px-3 py-2.5">
                  <Avatar name={team} size={32} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-fg">{team}</div>
                    <div className="text-[11px] text-fg-subtle">
                      {tasks.length} task{tasks.length > 1 ? 's' : ''} · first due {fmtDate(first.due)}
                    </div>
                  </div>
                  {created && (
                    <Pill tone="success" size="xs">
                      <Bell size={10} />
                      notified
                    </Pill>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </Section>

      {/* Timeline */}
      <Section
        id="timeline"
        eyebrow="Back-plan"
        title="Timeline"
        navLabel="Timeline"
        description={deadline ? `Everything counts back from the bid closing on ${fmtDate(deadline)}.` : undefined}
        summary={
          <>
            {upcoming.map((m) => (
              <Pill key={m.milestone} tone={m.kind === 'tender' ? 'danger' : 'neutral'} className="max-w-[220px]">
                {fmtDate(m.date)} · {m.milestone}
              </Pill>
            ))}
          </>
        }
      >
        <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {timeline.map((m) => (
            <li
              key={m.milestone + m.date}
              className={`min-w-0 rounded-xl border px-3 py-2.5 ${
                m.kind === 'tender' ? 'border-tone-danger-bd/50 bg-fill-1' : m.kind === 'event' ? 'border-tone-accent-bd/50 bg-fill-1' : 'border-line-subtle bg-fill-1'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-fg-subtle">{fmtDate(m.date)}</span>
                <Pill tone={m.kind === 'tender' ? 'danger' : m.kind === 'event' ? 'accent' : 'neutral'} size="xs">
                  {m.kind}
                </Pill>
              </div>
              <div className={`mt-1 line-clamp-2 text-sm leading-snug ${m.critical ? 'font-semibold text-fg' : 'text-fg-muted'}`} title={m.milestone}>
                {m.milestone}
              </div>
              <div className="mt-1 text-[11px] text-fg-faint">{m.daysFromNow < 0 ? `${-m.daysFromNow}d ago` : m.daysFromNow === 0 ? 'today' : `in ${m.daysFromNow}d`}</div>
            </li>
          ))}
        </ol>
      </Section>

      {/* Tasks */}
      <Section
        id="tasks"
        eyebrow="Work plan"
        title={created ? `${a.tasks.length} tasks live` : `${a.tasks.length} tasks drafted`}
        navLabel="Tasks"
        defaultOpen
        description={
          created
            ? 'Click a status to advance it. Leads delegate subtasks to their teams in the main app.'
            : 'A fool-proof plan from today to submission. One click creates every task, tags the vertical head and team leads, and notifies them.'
        }
        summary={
          created ? (
            <Pill tone="mint" dot>
              {done}/{a.tasks.length} done
            </Pill>
          ) : (
            <Pill tone="neutral">{a.tasks.filter((x) => x.priority === 'critical').length} critical</Pill>
          )
        }
        actions={
          !created ? (
            <Button variant="primary" onClick={() => { setCreatedCount(0); setCreating(true) }} disabled={creating}>
              <Bell size={15} />
              {creating ? `Creating ${createdCount}/${a.tasks.length}…` : 'Create tasks & notify'}
            </Button>
          ) : t.status === 'tasks_created' ? (
            <Button variant="primary" onClick={() => { store.setStatus(id, 'submitted'); toast('Marked as submitted. Record the outcome once the department announces it.', 'ok') }}>
              <Send size={15} />
              Mark bid submitted
            </Button>
          ) : t.status === 'submitted' && !live ? (
            <Button variant="primary" onClick={() => setOutcomeOpen(true)}>
              <Trophy size={15} />
              Record outcome
            </Button>
          ) : null
        }
      >
        {!live && t.outcome && (
          <div
            className={`mb-4 flex flex-wrap items-center gap-3 rounded-xl border p-4 ${
              t.outcome.result === 'won' ? 'border-tone-success-bd bg-tone-success-bg' : t.outcome.result === 'lost' ? 'border-tone-danger-bd bg-tone-danger-bg' : 'border-line bg-fill-1'
            }`}
          >
            {t.outcome.result === 'won' ? <Trophy size={18} className="text-success-dot" /> : t.outcome.result === 'lost' ? <ThumbsDown size={18} className="text-danger-dot" /> : <CircleX size={18} className="text-fg-subtle" />}
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-fg">
                Outcome recorded: {t.outcome.result === 'won' ? 'Won' : t.outcome.result === 'lost' ? 'Lost' : 'Not submitted'}
              </div>
              {t.outcome.reason && <div className="text-xs text-fg-muted">{t.outcome.reason}</div>}
            </div>
            <span className="text-[11px] text-fg-faint">Feeds the win-rate and lessons-learned on the Pipeline board.</span>
          </div>
        )}

        <AnimatePresence>
          {outcomeOpen && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="mb-4 overflow-hidden">
              <div className="rounded-xl border border-line bg-fill-1 p-4">
                <div className="text-sm font-semibold text-fg">Record the outcome</div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {(
                    [
                      ['won', 'Won', <Trophy key="w" size={13} />],
                      ['lost', 'Lost', <ThumbsDown key="l" size={13} />],
                      ['dropped', 'Not submitted', <CircleX key="d" size={13} />],
                    ] as const
                  ).map(([v, label, icon]) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setOutcome(v)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
                        outcome === v ? 'border-brand-edge bg-brand-soft text-fg' : 'border-line bg-surface text-fg-muted hover:text-fg'
                      }`}
                    >
                      {icon}
                      {label}
                    </button>
                  ))}
                </div>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="What decided it? (L1 price gap, technical score, missing document…) — Kieth learns from this for the next similar tender."
                  className="mt-3 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-fg placeholder:text-fg-faint focus:border-brand-edge focus:outline-none focus:ring-2 focus:ring-brand-ring"
                  rows={2}
                />
                <div className="mt-3 flex gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      store.recordOutcome(id, { result: outcome, reason, recordedAt: new Date().toISOString() })
                      setOutcomeOpen(false)
                      toast('Outcome recorded.', 'ok')
                    }}
                  >
                    Save outcome
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setOutcomeOpen(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="space-y-5">
          {byTeam.map(([team, tasks]) => (
            <div key={team}>
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-fg">
                <Avatar name={team} size={18} />
                {team}
                <span className="font-mono text-[11px] text-fg-faint">{tasks.length}</span>
              </div>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {tasks.map((task) => {
                  const idx = a.tasks.findIndex((x) => x.id === task.id)
                  const isCreated = created || (creating && idx < createdCount)
                  return (
                    <TaskCard
                      key={task.id}
                      task={task}
                      created={isCreated}
                      status={created ? t.taskStatus[task.id] ?? 'todo' : undefined}
                      onCycle={() => store.setTaskStatus(id, task.id, NEXT_STATUS[t.taskStatus[task.id] ?? 'todo'])}
                    />
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </Section>

      {/* §19 */}
      <Section
        id="gonogo"
        number="19"
        title="Go / No-Go decision"
        navLabel="Go / No-Go"
        description="The factor-by-factor assessment behind the recommendation."
        summary={<VerdictBadge verdict={a.verdict} />}
      >
        <div className="flex flex-wrap items-center gap-2">
          <VerdictBadge verdict={a.verdict} size="lg" />
          <Countdown to={deadline} prefix="Bid closes · " />
        </div>
        <div className="mt-4">
          <TableWrap>
            <thead className="bg-fill-1">
              <tr>
                <th className={TH}>Factor</th>
                <th className={TH}>Assessment</th>
                <th className={TH}>Remarks</th>
              </tr>
            </thead>
            <tbody>
              {a.goNoGoFactors.map((f) => {
                const v = f.assessment.toLowerCase()
                const tone: Tone = /^(yes|strong|feasible|ready|low|good)/.test(v)
                  ? 'success'
                  : /^(no\b|not|weak|high|poor)/.test(v)
                    ? 'danger'
                    : 'warn'
                return (
                  <Row key={f.factor}>
                    <td className={`${TD} whitespace-nowrap font-medium text-fg`}>{f.factor}</td>
                    <td className={TD}>
                      <Pill tone={tone} dot>
                        {f.assessment}
                      </Pill>
                    </td>
                    <td className={`${TD} max-w-[520px] text-xs`}>
                      <Cell text={f.remarks} lines={3} />
                    </td>
                  </Row>
                )
              })}
            </tbody>
          </TableWrap>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-line-subtle bg-fill-1 p-4">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Reason for recommendation</div>
            <Clamp text={a.whyInOneParagraph} lines={3} className="mt-1.5 text-sm text-fg-muted" />
          </div>
          <div className="rounded-xl border border-line-subtle bg-fill-1 p-4">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Approved by / date</div>
            <p className="mt-1.5 text-sm italic text-fg-faint">Awaiting the vertical head's sign-off in the main app.</p>
          </div>
        </div>
      </Section>
    </div>
  )
}
