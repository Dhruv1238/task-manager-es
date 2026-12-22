import { describe, expect, it } from 'vitest'
import { defaultWorkflowId, isValidWmsWorkflowSelection, selectWorkflowSource } from './workflowReadModel'
import type { Workflow } from '../types/workflow'

const workflow = { id: '3e1bafc7-9476-427e-9e2d-62209e21f8f4' } as Workflow

describe('workflow read model selection', () => {
  it('does not fall back to Firebase workflows in REST mode', () => {
    expect(selectWorkflowSource(true, null, workflow)).toBeNull()
    expect(selectWorkflowSource(false, null, workflow)).toBe(workflow)
  })

  it('uses the WMS default only and preserves Firebase first-active fallback', () => {
    expect(defaultWorkflowId(true, null, ['wms-active'])).toBeNull()
    expect(defaultWorkflowId(true, 'wms-default', ['wms-active'])).toBe('wms-default')
    expect(defaultWorkflowId(false, null, ['firebase-active'])).toBe('firebase-active')
  })

  it('requires a valid selected WMS workflow and completed error-free loading before submission', () => {
    expect(isValidWmsWorkflowSelection(workflow, false, null)).toBe(true)
    expect(isValidWmsWorkflowSelection(null, false, null)).toBe(false)
    expect(isValidWmsWorkflowSelection(workflow, true, null)).toBe(false)
    expect(isValidWmsWorkflowSelection(workflow, false, 'WMS unavailable')).toBe(false)
    expect(isValidWmsWorkflowSelection({ ...workflow, id: 'firebase-workflow-id' }, false, null)).toBe(false)
  })
})
