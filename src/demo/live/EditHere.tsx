import { lazy, Suspense, type ComponentType } from 'react'
import { LoaderCircle } from 'lucide-react'

/**
 * Live mode: where "Edit here" opens. The editor itself (InPlaceEditor.tsx) is loaded only when
 * someone asks for it. It is looked up, not imported by name, so this file builds whether or not
 * the editor is in the tree; without it `EDIT_HERE_READY` is false and the button stays disabled.
 */

export interface InPlaceEditorProps {
  slug: string
  /** The pack item's key, or `cv:<personId>`. */
  itemKey: string
  title: string
  onClose: () => void
  onSaved: () => void
}

type EditorModule = { InPlaceEditor: ComponentType<InPlaceEditorProps> }
const found = import.meta.glob<EditorModule>('./InPlaceEditor.tsx')
const load = found['./InPlaceEditor.tsx']
const InPlaceEditor = load ? lazy(() => load().then((m) => ({ default: m.InPlaceEditor }))) : null

/** The in-app editor is part of this build. */
export const EDIT_HERE_READY = InPlaceEditor !== null

/**
 * The in-app editor for one document. It draws itself over the whole page; this only loads it, and
 * says so while it is on its way. Renders nothing when the editor is not part of this build.
 */
export function EditHereHost(props: InPlaceEditorProps) {
  if (!InPlaceEditor) return null
  return (
    <Suspense
      fallback={
        <div data-edit-here="opening" role="status" className="fixed inset-0 z-[70] flex items-center justify-center gap-2 bg-canvas text-sm text-fg-muted">
          <LoaderCircle size={15} className="animate-spin" aria-hidden />
          Opening the editor…
        </div>
      }
    >
      <InPlaceEditor {...props} />
    </Suspense>
  )
}
