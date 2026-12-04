import { Navigate, Route, Routes } from 'react-router-dom'
import './demo.css'
import DemoShell from './DemoShell'
import { DataGate, DataProvider, LiveStoreSync } from './data/DataProvider'
import ArchiveSearch from './pages/ArchiveSearch'
import CommandCenter from './pages/CommandCenter'
import DocumentVault from './pages/DocumentVault'
import PipelineBoard from './pages/PipelineBoard'
import TenderWorkspace from './pages/TenderWorkspace'
import { DemoStoreProvider } from './state/DemoStore'
import { ToastProvider } from './ui/Toast'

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
                <Route path="archive" element={<ArchiveSearch />} />
                <Route path="*" element={<Navigate to="." replace />} />
              </Routes>
            </DataGate>
          </DemoShell>
        </ToastProvider>
      </DataProvider>
    </DemoStoreProvider>
  )
}
