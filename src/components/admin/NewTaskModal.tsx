import { useEffect, useMemo, useRef, useState } from 'react'
import { FirebaseError } from 'firebase/app'
import { Timestamp } from 'firebase/firestore'
import Modal from '../ui/Modal'
import TeamPicker from '../ui/TeamPicker'
import UserPicker from '../ui/UserPicker'
import { useAuth } from '../../contexts/AuthContext'
import { useFeature } from '../../contexts/AppConfigContext'
import { useAllTeams } from '../../hooks/useAllTeams'
import { useAllUsers } from '../../hooks/useAllUsers'
import { addTeamTask } from '../../lib/firestore'
import { KIND_STYLES } from '../../lib/taskKind'
import EstimateFields from '../tasks/EstimateFields'
import { EMPTY_ESTIMATE, draftError, draftToMinutes, type EstimateDraft } from '../../lib/estimateDraft'
import type { TaskKind, TaskPriority, WorkType } from '../../types/models'
import { createBackendWorkItem, listBackendWorkItemTypes } from '../../lib/backendApi'

interface Props {
  open: boolean
  onClose: () => void
  projectId: string
  projectTitle: string
  // When provided, the form starts pinned to this team (existing v1 callers).
  // When omitted (e.g., VH adding tasks from the project page), the user picks via template.
  teamId?: string
  teamName?: string
}

function friendlyError(err: unknown): string {
  if (err instanceof FirebaseError) return err.message
  return err instanceof Error ? err.message : 'Something went wrong.'
}

const PRIORITIES: { value: TaskPriority; label: string; cls: string }[] = [
  { value: 'low', label: 'Low', cls: 'text-fg-muted' },
  { value: 'medium', label: 'Medium', cls: 'text-tone-warn-fg' },
  { value: 'high', label: 'High', cls: 'text-tone-danger-fg' },
]

const CUSTOM = 'custom' as const

// Top-level items can be an Epic, Story, or Task. Subtasks are never created
// here — they're added under a parent, where the tier is derived automatically.
const TOP_LEVEL_KINDS: TaskKind[] = ['epic', 'story', 'task']

export default function NewTaskModal({
  open,
  onClose,
  projectId,
  projectTitle,
  teamId: initialTeamId,
  teamName: initialTeamName,
}: Props) {
  const { user, profile } = useAuth()
  const hierarchyOn = useFeature('taskHierarchy')
  const { teams } = useAllTeams()
  const { users } = useAllUsers()
  const createRequestKey = useRef<string | null>(null)

  const [templateCode, setTemplateCode] = useState<WorkType | typeof CUSTOM>(CUSTOM)
  const [teamId, setTeamId] = useState<string | null>(initialTeamId ?? null)
  const [assigneeId, setAssigneeId] = useState<string | null>(null)
  const [kind, setKind] = useState<TaskKind>('task')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<TaskPriority>('medium')
  const [dueDate, setDueDate] = useState('')
  const [estimate, setEstimate] = useState<EstimateDraft>(EMPTY_ESTIMATE)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      createRequestKey.current = null
      setTemplateCode(CUSTOM)
      setTeamId(initialTeamId ?? null)
      setAssigneeId(null)
      setKind('task')
      setTitle('')
      setDescription('')
      setPriority('medium')
      setDueDate('')
      setEstimate(EMPTY_ESTIMATE)
      setError(null)
      setSubmitting(false)
    }
  }, [open, initialTeamId])

  const teamById = useMemo(() => {
    const m = new Map<string, (typeof teams)[number]>()
    for (const t of teams) m.set(t.id, t)
    return m
  }, [teams])

  const userById = useMemo(() => {
    const m = new Map<string, (typeof users)[number]>()
    for (const u of users) m.set(u.uid, u)
    return m
  }, [users])

  const selectedTeam = teamId ? teamById.get(teamId) : undefined
  // Eligible assignees = team lead + members; fed to UserPicker as includeUids.
  const teamLeadId = selectedTeam?.leadId
  const selectedTeamMemberIds = selectedTeam?.memberIds
  const teamMemberUids = useMemo(
    () => Array.from(new Set([teamLeadId, ...(selectedTeamMemberIds ?? [])].filter((id): id is string => Boolean(id)))),
    [teamLeadId, selectedTeamMemberIds],
  )

  async function handleSubmit() {
    if (!user) return
    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setError('Task title is required.')
      return
    }
    if (!teamId) {
      setError('Pick a team for this task.')
      return
    }
    const team = teamById.get(teamId)
    if (!team) {
      setError('Selected team not found.')
      return
    }
    if (team.status === 'deactivated') {
      setError('This team is deactivated. Choose an active team to create a task.')
      return
    }
    const estimateProblem = draftError(estimate)
    if (estimateProblem) {
      setError(`Estimate: ${estimateProblem}`)
      return
    }
    setError(null)
    setSubmitting(true)
    try {
      const assignee = assigneeId ? userById.get(assigneeId) : undefined
      const backendToken = localStorage.getItem('es_access_token')
      if (backendToken) {
        const types = await listBackendWorkItemTypes(backendToken)
        const desired = (hierarchyOn ? kind : 'task').toLowerCase()
        const type = types.find((candidate) => String(candidate.key ?? candidate.name ?? '').toLowerCase() === desired)
        if (!type?.id) throw new Error(`WMS has no configured work item type for "${desired}". Add a matching type in the backend first.`)
        await createBackendWorkItem(backendToken, {
          spaceId: projectId,
          typeId: type.id,
          title: trimmedTitle,
          description: description.trim(),
          priority: priority === 'high' ? 3 : priority === 'low' ? 1 : 2,
          ...(dueDate ? { dueAt: new Date(dueDate).toISOString() } : {}),
          ...(teamId ? { teamId } : {}),
          ...(assigneeId ? { assigneeUserId: assigneeId } : {}),
          estimateMinutes: draftToMinutes(estimate),
          idempotencyKey: createRequestKey.current ?? (createRequestKey.current = crypto.randomUUID()),
        })
        createRequestKey.current = null
        onClose()
        return
      }
      await addTeamTask({
        projectId,
        teamId,
        projectTitle,
        teamName: team.name,
        title: trimmedTitle,
        description: description.trim(),
        priority,
        dueDate: dueDate ? Timestamp.fromDate(new Date(dueDate)) : undefined,
        estimateMinutes: draftToMinutes(estimate),
        createdBy: user.uid,
        actorName: profile?.displayName ?? user.email ?? 'User',
        workType: templateCode === CUSTOM ? undefined : templateCode,
        assigneeId: assignee?.uid ?? null,
        assigneeName: assignee?.displayName ?? null,
        kind: hierarchyOn ? kind : 'task',
      })
      onClose()
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setSubmitting(false)
    }
  }

  const inputCls =
    'w-full rounded-lg border border-line bg-fill-2 px-4 py-3 text-fg placeholder:text-fg-faint outline-none transition focus:border-brand-edge focus:bg-fill-3 focus:ring-2 focus:ring-brand-ring'
  const canSubmit = !!title.trim() && !!teamId && selectedTeam?.status !== 'deactivated' && !submitting

  const description2 = initialTeamName
    ? `Adding a task to ${initialTeamName}.`
    : `Define the work, pick who owns it, and set when it's due.`

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New task"
      description={description2}
      size="lg"
      closeOnBackdrop={!submitting}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          e.stopPropagation()
          void handleSubmit()
        }}
        className="space-y-5"
        noValidate
      >

        {hierarchyOn && (
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-fg-muted">Type</label>
            <div className="flex gap-2">
              {TOP_LEVEL_KINDS.map((k) => {
                const active = kind === k
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKind(k)}
                    className={`flex-1 rounded-lg border px-3 py-2.5 text-sm font-medium transition ${
                      active
                        ? 'border-brand-edge bg-brand-soft text-fg'
                        : 'border-line bg-fill-2 text-fg-muted hover:bg-fill-4'
                    }`}
                  >
                    {KIND_STYLES[k].label}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="task-title" className="text-sm font-medium text-fg-muted">
            Title
          </label>
          <input
            id="task-title"
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ship the new homepage hero"
            autoComplete="off"
            className={inputCls}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="task-description" className="text-sm font-medium text-fg-muted">
            Description <span className="font-normal text-fg-subtle">(optional)</span>
          </label>
          <textarea
            id="task-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What does 'done' look like?"
            rows={3}
            className={`${inputCls} resize-none`}
          />
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="task-team" className="text-sm font-medium text-fg-muted">
              Team
            </label>
            {/* Existing task creation permits any active organization team; it does not scope choices to project.teamIds. */}
            <TeamPicker
              id="task-team"
              value={teamId}
              onChange={(next) => {
                setTeamId(next)
                // Reset assignee when team changes — old member may not belong to the new team.
                setAssigneeId(null)
              }}
              placeholder="Search teams…"
            />
            {selectedTeam?.status === 'deactivated' && (
              <p className="text-xs text-tone-warn-fg">
                This team is inactive. Choose an active team to create a task.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="task-assignee" className="text-sm font-medium text-fg-muted">
              Assignee <span className="font-normal text-fg-subtle">(optional)</span>
            </label>
            {teamId ? (
              <UserPicker
                id="task-assignee"
                mode="single"
                value={assigneeId}
                onChange={setAssigneeId}
                placeholder="Search team members…"
                includeUids={teamMemberUids}
              />
            ) : (
              <div className="flex w-full items-center rounded-lg border border-line bg-card px-3 py-2.5 text-sm text-fg-faint">
                Pick a team first
              </div>
            )}
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-fg-muted">Priority</label>
            <div className="flex gap-2">
              {PRIORITIES.map((p) => {
                const active = priority === p.value
                return (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => setPriority(p.value)}
                    className={`flex-1 rounded-lg border px-3 py-2.5 text-sm font-medium capitalize transition ${
                      active
                        ? 'border-brand-edge bg-brand-soft text-fg'
                        : `border-line bg-fill-2 ${p.cls} hover:bg-fill-4`
                    }`}
                  >
                    {p.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="task-due" className="text-sm font-medium text-fg-muted">
              Due date <span className="font-normal text-fg-subtle">(optional)</span>
            </label>
            <input
              id="task-due"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className={`${inputCls} scheme-dark`}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="task-estimate-hours" className="text-sm font-medium text-fg-muted">
            Estimate <span className="font-normal text-fg-subtle">(optional) · how long should this take?</span>
          </label>
          <EstimateFields idPrefix="task-estimate" value={estimate} onChange={setEstimate} disabled={submitting} />
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-4 py-3 text-sm text-tone-danger-fg"
          >
            {error}
          </div>
        )}

        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="flex-1 rounded-lg border border-line bg-fill-2 px-4 py-3 text-sm font-medium text-fg-muted transition hover:bg-fill-4 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="flex-1 rounded-lg bg-brand-gradient px-4 py-3 text-sm font-medium text-white shadow-lg shadow-purple-900/40 transition hover-brand-gradient disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <span className="inline-flex items-center justify-center gap-2">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-white" />
                Creating…
              </span>
            ) : (
              'Create task'
            )}
          </button>
        </div>
      </form>
    </Modal>
  )
}
