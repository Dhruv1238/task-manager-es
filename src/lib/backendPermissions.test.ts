import { describe, expect, it } from 'vitest'
import { canCreateProjectAction, canPerformWmsWorkflowAction, hasBackendCapability, hasBackendItemPermission, hasBackendModuleAccess, wmsWorkflowActorGlobalRole } from './backendPermissions'
import type { OrgStructure, Project, User } from '../types/models'
import type { Workflow } from '../types/workflow'

describe('backend effective access', () => {
  it('allows a REST super_admin to allocate using the supplied WMS project without a Firebase project snapshot', () => {
    const project = { currentStageId: 'created', status: 'in_progress' } as Project
    const workflow = {
      id: 'tender-workflow-id',
      displayName: 'Tender',
      flowType: 'collaborative',
      leadRoleName: 'Vertical Head',
      isSystemDefined: false,
      version: 1,
      updatedAt: { toMillis: () => 0 },
      updatedBy: '',
      stages: [{
        id: 'created',
        displayName: 'Project Created',
        order: 1,
        isTerminal: false,
        actions: [{
          id: 'allocate',
          label: 'Allocate to Vertical Head',
          actor: { kind: 'global_role', role: 'super_admin' },
          effect: { kind: 'assign_lead', toStage: 'allocated' },
          inputs: [{ id: 'leadUid', label: 'Choose lead', type: 'user_picker', required: true }],
        }],
      }],
    } as unknown as Workflow
    const user = { uid: 'admin-user-id', globalRole: 'user' } as User

    expect(canPerformWmsWorkflowAction(project, workflow, user, [], {} as OrgStructure, 'allocate', ['super_admin'])).toBe(true)
  })

  it('resolves workflow global-role actors from held WMS role keys', () => {
    expect(wmsWorkflowActorGlobalRole(['member', 'super_admin'])).toBe('super_admin')
    expect(wmsWorkflowActorGlobalRole(['admin'])).toBe('admin')
    expect(wmsWorkflowActorGlobalRole(['member'])).toBe('user')
  })

  it('evaluates REST workflow actors from exact WMS roles, project roles, lead, creator, and team roles', () => {
    const project = {
      id: 'space-1', currentStageId: 'stage-1', status: 'in_progress',
      leadUid: 'lead-1', createdBy: 'creator-1', teamIds: ['team-1', 'team-2'],
      roleAssignments: { reviewer: 'reviewer-1' },
    } as unknown as Project
    const user = { uid: 'actor-1', globalRole: 'user' } as User
    const team = {
      id: 'team-1', name: 'Review', leadId: 'actor-1', memberIds: ['actor-1'],
      projectIds: ['space-1'], teamRoleId: 'validator',
    } as unknown as import('../types/models').Team
    const customRoleTeam = {
      id: 'team-2', name: 'Quality', leadId: 'actor-1', memberIds: ['actor-1'],
      projectIds: ['space-1'], teamRoleId: 'quality_reviewer',
    } as unknown as import('../types/models').Team
    const org = { teamRoles: { hasCoordinator: true, hasValidator: true, hasSpecialist: true } } as OrgStructure
    const action = (id: string, actor: import('../types/workflow').StageAction['actor'], alsoAllow?: import('../types/workflow').ActorRef[]) => ({
      id, label: id, actor, ...(alsoAllow ? { alsoAllow } : {}), effect: { kind: 'transition', toStage: 'next' }, inputs: [],
    })
    const workflow = {
      id: 'wf', displayName: 'Workflow', flowType: 'collaborative', leadRoleName: 'Lead',
      isSystemDefined: false, version: 1, updatedAt: { toMillis: () => 0 }, updatedBy: '',
      stages: [{ id: 'stage-1', displayName: 'Current', order: 1, isTerminal: false, actions: [
        action('global', { kind: 'global_role', role: 'admin' }),
        action('custom-global', { kind: 'global_role', role: 'quality_admin' }),
        action('lead', { kind: 'pipeline_role', role: 'lead' }),
        action('creator', { kind: 'creator' }),
        action('project-role', { kind: 'project_role', roleId: 'reviewer' }),
        action('team-role', { kind: 'team_role', role: 'validator', member: 'lead' }),
        action('custom-team-role', { kind: 'team_role', role: 'quality_reviewer', member: 'lead' }),
        action('also-allow', { kind: 'team_role', role: 'coordinator', member: 'lead' }, [{ kind: 'global_role', role: 'admin' }]),
      ] }],
    } as unknown as Workflow

    const projectTeams = [team, customRoleTeam]
    expect(canPerformWmsWorkflowAction(project, workflow, user, projectTeams, org, 'global', ['admin'])).toBe(true)
    expect(canPerformWmsWorkflowAction(project, workflow, user, projectTeams, org, 'global', ['super_admin'])).toBe(false)
    expect(canPerformWmsWorkflowAction(project, workflow, user, projectTeams, org, 'custom-global', ['quality_admin'])).toBe(true)
    expect(canPerformWmsWorkflowAction(project, workflow, user, projectTeams, org, 'custom-global', ['admin'])).toBe(false)
    expect(canPerformWmsWorkflowAction(project, workflow, { ...user, uid: 'lead-1' }, projectTeams, org, 'lead', [])).toBe(true)
    expect(canPerformWmsWorkflowAction(project, workflow, { ...user, uid: 'creator-1' }, projectTeams, org, 'creator', [])).toBe(true)
    expect(canPerformWmsWorkflowAction(project, workflow, { ...user, uid: 'reviewer-1' }, projectTeams, org, 'project-role', [])).toBe(true)
    expect(canPerformWmsWorkflowAction(project, workflow, user, projectTeams, org, 'team-role', [])).toBe(true)
    expect(canPerformWmsWorkflowAction(project, workflow, user, projectTeams, org, 'custom-team-role', [])).toBe(true)
    expect(canPerformWmsWorkflowAction(project, workflow, user, projectTeams, org, 'also-allow', ['admin'])).toBe(true)
  })

  it('shows project creation from space_create capability even when allowed is null', () => {
    const access = { permissions: [{
      key: 'portal:work:space_create', capability: true, held: true,
      scopes: ['TENANT'], reason: null, allowed: null,
    }] }
    expect(canCreateProjectAction(true, access, false)).toBe(true)
    expect(hasBackendModuleAccess(access, 'projects', 'create')).toBe(true)
  })

  it('hides project creation when space_create is false or absent', () => {
    expect(canCreateProjectAction(true, {
      permissions: [{ key: 'portal:work:space_create', capability: false, held: true, allowed: null }],
    }, true)).toBe(false)
    expect(canCreateProjectAction(true, { permissions: [] }, true)).toBe(false)
    expect(canCreateProjectAction(true, null, true)).toBe(false)
  })

  it('keeps Firebase project creation role checks in Firebase mode only', () => {
    const access = { permissions: [{ key: 'portal:work:space_create', capability: false }] }
    expect(canCreateProjectAction(false, access, true)).toBe(true)
    expect(canCreateProjectAction(false, access, false)).toBe(false)
    expect(canCreateProjectAction(true, access, true)).toBe(false)
  })

  it('separates project-workflow read from workflow management', () => {
    const reader = { permissions: [{ key: 'portal:work:space_view', capability: true }] }
    expect(hasBackendModuleAccess(reader, 'workflows', 'view')).toBe(true)
    expect(hasBackendModuleAccess(reader, 'workflows', 'create')).toBe(false)
    expect(hasBackendModuleAccess(reader, 'workflows', 'update')).toBe(false)

    const manager = { permissions: [{ key: 'portal:work:workflow_manage', capability: true }] }
    expect(hasBackendModuleAccess(manager, 'workflows', 'view')).toBe(false)
    expect(hasBackendModuleAccess(manager, 'workflows', 'create')).toBe(true)
    expect(hasBackendModuleAccess(manager, 'workflows', 'update')).toBe(true)
  })

  it('uses capability for general visibility regardless of held or allowed', () => {
    expect(hasBackendCapability({ permissions: [{ key: 'portal:work:space_view', capability: true, held: false, allowed: false }] }, 'space_view')).toBe(true)
    expect(hasBackendCapability({ permissions: [{ key: 'portal:work:space_view', capability: true, held: false, allowed: null }] }, 'space_view')).toBe(true)
    expect(hasBackendCapability({ permissions: [{ key: 'portal:work:space_view', capability: false, held: true, allowed: true }] }, 'space_view')).toBe(false)
  })

  it('allows global controls from capability without requiring a grant or scope', () => {
    const access = { permissions: [{
      key: 'portal:work:role_assign', capability: true, held: true,
      scopes: [], allowed: null,
    }] }
    expect(hasBackendCapability(access, 'role_assign')).toBe(true)
    expect(hasBackendModuleAccess(access, 'teams', 'create')).toBe(true)
    expect(hasBackendModuleAccess(access, 'teams', 'update')).toBe(true)
  })

  it('does not treat held alone as capability', () => {
    expect(hasBackendCapability({ permissions: [{
      key: 'portal:work:role_assign', capability: false, held: true, scopes: ['TENANT'],
    }] }, 'role_assign')).toBe(false)
  })

  it('separates read-only team/member visibility from team management permissions', () => {
    const readOnly = { permissions: [{ key: 'portal:work:team_view', capability: true }] }
    expect(hasBackendModuleAccess(readOnly, 'teams', 'view')).toBe(true)
    expect(hasBackendModuleAccess(readOnly, 'members', 'view')).toBe(true)
    expect(hasBackendModuleAccess(readOnly, 'teams', 'create')).toBe(false)
    expect(hasBackendModuleAccess(readOnly, 'teams', 'update')).toBe(false)
    expect(hasBackendCapability(readOnly, 'role_assign')).toBe(false)

    const manager = { permissions: [{ key: 'portal:work:role_assign', capability: true }] }
    expect(hasBackendModuleAccess(manager, 'teams', 'view')).toBe(true)
    expect(hasBackendModuleAccess(manager, 'teams', 'create')).toBe(true)
    expect(hasBackendModuleAccess(manager, 'teams', 'update')).toBe(true)
    expect(hasBackendCapability(manager, 'role_assign')).toBe(true)
  })

  it('requires item-level allowed for task-specific permissions', () => {
    const access = { permissions: [
      { key: 'portal:work:item_update', capability: true, held: false, allowed: false },
      { key: 'portal:work:item_transition', capability: true, allowed: true },
    ] }
    expect(hasBackendCapability(access, 'item_update')).toBe(true)
    expect(hasBackendItemPermission(access, 'item_update')).toBe(false)
    expect(hasBackendItemPermission(access, 'item_transition')).toBe(true)
  })

  it('maps only documented module actions and denies unknown operations', () => {
    const access = { permissions: [{ key: 'portal:work:item_create', capability: true, allowed: null }] }
    expect(hasBackendModuleAccess(access, 'tasks', 'create')).toBe(true)
    expect(hasBackendModuleAccess(access, 'reports', 'view')).toBe(false)
    expect(hasBackendModuleAccess(access, 'projects', 'delete')).toBe(false)
  })

  it('accepts either documented WMS report capability for report visibility', () => {
    expect(hasBackendCapability({ permissions: [{ key: 'portal:work:report_view', capability: true }] }, 'report_view')).toBe(true)
    expect(hasBackendCapability({ permissions: [{ key: 'app:app_work:report_view', capability: true }] }, 'report_view')).toBe(true)
    expect(hasBackendCapability({ permissions: [{ key: 'app:app_work:report_view', capability: false }] }, 'report_view')).toBe(false)
  })
})
