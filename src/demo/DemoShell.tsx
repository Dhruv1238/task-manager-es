import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { Clock, Gauge, RotateCcw } from 'lucide-react'
import Logo from '../components/Logo'
import ThemeToggle from '../components/ThemeToggle'
import { HIVE_API } from './api/config'
import { useData } from './data/useData'
import { useDemoStore } from './state/store'
import { Pill } from './ui/primitives'
import { useToast } from './ui/useToast'
import { DEMO_BASE } from './routes'

/** `liveOnly` entries are hidden in the static walkthrough (they need the hive-intel service). */
const NAV: { to: string; label: string; end: boolean; liveOnly?: boolean }[] = [
  { to: DEMO_BASE, label: 'Command Center', end: true },
  { to: `${DEMO_BASE}/pipeline`, label: 'Pipeline', end: false },
  { to: `${DEMO_BASE}/vault`, label: 'Document Vault', end: false },
  { to: `${DEMO_BASE}/archive`, label: 'Archive', end: false, liveOnly: true },
]

const linkCls = ({ isActive }: { isActive: boolean }) =>
  `whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition ${
    isActive ? 'bg-fill-4 text-fg' : 'text-fg-muted hover:bg-fill-2 hover:text-fg-strong'
  }`

function SpeedToggle() {
  const { speed, setSpeed } = useDemoStore()
  const next = speed === 1 ? 2 : speed === 2 ? 4 : 1
  return (
    <button
      type="button"
      onClick={() => setSpeed(next)}
      title="Playback speed of the AI run"
      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line bg-fill-2 px-2.5 font-mono text-xs text-fg-muted transition hover:bg-fill-3 hover:text-fg"
    >
      <Gauge size={14} />
      {speed}×
    </button>
  )
}

function ResetButton() {
  const { reset } = useDemoStore()
  const toast = useToast()
  const [arm, setArm] = useState(false)
  useEffect(() => {
    if (!arm) return
    const t = window.setTimeout(() => setArm(false), 3000)
    return () => window.clearTimeout(t)
  }, [arm])
  return (
    <button
      type="button"
      onClick={() => {
        if (!arm) {
          setArm(true)
          return
        }
        reset()
        setArm(false)
        toast('Walkthrough reset — every tender is back to “New”.', 'ok')
      }}
      title="Reset the walkthrough"
      className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition ${
        arm
          ? 'border-tone-danger-bd bg-tone-danger-bg text-tone-danger-fg'
          : 'border-line bg-fill-2 text-fg-muted hover:bg-fill-3 hover:text-fg'
      }`}
    >
      <RotateCcw size={14} />
      {arm ? 'Confirm reset' : 'Reset'}
    </button>
  )
}

export default function DemoShell({ children }: { children: ReactNode }) {
  const { live, now, clockFrozen, loaded } = useData()
  const nav = NAV.filter((n) => live || !n.liveOnly)
  const clock = now.toLocaleString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

  return (
    <div className="relative min-h-screen bg-canvas text-fg">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="ti-dotgrid absolute inset-x-0 top-0 h-[520px]" />
        <div className="absolute -left-40 -top-40 h-[34rem] w-[34rem] rounded-full bg-orb-a blur-3xl" />
        <div className="absolute -right-32 top-1/3 h-[30rem] w-[30rem] rounded-full bg-orb-b blur-3xl" />
        <div className="absolute -bottom-40 left-1/3 h-[28rem] w-[28rem] rounded-full bg-orb-c blur-3xl" />
      </div>

      <div className="relative z-10 flex min-h-screen flex-col">
        <header className="ti-glass sticky top-0 z-30 border-b border-line">
          <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6 lg:px-8">
            <Link to={DEMO_BASE} className="flex items-center gap-3">
              <Logo height={22} />
              <span className="hidden h-5 w-px bg-line-strong sm:block" />
              <span className="hidden text-sm font-semibold tracking-tight text-fg sm:block">HIVE</span>
              <Pill tone="brandtone" size="xs">
                Prototype
              </Pill>
            </Link>
            <nav className="ml-3 hidden items-center gap-1 md:flex">
              {nav.map((n) => (
                <NavLink key={n.to} to={n.to} end={n.end} className={linkCls}>
                  {n.label}
                </NavLink>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-2">
              {live && (
                <Pill tone={loaded ? 'success' : 'neutral'} dot size="xs" title={`Reading from ${HIVE_API}`}>
                  Live
                </Pill>
              )}
              {loaded && (
                <span
                  className="hidden items-center gap-1.5 rounded-md border border-line bg-fill-1 px-2.5 py-1.5 font-mono text-[11px] text-fg-subtle lg:inline-flex"
                  title={
                    clockFrozen
                      ? 'The prototype runs on a frozen clock so every deadline stays live'
                      : 'Service clock at the last refresh'
                  }
                >
                  <Clock size={12} className="text-brand" />
                  {clockFrozen ? 'Simulated' : 'Service time'} · {clock}
                </span>
              )}
              <SpeedToggle />
              <ThemeToggle />
              <ResetButton />
            </div>
          </div>
          <nav className="mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-4 pb-2 md:hidden">
            {nav.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={linkCls}>
                {n.label}
              </NavLink>
            ))}
          </nav>
        </header>

        <main className="flex-1">{children}</main>

        <footer className="border-t border-line-subtle py-4 text-center text-[11px] text-fg-faint">
          {live ? `HIVE prototype · live data from ${HIVE_API}` : 'HIVE prototype · static data from three real RFPs'}
        </footer>
      </div>
    </div>
  )
}
