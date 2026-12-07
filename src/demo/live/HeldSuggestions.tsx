import { ExternalLink, FolderCheck, Loader2, Undo2 } from 'lucide-react'
import { fileUrl } from '../api/client'
import type { HeldSuggestion } from '../api/types'
import { Button } from '../ui/primitives'
import { heldLine, type HeldApi } from './held'

/**
 * Under a document that still waits for a file: the files the company already holds that are the
 * same kind of document, each one click away from being inserted. Once one is in, the same place
 * says so and offers to take it out again. Renders nothing when there is nothing to say.
 */
export function HeldSuggestions({ itemKey, held, className = '' }: { itemKey: string; held: HeldApi; className?: string }) {
  const item = held.byKey.get(itemKey)
  const inserted = held.inserted.get(itemKey)
  const busy = held.busy === itemKey
  const error = held.errors[itemKey]

  if (inserted) {
    return (
      <div className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted ${className}`} data-held="inserted">
        <FolderCheck size={13} aria-hidden className="shrink-0 text-tone-success-fg" />
        <span className="min-w-0 truncate" title={inserted.filename}>
          Inserted from the vault: <span className="text-fg">{inserted.filename}</span>
        </span>
        <button
          type="button"
          disabled={held.busy !== null}
          onClick={() => void held.undo(itemKey)}
          className="inline-flex items-center gap-1 rounded font-medium text-brand transition hover:underline disabled:text-fg-faint disabled:no-underline"
        >
          {busy ? <Loader2 size={12} aria-hidden className="animate-spin" /> : <Undo2 size={12} aria-hidden />}
          Take it out
        </button>
        {error && <span className="basis-full text-tone-danger-fg">{error}</span>}
      </div>
    )
  }

  const suggestions = item?.suggestions ?? []
  if (!suggestions.length) return null
  return (
    <div className={`min-w-0 rounded-lg border border-brand-edge bg-brand-soft p-2.5 ${className}`} data-held="suggestions">
      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-brand">
        <FolderCheck size={12} aria-hidden />
        {suggestions.length === 1 ? 'Already in the vault' : `Already in the vault · ${suggestions.length} files`}
      </div>
      <ul className="mt-1.5 space-y-2">
        {suggestions.map((s, i) => (
          <Suggestion key={s.documentId} s={s} first={i === 0} disabled={held.busy !== null} busy={busy} onInsert={() => void held.insert(itemKey, s)} />
        ))}
      </ul>
      {error && <p className="mt-1.5 text-xs text-tone-danger-fg">{error}</p>}
    </div>
  )
}

function Suggestion({ s, first, disabled, busy, onInsert }: { s: HeldSuggestion; first: boolean; disabled: boolean; busy: boolean; onInsert: () => void }) {
  return (
    <li className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1.5">
      <div className="min-w-0 flex-1 basis-56">
        <div className="truncate text-sm font-medium text-fg" title={s.name}>
          {s.name}
        </div>
        <div className="mt-0.5 text-xs leading-snug text-fg-subtle">{heldLine(s)}</div>
        <div className="mt-0.5 text-xs leading-snug text-fg-muted">{s.why}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button size="sm" variant={first && s.match === 'same' ? 'primary' : 'secondary'} disabled={disabled} onClick={onInsert} aria-label={`Insert ${s.name}`}>
          {busy ? <Loader2 size={13} aria-hidden className="animate-spin" /> : <FolderCheck size={13} aria-hidden />}
          Insert
        </Button>
        <a
          href={fileUrl(s.documentId)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-fg-muted transition hover:bg-fill-2 hover:text-fg"
          aria-label={`View ${s.name}`}
        >
          <ExternalLink size={12} aria-hidden />
          View
        </a>
      </div>
    </li>
  )
}
