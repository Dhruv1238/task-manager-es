import { createContext, useContext } from 'react'

export type ToastKind = 'ok' | 'info' | 'warn'
export type PushToast = (text: string, kind?: ToastKind) => void

export const ToastCtx = createContext<PushToast | undefined>(undefined)

export function useToast(): PushToast {
  const ctx = useContext(ToastCtx)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}
