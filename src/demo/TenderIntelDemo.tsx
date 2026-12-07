import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import './demo.css'
import DemoShell from './DemoShell'
import { DataGate, DataProvider, LiveStoreSync } from './data/DataProvider'
import { useData } from './data/useData'
import ArchiveSearch from './pages/ArchiveSearch'
import CommandCenter from './pages/CommandCenter'
import DocumentVault from './pages/DocumentVault'
import PipelineBoard from './pages/PipelineBoard'
import TenderWorkspace from './pages/TenderWorkspace'
import { DemoStoreProvider } from './state/DemoStore'
import { ToastProvider } from './ui/Toast'
import { DEMO_BASE } from './routes'

/** Live: the old /demo/archive is the vault's search now; links and the query string carry over. Static: the walkthrough notice. */
function ArchiveRoute() {
  const { live } = useData()
  const { search } = useLocation()
  return live ? <Navigate to={`${DEMO_BASE}/vault${search}`} replace /> : <ArchiveSearch />
}

/**
 * HIVE tender-intelligence prototype. Mounted at /demo/* as one lazy chunk; owns
 * its own nested routes so App.tsx needs a single line. Deliberately free of
 * Firebase, auth and the app config context — it is a scripted walkthrough over
 * static JSON, or, with VITE_HIVE_AI_URL set, a live front end to the
 * hive-intel service (see api/ and data/DataProvider.tsx).
 */
export default function TenderIntelDemo() {
  return (
    <DemoStoreProvider>
      <DataProvider>
        <LiveStoreSync />
        <ToastProvider>
          <DemoShell>
            <DataGate>
              <Routes>
                <Route index element={<CommandCenter />} />
                <Route path="tenders/:id" element={<TenderWorkspace />} />
                <Route path="vault" element={<DocumentVault />} />
                <Route path="pipeline" element={<PipelineBoard />} />
                <Route path="archive" element={<ArchiveRoute />} />
                <Route path="*" element={<Navigate to="." replace />} />
              </Routes>
            </DataGate>
          </DemoShell>
        </ToastProvider>
      </DataProvider>
    </DemoStoreProvider>
  )
}
