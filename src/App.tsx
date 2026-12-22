import { lazy, Suspense, useEffect } from 'react'
import { Route, Routes, useLocation, type Location } from 'react-router-dom'
import { SuperAdminRoute } from './components/AdminRoute'
import RequireAccess from './components/RequireAccess'
import ProtectedRoute from './components/ProtectedRoute'
import SyncGuardOverlay from './components/SyncGuardOverlay'
import TaskDetailModal from './components/tasks/TaskDetailModal'
import ProjectLayout from './layouts/ProjectLayout'
import AdminDashboard from './pages/AdminDashboard'
import AdminMembers from './pages/AdminMembers'
import KpiReports from './pages/KpiReports'
import TimeReport from './pages/TimeReport'
import UsageAnalytics from './pages/UsageAnalytics'
import AppConfigPage from './pages/AppConfigPage'
import Home from './pages/Home'
import Login from './pages/Login'
import OrgSetupWizard from './pages/OrgSetupWizard'
import RolesHierarchy from './pages/RolesHierarchy'
// Phase 3: the React Flow canvas is now the primary authoring surface — it
// replaces the old conversational WorkflowWizard + SideEditor at every entry
// point (new / edit). Lazy so @xyflow/react + dagre + framer-motion land in
// their own route chunk; neither the main bundle nor the sandbox login/shell
// (which never visits an authoring route) pays for it. The old wizard/editor
// modules remain in the repo, just no longer routed.
const FlowAuthoring = lazy(() => import('./pages/FlowAuthoring'))
// Tender Intelligence prototype — an open walkthrough at /demo/*. Its own lazy
// chunk with nested routes inside, so the production shell never loads it and
// App.tsx only knows the one path. No Firebase reads or writes behind it.
const TenderIntelDemo = lazy(() => import('./demo/TenderIntelDemo'))
import Me from './pages/Me'
import MemberTasks from './pages/MemberTasks'
import NotFound from './pages/NotFound'
import ProjectBoard from './pages/ProjectBoard'
import ProjectDetail from './pages/ProjectDetail'
import Projects from './pages/Projects'
import TaskDetailPage from './pages/TaskDetailPage'
import TeamDetail from './pages/TeamDetail'
import TeamOnProject from './pages/TeamOnProject'
import Teams from './pages/Teams'
import WorkloadCompare from './pages/WorkloadCompare'

// Sandbox-only surfaces — gated by the build-time literal `__IS_SANDBOX__`
// so production bundles tree-shake every chunk these would have generated.
const SandboxLogin = __IS_SANDBOX__ ? lazy(() => import('./pages/SandboxLogin')) : null
const SandboxShell = __IS_SANDBOX__ ? lazy(() => import('./components/sandbox/SandboxShell')) : null
const SandboxErrorBoundary = __IS_SANDBOX__
  ? lazy(() => import('./components/sandbox/SandboxErrorBoundary'))
  : null

function App() {
  const location = useLocation()
  const state = location.state as { backgroundLocation?: Location } | null
  const backgroundLocation = state?.backgroundLocation ?? null

  // Phase B trigger: watch for "wizards complete" once authenticated.
  useEffect(() => {
    if (!__IS_SANDBOX__) return
    let cancelled = false
    let teardown: (() => void) | null = null
    void import('./lib/sandboxBoot').then((m) => {
      if (cancelled) return
      teardown = m.watchForPhaseB()
    })
    return () => {
      cancelled = true
      teardown?.()
    }
  }, [])

  const inner = (
    <>
      <Routes location={backgroundLocation ?? location}>
        <Route
          path="/login"
          element={
            __IS_SANDBOX__ && SandboxLogin ? (
              <Suspense fallback={null}>
                <SandboxLogin />
              </Suspense>
            ) : (
              <Login />
            )
          }
        />
        <Route
          path="/demo/*"
          element={
            <Suspense fallback={<CanvasLoading />}>
              <TenderIntelDemo />
            </Suspense>
          }
        />
        <Route element={<ProtectedRoute />}>
          <Route path="/" element={<Home />} />
          <Route path="/me" element={<Me />} />
          <Route path="/tasks/:taskId" element={<TaskDetailPage />} />
          <Route element={<RequireAccess module="teams" />}>
            <Route path="/teams/:teamId" element={<TeamDetail />} />
          </Route>
          <Route path="/projects/:projectId" element={<ProjectLayout />}>
            <Route index element={<ProjectDetail />} />
            <Route path="boards" element={<ProjectBoard />} />
            <Route element={<RequireAccess module="teams" />}>
              <Route path="teams/:teamId" element={<TeamOnProject />} />
            </Route>
          </Route>
          <Route element={<RequireAccess module="teams" />}>
            <Route path="/teams" element={<Teams />} />
          </Route>
          <Route path="/projects" element={<Projects />} />
          {/* Admin surfaces gated by the Role-Hierarchy module grid (super_admin
            * always passes via RequireAccess's hierarchy-independent baseline). */}
          <Route element={<RequireAccess module="reports" />}>
            <Route path="/admin" element={<AdminDashboard />} />
            {/* Time Report rides the same grant as Admin Analytics. Its own
              * release switch is the timeTracking feature flag: with the flag
              * off nothing is logged, so the page is inert rather than hidden. */}
            <Route path="/admin/time" element={<TimeReport />} />
          </Route>
          {/* Member Tasks renders one member's /me page. Two explicit paths
            * rather than an optional `:uid?` segment — plain routes behave
            * the same on every router version and cost nothing. The bare
            * path is the "pick someone" state. Admitted by Reports OR
            * Workload Compare: every Workload card links here, so a manager
            * granted only the workload column must not bounce off it. */}
          <Route element={<RequireAccess module={['reports', 'workload']} />}>
            <Route path="/admin/member-tasks" element={<MemberTasks />} />
            <Route path="/admin/member-tasks/:uid" element={<MemberTasks />} />
          </Route>
          {/* Workload Compare: open work for a chosen set of people, side by
            * side. Its own module column; the selection lives in the URL. */}
          <Route element={<RequireAccess module="workload" />}>
            <Route path="/admin/workload" element={<WorkloadCompare />} />
          </Route>
          {/* KPI reports use WMS report_view in REST mode and retain the existing
            * Firebase super-admin gate for Firebase sessions. */}
          <Route element={<SuperAdminRoute backendCapabilities={['report_view']} />}>
            <Route path="/admin/reports" element={<KpiReports />} />
          </Route>
          <Route element={<SuperAdminRoute />}>
            <Route path="/admin/usage" element={<UsageAnalytics />} />
          </Route>
          <Route element={<RequireAccess module="members" backendPermission="role_assign" />}>
            <Route path="/admin/members" element={<AdminMembers />} />
          </Route>
          <Route element={<RequireAccess module="settings" />}>
            <Route path="/admin/config" element={<AppConfigPage />} />
          </Route>
          {/* Setup + Roles EDIT the permission system itself — kept super_admin
            * only (a settings.update role must not be able to escalate). */}
          <Route element={<SuperAdminRoute backendCapabilities={['tenant_configure']} />}>
            <Route path="/admin/setup" element={<OrgSetupWizard />} />
          </Route>
          <Route element={<SuperAdminRoute backendCapabilities={['space_view', 'role_define', 'role_assign']} />}>
            <Route path="/admin/roles" element={<RolesHierarchy />} />
          </Route>
          {/* Workflow authoring is config-driven (workflows module). The flow
            * canvas resolves all three paths (lazy chunk): /admin/workflows/new
            * (no :id) → new-flow creation; the edit paths → edit/view that flow. */}
          <Route element={<RequireAccess module="workflows" backendPermission="workflow_manage" />}>
            <Route
              path="/admin/workflows/new"
              element={
                <Suspense fallback={<CanvasLoading />}>
                  <FlowAuthoring />
                </Suspense>
              }
            />
            <Route
              path="/admin/workflows/:id/edit"
              element={
                <Suspense fallback={<CanvasLoading />}>
                  <FlowAuthoring />
                </Suspense>
              }
            />
          </Route>
          <Route element={<RequireAccess module="workflows" backendPermission="space_view" />}>
            <Route
              path="/admin/flow/:id"
              element={
                <Suspense fallback={<CanvasLoading />}>
                  <FlowAuthoring />
                </Suspense>
              }
            />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>

      {backgroundLocation && (
        <Routes>
          <Route path="/tasks/:taskId" element={<TaskDetailModal />} />
        </Routes>
      )}

      {/* Connection/sync guard — sibling of <Routes> so it covers every route
        * including /login. Feature-gated (syncGuard, default off); renders
        * nothing while healthy. */}
      <SyncGuardOverlay />
    </>
  )

  if (__IS_SANDBOX__ && SandboxShell && SandboxErrorBoundary) {
    return (
      <Suspense fallback={null}>
        <SandboxErrorBoundary>
          <SandboxShell>{inner}</SandboxShell>
        </SandboxErrorBoundary>
      </Suspense>
    )
  }
  return inner
}

function CanvasLoading() {
  return <div className="p-16 text-center text-sm text-fg-subtle">Loading canvas…</div>
}

export default App
