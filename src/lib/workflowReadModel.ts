import type { Workflow } from '../types/workflow'

const WMS_WORKFLOW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function selectWorkflowSource<T>(backendMode: boolean, wmsValue: T, firebaseValue: T): T {
  return backendMode ? wmsValue : firebaseValue
}

export function isValidWmsWorkflowSelection(workflow: Workflow | null, loading: boolean, error: string | null): boolean {
  return Boolean(workflow && WMS_WORKFLOW_ID.test(workflow.id) && !loading && !error)
}

export function defaultWorkflowId(backendMode: boolean, configuredId: string | null, activeIds: string[]): string | null {
  return configuredId ?? (backendMode ? null : activeIds[0] ?? null)
}
