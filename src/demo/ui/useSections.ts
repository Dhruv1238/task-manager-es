import { createContext, useCallback, useContext, useEffect, useState } from 'react'

export interface SectionMeta {
  id: string
  label: string
  number?: string
}

export interface SectionsCtx {
  sections: SectionMeta[]
  /** Adds a section in mount order; returns the unregister function. Stable identity. */
  register: (meta: SectionMeta) => () => void
  /** Updates a registered section's label in place. Stable identity. */
  update: (meta: SectionMeta) => void
  isOpen: (id: string, fallback: boolean) => boolean
  setOpen: (id: string, open: boolean) => void
  openAll: () => void
  closeAll: () => void
}

export const SectionsContext = createContext<SectionsCtx | null>(null)

export function useSections(): SectionsCtx | null {
  return useContext(SectionsContext)
}

/**
 * Open state for one section: registry-backed inside a provider, local
 * otherwise. Registration depends only on the provider's stable `register`
 * callback — never on the context value itself, which changes on every
 * registration and would otherwise loop (register → new context → re-register).
 */
export function useSectionOpen(id: string, label: string, number: string | undefined, defaultOpen: boolean) {
  const ctx = useContext(SectionsContext)
  const register = ctx?.register
  const update = ctx?.update
  const [local, setLocal] = useState(defaultOpen)

  useEffect(() => (register ? register({ id, label, number }) : undefined), [register, id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    update?.({ id, label, number })
  }, [update, id, label, number])

  const open = ctx ? ctx.isOpen(id, defaultOpen) : local
  const setOpen = useCallback((v: boolean) => (ctx ? ctx.setOpen(id, v) : setLocal(v)), [ctx, id])
  return [open, setOpen] as const
}
