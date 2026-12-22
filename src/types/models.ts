import { Timestamp } from 'firebase/firestore'
import type { ProjectHistoryEvent, Workflow } from './workflow'
import type { HierarchyLevel, OutcomeLogEntry, RoleDef } from './v2'

// Re-exported so legacy consumers of models.ts pick up the new event types
// from a single import site.
export type {
  ProjectHistoryEvent,
  StageEvent,
  WorkflowAssignmentEvent,
  WorkflowChangeEvent,
} from './workflow'

export type GlobalRole = 'super_admin' | 'admin' | 'horizontal_lead' | 'user'

// Tender outcome status. Default 'in_progress' is implicit "no outcome yet".
// The remaining values capture the lifecycle state of the pitch. 'awarded' is
// a positive milestone but not terminal — the project then runs to 'completed'
// once delivery wraps up.
export type ProjectStatus =
  | 'in_progress'
  | 'submitted'
  | 'not_submitted'
  | 'awarded'
  | 'completed'
  | 'lost'
  | 'on_hold'
  // Simple-mode terminal state (Client B): work parked or filed away without a
  // tender-style outcome. Counts as closed.
  | 'archived'

// Persisted on tasks/{id}.status. The 5 legacy ids are shared by both status
// sets (no migration); the 4 tech-only ids (dev_done, in_uat, ready_for_prod,
// cancelled) are only offered while features.techTaskStatuses is on, but docs
// holding them must render forever regardless of the flag. Display order,
// labels, colours and the open/active/blocked/terminal categories live in
// src/lib/taskStatus.ts — never hardcode a status list outside that module.
export type TaskStatus =
  | 'todo'
  | 'in_progress'
  | 'blocked'
  | 'dev_done'
  | 'in_review'
  | 'in_uat'
  | 'ready_for_prod'
  | 'done'
  | 'cancelled'

export type TaskPriority = 'low' | 'medium' | 'high'

/**
 * @deprecated Phase 1 generalizes work types to a tenant-configured string[]
 * on Team.workTypes. The enum is retained for legacy Task.workType reads and
 * the seedTender.ts bootstrap; remove in phase 2.
 */
export type WorkType = 'CS' | 'CT' | '2D' | '3D' | 'VE'

// Org-structure role a team can play. Resolved per-tenant via /config/orgStructure
// and read from team.teamRoleId. Null means uncategorized — the team participates
// in v1 surfaces but not in role-specific workflow gates.
export type TeamRoleId = 'coordinator' | 'validator' | 'specialist'

export interface User {
  uid: string
  /** Internal WMS principal ID; use only for PATCH /principals/{id}. */
  backendPrincipalId?: string
  /** UPS profile row ID; distinct from the UMS user identity and WMS principal. */
  profileId?: string
  /** Original WMS lifecycle status when this user came from REST. */
  backendStatus?: 'ACTIVE' | 'SUSPENDED' | 'DELETED' | string
  email: string
  displayName: string
  photoURL?: string
  globalRole: GlobalRole
  teamIds: string[]
  // Phase 3.6: explicit hierarchy-role assignment (RoleDef ids from
  // orgStructure.roleHierarchy), set from the Members / Roles pages. Unioned with
  // the legacy globalRole bridge in effectivePermissions.heldRoles. Optional →
  // existing users and sandbox personas (no roleIds) are unaffected.
  roleIds?: string[]
  tempPassword?: string
  createdBy?: string
  createdAt: Timestamp
  // Per-project "last opened the chat" high-water marks. Compared against
  // project.chatLastMessageAt to render unread dots on the projects list and to
  // compute the in-project unread count.
  chatLastReadAt?: { [projectId: string]: Timestamp }
  // Per-project "last opened the project" high-water marks for the corrigendum
  // section — compared against project.corrigendumLastUploadAt for the unread badge.
  corrigendumSeenAt?: { [projectId: string]: Timestamp }
  // Discord-style per-type notification opt-outs (features.notifications). A
  // missing key means opted IN — the bell filters by these at display time.
  notificationPrefs?: {
    mention?: boolean
    assignment?: boolean
    statusUpdate?: boolean
    // Being given a project role (or the project lead slot) on a project.
    roleAssignment?: boolean
  }
  // Account activation state. Optional → a missing field means active (no
  // backfill of existing docs required). A 'deactivated' user is bounced at
  // sign-in (AuthContext) and denied all data by the isActive() Firestore rule.
  status?: 'active' | 'deactivated'
  deactivatedAt?: Timestamp
  deactivatedBy?: string
  reactivatedAt?: Timestamp
}

export interface Team {
  /** Application team ID; maps to WMS principal.externalSubject in REST mode. */
  id: string
  /** Internal WMS principal ID, used only on `/principals/{id}` PATCH routes. */
  backendPrincipalId?: string
  name: string
  description?: string
  // Missing means active for teams created before status tracking was added.
  status?: 'active' | 'deactivated'
  deactivatedAt?: Timestamp
  deactivatedBy?: string
  reactivatedAt?: Timestamp
  leadId: string
  memberIds: string[]
  projectIds: string[]
  createdAt: Timestamp
  createdBy: string
  /**
   * @deprecated Phase 1 replaces `kind` with `teamRoleId` resolved through
   * /config/orgStructure. Retained on existing docs for the migration window;
   * application code stops reading it after phase 1 ships.
   */
  kind?: 'department' | 'horizontal'
  /**
   * @deprecated Phase 1 generalizes the single workType into workTypes: string[].
   * Backfilled by the migration; new writes should use workTypes.
   */
  workType?: WorkType
  // Phase 1: org-structure role this team plays. Null = uncategorized.
  // Resolved by src/lib/orgResolver.ts together with /config/orgStructure.
  /** WMS team-role ids are template-defined strings; Firebase uses TeamRoleId values. */
  teamRoleId?: string | null
  // Phase 1: work types this team specializes in. Empty unless teamRoleId === 'specialist'.
  // Free-form tenant-defined strings (e.g. '2D', '3D', 'Video', 'Copy').
  workTypes?: string[]
}

export interface Project {
  id: string
  /** WMS project version used by project workflow action requests. */
  backendProjectVersion?: number
  title: string
  description: string
  // ─── Owner retirement (Phase 2d) ─────────────────────────────────────────
  // Legacy projects carry ownerId; new projects stop writing it. Readers treat
  // it as optional and prefer `createdBy`. The `creator` workflow actor resolves
  // to `createdBy ?? ownerId`.
  ownerId?: string
  // Always written. The user who created the project. Retains a baseline
  // capability (edit fields / set status / reassign roles on their own project)
  // alongside admins and any project-role holder.
  createdBy: string
  // Phase 2d: widened from the fixed 8-value union to a string so
  // author-configured statuses (workflow.statusOptions[].id) are storable.
  // ProjectStatus stays the canonical-value type for seeds, legacy data, and
  // isProjectClosed()'s closing set. Resolve display via resolveStatusDisplay().
  status: ProjectStatus | string
  // Denormalized lowercase title for sorting and legacy access-scoped prefix search (Projects list +
  // ProjectPicker). Written at creation and recomputed by updateProjectDetails
  // on rename — must stay in sync with `title` or search/sort silently drops it.
  titleLower?: string
  deadline?: Timestamp
  teamIds: string[]
  // Denormalized visibility array (Phase 2d redefinition): role-holder uids ∪
  // teamIds ∪ createdBy. Powers the non-admin `array-contains-any` query on the
  // projects list and ProjectPicker. Recomputed via computeAccessKeys() on every
  // role/team change. Legacy docs hold [ownerId, ...teamIds]; both shapes match
  // the same query.
  accessKeys?: string[]
  attachments?: Attachment[]
  createdAt: Timestamp
  updatedAt: Timestamp
  // ─── Workflow-driven fields (Phase 2a+) ──────────────────────────────────
  // The workflow this project is pinned to. Every project carries one — the
  // basic workflow is the implicit default for tenants with no other active
  // workflow. Kept as a denormalized convenience for Firestore queries; the
  // authoritative source for stage/action/role info is `pinnedWorkflow`.
  workflowId: string
  workflowVersionId?: string
  workflowVersionNo?: number
  // Phase 2c: snapshot of the workflow doc at project creation time. Once set,
  // never updated — workflow edits never affect in-flight projects. All
  // workflow readers (StageBanner, ActionModal, etc.) prefer this over
  // re-fetching /workflows/{workflowId}. Optional only for legacy projects
  // created before 2c; the dev-only backfill (lib/migratePinnedWorkflow.ts)
  // populates it everywhere before client handoff.
  pinnedWorkflow?: Workflow
  // Stable string id of the project's current stage in the workflow doc.
  currentStageId: string
  // Discriminated-union timeline of every event in the project's lifecycle.
  // First event is always `{ kind: 'workflow_assignment' }` written at
  // creation; subsequent events are `{ kind: 'stage' }` for transitions. See
  // src/types/workflow.ts for the ProjectHistoryEvent shape.
  projectHistory: ProjectHistoryEvent[]
  // ─── Pipeline-role pinned user (collaborative + individual flows) ────────
  // Absent on basic-flow projects (no lead concept). Set by the
  // `assign_lead` effect; cleared by `clear_lead`.
  leadUid?: string | null
  iterationCount?: number
  escalationCount?: number
  // ─── Collaborative-flow denormalisations ─────────────────────────────────
  // Carry collab-only metadata. Present on collab projects only; the new
  // project form gates their visibility on flowType, and ProjectDetail reads
  // them defensively (optional).
  submissionDate?: Timestamp
  // True when submissionDate carries a meaningful time-of-day (stored as a local
  // instant). Absent/false → date-only, stored at UTC midnight — format with
  // timeZone:'UTC'. Lets the submission deadline optionally include a time.
  submissionHasTime?: boolean
  presentationDate?: Timestamp
  // ─── Project roles + custom fields (Phase 2d) ────────────────────────────
  // Maps workflow.projectRoles[].id → assigned uid (single role) or uid[]
  // (multiple role). Absent on legacy projects. Canonical source for "who holds
  // role X"; accessKeys is recomputed from this ∪ teamIds ∪ createdBy.
  roleAssignments?: Record<string, string | string[]>
  // Maps workflow.projectFields.customFields[].id → stored value. Untyped at the
  // Firestore layer; readers coerce per the field's declared CustomFieldType
  // (select → option id, multiSelect → option id[], user → uid).
  fields?: Record<string, unknown>
  // Latest status-update note (mirrors the most recent set_status payload on
  // projectHistory). Convenience for rendering pill subtitles without
  // scanning history.
  statusNote?: string
  // Lead's eligibility assessment, captured on accept. Mirrors the latest
  // eligibility payload on projectHistory so the banner / status modal can
  // surface it without timeline traversal.
  eligibilityNote?: string
  // Chat: denormalized "latest activity" timestamp, bumped in the same writeBatch
  // as every chat mutation so the projects-list unread dot needs zero extra reads.
  chatLastMessageAt?: Timestamp
  // High-water mark for the corrigendum attachments section — bumped on every
  // corrigendum upload; drives the per-user unread badge on the project list.
  corrigendumLastUploadAt?: Timestamp
  // ─── Phase 3 additions (additive; legacy readers ignore) ─────────────────
  // Append-only log of outcome selections, written by executeOutcome. The v2
  // analogue of projectHistory stage events for branching rules.
  outcomeLog?: OutcomeLogEntry[]
  // Per-stage entry timestamps, stamped on each transition → enables
  // time-in-stage / funnel analytics without scanning projectHistory.
  stageEnteredAt?: Record<string, Timestamp>
  // ─── Created by an external system (additive; absent on every project made
  // in this app) ───────────────────────────────────────────────────────────
  // Which system asked for this project. Only 'sales-portal' today, written by
  // the createProjectFromSales function; see functions/src/project-doc.ts.
  sourcePortal?: string
  // The record this project was created FROM, in that system. Also what makes
  // the create idempotent: the project's doc id is derived from it, so a
  // retried call cannot mint a second project for one deal.
  sourceLeadId?: string
  // Deep link back to the originating record, for anyone asking where this
  // came from.
  sourceLeadUrl?: string
  // Who closed the deal over there. Kept even when they have no user here —
  // that case is exactly why `createdBy` may be a fallback uid rather than them.
  sourceActorEmail?: string
  sourceActorName?: string
  // Deal value at closure, in the originating system's currency. Context only:
  // nothing in this app computes from it.
  sourceDealValue?: number
}

export interface Attachment {
  id: string
  name: string
  url: string
  key: string
  mimeType: string
  sizeBytes: number
  uploadedBy: string
  uploadedAt: Timestamp
  // Which project attachments section this belongs to. Absent = the general
  // section; 'corrigendum' = the admin-named extra section (feature-gated).
  section?: 'corrigendum'
}

// Where a task sits in the Epic → Story → Task → Subtask hierarchy. This is an
// attribute, not a separate entity — everything is still a `tasks` doc with a
// parentTaskId. Legacy docs have no `kind`: read them via effectiveKind()
// (taskKind.ts), which treats a missing value as 'task' (or 'subtask' when
// parentTaskId is set). Only surfaces when features.taskHierarchy is on.
export type TaskKind = 'epic' | 'story' | 'task' | 'subtask'

// A directional relation between two same-project tasks. Stored on BOTH docs
// (the target carries the inverse relation) so either side renders the link.
export type TaskLinkRelation = 'relates_to' | 'blocks' | 'blocked_by' | 'duplicates'

export interface TaskLink {
  taskId: string
  title: string // denormalized; task titles are immutable so it can't go stale
  relation: TaskLinkRelation
  createdAt: Timestamp // Timestamp.now() — serverTimestamp() is illegal in arrays
  createdBy: string
}

export interface Task {
  id: string
  projectId: string
  teamId: string
  parentTaskId: string | null

  title: string
  description: string

  assigneeId: string | null
  status: TaskStatus
  priority: TaskPriority
  dueDate?: Timestamp

  assigneeName?: string
  teamName?: string
  projectTitle?: string

  subtaskCount?: number
  subtaskDoneCount?: number
  // Children currently 'cancelled' (features.techTaskStatuses). Excluded from
  // progress denominators (progress.ts). Maintained by setTaskStatus in the
  // same batch as subtaskDoneCount; missing → 0, which is correct for every
  // doc predating the tech status set ('cancelled' is a brand-new id).
  subtaskCancelledCount?: number

  // Sum of this task's timeEntries.minutes (features.timeTracking). Maintained
  // by increment() inside the same batch as every entry write, so it can't drift
  // from the entries. Display-only — the /admin/time report always re-sums the
  // raw entries, so a stale counter is cosmetic. Missing on legacy tasks → 0.
  timeSpentMinutes?: number
  // Expected effort in whole minutes, set by anyone who can open the task.
  // Missing = not estimated (there is no zero estimate). Same unit as
  // timeSpentMinutes so the two compare directly. Written by setTaskEstimate
  // (audited as task.estimate_changed) and at creation / duplication.
  estimateMinutes?: number
  points?: number | null

  attachments: Attachment[]

  createdBy: string
  createdAt: Timestamp
  updatedAt: Timestamp
  completedAt?: Timestamp
  // Tender additions:
  workType?: WorkType
  reviewerId?: string | null
  reviewerName?: string | null

  // Hierarchy (features.taskHierarchy). kind is the tier; parentTitle is
  // denormalized from the parent at creation for breadcrumbs/board captions.
  kind?: TaskKind
  parentTitle?: string
  // Same-project task links (features.taskLinking).
  links?: TaskLink[]
}

export interface Comment {
  id: string
  taskId: string
  authorId: string
  authorName: string
  content: string
  attachments: Attachment[]
  createdAt: Timestamp
  editedAt?: Timestamp
  // UIDs @mentioned in this comment (features.notifications). Drives per-user
  // mention notifications; missing/empty on legacy comments.
  mentionedUids?: string[]
}

// One "I spent N minutes on this task on day D" fact (features.timeTracking).
// Stored TOP-LEVEL at tenantCol('timeEntries'), not as a task subcollection:
// every report is a cross-task group-by, and a collectionGroup query would
// cross sandbox visitor subtrees (`sandbox/{visitorUid}/...`). Same shape of
// storage as auditEvents/notifications — append an event doc carrying every
// dimension it will be grouped by, then aggregate client-side.
//
// userName/taskTitle/projectTitle are creation-time snapshots (the same trade
// `Comment.authorName` and `Task.projectTitle` already make). Reports group by
// the *ids* and use the snapshot for display only.
export interface TimeEntry {
  id: string
  // Who spent the time. The only identity field the security rules trust, and
  // the per-user group-by key. Never rewritten — an admin correcting an entry
  // stays the audit actor without becoming its owner.
  uid: string
  userName: string
  taskId: string
  taskTitle: string
  projectId: string
  projectTitle: string
  teamId: string
  // Canonical total, integer >= 1. Composed from the hours + minutes inputs.
  minutes: number
  // 'YYYY-MM-DD' — the user-declared work day, NOT an instant. Deliberately a
  // string rather than a Timestamp: a calendar day has no timezone, so storing
  // one avoids the tz-bucketing ambiguity a Timestamp would reintroduce (and
  // the codebase buckets local-time everywhere else). Sorts and range-queries
  // lexicographically on the free single-field index.
  dateKey: string
  note?: string
  billable?: boolean
  createdAt: Timestamp
  // Present only after an edit.
  updatedAt?: Timestamp
}

// In-app notification (features.notifications). Named AppNotification to avoid
// clashing with the DOM `Notification` global. Stored at tenantCol('notifications').
// Write-always / filter-at-display: the fan-out never reads recipient prefs
// (queueNotification just skips the actor); each client filters by its own
// notificationPrefs at render time, so muting is retroactive (Discord-style).
export type NotificationType = 'mention' | 'assignment' | 'status_update' | 'role_assignment'

export interface AppNotification {
  id: string
  recipientId: string
  type: NotificationType
  actorId: string
  actorName: string
  // Absent on project-scoped notifications (role_assignment) — those have no
  // task, and the bell routes them to /projects/{projectId} instead.
  taskId?: string
  projectId: string
  // The subject the row renders. Task title for task-scoped types; the PROJECT
  // title for role_assignment.
  taskTitle: string
  // Secondary detail line. mention: comment excerpt; status_update: "todo → done";
  // role_assignment: the role label ("Vertical Head", "Admin Head").
  snippet?: string
  // User-driven "done" flag. The bell badge counts UNRESOLVED notifications;
  // resolving is an explicit action (per-row check or "mark all"), never
  // automatic on open.
  resolved: boolean
  createdAt: Timestamp
}

// Task template config doc shape (Firestore at /config/taskTemplates).
export interface TaskTemplate {
  code: WorkType
  label: string
  teamId: string
  defaultTitle: string
}

export interface TaskTemplateConfig {
  templates: TaskTemplate[]
}

// App-wide configuration doc shape (Firestore at /config/appConfig).
// Written by super_admins via /admin/config; read by every authenticated client
// once at boot (with a 24h localStorage TTL).
//
// Phase 2b retired `pipeline.enabled` — workflow selection lives in
// /workflows/_registry. The migration script writes deleteField() to strip
// the legacy key from existing docs.
// Org-wide feature switches. Flipped by super_admins on /admin/config.
// Toggles gate creation affordances only, never data visibility — data written
// while a flag was on stays readable after it turns off (no zombie states).
// Missing keys fall back per-feature via FEATURE_DEFAULTS (AppConfigContext),
// so existing appConfig docs keep working without a migration.
export type FeatureKey =
  | 'taskHierarchy'
  | 'taskLinking'
  | 'taskDuplication'
  | 'notifications'
  | 'descriptionPreview'
  | 'crossTeamSubtasks'
  // A second, admin-named attachments section on projects (default "Corrigendum")
  // with new-upload badges on the project list.
  | 'corrigendumSection'
  // Full-screen blocking overlay when the browser is offline or locally-queued
  // writes stop reaching the server, plus a boot gate that holds the app while
  // a previous session's queue drains. Doubles as the remote kill switch.
  | 'syncGuard'
  // Per-task time logging (hours + minutes on a chosen work day) plus the
  // /admin/time report. Gates the composer and the nav entry only — entries
  // already logged stay visible and aggregatable after the flag goes off.
  | 'timeTracking'
  // Tech status set: swaps the 5 generic task statuses for the 9-stage
  // engineering pipeline (adds Dev Done, In UAT, Ready for Prod, Cancelled).
  // Gates the column set and status picker only — tasks already holding a
  // tech-only status stay visible when off, folding into the nearest generic
  // column (see taskStatus.ts bucketForActiveSet).
  | 'techTaskStatuses'

export interface AppConfig {
  // Monotonic counter bumped on every save. Drives cache invalidation when the
  // admin screen pushes an update — clients compare to localStorage and refresh.
  version: number
  updatedAt: Timestamp
  updatedBy: string
  features: {
    chat: boolean
  } & Partial<Record<FeatureKey, boolean>>
  // Display name for the corrigendumSection feature's section (absent → "Corrigendum").
  corrigendumSectionName?: string
}

// Org-structure singleton doc shape (Firestore at /config/orgStructure).
// Decouples tenant org shape from code. Written by the setup wizard and the
// /admin/config Organization-structure section. Read at boot via the same
// 24h localStorage TTL pattern as AppConfig — see AppConfigContext.tsx.
export interface OrgStructure {
  version: number
  updatedAt: Timestamp
  updatedBy: string

  // Display string for the person who runs projects (e.g. 'Vertical Head',
  // 'Account Manager'). Used in UI labels only, never in conditional logic.
  leadRoleName: string

  // Which team roles exist in this org. All three optional.
  teamRoles: {
    hasCoordinator: boolean
    hasValidator: boolean
    hasSpecialist: boolean
  }

  // Tenant-defined work types specialist teams handle.
  // Empty when teamRoles.hasSpecialist is false.
  workTypes: string[]

  // Phase 1 only supports 'manual'. Pool/Auto land in phase 3.
  allotment: {
    mode: 'manual'
  }

  // First-time setup completion. Drives the /admin/setup auto-launch.
  setupCompleted: boolean

  // ─── Phase 3: N-level role hierarchy (supersede) ─────────────────────────
  // Canonical role hierarchy authored in onboarding Step 1. The legacy fields
  // above (leadRoleName, teamRoles, workTypes) are kept in lockstep as a
  // compatibility shim so seeded team_role/pipeline_role actors keep resolving
  // through orgResolver. Plain-JSON only (no Timestamp) — see v2.ts note.
  roleHierarchy?: RoleDef[]
  // The configurable levels (1..N, 1 = highest authority) the roles sit at.
  // Display labels for the hierarchy builder; compute only needs RoleDef.level.
  hierarchyLevels?: HierarchyLevel[]
}

// Default used when /config/orgStructure is missing AND no localStorage
// snapshot exists. Intentionally minimal (not tender-shaped) so a fresh tenant
// gets owner-only behavior until they walk through the wizard.
export const DEFAULT_ORG_STRUCTURE: OrgStructure = {
  version: 0,
  updatedAt: Timestamp.fromMillis(0),
  updatedBy: '',
  leadRoleName: 'Project Lead',
  teamRoles: { hasCoordinator: false, hasValidator: false, hasSpecialist: false },
  workTypes: [],
  allotment: { mode: 'manual' },
  setupCompleted: false,
}

// Suggestion chips for the wizard work-types step and the /admin/config
// Work-types editor. Tenants can add custom values; these are just primers.
export const WORK_TYPE_SUGGESTIONS: readonly string[] = [
  '2D Design',
  '3D Design',
  'Video Editing',
  'Motion Graphics',
  'Copywriting',
  'Set Design',
  'AV',
  'Photography',
]

// --- Audit trail (forensic-only; not surfaced in UI) -------------------------

export type AuditAction =
  // Project lifecycle (mirrored from stageHistory for cross-entity queryability)
  | 'project.created'
  | 'project.stage_transitioned'
  // Phase 2a: generic workflow action performed via workflowEvaluator.performAction.
  // Coexists with project.stage_transitioned until Sprint 5 retires it.
  | 'project.action_performed'
  | 'project.status_updated'
  | 'project.teams_updated'
  | 'project.attachment_added'
  // Phase 2d: project-role assignment + custom-field edits.
  | 'project.role_assigned'
  | 'project.field_updated'
  // Core details (title/description/flow dates) edited via updateProjectDetails.
  | 'project.updated'
  // Task lifecycle
  | 'task.created'
  | 'subtask.created'
  | 'task.status_changed'
  | 'task.assignee_changed'
  | 'task.submitted_for_review'
  | 'task.review_approved'
  | 'task.review_rejected'
  | 'task.attachment_added'
  | 'task.attachment_removed'
  | 'task.duplicated'
  | 'task.linked'
  | 'task.unlinked'
  | 'task.updated'
  // Effort estimate set, changed or cleared. payload {from, to}: minutes | null.
  | 'task.estimate_changed'
  // Time logging (features.timeTracking). The actor is whoever performed the
  // write, which on a correction may be an admin rather than the entry's owner.
  | 'task.time_logged'
  | 'task.time_updated'
  | 'task.time_deleted'
  // Admin-sensitive
  | 'user.created'
  | 'user.role_changed'
  | 'user.profile_updated'
  // Phase 3.6: explicit hierarchy-role assignment changed.
  | 'user.roles_changed'
  // Account activation state changed via the Members page.
  | 'user.deactivated'
  | 'user.reactivated'
  | 'team.created'
  | 'team.member_added'
  | 'team.member_removed'
  | 'team.lead_changed'
  | 'team.deactivated'
  | 'team.reactivated'
  // Org-structure (phase 1)
  | 'org_structure.setup_completed'
  | 'org_structure.updated'

export interface ChatAttachment {
  url: string
  name: string
  contentType: string
  sizeBytes: number
  key?: string
}

// Per-project chat message. Lives at `projects/{projectId}/chat/{messageId}`.
// `serverUpdatedAt` is bumped on every write (create, edit) and drives the delta
// listener — one query covers all change types.
export interface ChatMessage {
  id: string
  authorId: string
  text: string
  createdAt: Timestamp
  serverUpdatedAt: Timestamp
  editedAt?: Timestamp
  attachments?: ChatAttachment[]
}

export type AuditTargetType = 'project' | 'task' | 'team' | 'user'

export interface AuditEvent {
  id: string
  actorId: string
  actorName: string
  action: AuditAction
  targetType: AuditTargetType
  targetId: string
  targetTitle?: string
  projectId?: string
  teamId?: string
  payload?: Record<string, unknown>
  createdAt: Timestamp
}
