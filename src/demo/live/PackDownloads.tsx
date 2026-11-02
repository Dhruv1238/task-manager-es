import { useId, useState } from 'react'
import { ChevronDown, ExternalLink, FileDown, FileText, LoaderCircle } from 'lucide-react'
import { packFileUrl } from '../api/client'
import type { PackFormat, PackManifestEntry } from '../api/types'
import { fmtDateTime } from '../lib/format'
import { Button, Pill } from '../ui/primitives'
import { useTenderExtras } from './feedback'
import { FORMAT_LABEL, usePackDownload } from './packOutcome'

const BUTTON_LABEL: Record<PackFormat, string> = { pdf: 'Download PDF', docx: 'Download Word' }

function pageSpan(e: PackManifestEntry): string {
  return e.startPage === e.endPage ? `p. ${e.startPage}` : `pp. ${e.startPage}–${e.endPage}`
}

function size(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/**
 * Live mode only: the bid pack rendered by the HIVE service. The buttons
 * generate the file and open it in a new tab; the line under them shows the
 * latest generated files with the PDF's page manifest.
 */
export function PackDownloads({ slug }: { slug: string }) {
  const { packFiles } = useTenderExtras(slug)
  const { busy, download } = usePackDownload(slug)
  const [showManifest, setShowManifest] = useState(false)
  const listId = useId()
  const pdf = packFiles?.pdf ?? null
  const docx = packFiles?.docx ?? null
  const manifest = pdf?.manifest ?? []

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5" data-testid="pack-downloads">
        {(['pdf', 'docx'] as const).map((fmt) => (
          <Button
            key={fmt}
            size="sm"
            variant={fmt === 'pdf' ? 'primary' : 'secondary'}
            disabled={busy !== null}
            aria-busy={busy === fmt}
            onClick={() => void download(fmt)}
            title={
              fmt === 'pdf'
                ? 'Kieth renders the print-ready pack on the server, with the attached files embedded'
                : 'An editable Word copy of the pack, rendered on the server'
            }
          >
            {busy === fmt ? <LoaderCircle size={13} className="animate-spin" /> : fmt === 'pdf' ? <FileDown size={13} /> : <FileText size={13} />}
            {busy === fmt ? 'Generating…' : BUTTON_LABEL[fmt]}
          </Button>
        ))}
      </div>
      <div className="w-full min-w-0 text-xs text-fg-subtle">
        {packFiles?.generatedAt ? (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                Generated {fmtDateTime(packFiles.generatedAt)}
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
                  Manifest · {manifest.length}
                  <ChevronDown size={12} className={`transition ${showManifest ? 'rotate-180' : ''}`} />
                </button>
              )}
            </div>
            {showManifest && manifest.length > 0 && (
              <ol id={listId} className="scrollbar-themed mt-2 max-h-72 overflow-y-auto rounded-xl border border-line-subtle bg-fill-1">
                {manifest.map((e) => (
                  <li key={e.key} className="flex min-w-0 items-center gap-3 border-t border-line-subtle px-3 py-1.5 first:border-t-0">
                    <span className="w-24 shrink-0 font-mono text-[11px] text-fg-faint">{pageSpan(e)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-1 text-xs font-medium text-fg-muted" title={e.title}>
                        {e.title}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-fg-faint" title={e.key}>
                        {e.key}
                      </span>
                    </span>
                    {e.key.startsWith('sys:') ? (
                      <Pill tone="brandtone" size="xs">
                        generated
                      </Pill>
                    ) : e.attached ? (
                      <Pill tone="success" size="xs">
                        file embedded
                      </Pill>
                    ) : (
                      <Pill tone="neutral" size="xs">
                        cover page
                      </Pill>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </>
        ) : (
          <span>Kieth renders the pack on the HIVE service: a print-ready PDF with the attached files embedded, and an editable Word copy.</span>
        )}
      </div>
    </>
  )
}
