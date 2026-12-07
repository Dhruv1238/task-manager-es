import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronRight, CircleCheck, CircleX, Clock, FileText, Mail, TriangleAlert } from 'lucide-react'
import type { Basis, ComplianceStatus, DocStatus, FeedSource, Severity, Verdict } from '../data/types'
import { complianceTone, docTone, DOT, DOT_VAR, PILL, TEXT, type Tone } from './tones'
import { SOURCE_META } from '../data/feed'
import { daysLabel, daysUntil, fmtDate, initials, isIsoDate, urgencyTone } from '../lib/format'
import { useSectionOpen } from './useSections'

// ── Pills & chips ──────────────────────────────────────────────────────────

/** A pill never grows past its container: the label truncates with an ellipsis. */
export function Pill({
  tone = 'neutral',
  dot = false,
  size = 'sm',
  className = '',
  title,
  children,
}: {
  tone?: Tone
  dot?: boolean
  size?: 'xs' | 'sm' | 'md'
  className?: string
  title?: string
  children: ReactNode
}) {
  const sz =
    size === 'xs'
      ? 'px-1.5 py-px text-[10px]'
      : size === 'md'
        ? 'px-2.5 py-1 text-xs'
        : 'px-2 py-0.5 text-[11px]'
  // A truncated pill can still be read: plain-text labels double as the tooltip.
  const plain = typeof children === 'string' || typeof children === 'number'
  const tip = title ?? (plain ? String(children) : undefined)
  return (
    <span
      title={tip}
      className={`inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border font-medium ${PILL[tone]} ${sz} ${className}`}
    >
      {dot && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[tone]}`} aria-hidden />}
      {/* Plain text needs a block box for the ellipsis to draw; mixed content keeps its own row. */}
      <span className={plain ? 'min-w-0 truncate' : 'inline-flex min-w-0 items-center gap-1.5 truncate'}>
        {children}
      </span>
    </span>
  )
}

const VERDICT: Record<Verdict, { tone: Tone; Icon: typeof CircleCheck; label: string }> = {
  GO: { tone: 'success', Icon: CircleCheck, label: 'GO' },
  'CONDITIONAL GO': { tone: 'warn', Icon: TriangleAlert, label: 'CONDITIONAL GO' },
  'NO-GO': { tone: 'danger', Icon: CircleX, label: 'NO-GO' },
}

export function VerdictBadge({
  verdict,
  size = 'sm',
  className = '',
}: {
  verdict: Verdict
  size?: 'sm' | 'lg'
  className?: string
}) {
  const v = VERDICT[verdict] ?? VERDICT['CONDITIONAL GO']
  if (size === 'lg') {
    return (
      <span
        className={`ti-glow inline-flex items-center gap-2 whitespace-nowrap rounded-xl border px-4 py-2 text-sm font-semibold tracking-wide ${PILL[v.tone]} ${className}`}
        style={{ ['--ti-glow' as string]: DOT_VAR[v.tone] }}
      >
        <v.Icon size={18} aria-hidden />
        {v.label}
      </span>
    )
  }
  return (
    <Pill tone={v.tone} className={className}>
      <v.Icon size={12} aria-hidden />
      {v.label}
    </Pill>
  )
}

export function ComplianceChip({ status }: { status: ComplianceStatus }) {
  return (
    <Pill tone={complianceTone(status)} dot>
      {status}
    </Pill>
  )
}

export function DocStatusChip({ status }: { status: DocStatus }) {
  return (
    <Pill tone={docTone(status)} dot>
      {status}
    </Pill>
  )
}

const SEVERITY_TONE: Record<Severity, Tone> = { High: 'danger', Medium: 'warn', Low: 'mint' }
export function SeverityChip({ severity }: { severity: Severity }) {
  return (
    <Pill tone={SEVERITY_TONE[severity] ?? 'neutral'} dot>
      {severity}
    </Pill>
  )
}

/**
 * Page / clause reference. RFP refs often chain several locations; the chip
 * shows the first and counts the rest, with the full list on hover, so it
 * stays a chip and never pushes a row off-screen.
 */
export function ClauseChip({ refText, className = '' }: { refText?: string; className?: string }) {
  if (!refText || /^not specified$/i.test(refText.trim())) return null
  const parts = refText
    .split(/;\s*/)
    .map((p) => p.trim())
    .filter(Boolean)
  const first = parts[0] ?? refText
  const more = parts.length - 1
  return (
    <span
      title={refText}
      className={`inline-flex max-w-[220px] min-w-0 items-center gap-1 rounded-md border border-line bg-fill-2 px-1.5 py-0.5 font-mono text-[10.5px] leading-4 text-fg-subtle ${className}`}
    >
      <FileText size={10} className="shrink-0" />
      <span className="min-w-0 truncate">{first}</span>
      {more > 0 && <span className="shrink-0 rounded bg-fill-4 px-1 text-[9px] text-fg-muted">+{more}</span>}
    </span>
  )
}

const BASIS: Record<Basis, { tone: Tone; label: string }> = {
  S: { tone: 'success', label: 'Stated in the tender' },
  C: { tone: 'info', label: 'Calculated by Kieth' },
  A: { tone: 'warn', label: 'Assumption — verify before relying on it' },
}
export function BasisChip({ basis }: { basis?: Basis }) {
  if (!basis || !BASIS[basis]) return null
  const b = BASIS[basis]
  return (
    <span
      title={b.label}
      aria-label={b.label}
      role="img"
      className={`inline-grid h-4.5 w-4.5 shrink-0 place-items-center rounded border font-mono text-[10px] font-bold ${PILL[b.tone]}`}
    >
      {basis}
    </span>
  )
}

export function SourceBadge({
  source,
  size = 'sm',
  className = '',
}: {
  source: FeedSource
  size?: 'sm' | 'md'
  className?: string
}) {
  const meta = SOURCE_META[source.platform]
  const tone = meta.tone as Tone
  const mirror = source.mirrorOf ? SOURCE_META[source.mirrorOf] : null
  return (
    <span
      title={meta.description}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border py-0.5 pl-1 pr-2 font-medium ${PILL[tone]} ${size === 'md' ? 'text-xs' : 'text-[11px]'} ${className}`}
    >
      <span className="grid h-4 min-w-4 place-items-center rounded-full bg-surface/80 px-1 font-mono text-[9px] font-bold">
        {source.platform === 'email' ? <Mail size={9} /> : meta.short}
      </span>
      {meta.label}
      {mirror && <span className="opacity-70">via {mirror.label}</span>}
    </span>
  )
}

export function Countdown({ to, prefix = '', className = '' }: { to?: string; prefix?: string; className?: string }) {
  const d = to ? daysUntil(to) : null
  const tone = urgencyTone(d)
  // Tooltip: the date as the rest of the app prints it, with the time when the tender gives one.
  let tip = to
  if (to && isIsoDate(to)) {
    const time = to.includes('T')
      ? new Date(to).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
      : ''
    tip = time ? `${fmtDate(to)}, ${time}` : fmtDate(to)
  }
  return (
    <Pill tone={tone} className={className} title={tip}>
      <Clock size={11} aria-hidden />
      {prefix}
      {daysLabel(d)}
    </Pill>
  )
}

// ── Progressive disclosure ─────────────────────────────────────────────────

const LINES: Record<number, string> = {
  1: 'line-clamp-1',
  2: 'line-clamp-2',
  3: 'line-clamp-3',
  4: 'line-clamp-4',
  5: 'line-clamp-5',
}

/** Long prose shows a few lines with a Read-more toggle. */
export function Clamp({
  text,
  lines = 2,
  className = '',
  as: Tag = 'p',
}: {
  text: string
  lines?: 1 | 2 | 3 | 4 | 5
  className?: string
  as?: 'p' | 'div' | 'span'
}) {
  const [open, setOpen] = useState(false)
  const long = text.length > lines * 95
  return (
    <div className={`min-w-0 ${className}`}>
      <Tag className={open || !long ? '' : LINES[lines]}>{text}</Tag>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="mt-1 rounded text-xs font-medium text-brand transition hover:underline"
        >
          {open ? 'Show less' : 'Read more'}
        </button>
      )}
    </div>
  )
}

/** Shows the first N items with a "show all" toggle. */
export function MoreList<T>({
  items,
  initial = 4,
  noun = 'items',
  className = '',
  children,
}: {
  items: T[]
  initial?: number
  noun?: string
  className?: string
  children: (item: T, index: number) => ReactNode
}) {
  const [all, setAll] = useState(false)
  const shown = all ? items : items.slice(0, initial)
  const rest = items.length - shown.length
  return (
    <div className={className}>
      {shown.map((it, i) => children(it, i))}
      {(rest > 0 || all) && items.length > initial && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          aria-expanded={all}
          className="mt-2 rounded text-xs font-medium text-brand transition hover:underline"
        >
          {all ? 'Show fewer' : `Show all ${items.length} ${noun}`}
        </button>
      )}
    </div>
  )
}

// ── Layout ─────────────────────────────────────────────────────────────────

/**
 * Collapsible report section. The header always shows the title and the
 * summary chips; the body (description + children) opens on demand. Inside a
 * SectionProvider the section registers itself for the jump index.
 */
export function Section({
  id,
  number,
  navLabel,
  eyebrow,
  title,
  summary,
  description,
  actions,
  children,
  defaultOpen = false,
  className = '',
}: {
  id: string
  number?: string
  navLabel?: string
  eyebrow?: string
  title: string
  summary?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
  defaultOpen?: boolean
  className?: string
}) {
  const [open, setOpen] = useSectionOpen(id, navLabel ?? title, number, defaultOpen)
  return (
    <section
      id={id}
      className={`min-w-0 scroll-mt-44 overflow-hidden rounded-2xl border bg-card transition ${
        open ? 'border-line' : 'border-line-subtle'
      } ${className}`}
    >
      <header className="flex items-start gap-2 px-4 py-3.5 sm:px-5">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-start gap-2.5 rounded-md text-left"
        >
          <span
            className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md border border-line bg-fill-2 text-fg-subtle transition ${
              open ? 'rotate-90 text-brand' : ''
            }`}
          >
            <ChevronRight size={14} aria-hidden />
          </span>
          <span className="min-w-0">
            {(eyebrow || number) && (
              <span className="block text-[10.5px] font-semibold uppercase tracking-[0.18em] text-brand">
                {eyebrow ?? `Section ${number}`}
              </span>
            )}
            <span className="block text-[15px] font-semibold leading-snug text-fg">{title}</span>
          </span>
        </button>
        {summary && (
          <div className="flex min-w-0 max-w-[55%] flex-wrap items-center justify-end gap-1.5">{summary}</div>
        )}
      </header>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-5 sm:px-5">
              {(description || actions) && (
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {description && <p className="min-w-0 max-w-3xl flex-1 text-sm text-fg-subtle">{description}</p>}
                  {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
                </div>
              )}
              <div className="ti-hairline my-3" />
              {children}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}

export function StatTile({
  label,
  value,
  hint,
  icon,
  tone,
  className = '',
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: ReactNode
  tone?: Tone
  className?: string
}) {
  return (
    <div className={`min-w-0 rounded-2xl border border-line bg-card p-4 ${className}`}>
      <div className="flex items-center justify-between gap-2 text-[11px] font-medium uppercase tracking-wider text-fg-subtle">
        <span className="truncate">{label}</span>
        {icon && <span className={tone ? TEXT[tone] : 'text-fg-faint'}>{icon}</span>}
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight text-fg">{value}</div>
      {hint && <div className="mt-1 truncate text-xs text-fg-subtle">{hint}</div>}
    </div>
  )
}

export function Meter({
  value,
  tone = 'brandtone',
  className = '',
  height = 6,
  label,
}: {
  value: number // 0..1
  tone?: Tone
  className?: string
  height?: number
  /** What the bar measures, for screen readers. */
  label?: string
}) {
  const v = Math.max(0, Math.min(1, value))
  return (
    <div
      className={`w-full overflow-hidden rounded-full bg-fill-3 ${className}`}
      style={{ height }}
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(v * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={`h-full rounded-full ${tone === 'brandtone' ? 'bg-brand-gradient' : DOT[tone]}`}
        style={{ width: `${Math.round(v * 100)}%`, transition: 'width 700ms cubic-bezier(0.16, 1, 0.3, 1)' }}
      />
    </div>
  )
}

export function Avatar({ name, size = 32, className = '' }: { name: string; size?: number; className?: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-brand-gradient-br font-semibold text-white ring-2 ring-surface ${className}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
      aria-hidden
    >
      {initials(name)}
    </span>
  )
}

export function KeyValue({
  label,
  value,
  clause,
  basis,
  muted,
}: {
  label: string
  value: string
  clause?: string
  basis?: Basis
  muted?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-line-subtle bg-fill-1 px-3 py-2.5">
      <div className="text-[10.5px] font-medium uppercase tracking-wider text-fg-subtle">{label}</div>
      <div className={`text-sm leading-snug ${muted ? 'italic text-fg-faint' : 'text-fg'}`}>
        <Clamp text={value} lines={3} as="span" />
      </div>
      {(clause || basis) && (
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
          <BasisChip basis={basis} />
          <ClauseChip refText={clause} />
        </div>
      )}
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  body,
  className = '',
}: {
  icon?: ReactNode
  title: string
  body?: ReactNode
  className?: string
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-2xl border border-dashed border-line px-6 py-10 text-center ${className}`}
    >
      {icon && (
        <div className="mb-3 text-fg-faint" aria-hidden>
          {icon}
        </div>
      )}
      <div className="text-sm font-medium text-fg">{title}</div>
      {body && <div className="mt-1 max-w-sm text-xs leading-relaxed text-fg-subtle">{body}</div>}
    </div>
  )
}

// ── Buttons ────────────────────────────────────────────────────────────────

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
const VARIANT: Record<Variant, string> = {
  primary:
    'bg-brand-gradient text-white shadow-lg shadow-purple-900/25 hover-brand-gradient disabled:bg-none disabled:bg-fill-4 disabled:text-fg-faint disabled:shadow-none',
  // A disabled button does not light up on hover.
  secondary:
    'border border-line bg-fill-2 text-fg-strong hover:bg-fill-4 hover:text-fg disabled:text-fg-faint disabled:hover:bg-fill-2 disabled:hover:text-fg-faint',
  ghost:
    'text-fg-muted hover:bg-fill-2 hover:text-fg disabled:text-fg-faint disabled:hover:bg-transparent disabled:hover:text-fg-faint',
  danger:
    'border border-tone-danger-bd bg-tone-danger-bg text-tone-danger-fg hover:bg-tone-danger-bg/80 disabled:opacity-60 disabled:hover:bg-tone-danger-bg',
}
// Keyboard focus: a solid brand outline, visible on every variant in both themes.
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand'
const SIZE = {
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-lg',
  md: 'h-9.5 px-4 text-sm gap-2 rounded-lg',
  lg: 'h-11 px-5 text-sm gap-2 rounded-xl',
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof SIZE }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center whitespace-nowrap font-medium transition ${FOCUS} disabled:cursor-not-allowed ${VARIANT[variant]} ${SIZE[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}

/**
 * A button that asks once before it acts: the first click arms it (the label
 * changes to `confirmLabel`), a second click within a few seconds runs
 * `onConfirm`. For actions that cost time or replace work.
 */
export function ConfirmButton({
  onConfirm,
  confirmLabel,
  armedVariant = 'danger',
  timeout = 4000,
  variant = 'secondary',
  children,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & {
  onConfirm: () => void
  confirmLabel: ReactNode
  armedVariant?: Variant
  timeout?: number
  variant?: Variant
  size?: keyof typeof SIZE
}) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = window.setTimeout(() => setArmed(false), timeout)
    return () => window.clearTimeout(t)
  }, [armed, timeout])
  return (
    <Button
      {...rest}
      variant={armed ? armedVariant : variant}
      onClick={() => {
        if (!armed) {
          setArmed(true)
          return
        }
        setArmed(false)
        onConfirm()
      }}
    >
      {armed ? confirmLabel : children}
    </Button>
  )
}

export function ButtonLink({
  variant = 'secondary',
  size = 'md',
  className = '',
  children,
  ...rest
}: LinkProps & { variant?: Variant; size?: keyof typeof SIZE }) {
  return (
    <Link
      className={`inline-flex items-center justify-center whitespace-nowrap font-medium transition ${FOCUS} ${VARIANT[variant]} ${SIZE[size]} ${className}`}
      {...rest}
    >
      {children}
    </Link>
  )
}

// ── Tables ─────────────────────────────────────────────────────────────────

export function TableWrap({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`scrollbar-themed max-w-full overflow-x-auto rounded-xl border border-line ${className}`}>
      <table className="w-full min-w-[640px] border-collapse">{children}</table>
    </div>
  )
}

export function Row({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <tr className={`border-t border-line-subtle first:border-t-0 hover:bg-fill-1 ${className}`}>{children}</tr>
}

/** Table cell text that clamps to two lines, full text on hover. */
export function Cell({ text, lines = 2 }: { text: string; lines?: 1 | 2 | 3 }) {
  return (
    <span className={`block ${LINES[lines]}`} title={text}>
      {text}
    </span>
  )
}
