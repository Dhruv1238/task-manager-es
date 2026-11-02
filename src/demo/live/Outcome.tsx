import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { CircleX, Lightbulb, LoaderCircle, ThumbsDown, Trophy, X } from 'lucide-react'
import type { OutcomeInput, OutcomeResult, TenderOutcome } from '../api/types'
import { fmtDateTime, fmtInr } from '../lib/format'
import AiOrb from '../ui/AiOrb'
import { Button, Pill, Section } from '../ui/primitives'
import type { Tone } from '../ui/tones'
import { useTenderExtras } from './feedback'
import { RESULT_LABEL, useOutcomeActions } from './packOutcome'

const RESULT_TONE: Record<OutcomeResult, Tone> = { won: 'success', lost: 'danger', not_submitted: 'neutral' }

function ResultIcon({ result, size = 13, className = '' }: { result: OutcomeResult; size?: number; className?: string }) {
  if (result === 'won') return <Trophy size={size} className={className} />
  if (result === 'lost') return <ThumbsDown size={size} className={className} />
  return <CircleX size={size} className={className} />
}

/** Live mode: the recorded result, for the Overview header. */
export function OutcomeChip({ outcome, size = 'sm' }: { outcome: TenderOutcome; size?: 'xs' | 'sm' | 'md' }) {
  const rank = outcome.rank ? ` · L${outcome.rank}` : ''
  return (
    <Pill tone={RESULT_TONE[outcome.result]} size={size} title={outcome.reason || `Outcome recorded ${fmtDateTime(outcome.recordedAt)}`}>
      <ResultIcon result={outcome.result} size={11} />
      {RESULT_LABEL[outcome.result]}
      {outcome.result !== 'not_submitted' ? rank : ''}
    </Pill>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 px-3 py-2">
      <div className="text-[10.5px] font-medium uppercase tracking-wider text-fg-subtle">{label}</div>
      <div className="mt-0.5 truncate text-sm font-semibold text-fg">{children}</div>
    </div>
  )
}

const has = (n: number | undefined | null): n is number => typeof n === 'number' && Number.isFinite(n)

function OutcomeSummary({ outcome: o }: { outcome: TenderOutcome }) {
  const gap = has(o.ourPrice) && has(o.l1Price) && o.l1Price > 0 ? ((o.ourPrice - o.l1Price) / o.l1Price) * 100 : null
  const box =
    o.result === 'won'
      ? 'border-tone-success-bd bg-tone-success-bg'
      : o.result === 'lost'
        ? 'border-tone-danger-bd bg-tone-danger-bg'
        : 'border-line bg-fill-1'
  return (
    <div className="space-y-3">
      <div className={`flex flex-wrap items-center gap-3 rounded-xl border p-4 ${box}`}>
        <ResultIcon
          result={o.result}
          size={18}
          className={o.result === 'won' ? 'text-success-dot' : o.result === 'lost' ? 'text-danger-dot' : 'text-fg-subtle'}
        />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-fg">Outcome recorded: {RESULT_LABEL[o.result]}</div>
          {o.reason && <div className="text-xs text-fg-muted">{o.reason}</div>}
        </div>
        <span className="text-[11px] text-fg-faint">{fmtDateTime(o.recordedAt)}</span>
      </div>
      {(has(o.technicalScore) || has(o.rank) || has(o.ourPrice) || has(o.l1Price)) && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {has(o.technicalScore) && <Fact label="Technical score">{o.technicalScore}</Fact>}
          {has(o.rank) && <Fact label="Rank">L{o.rank}</Fact>}
          {has(o.ourPrice) && (
            <Fact label="Our price">
              {fmtInr(o.ourPrice)}
              {gap !== null && Math.abs(gap) >= 0.05 && (
                <span className={`ml-1.5 text-xs font-medium ${gap > 0 ? 'text-tone-danger-fg' : 'text-tone-success-fg'}`}>
                  {gap > 0 ? '+' : ''}
                  {gap.toFixed(1)}% vs L1
                </span>
              )}
            </Fact>
          )}
          {has(o.l1Price) && <Fact label="L1 price">{fmtInr(o.l1Price)}</Fact>}
        </div>
      )}
      {o.evaluatorNotes && (
        <div className="rounded-xl border border-line-subtle bg-fill-1 p-3">
          <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Evaluator notes</div>
          <p className="mt-1 whitespace-pre-line text-sm text-fg-muted">{o.evaluatorNotes}</p>
        </div>
      )}
    </div>
  )
}

function Lessons({ lessons }: { lessons: string[] }) {
  return (
    <div className="mt-4 rounded-2xl border border-brand-edge bg-brand-soft p-4" data-testid="outcome-lessons">
      <div className="flex items-center gap-2.5">
        <AiOrb size={28} />
        <div>
          <div className="text-sm font-semibold text-fg">What Kieth learned</div>
          <div className="text-[11px] text-fg-subtle">Kept in memory — Kieth reads these when it assesses the next similar tender.</div>
        </div>
      </div>
      {lessons.length === 0 ? (
        <p className="mt-3 text-sm text-fg-subtle">No lessons yet — update the outcome to have Kieth try again.</p>
      ) : (
        <ol className="mt-3 space-y-1.5">
          {lessons.map((l, i) => (
            <li key={`${i}-${l}`} className="flex gap-2.5 text-sm leading-snug text-fg-muted">
              <Lightbulb size={14} className="mt-0.5 shrink-0 text-brand" />
              <span className="min-w-0">{l}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

const field =
  'w-full rounded-lg border border-line bg-fill-1 px-3 py-2 text-sm text-fg placeholder:text-fg-faint focus:border-brand-edge focus:outline-none'

/** '' → undefined; anything else must be a finite, non-negative number. */
function num(v: string): number | undefined | null {
  const t = v.replace(/[,\s₹]/g, '')
  if (!t) return undefined
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? n : null
}

const str = (n: number | undefined) => (has(n) ? String(n) : '')

function OutcomeDialog({ slug, initial, onClose }: { slug: string; initial: TenderOutcome | null; onClose: () => void }) {
  const { save } = useOutcomeActions(slug)
  const titleId = useId()
  const [result, setResult] = useState<OutcomeResult>(initial?.result ?? 'won')
  const [reason, setReason] = useState(initial?.reason ?? '')
  const [score, setScore] = useState(str(initial?.technicalScore))
  const [rank, setRank] = useState(str(initial?.rank))
  const [ourPrice, setOurPrice] = useState(str(initial?.ourPrice))
  const [l1Price, setL1Price] = useState(str(initial?.l1Price))
  const [notes, setNotes] = useState(initial?.evaluatorNotes ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const parsed = { technicalScore: num(score), rank: num(rank), ourPrice: num(ourPrice), l1Price: num(l1Price) }
    const bad = Object.entries(parsed).find(([, v]) => v === null)
    if (bad) {
      setError('Scores, rank and prices must be plain non-negative numbers.')
      return
    }
    if (parsed.rank !== undefined && parsed.rank !== null && (!Number.isInteger(parsed.rank) || parsed.rank < 1)) {
      setError('Rank is a whole number from 1 (L1).')
      return
    }
    const input: OutcomeInput = { result }
    if (reason.trim()) input.reason = reason.trim()
    if (notes.trim()) input.evaluatorNotes = notes.trim()
    if (has(parsed.technicalScore)) input.technicalScore = parsed.technicalScore
    if (has(parsed.rank)) input.rank = parsed.rank
    if (has(parsed.ourPrice)) input.ourPrice = parsed.ourPrice
    if (has(parsed.l1Price)) input.l1Price = parsed.l1Price
    setError(null)
    setBusy(true)
    const res = await save(input)
    setBusy(false)
    if (res) onClose()
  }

  const label = (text: string) => <span className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-fg-subtle">{text}</span>

  return (
    <motion.div
      className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-canvas/70 px-4 py-8 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <motion.form
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={submit}
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98 }}
        transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-lg rounded-3xl border border-line bg-elevated p-6 shadow-xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">Live · HIVE service</div>
            <h2 id={titleId} className="mt-1 text-xl font-semibold tracking-tight text-fg">
              {initial ? 'Update the outcome' : 'Record the outcome'}
            </h2>
            <p className="mt-1 text-sm text-fg-muted">Kieth turns the result into lessons it reads the next time a similar tender comes in.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-fg-subtle transition hover:bg-fill-2 hover:text-fg disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>

        <fieldset className="mt-5" disabled={busy}>
          <legend className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-fg-subtle">Result</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup">
            {(['won', 'lost', 'not_submitted'] as const).map((v) => (
              <label
                key={v}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-ring ${
                  result === v ? 'border-brand-edge bg-brand-soft text-fg' : 'border-line bg-surface text-fg-muted hover:text-fg'
                }`}
              >
                <input type="radio" name="outcome-result" value={v} checked={result === v} onChange={() => setResult(v)} className="sr-only" />
                <ResultIcon result={v} />
                {RESULT_LABEL[v]}
              </label>
            ))}
          </div>
        </fieldset>

        <label className="mt-4 block">
          {label('What decided it')}
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={busy}
            rows={2}
            placeholder="L1 price gap, technical score, a missing document…"
            className={field}
          />
        </label>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="block">
            {label('Technical score')}
            <input value={score} onChange={(e) => setScore(e.target.value)} disabled={busy} inputMode="decimal" placeholder="e.g. 78" className={field} />
          </label>
          <label className="block">
            {label('Rank (1 = L1)')}
            <input value={rank} onChange={(e) => setRank(e.target.value)} disabled={busy} inputMode="numeric" placeholder="e.g. 2" className={field} />
          </label>
          <label className="block">
            {label('Our price (₹)')}
            <input value={ourPrice} onChange={(e) => setOurPrice(e.target.value)} disabled={busy} inputMode="decimal" placeholder="e.g. 4250000" className={field} />
          </label>
          <label className="block">
            {label('L1 price (₹)')}
            <input value={l1Price} onChange={(e) => setL1Price(e.target.value)} disabled={busy} inputMode="decimal" placeholder="e.g. 3980000" className={field} />
          </label>
        </div>

        <label className="mt-3 block">
          {label('Evaluator notes')}
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={busy}
            rows={3}
            placeholder="Anything the committee said, from the minutes or the debrief"
            className={field}
          />
        </label>

        {error && <div className="mt-3 rounded-xl border border-tone-danger-bd bg-tone-danger-bg px-3 py-2 text-xs text-tone-danger-fg">{error}</div>}

        <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Trophy size={15} />}
            {busy ? 'Kieth is learning…' : 'Save outcome'}
          </Button>
        </div>
      </motion.form>
    </motion.div>
  )
}

/**
 * Live mode only: the Plan tab's outcome section. "Record outcome" posts to
 * the service, which stores it and has Kieth draw lessons from it; the
 * lessons show here as "What Kieth learned".
 */
export function OutcomeSection({ slug }: { slug: string }) {
  const { outcome, lessons } = useTenderExtras(slug)
  const [open, setOpen] = useState(false)
  return (
    <>
      <Section
        id="outcome"
        eyebrow="Result"
        title={outcome ? `Outcome · ${RESULT_LABEL[outcome.result]}` : 'Outcome'}
        navLabel="Outcome"
        defaultOpen
        description={
          outcome
            ? 'What happened, and what Kieth takes from it into the next similar tender.'
            : 'Once the department announces the result, record it here. Kieth turns it into lessons for the next similar tender.'
        }
        summary={
          outcome ? (
            <OutcomeChip outcome={outcome} />
          ) : (
            <Pill tone="neutral" size="sm">
              not recorded
            </Pill>
          )
        }
        actions={
          <Button variant={outcome ? 'secondary' : 'primary'} onClick={() => setOpen(true)} data-testid="record-outcome">
            <Trophy size={15} />
            {outcome ? 'Update outcome' : 'Record outcome'}
          </Button>
        }
      >
        {outcome ? (
          <OutcomeSummary outcome={outcome} />
        ) : (
          <p className="text-sm text-fg-subtle">No outcome yet.</p>
        )}
        {(outcome || lessons.length > 0) && <Lessons lessons={lessons} />}
      </Section>
      {/* Portalled: the report body is a transformed stacking context under the sticky tab bar. */}
      {createPortal(
        <AnimatePresence>{open && <OutcomeDialog slug={slug} initial={outcome} onClose={() => setOpen(false)} />}</AnimatePresence>,
        document.body,
      )}
    </>
  )
}
