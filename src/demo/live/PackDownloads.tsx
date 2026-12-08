import { useId, useState } from 'react'
import { ChevronDown, ExternalLink, FileDown, FileText, LoaderCircle } from 'lucide-react'
import { packFileUrl } from '../api/client'
import type { PackFormat, PackManifestEntry } from '../api/types'
import { useData } from '../data/useData'
import { Button, Pill } from '../ui/primitives'
import { FORMAT_LABEL, usePackDownload } from './packOutcome'
import { fileSize as size, madeLabel, partLabel, usePackFile } from './packFileState'

const BUTTON_LABEL: Record<PackFormat, string> = { pdf: 'Download PDF', docx: 'Download Word' }

function pageSpan(e: Pick<PackManifestEntry, 'startPage' | 'endPage'>): string {
  return e.startPage === e.endPage ? `p. ${e.startPage}` : `pp. ${e.startPage}–${e.endPage}`
}

/**
 * Live mode only: the bid pack rendered by the HIVE service. The buttons open
 * the file in a new tab (made again first unless the one shown was made in
 * this session from the pack as it stands); the line under them shows the
 * latest files and what the PDF holds, in plain words.
 */
export function PackDownloads({
  slug,
  contentsOpen = false,
  quiet = false,
}: {
  slug: string
  /** The contents list starts open (tests). */
  contentsOpen?: boolean
  /** Another button beside these is the step to take now: neither download is drawn as the main action. */
  quiet?: boolean
}) {
  const { busy, download } = usePackDownload(slug)
  const { clockFrozen } = useData()
  // the bid pack view's "Update the file" makes the same files: one at a time
  const file = usePackFile(slug)
  const making = file.busy
  const packFiles = file.files
  const [showManifest, setShowManifest] = useState(contentsOpen)
  const listId = useId()
  const pdf = packFiles?.pdf ?? null
  const docx = packFiles?.docx ?? null
  // The Word copy could not be made with the PDF shown: its button is off, and says why.
  const wordError = packFiles?.docxError ?? null
  const manifest = pdf?.manifest ?? []
  const made = madeLabel(packFiles?.generatedAt, { madeHere: file.madeHere, clockFrozen })

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5" data-testid="pack-downloads">
        {(['pdf', 'docx'] as const).map((fmt) => (
          <Button
            key={fmt}
            size="sm"
            variant={fmt === 'pdf' && !quiet ? 'primary' : 'secondary'}
            disabled={busy !== null || making || (fmt === 'docx' && wordError !== null)}
            aria-busy={busy === fmt}
            onClick={() => void download(fmt)}
            title={
              fmt === 'pdf'
                ? 'The whole bid pack as one print-ready PDF, with the attached files inside'
                : (wordError ?? 'The whole bid pack as one Word file you can edit')
            }
          >
            {busy === fmt ? <LoaderCircle size={13} className="animate-spin" /> : fmt === 'pdf' ? <FileDown size={13} /> : <FileText size={13} />}
            {busy === fmt ? 'Making the file…' : BUTTON_LABEL[fmt]}
          </Button>
        ))}
      </div>
      {wordError && (
        <p data-word-error role="status" className="w-full text-xs text-tone-warn-fg">
          {wordError}
        </p>
      )}
      <div className="w-full min-w-0 text-xs text-fg-subtle">
        {packFiles?.generatedAt ? (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                {made ? `Bid pack file ${made}` : 'Latest bid pack file'}
                {pdf ? ` · ${pdf.pages} pages` : ''}
              </span>
              {pdf && (
                <a href={packFileUrl(slug, 'pdf')} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand hover:underline">
                  <ExternalLink size={11} />
                  Open {FORMAT_LABEL.pdf}
                  {size(pdf.bytes) && <span className="font-mono text-[10.5px] text-fg-faint">{size(pdf.bytes)}</span>}
                </a>
              )}
              {docx && (
                <a href={packFileUrl(slug, 'docx')} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand hover:underline">
                  <ExternalLink size={11} />
                  Open {FORMAT_LABEL.docx}
                  {size(docx.bytes) && <span className="font-mono text-[10.5px] text-fg-faint">{size(docx.bytes)}</span>}
                </a>
              )}
              {manifest.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowManifest((v) => !v)}
                  aria-expanded={showManifest}
                  aria-controls={listId}
                  className="inline-flex items-center gap-1 font-medium text-fg-muted hover:text-fg"
                >
                  Contents · {manifest.length}
                  <ChevronDown size={12} className={`transition ${showManifest ? 'rotate-180' : ''}`} />
                </button>
              )}
            </div>
            {showManifest && manifest.length > 0 && (
              <ol id={listId} className="scrollbar-themed mt-2 max-h-72 overflow-y-auto rounded-xl border border-line-subtle bg-fill-1">
                {manifest.map((e) => {
                  const part = partLabel(e.key, e.attached, file.pdf)
                  return (
                  <li key={e.key} className="border-t border-line-subtle first:border-t-0">
                    <div className="flex min-w-0 items-center gap-3 px-3 py-1.5">
                      <span className="w-24 shrink-0 font-mono text-[11px] text-fg-faint">{pageSpan(e)}</span>
                      <span className="line-clamp-1 min-w-0 flex-1 text-xs font-medium text-fg-muted" title={e.title}>
                        {e.title}
                      </span>
                      <Pill tone={part.tone} size="xs">
                        {part.label}
                      </Pill>
                    </div>
                    {/* House pack: the past jobs inside the past-work section. */}
                    {(e.children ?? []).length > 0 && (
                      <ol className="pb-1.5">
                        {(e.children ?? []).map((c, i) => (
                          <li key={`${i}:${c.startPage}`} className="flex min-w-0 items-center gap-3 py-0.5 pl-9 pr-3">
                            <span className="w-24 shrink-0 font-mono text-[10.5px] text-fg-faint">{pageSpan(c)}</span>
                            <span className="line-clamp-1 min-w-0 flex-1 text-[11px] text-fg-subtle" title={c.title}>
                              {c.title}
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}
                  </li>
                  )
                })}
              </ol>
            )}
          </>
        ) : (
          <span>No bid pack file yet. Download PDF makes it.</span>
        )}
      </div>
    </>
  )
}
