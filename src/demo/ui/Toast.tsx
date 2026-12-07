import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { ToastCtx } from './useToast'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Info, TriangleAlert } from 'lucide-react'

type Kind = 'ok' | 'info' | 'warn'
interface Toast {
  id: number
  kind: Kind
  text: string
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const seq = useRef(0)

  const push = useCallback((text: string, kind: Kind = 'info') => {
    const id = ++seq.current
    setToasts((t) => [...t, { id, kind, text }].slice(-3))
    // Long messages stay up long enough to be read (about 2.8 s for a short line, 7 s at most).
    const ms = Math.min(7000, Math.max(2800, text.length * 55))
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms)
  }, [])

  const value = useMemo(() => push, [push])

  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex flex-col items-center gap-2 px-4 sm:items-end sm:px-6"
      >
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.2 }}
              className="pointer-events-auto flex max-w-sm items-start gap-2.5 rounded-xl border border-line bg-elevated px-3.5 py-2.5 text-sm text-fg shadow-xl shadow-black/20"
            >
              <span
                aria-hidden
                className={`mt-0.5 shrink-0 ${
                  t.kind === 'ok' ? 'text-success-dot' : t.kind === 'warn' ? 'text-warn-dot' : 'text-brand'
                }`}
              >
                {t.kind === 'ok' ? <Check size={15} /> : t.kind === 'warn' ? <TriangleAlert size={15} /> : <Info size={15} />}
              </span>
              <span className="min-w-0 break-words">{t.text}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  )
}
