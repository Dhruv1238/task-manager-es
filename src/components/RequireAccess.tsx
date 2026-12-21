import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useAppConfigContext } from '../contexts/AppConfigContext'
import { usePermissions } from '../hooks/usePermissions'
import type { ModuleOp } from '../types/v2'
import { hasBackendCapability } from '../lib/backendPermissions'

interface Props {
  // One module id, or several: the route passes when ANY of them grants `op`.
  module: string | string[]
  op?: ModuleOp
  backendPermission?: string
}

// Config-driven route guard. Admits a user when the Role-Hierarchy module grid
// grants can(module, op). super_admin is an explicit, hierarchy-INDEPENDENT
// baseline (isSuperAdmin reads globalRole, not the grid) that ALWAYS passes —
// so editing or breaking the hierarchy can never lock the owner out of the
// admin surfaces, including /admin/roles (the screen that fixes it).
//
// isSuperAdmin/can come from usePermissions, which resolves the EFFECTIVE
// (persona-switched) profile in the sandbox, so impersonating a non-admin
// correctly restricts access. Sits inside <ProtectedRoute>, so the user is
// already authenticated.
export default function RequireAccess({ module, op = 'view', backendPermission }: Props) {
  const { loading, backendAccess } = useAuth()
  const { bootLoaded } = useAppConfigContext()
  const { isSuperAdmin, can } = usePermissions()

  // Wait on auth + boot so we never evaluate can() against the DEFAULT (empty)
  // org and bounce a legitimately-permitted user mid-hydration.
  if (loading || !bootLoaded) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center text-fg-subtle">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-line-strong border-t-fg-strong" />
      </div>
    )
  }

  const modules = Array.isArray(module) ? module : [module]
  const backendMode = Boolean(localStorage.getItem('es_access_token'))
  if (backendMode && backendPermission) {
    return hasBackendCapability(backendAccess, backendPermission) ? <Outlet /> : <Navigate to="/" replace />
  }
  if (isSuperAdmin || modules.some((m) => can(m, op))) return <Outlet />
  return <Navigate to="/" replace />
}
