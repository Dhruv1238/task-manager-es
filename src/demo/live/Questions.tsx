import { useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BadgeCheck,
  ChevronDown,
  CircleCheck,
  CircleHelp,
  CircleX,
  FileUp,
  LoaderCircle,
  Paperclip,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react'
import { fileUrl } from '../api/client'
import { factsUnread, type OpenQuestion, type VaultFacts } from '../api/types'
import { fmtDate, isIsoDate, weHaveLead } from '../lib/format'
import { Button, Clamp, Pill } from '../ui/primitives'
import { consequence, uploadFor, useQuestionActions } from './feedback'

const FIELD =
  'w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-fg placeholder:text-fg-faint focus:border-brand-edge focus:outline-none focus:ring-2 focus:ring-brand-ring'

/** What fact extraction read from an uploaded file, as small chips. */
export function FactChips({ facts, className = '' }: { facts: VaultFacts; className?: string }) {
  if (factsUnread(facts))
    return (
      <div className={`flex min-w-0 flex-wrap items-center gap-1 ${className}`}>
        <Pill tone="warn" size="xs">
          stored · not read yet
        </Pill>
      </div>
    )
  const validity = facts.validTill ? `valid till ${isIsoDate(facts.validTill) ? fmtDate(facts.validTill) : facts.validTill}` : 'no expiry stated'
  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-1 ${className}`}>
      {facts.docType && (
        <Pill tone="brandtone" size="xs" className="max-w-[200px]" title={facts.docType}>
          {facts.docType}
        </Pill>
      )}
      {facts.issuer && (
        <Pill tone="neutral" size="xs" className="max-w-[200px]" title={`Issued by ${facts.issuer}`}>
          {facts.issuer}
        </Pill>
      )}
      <Pill tone={facts.validTill ? 'info' : 'neutral'} size="xs">
        {validity}
      </Pill>
      <Pill tone={facts.nameMatchesCompany ? 'success' : 'danger'} size="xs" dot title={facts.subjectName ? `Issued to ${facts.subjectName}` : undefined}>
        {facts.nameMatchesCompany ? 'name matches' : 'name does not match'}
      </Pill>
      {facts.confidence !== 'high' && (
        <Pill tone="warn" size="xs">
          {facts.confidence} confidence
        </Pill>
      )}
    </div>
  )
}

type Mode = 'idle' | 'have' | 'busy'

/** One open question from Kieth, with "We have this" / "We don't", or the answer given and a way to change it. */
/**
 * One open question. `brief` is for a host that already shows the requirement and what we have
 * (a blocking-gap card): the explanation under the ask is left out there.
 */
export function QuestionCard({
  q,
  slug,
  showSource = false,
  brief = false,
}: {
  q: OpenQuestion
  slug: string
  showSource?: boolean
  brief?: boolean
}) {
  const { answer, attach } = useQuestionActions(slug)
  const [mode, setMode] = useState<Mode>('idle')
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState('')
  const [value, setValue] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const effect = consequence(q.ifNegative)
  const upload = uploadFor(q.answer?.documentId)
  const asking = q.status === 'open' || editing

  const done = (ok: boolean) => {
    setMode(ok ? 'idle' : 'have')
    if (ok) {
      setEditing(false)
      setNote('')
      setValue('')
    }
  }
  const confirm = async () => {
    setMode('busy')
    const body = q.kind === 'provide_value' ? { confirmed: true, value: value.trim(), note: note.trim() || undefined } : { confirmed: true, note: note.trim() || undefined }
    done(await answer(q, body))
  }
  const decline = async () => {
    setMode('busy')
    const ok = await answer(q, { confirmed: false })
    setMode('idle')
    if (ok) setEditing(false)
  }
  const onFile = async (file: File) => {
    setMode('busy')
    done((await attach(q, file)) !== null)
  }

  if (q.status === 'dismissed' && !editing) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-xs text-fg-subtle">
        <CircleCheck size={13} className="shrink-0 text-fg-faint" />
        <span className="min-w-0 flex-1 truncate" title={q.prompt}>
          {q.prompt}
        </span>
        <span className="shrink-0">No longer needed</span>
      </div>
    )
  }

  return (
    <div className="rounded-lg border border-line bg-card p-3" data-question-id={q.id}>
      <div className="flex items-start gap-2">
        <CircleHelp size={14} className="mt-0.5 shrink-0 text-brand" />
        <div className="min-w-0 flex-1">
          <div className="text-[10.5px] font-semibold uppercase tracking-wider text-brand">
            Kieth asks{showSource ? ` · ${q.source === 'condition' ? 'condition' : q.source === 'checklist' ? 'document' : 'gap'}` : ''}
          </div>
          <div className="mt-0.5 text-sm font-medium leading-snug text-fg">{q.prompt}</div>
          {q.why && !brief && (
            <div title={q.why}>
              <Clamp text={weHaveLead(q.why)} lines={2} className="mt-1 text-xs leading-snug text-fg-subtle" />
            </div>
          )}
          <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1">
            {q.owner && (
              <Pill tone="neutral" size="xs" className="max-w-[200px]">
                {q.owner}
              </Pill>
            )}
            {q.dueBy && <Pill tone="info" size="xs">due {fmtDate(q.dueBy)}</Pill>}
            {q.kind === 'attach_document' && q.docType && (
              <Pill tone="brandtone" size="xs" className="max-w-[200px]">
                <Paperclip size={10} />
                {q.docType}
              </Pill>
            )}
          </div>
        </div>
      </div>

      {!asking && q.answer && (
        <div className="mt-2.5 rounded-md border border-line-subtle bg-fill-1 px-2.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {q.answer.confirmed === false ? (
              <span className="inline-flex items-center gap-1 font-medium text-tone-danger-fg">
                <CircleX size={13} />
                We don't have this
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-medium text-tone-success-fg">
                <BadgeCheck size={13} />
                {q.answer.documentId ? 'Document attached' : q.answer.value ? `We have: ${q.answer.value}` : 'Confirmed — we have this'}
              </span>
            )}
            {q.answer.documentId && (
              <a href={fileUrl(q.answer.documentId)} target="_blank" rel="noreferrer" className="max-w-[220px] truncate text-brand hover:underline">
                {upload?.name ?? upload?.filename ?? 'Open file'}
              </a>
            )}
            <button type="button" onClick={() => setEditing(true)} className="ml-auto font-medium text-brand hover:underline">
              Change
            </button>
          </div>
          {q.answer.confirmed === false && effect && <div className="mt-1 font-medium text-tone-danger-fg">{effect}</div>}
          {q.answer.note && <div className="mt-1 text-fg-muted">{q.answer.note}</div>}
          {upload && <FactChips facts={upload.facts} className="mt-1.5" />}
        </div>
      )}

      {asking && mode !== 'have' && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" disabled={mode === 'busy'} onClick={() => setMode('have')}>
            <CircleCheck size={13} />
            We have this
          </Button>
          <Button size="sm" variant="danger" disabled={mode === 'busy'} onClick={() => void decline()} title={effect ?? undefined}>
            <CircleX size={13} />
            We don't
          </Button>
          {mode === 'busy' && <LoaderCircle size={14} className="animate-spin text-fg-subtle" />}
          {effect && mode !== 'busy' && (
            <span className="inline-flex items-center gap-1 text-[11px] text-fg-subtle">
              <ShieldAlert size={11} />
              If not: {effect.replace(/^This makes the bid a /, '').replace(/^The bid stays /, '')}
            </span>
          )}
          {editing && (
            <button type="button" onClick={() => setEditing(false)} className="ml-auto text-xs text-fg-subtle hover:text-fg">
              Keep the answer
            </button>
          )}
        </div>
      )}

      <AnimatePresence initial={false}>
        {asking && mode === 'have' && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="mt-2.5 space-y-2">
              {q.kind === 'attach_document' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="primary" onClick={() => fileRef.current?.click()}>
                    <FileUp size={13} />
                    Attach the PDF
                  </Button>
                  <button type="button" className="text-xs font-medium text-brand hover:underline" onClick={() => void confirm()}>
                    Confirm without a file
                  </button>
                  <span className="text-[11px] text-fg-faint">Kieth reads the issuer, validity and name on it</span>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="application/pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) void onFile(f)
                      e.target.value = ''
                    }}
                  />
                </div>
              ) : (
                <>
                  {q.kind === 'provide_value' && (
                    <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="The value (amount, number, date…)" aria-label="Value" className={FIELD} />
                  )}
                  <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the team (optional)" aria-label="Note" rows={2} className={FIELD} />
                  <div className="flex gap-2">
                    <Button size="sm" variant="primary" disabled={q.kind === 'provide_value' && !value.trim()} onClick={() => void confirm()}>
                      <CircleCheck size={13} />
                      Confirm
                    </Button>
                  </div>
                </>
              )}
              <button type="button" onClick={() => setMode('idle')} className="text-xs text-fg-subtle hover:text-fg">
                Cancel
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {mode === 'busy' && q.kind === 'attach_document' && (
        <div className="mt-2 flex items-center gap-1.5 text-xs text-fg-subtle">
          <LoaderCircle size={13} className="animate-spin" />
          Uploading and reading the file…
        </div>
      )}
    </div>
  )
}

/**
 * Top of the Eligibility tab: how many questions are open / answered, a
 * "Re-run Kieth" once anything is answered, and the questions that have no
 * gap card of their own (conditions, checklist documents).
 */
export function QuestionsBanner({
  slug,
  questions,
  others,
  onReassess,
  busy,
}: {
  slug: string
  questions: OpenQuestion[]
  /** Questions not shown under a gap card. */
  others: OpenQuestion[]
  onReassess?: () => void
  busy?: boolean
}) {
  const [open, setOpen] = useState(false)
  const openCount = questions.filter((q) => q.status === 'open').length
  const answered = questions.filter((q) => q.status === 'answered').length
  const othersOpen = others.filter((q) => q.status === 'open').length
  return (
    <div className="rounded-2xl border border-brand-edge bg-brand-soft px-4 py-3" data-testid="questions-banner">
      <div className="flex flex-wrap items-center gap-3">
        <CircleHelp size={16} className="shrink-0 text-brand" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-fg">
            {openCount} open question{openCount === 1 ? '' : 's'} · {answered} answered
          </div>
          <div className="text-xs text-fg-muted">
            {questions.length === 0
              ? 'Kieth has no questions for this tender yet — they appear here for every gap it cannot prove from the vault.'
              : answered > 0
                ? 'Re-run Kieth to re-assess the verdict with your answers.'
                : 'Answer what you can below; each answer goes into the next assessment.'}
          </div>
        </div>
        {answered > 0 && onReassess && (
          <Button size="sm" variant="primary" onClick={onReassess} disabled={busy}>
            <RotateCcw size={13} />
            Re-run Kieth
          </Button>
        )}
      </div>
      {others.length > 0 && (
        <div className="mt-3 border-t border-brand-edge/40 pt-2">
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-fg">
            <span>
              Conditions and documents · {othersOpen} open of {others.length}
            </span>
            <ChevronDown size={14} className={`text-fg-subtle transition ${open ? 'rotate-180' : ''}`} />
          </button>
          {open && (
            <div className="mt-2 grid gap-2 md:grid-cols-2">
              {others.map((q) => (
                <QuestionCard key={q.id} q={q} slug={slug} showSource />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
