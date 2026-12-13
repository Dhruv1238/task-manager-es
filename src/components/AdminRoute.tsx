import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { hasBackendCapability } from '../lib/backendPermissions'

export default function AdminRoute() {
  const { profile, loading, backendAccess } = useAuth()

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center text-fg-subtle">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-line-strong border-t-fg-strong" />
      </div>
    )
  }

  // Admin surfaces (members, dashboards, team management) are open to both
  // admins (the lead-role pool) and super_admins (the tender team).
  const allowed = localStorage.getItem('es_access_token')
    ? hasBackendCapability(backendAccess, 'grant_manage')
    : profile?.globalRole === 'admin' || profile?.globalRole === 'super_admin'
  if (!allowed) {
    return <Navigate to="/" replace />
  }

  return <Outlet />
}

// Strict super-admin gate (tender-only screens — currently unused but ready
// for any future super-admin-only routes).
export function SuperAdminRoute({ backendCapabilities = [] }: { backendCapabilities?: string[] }) {
  const { profile, loading, backendAccess } = useAuth()
  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center text-fg-subtle">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-line-strong border-t-fg-strong" />
      </div>
    )
  }
  if (localStorage.getItem('es_access_token')) {
    if (!backendCapabilities.length || !backendCapabilities.every((key) => hasBackendCapability(backendAccess, key))) return <Navigate to="/" replace />
    return <Outlet />
  }
  if (profile?.globalRole !== 'super_admin') return <Navigate to="/" replace />
  return <Outlet />
}
