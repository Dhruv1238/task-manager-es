import { useEffect, useMemo, useState } from 'react'
import {  onSnapshot } from 'firebase/firestore'
import { tenantDoc } from '../lib/firestore'
import { isReviewStatus, isTerminal } from '../lib/taskStatus'
import { useAuth } from '../contexts/AuthContext'
import type { Task, Team } from '../types/models'
import { getEffectiveAccess } from '../lib/backendApi'
import { hasBackendCapability, hasBackendItemPermission } from '../lib/backendPermissions'
import { BackendHttpError } from '../lib/backendApi'

export interface TaskPermissions {
  isAssignee: boolean
  isReviewer: boolean
  isTeamLead: boolean
  canSubmitForReview: boolean
  canDecideReview: boolean
  can: (permission: string) => boolean
  accessError: 'permission-denied' | 'unavailable' | null
  loading: boolean
}

// Permissions for task-level review actions (delta §6.6).
// canSubmitForReview — assignee or team lead, on a pre-review task (not
//                      terminal, not already in the pipeline, not past it).
// canDecideReview    — I am task.reviewerId, OR a team lead override, while
//                      the task is in any review status (in_review / in_uat).
export function useTaskPermissions(task: Task | null | undefined): TaskPermissions {
  const { profile, backendAccess } = useAuth()
  const [team, setTeam] = useState<Team | null>(null)
  const [itemAccessState, setItemAccessState] = useState<{ taskId: string; access: Record<string, unknown> | null; error: 'permission-denied' | 'unavailable' | null } | null>(null)
  const accessToken = localStorage.getItem('es_access_token')
  const itemAccess = itemAccessState && itemAccessState.taskId === task?.id ? itemAccessState.access : null
  const accessLoading = Boolean(accessToken && task?.id && itemAccessState?.taskId !== task.id)
  const [loading, setLoading] = useState<boolean>(Boolean(task?.teamId))

  useEffect(() => {
    if (accessToken) {
      let cancelled = false
      queueMicrotask(() => {
        if (!cancelled) {
          setTeam(null)
          setLoading(false)
        }
      })
      return () => { cancelled = true }
    }
    if (!task?.teamId) {
      setTeam(null)
      setLoading(false)
      return
    }
    setLoading(true)
    return onSnapshot(tenantDoc('teams', task.teamId), (snap) => {
      setTeam(snap.exists() ? ({ id: snap.id, ...snap.data() } as Team) : null)
      setLoading(false)
    })
  }, [task?.teamId, accessToken])

  useEffect(() => {
    const token = accessToken
    if (!token || !task?.id) return
    const relevantRights = ['item_view', 'item_create', 'item_update', 'item_assign', 'item_transition', 'item_delete', 'item_estimate', 'comment_create', 'timelog_write']
    if (!relevantRights.some((right) => hasBackendCapability(backendAccess, right))) {
      let cancelled = false
      queueMicrotask(() => {
        if (!cancelled) setItemAccessState({ taskId: task.id, access: null, error: null })
      })
      return () => { cancelled = true }
    }
    let cancelled = false
    void getEffectiveAccess(token, task.id).then((access) => {
      if (!cancelled) setItemAccessState({ taskId: task.id, access, error: null })
    }).catch((error: unknown) => {
      if (!cancelled) setItemAccessState({
        taskId: task.id,
        access: null,
        error: error instanceof BackendHttpError && error.status === 403 ? 'permission-denied'
          : error instanceof BackendHttpError && error.status === 404 ? 'unavailable' : null,
      })
    })
    return () => { cancelled = true }
  }, [task?.id, accessToken, backendAccess])

  return useMemo<TaskPermissions>(() => {
    const uid = profile?.uid ?? null
    const isAssignee = Boolean(uid && task && task.assigneeId === uid)
    const isReviewer = Boolean(uid && task && task.reviewerId === uid)
    const isTeamLead = Boolean(uid && team && team.leadId === uid)

    const backendMode = Boolean(localStorage.getItem('es_access_token'))
    const can = (permission: string) => !backendMode || (
      hasBackendCapability(backendAccess, permission) && hasBackendItemPermission(itemAccess, permission)
    )
    const canSubmitForReview = Boolean(
      task &&
        can('item_transition') &&
        !isTerminal(task.status) &&
        !isReviewStatus(task.status) &&
        // ready_for_prod is post-review — nothing left to submit.
        task.status !== 'ready_for_prod' &&
        (backendMode || isAssignee || isTeamLead),
    )
    const canDecideReview = Boolean(
      task && can('item_transition') && isReviewStatus(task.status) && (backendMode || isReviewer || isTeamLead),
    )

    return {
      isAssignee,
      isReviewer,
      isTeamLead,
      canSubmitForReview,
      canDecideReview,
      can,
      accessError: itemAccessState && itemAccessState.taskId === task?.id ? itemAccessState.error : null,
      loading: loading || accessLoading,
    }
  }, [profile, task, team, loading, itemAccess, accessLoading, backendAccess, itemAccessState])
}
