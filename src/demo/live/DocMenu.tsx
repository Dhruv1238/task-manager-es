import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown, Download, Ellipsis, Layers, ListPlus, ListTodo, Paperclip, Trash2, Undo2, X } from 'lucide-react'
import type { MoreAction, MoreActionId } from './docActions'

/**
 * "More" in a document's preview header: the actions that are not the next step (replace the
 * document with a file, add pages after it, take it out of the pack or put it back, remove its file,
 * download it as Word). One button, so the header keeps one main action in sight.
 *
 * Keyboard: Enter / Space / ArrowDown open it on the first item, ArrowUp on the last; the arrows,
 * Home and End move between items; Escape (or a click elsewhere) closes it and focus goes back to
 * the button.
 */

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring'
const ICON: Record<MoreActionId, typeof Paperclip> = {
  replace: Paperclip,
  'remove-file': X,
  'add-after': ListPlus,
  remove: Trash2,
  'put-back': Undo2,
  'open-in-pack': Layers,
  word: Download,
  'view-task': ListTodo,
}

export function DocMenu({ title, actions, onAction, open: startOpen = false }: { title: string; actions: MoreAction[]; onAction: (id: MoreActionId) => void; open?: boolean }) {
  const [open, setOpen] = useState(startOpen)
  const rootRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  // where focus goes once the list is drawn: the first item, the last, or nowhere (a mouse click)
  const focusOnOpen = useRef<'first' | 'last' | null>(null)

  const items = () => [...(rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [])]
  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) buttonRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    const want = focusOnOpen.current
    focusOnOpen.current = null
    if (want) {
      const list = items()
      ;(want === 'first' ? list[0] : list[list.length - 1])?.focus()
    }
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  if (!actions.length) return null

  const onButtonKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      focusOnOpen.current = e.key === 'ArrowDown' ? 'first' : 'last'
      setOpen(true)
    }
  }
  const onMenuKey = (e: KeyboardEvent) => {
    const list = items()
    const i = list.indexOf(document.activeElement as HTMLButtonElement)
    let next: HTMLButtonElement | undefined
    if (e.key === 'ArrowDown') next = list[(i + 1) % list.length]
    else if (e.key === 'ArrowUp') next = list[(i - 1 + list.length) % list.length]
    else if (e.key === 'Home') next = list[0]
    else if (e.key === 'End') next = list[list.length - 1]
    else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close(true)
      return
    } else if (e.key === 'Tab') {
      setOpen(false)
      return
    }
    if (next) {
      e.preventDefault()
      next.focus()
    }
  }

  return (
    <span ref={rootRef} data-doc-menu className="relative inline-flex">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`More for ${title}`}
        onClick={(e) => {
          // from the keyboard (Enter / Space) the list opens on its first item
          if (!open && e.detail === 0) focusOnOpen.current = 'first'
          setOpen((v) => !v)
        }}
        onKeyDown={onButtonKey}
        className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-line bg-fill-2 px-2.5 text-xs font-medium text-fg-strong transition hover:bg-fill-4 hover:text-fg ${FOCUS}`}
      >
        <Ellipsis size={14} aria-hidden />
        More
        <ChevronDown size={12} className={`transition ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={`More for ${title}`}
          onKeyDown={onMenuKey}
          className="absolute left-0 top-9 z-30 w-72 max-w-[80vw] overflow-hidden rounded-xl border border-line bg-elevated shadow-xl"
        >
          {actions.map((a, n) => {
            const Icon = ICON[a.id]
            return (
              <button
                key={a.id}
                type="button"
                role="menuitem"
                data-doc-action={a.id}
                disabled={a.disabled}
                title={a.disabled ? a.hint : undefined}
                onClick={() => {
                  close(true)
                  onAction(a.id)
                }}
                className={`flex w-full items-start gap-2.5 px-3 py-2 text-left transition hover:bg-fill-2 focus:bg-fill-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:bg-transparent ${n ? 'border-t border-line-subtle' : ''}`}
              >
                <Icon size={14} className={`mt-0.5 shrink-0 ${a.danger ? 'text-tone-danger-fg' : 'text-brand'}`} aria-hidden />
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-fg">{a.label}</span>
                  <span className="block text-[11px] leading-snug text-fg-subtle">{a.hint}</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </span>
  )
}
