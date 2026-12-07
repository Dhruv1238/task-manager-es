import { useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { SectionsContext as Ctx, type SectionMeta, type SectionsCtx } from './useSections'
import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react'

/**
 * Section registry for a report tab. Sections register themselves on mount
 * (DOM order), the nav lists them as jump chips, and open/closed state lives
 * here so "expand all / collapse all" and "jump" can drive it.
 */


export function SectionProvider({ children }: { children: ReactNode }) {
  const [sections, setSections] = useState<SectionMeta[]>([])
  const [state, setState] = useState<Record<string, boolean>>({})
  const [all, setAll] = useState<'open' | 'closed' | null>(null)

  const register = useCallback((meta: SectionMeta) => {
    setSections((s) => (s.some((x) => x.id === meta.id) ? s : [...s, meta]))
    return () => setSections((s) => s.filter((x) => x.id !== meta.id))
  }, [])

  const update = useCallback((meta: SectionMeta) => {
    setSections((s) => {
      const i = s.findIndex((x) => x.id === meta.id)
      if (i === -1 || (s[i].label === meta.label && s[i].number === meta.number)) return s
      const next = [...s]
      next[i] = meta
      return next
    })
  }, [])

  const isOpen = useCallback(
    (id: string, fallback: boolean) => {
      if (id in state) return state[id]
      if (all === 'open') return true
      if (all === 'closed') return false
      return fallback
    },
    [state, all],
  )

  const setOpen = useCallback((id: string, open: boolean) => setState((s) => ({ ...s, [id]: open })), [])
  const openAll = useCallback(() => {
    setState({})
    setAll('open')
  }, [])
  const closeAll = useCallback(() => {
    setState({})
    setAll('closed')
  }, [])

  const value = useMemo<SectionsCtx>(
    () => ({ sections, register, update, isOpen, setOpen, openAll, closeAll }),
    [sections, register, update, isOpen, setOpen, openAll, closeAll],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function SectionNav({ className = '' }: { className?: string }) {
  const ctx = useContext(Ctx)
  const ids = ctx ? ctx.sections.map((s) => s.id).join('|') : ''
  const [active, setActive] = useState<string | null>(null)

  // Scroll spy: the last section whose top has passed the sticky bars is "in focus".
  useEffect(() => {
    if (!ids) return
    const list = ids.split('|')
    let raf = 0
    const measure = () => {
      raf = 0
      let current: string | null = list[0] ?? null
      for (const id of list) {
        const el = document.getElementById(id)
        if (el && el.getBoundingClientRect().top <= 190) current = id
      }
      setActive(current)
    }
    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(measure)
    }
    measure()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (raf) window.cancelAnimationFrame(raf)
    }
  }, [ids])

  if (!ctx || ctx.sections.length === 0) return null
  // Open first, scroll instantly on the next frame (a smooth scroll started
  // while the body's height animates gets cancelled by the browser), then
  // settle smoothly once the 280 ms open animation has finished.
  const jump = (id: string) => {
    ctx.setOpen(id, true)
    window.requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'auto', block: 'start' })
    })
    window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 340)
  }
  return (
    <div className={`flex items-center gap-2 py-1.5 ${className}`}>
      {/* The chips scroll on their own, so Expand / Collapse stay in reach on a narrow screen. */}
      <nav
        aria-label="Sections on this tab"
        className="scrollbar-themed flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto px-0.5 py-1"
      >
        <span className="mr-1 shrink-0 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Jump to</span>
        {ctx.sections.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => jump(s.id)}
            aria-current={active === s.id ? 'location' : undefined}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition focus-visible:outline-offset-0 ${
              active === s.id
                ? 'border-brand-edge bg-brand-soft text-fg'
                : 'border-line bg-fill-1 text-fg-muted hover:border-brand-edge hover:text-fg'
            }`}
          >
            {s.number && <span className="font-mono text-[10px] text-brand">{s.number}</span>}
            {s.label}
          </button>
        ))}
      </nav>
      <span className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={ctx.openAll}
          className="inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs text-fg-muted transition hover:bg-fill-2 hover:text-fg"
        >
          <ChevronsUpDown size={13} aria-hidden />
          Expand all
        </button>
        <button
          type="button"
          onClick={ctx.closeAll}
          className="inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs text-fg-muted transition hover:bg-fill-2 hover:text-fg"
        >
          <ChevronsDownUp size={13} aria-hidden />
          Collapse all
        </button>
      </span>
    </div>
  )
}
