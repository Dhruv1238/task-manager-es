import paperCss from './paper.css?raw'

/**
 * Print and download for the bid pack. Both work from the same paper markup
 * rendered into #ti-print-root, so the preview, the print and the file match.
 */

/** Word ignores fixed page boxes and absolute positioning; let pages flow. */
const WORD_CSS = `${paperCss.split('/* Print:')[0]}
@page WordSection1 { size: 21cm 29.7cm; margin: 1.6cm 1.8cm; }
div.WordSection1 { page: WordSection1; }
.tp-page { width: auto; height: auto; overflow: visible; padding: 0; }
.tp-runner, .tp-footer { position: static; margin: 0 0 10pt; }
.tp-watermark { display: none; }
.tp-cover-band { height: auto; padding: 28pt; }
`

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)
}

/** One-click editable copy: Word opens HTML saved as .doc with its styles intact. */
const WORD_VIEW = '<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom><w:DoNotOptimizeForBrowser/></w:WordDocument></xml><![endif]-->'

/** Page breaks go between pages only, so the file does not end on a blank page. */
function stripTrailingBreak(root: HTMLElement): string {
  const copy = root.cloneNode(true) as HTMLElement
  const breaks = copy.querySelectorAll('.tp-break')
  breaks[breaks.length - 1]?.remove()
  return copy.innerHTML
}

export function downloadWord(root: HTMLElement, filename: string): void {
  const html = stripTrailingBreak(root)
  const doc = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${esc(filename)}</title>${WORD_VIEW}<style>${WORD_CSS}</style></head><body><div class="WordSection1">${html}</div></body></html>`
  const blob = new Blob(['﻿', doc], { type: 'application/msword' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${filename}.doc`
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 4000)
}

/**
 * Opens the print dialog for #ti-print-root only. The A4 page rule and the
 * body class exist just for this print, so printing elsewhere in HIVE is
 * untouched. The document title becomes the default "Save as PDF" file name.
 */
export function printPack(filename: string, done: () => void): void {
  const style = document.createElement('style')
  style.textContent = '@page { size: A4; margin: 0; }'
  document.head.appendChild(style)
  const prevTitle = document.title
  document.title = filename
  document.body.classList.add('ti-printing')
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    style.remove()
    document.title = prevTitle
    document.body.classList.remove('ti-printing')
    window.removeEventListener('afterprint', cleanup)
    done()
  }
  window.addEventListener('afterprint', cleanup)
  window.print()
  // Browsers that never fire afterprint still get cleaned up.
  window.setTimeout(cleanup, 60_000)
}

/** Waits for attached images so they are in the print and the export. */
export async function settleImages(root: HTMLElement): Promise<void> {
  await Promise.all(
    [...root.querySelectorAll('img')].map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined))),
  )
}

export function packFileName(referenceNo: string): string {
  const ref = referenceNo.replace(/^RFx No\.?\s*/i, 'RFx-').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
  return `${ref}_Technical-Bid_Expression360`
}
