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

// Keyboard focus: a solid brand outline (the soft ring token is too faint to see on its own).
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand'

const linkCls = ({ isActive }: { isActive: boolean }) =>
  `whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition ${FOCUS} ${
    isActive ? 'bg-fill-4 text-fg' : 'text-fg-muted hover:bg-fill-2 hover:text-fg-strong'
  }`

function SpeedToggle() {
  const { speed, setSpeed } = useDemoStore()
  const next = speed === 1 ? 2 : speed === 2 ? 4 : 1
  return (
    <button
      type="button"
      onClick={() => setSpeed(next)}
      title={`Analysis playback speed: ${speed}×. Click for ${next}×.`}
      aria-label={`Analysis playback speed ${speed}×. Switch to ${next}×.`}
      className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-line bg-fill-2 px-2.5 font-mono text-xs text-fg-muted transition hover:bg-fill-3 hover:text-fg ${FOCUS}`}
    >
      <Gauge size={14} aria-hidden />
      {speed}×
    </button>
  )
}

function ResetButton({ live }: { live: boolean }) {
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
        toast(
          live
            ? 'Reset — task progress and bid pack choices saved in this browser are cleared.'
            : 'Walkthrough reset — every tender is back to “New”.',
          'ok',
        )
      }}
      title={
        arm
          ? 'Click again to confirm'
          : live
            ? 'Clear the task progress and bid pack choices saved in this browser. Tenders and reports on the service stay.'
            : 'Reset the walkthrough: every tender goes back to “New”'
      }
      className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition ${FOCUS} ${
        arm
          ? 'border-tone-danger-bd bg-tone-danger-bg text-tone-danger-fg'
          : 'border-line bg-fill-2 text-fg-muted hover:bg-fill-3 hover:text-fg'
      }`}
    >
      <RotateCcw size={14} aria-hidden />
      {arm ? 'Confirm reset' : 'Reset'}
    </button>
  )
}

export default function DemoShell({ children }: { children: ReactNode }) {
  const { live, now, clockFrozen, loaded } = useData()
  const nav = NAV.filter((n) => live || !n.liveOnly)
  // The bar shows the short form; the year sits in the tooltip.
  const clock = now.toLocaleString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })
  const clockFull = now.toLocaleString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

  return (
    <div className="ti-root relative min-h-screen bg-canvas text-fg">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="ti-dotgrid absolute inset-x-0 top-0 h-[520px]" />
        <div className="absolute -left-40 -top-40 h-[34rem] w-[34rem] rounded-full bg-orb-a blur-3xl" />
        <div className="absolute -right-32 top-1/3 h-[30rem] w-[30rem] rounded-full bg-orb-b blur-3xl" />
        <div className="absolute -bottom-40 left-1/3 h-[28rem] w-[28rem] rounded-full bg-orb-c blur-3xl" />
      </div>

      <div className="relative z-10 flex min-h-screen flex-col">
        <header className="ti-glass sticky top-0 z-30 border-b border-line">
          <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6 lg:px-8">
            <Link
              to={DEMO_BASE}
              aria-label="HIVE prototype — Command Center"
              className={`flex shrink-0 items-center gap-3 rounded-md ${FOCUS}`}
            >
              <Logo height={22} />
              <span className="hidden h-5 w-px bg-line-strong sm:block" />
              <span className="hidden text-sm font-semibold tracking-tight text-fg sm:block">HIVE</span>
              <Pill tone="brandtone" size="xs" className="shrink-0">
                Prototype
              </Pill>
            </Link>
            <nav aria-label="Main" className="ml-3 hidden shrink-0 items-center gap-1 md:flex">
              {nav.map((n) => (
                <NavLink key={n.to} to={n.to} end={n.end} className={linkCls}>
                  {n.label}
                </NavLink>
              ))}
            </nav>
            <div className="ml-auto flex min-w-0 items-center gap-2">
              {live && (
                <Pill
                  tone={loaded ? 'success' : 'neutral'}
                  dot
                  size="xs"
                  className="shrink-0"
                  title={loaded ? `Live data from ${HIVE_API}` : `Connecting to ${HIVE_API}`}
                >
                  Live
                </Pill>
              )}
              {loaded && (
                <span
                  className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-line bg-fill-1 px-2.5 py-1.5 font-mono text-[11px] text-fg-subtle xl:inline-flex"
                  title={
                    clockFrozen
                      ? `${clockFull}. The prototype runs on a frozen clock so every deadline stays live.`
                      : `${clockFull}. Service clock at the last refresh.`
                  }
                >
                  <Clock size={12} className="shrink-0 text-brand" aria-hidden />
                  {clockFrozen ? 'Simulated' : 'Service time'} · {clock}
                </span>
              )}
              {/* The speed only drives the scripted walkthrough; a live run takes as long as it takes. */}
              {!live && <SpeedToggle />}
              <ThemeToggle />
              {/* The walkthrough's reset. Live: it would only clear this browser's saved choices, which reads as "wipe the data". */}
              {!live && <ResetButton live={live} />}
            </div>
          </div>
          <nav aria-label="Main" className="mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-4 pb-2 md:hidden">
            {nav.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={linkCls}>
                {n.label}
              </NavLink>
            ))}
          </nav>
        </header>

        <main className="flex-1">{children}</main>

        <footer
          className="border-t border-line-subtle px-4 py-4 text-center text-[11px] text-fg-subtle"
          title={live ? `Live data from ${HIVE_API}` : undefined}
        >
          {live ? 'HIVE prototype · live tender data' : 'HIVE prototype · sample data from three real tenders'}
        </footer>
      </div>
    </div>
  )
}
