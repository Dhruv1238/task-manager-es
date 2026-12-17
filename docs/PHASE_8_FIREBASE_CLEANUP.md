# Phase 8: Firebase cleanup status

## Scope and retained dependencies

Firebase remains in the repository because the app still has working sandbox
features and product areas without complete REST contracts. This phase removes
Firebase from neither deployed projects nor stored data. Production/backend
sessions use UMS, WMS and UPS for the integrated identity, project, task, team,
profile and permission operations. A REST error is surfaced; these paths do not
retry through Firebase. Migrated project/task/team/profile list and detail
hooks refuse the Firebase path outside the explicit sandbox build when no
backend token is present. Project search now uses WMS `GET /api/v1/projects`
with its documented `q` and cursor fields.

The `firebase` and `@firebase/firestore` packages are therefore still needed
for sandbox builds, Firestore-backed model timestamps, and the feature areas
below. `src/lib/fsIntercept.ts` is a Firestore facade/usage monitor, not an
alternate application entry point. `src/App.tsx` remains the single app route
tree; the background-location route is retained for the existing task modal
navigation behavior.

`firebase.json` has no Hosting target. The repository's `public/_redirects`
file is for the external static host. The sandbox still initializes Firebase
Auth and Firestore, so its Firebase environment variables and the root Firebase
SDK dependencies remain required. No `firebase/storage` SDK imports were found;
file uploads use WMS presigned URLs or the existing external upload service.

## Cloud Functions, deployment config, and packages

The obsolete `functions-search` codebase was removed locally because WMS
project listing now supports documented title search and cursor paging. The
main `functions` codebase is retained and still exports:

- `createMember` (`functions/src/create-member.ts`): Firebase Auth and
  Firestore user provisioning; no documented UMS invite/create API exists.
- `updateMemberProfile` (`functions/src/update-member-profile.ts`): Firebase
  Auth email and Firestore profile updates; no documented UMS/UPS profile
  update contract exists.
- `createProjectFromSales` (`functions/src/create-project-from-sales.ts` and
  `project-doc.ts`): authenticated server-to-server sales portal handoff and
  Firestore project creation; no documented WMS handoff contract exists.

`firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`,
and `functions/package.json` remain necessary for the retained sandbox and
Cloud Functions source. There is no Firebase Hosting block. Root `firebase` and
`@firebase/firestore` packages remain necessary for sandbox auth/Firestore, the
Firestore facade, and Firestore-backed models. `firebase-admin` and
`firebase-functions` remain necessary for the three functions above and the
local member import utility. No Firebase package could be removed safely in
this phase.

## Remaining Firebase-backed areas and required backend contracts

| Area | Remaining dependency | Backend work needed to remove it |
| --- | --- | --- |
| Workflow registry and authoring | `AppConfigContext`, workflow authoring, workflow evaluator | Define a stable WMS workflow document schema matching stages, actions, project roles, fields, and app workflow IDs; provide registry/default/activation and transition contracts. Current template documents are opaque JSON and their WMS IDs do not safely map to the app model. |
| Organization settings and structure | org setup/config pages and `AppConfigContext` | Tenant-scoped read/write APIs for org hierarchy, role-to-team mappings, and application settings. WMS feature flags alone do not cover these fields. |
| Member provisioning and admin lifecycle | `AdminMembers`, `NewMemberModal`, Firebase callable functions | UMS/UPS contracts for member creation/invitation, activation/deactivation, profile editing, credential/reset flows, and supported admin role assignment. UPS search resolves existing profiles only. |
| Sales portal project handoff | `functions/src/create-project-from-sales.ts` and `project-doc.ts` | A documented WMS server-to-server project creation contract with trusted caller authentication, idempotency, workflow ID selection, and sales-lead provenance. The current handoff is called by another system and cannot be moved into browser code safely. |
| Member import utility | `scripts/importMembers.mjs` using `firebase-admin` Auth/Firestore | A documented UMS bulk invitation/import endpoint and UPS identity/profile linking contract. The script remains local for existing operator workflows; it was not run. |
| Chat and notifications | chat listeners/writes, notification inbox and role-assignment notification helpers | WMS/notification service APIs for channels/messages, unread state, delivery, recipient lookup, and supported notification actions. |
| Project collaboration extras | corrigendum and some project attachments/seen-state paths | Documented project-file contracts for every existing artifact kind, upload/download metadata, and read/seen state. WMS project files cover supported project files but not every legacy collaboration behavior. |
| Detailed time reports and KPI analytics | `useTimeReport`, KPI derivation, some admin report data | WMS report detail/ledger APIs or report response fields that provide the existing per-entry drilldown and dimensions. The documented time report is aggregate-only for the current UI. |
| Sandbox and demo tooling | sandbox auth, seed/config, tours, capture, sample Firestore data | These are intentionally Firebase-backed for sandbox; they require a separate sandbox service decision before removal. The standalone demo uses static data unless its optional API is configured. |
| Legacy project/task workflow operations | evaluator, audit helpers, selected task/project controls | Documented WMS transition/action/history coverage for the remaining UI operations, with resource-specific permissions and response/version contracts. |

## Known backend blockers

- WMS staging team creation currently fails preflight because CORS does not
  allow the documented `Idempotency-Key` request header. The client keeps that
  header and does not attempt a frontend CORS workaround.
- WMS workflow template IDs/documents have no confirmed mapping to the app's
  existing workflow registry and authoring model.
- UPS search documentation describes search by `searchQuery` and lookup by
  `userIds`, but does not document an unfiltered directory request or paging
  request parameters. Initial-directory and subsequent-page behavior require
  UPS contract confirmation.
- WMS detailed report, chat/notification, organization-structure and member
  provisioning contracts are incomplete for the current UI as described above.
- UMS has no documented member create/import or profile update contract for
  replacing `createMember` and `updateMemberProfile` Cloud Functions.
- No documented WMS handoff endpoint replaces the sales portal's authenticated
  server-to-server `createProjectFromSales` function.
- Authentication refresh, logout and Google SSO contracts remain unsupported
  unless UMS documents them.

## Environment configuration

Use `.env.example` as the variable-name template. Service hosts and credentials
must come from the deployment environment. Tenant and event IDs are blank in
the template and must never be hardcoded into source. The real `.env` is
ignored by Git and is not tracked.

## Cleanup performed in this phase

- Removed the unused duplicate `searchProfiles` API helper; all UPS profile
  lookups use the shared `searchBackendProfiles` adapter.
- Added no source-level tenant/event IDs or access tokens. The actual-user UPS
  test fixture was replaced with synthetic `example.com` identities.
- Prevented production no-token list hooks from querying Firebase for
  projects, tasks, teams, or users. Firebase behavior remains available only
  to the explicit sandbox build.
- Replaced the production callable substring search path with documented WMS
  project listing/search. Removed its obsolete local callable hook, paging
  helper/tests, the `functions-search` Cloud Functions source/configuration,
  project search-keyword generation writes, and the local keyword backfill
  script. Existing Firestore fields/documents were not changed.
- Removed stale generated local search-function build outputs. Deployed
  Cloud Functions and Firebase resources were not changed.
- Removed no Firebase npm packages because the sandbox and blocked functions
  still require them. No deployed resources, accounts, Storage objects, Firestore
  records, screens, or route trees were removed.
