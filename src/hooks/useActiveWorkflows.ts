import { useMemo } from 'react'
import { useAppConfigContext } from '../contexts/AppConfigContext'
import { selectWorkflowSource } from '../lib/workflowReadModel'
import type { Workflow } from '../types/workflow'

export function useActiveWorkflows(): { workflows: Workflow[]; loading: boolean; error: string | null } {
  const context = useAppConfigContext()
  const workflowRegistry = selectWorkflowSource(context.backendMode, context.backendWorkflowRegistry, context.workflowRegistry)
  const workflowsById = selectWorkflowSource(context.backendMode, context.backendWorkflowsById, context.workflowsById)
  const workflows = useMemo(() => {
    const out: Workflow[] = []
    for (const id of workflowRegistry.activeWorkflowIds) {
      const workflow = workflowsById[id]
      if (workflow) out.push(workflow)
    }
    return out
  }, [workflowRegistry, workflowsById])
  const allLoaded = workflowRegistry.activeWorkflowIds.every((id) => workflowsById[id])
  return {
    workflows,
    loading: context.backendMode ? context.backendWorkflowLoading : context.refreshing || !allLoaded,
    error: context.backendMode ? context.backendWorkflowError : null,
  }
}
