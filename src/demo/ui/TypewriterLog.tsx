import { useEffect, useRef, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronRight, CircleX, Sparkles, TriangleAlert } from 'lucide-react'

export type LogKind = 'step' | 'info' | 'ok' | 'warn' | 'finding' | 'error'
export interface LogLine {
  id: string
  kind: LogKind
  text: string
  meta?: string
}

const ICON: Record<LogKind, { node: ReactNode; cls: string }> = {
  step: { node: <Sparkles size={12} />, cls: 'text-brand' },
  info: { node: <span className="block h-1 w-1 rounded-full bg-current" />, cls: 'text-fg-faint' },
  ok: { node: <Check size={12} />, cls: 'text-success-dot' },
  warn: { node: <TriangleAlert size={12} />, cls: 'text-warn-dot' },
  finding: { node: <ChevronRight size={12} />, cls: 'text-cool-dot' },
  error: { node: <CircleX size={12} />, cls: 'text-danger-dot' },
}

export default function TypewriterLog({
  lines,
  running,
  title = 'Kieth · working notes',
  maxHeight = 300,
  className = '',
}: {
  lines: LogLine[]
  running: boolean
  title?: string
  maxHeight?: number
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [lines.length])

  return (
    <div className={`overflow-hidden rounded-2xl border border-line bg-surface ${className}`}>
      <div className="flex items-center justify-between border-b border-line-subtle px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs font-medium text-fg-muted">
          <span className="relative flex h-2 w-2" aria-hidden>
            {running && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand opacity-60" />
            )}
            <span className={`relative inline-flex h-2 w-2 rounded-full ${running ? 'bg-brand' : 'bg-success-dot'}`} />
          </span>
          {title}
        </div>
        <span className="font-mono text-[10px] uppercase tracking-wider text-fg-faint">
          {running ? 'working' : lines.length ? 'finished' : 'not started'}
        </span>
      </div>
      <div
        ref={ref}
        role="log"
        aria-label={title}
        tabIndex={0}
        className="scrollbar-themed overflow-y-auto px-4 py-3 font-mono text-[12px] leading-5"
        style={{ maxHeight }}
      >
        {lines.length === 0 && (
          <div className="text-fg-subtle">
            {running ? 'Starting… the first notes appear in a few seconds.' : 'Nothing yet. Notes appear here once the analysis starts.'}
          </div>
        )}
        <AnimatePresence initial={false}>
          {lines.map((l, i) => {
            const icon = ICON[l.kind]
            const last = i === lines.length - 1
            return (
              <motion.div
                key={l.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, ease: 'easeOut' }}
                className={`flex items-start gap-2 ${l.kind === 'step' ? 'mt-2 font-semibold text-fg first:mt-0' : 'text-fg-muted'}`}
              >
                <span className={`mt-1 grid h-3 w-3 shrink-0 place-items-center ${icon.cls}`} aria-hidden>
                  {icon.node}
                </span>
                <span className="min-w-0 break-words">
                  {l.text}
                  {l.meta && <span className="ml-2 text-fg-faint">{l.meta}</span>}
                  {last && running && (
                    <span className="ti-caret ml-0.5 inline-block w-1.5 bg-brand align-baseline">&nbsp;</span>
                  )}
                </span>
              </motion.div>
            )
          })}
        </AnimatePresence>
      </div>
    </div>
  )
}
