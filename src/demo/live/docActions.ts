import type { PackItem } from '../pack/model'
import { isSectionKey } from '../pack/model'

/**
 * What can be done to one document of the bid pack from the Documents list, and the order changes
 * behind it. Pure, so the rules are tested without rendering.
 *
 * The rules follow what the made bid pack file honours (hive_intel/bidpack/model.py build_items and
 * house.py _plain_kind / _fold_cover_letter):
 *   - a file attached to a checklist row prints instead of whatever HIVE would type or draft for it;
 *   - except for a row a generated page always stands in for (the covering letter or compliance
 *     table row, `generatedBy` letter / compliance): that page prints whatever is attached;
 *   - a row folded into Past work or Team leaves the section once it has a file of its own, so it is
 *     put back in the pack order next to the section;
 *   - a row asking for the covering / forwarding letter with nothing of its own is printed as the
 *     generated covering letter (`sys:letter`): that is the key its edits and pages are under.
 */

/** Mirrors `_COVER_ROW` in house.py: a row that asks for the bid's covering / forwarding letter. */
export const COVER_ROW =
  /\bcover(?:ing)?\s+letter\b|\bbid\s+(?:submission|cover)\s+letter\b|\b(?:bid|tender|proposal|technical(?:\s+bid)?)\s+forwarding\s+letter\b/i

type Doc = Pick<PackItem, 'key' | 'kind' | 'title' | 'generatedBy' | 'upload' | 'draft'>

/**
 * The generated page that prints in place of `d`, if any: its `generatedBy` page, or (live, where
 * the house pack folds it) the covering letter for a letter row that has no file and no draft. With
 * the letter out of the pack and the row in, the row prints on its own; with both out, it still
 * counts as folded, so putting it back brings both.
 */
export function standInKey(d: Doc, opts: { live: boolean; order: readonly string[] }): string | undefined {
  if (d.generatedBy) return `sys:${d.generatedBy}`
  if (!opts.live || d.kind !== 'doc' || d.upload || d.draft || !COVER_ROW.test(d.title)) return undefined
  return opts.order.includes('sys:letter') || !opts.order.includes(d.key) ? 'sys:letter' : undefined
}

/**
 * The keys that put `d` in the pack. A letter row folded into the covering letter needs both: with
 * only the row the letter row prints as "to be inserted", with only the letter the row is not there.
 */
export function packKeysOf(d: Doc, standIn: string | undefined): string[] {
  if (!standIn) return [d.key]
  return d.generatedBy ? [standIn] : [d.key, standIn]
}

/** Whether a file attached to `d` is what the pack prints for it (see the rules above). */
export function canReplaceWithFile(d: Pick<PackItem, 'kind' | 'generatedBy'>): boolean {
  if (d.kind !== 'doc') return false
  return !d.generatedBy || isSectionKey(`sys:${d.generatedBy}`)
}

/** `order` with `key` right after `after` (at the end when `after` is not in it); `key` moves if already there. */
export function insertAfter(order: readonly string[], after: string, key: string): string[] {
  const rest = order.filter((k) => k !== key)
  const at = rest.indexOf(after)
  if (at < 0) return [...rest, key]
  return [...rest.slice(0, at + 1), key, ...rest.slice(at + 1)]
}

/**
 * `order` with `keys` back in: each where Kieth's default order puts it (after the nearest key
 * before it there that is in the pack), so "Put back" does not drop it at the end. A key the default
 * does not know (an added file) goes at the end.
 */
export function putBack(order: readonly string[], keys: readonly string[], defaults: readonly string[]): string[] {
  let out = [...order]
  for (const key of keys) {
    if (out.includes(key)) continue
    const at = defaults.indexOf(key)
    if (at < 0) {
      out = [...out, key]
      continue
    }
    const before = [...defaults.slice(0, at)].reverse().find((k) => out.includes(k))
    if (before) out = insertAfter(out, before, key)
    else {
      // nothing of the default before it is in the pack: before the first default key that follows it
      const next = defaults.slice(at + 1).find((k) => out.includes(k))
      const i = next ? out.indexOf(next) : out.length
      out = [...out.slice(0, i), key, ...out.slice(i)]
    }
  }
  return out
}

/** Files added to the pack on their own (an upload, a vault document): listed under the document they follow. */
export const isExtra = (i: Pick<PackItem, 'kind'>) => i.kind === 'upload' || i.kind === 'vault'

/**
 * The Documents list with the files added on their own placed under the document they follow in
 * the pack (so "Add pages after" shows where it went); added files before every listed document
 * come first, and those out of the pack come last. `keyOf` maps a pack key to the list row printed
 * under it (a generated page to the row it stands in for).
 */
export function withExtras(rows: readonly PackItem[], items: readonly PackItem[], order: readonly string[], keyOf: (packKey: string) => string | undefined): PackItem[] {
  const extras = items.filter(isExtra)
  if (!extras.length) return [...rows]
  const after = new Map<string, PackItem[]>()
  const head: PackItem[] = []
  const tail: PackItem[] = []
  const listed = new Set(rows.map((r) => r.key))
  for (const e of extras) {
    const at = order.indexOf(e.key)
    if (at < 0) {
      tail.push(e)
      continue
    }
    let host: string | undefined
    for (let i = at - 1; i >= 0 && !host; i--) {
      const k = keyOf(order[i]) ?? order[i]
      if (listed.has(k)) host = k
    }
    if (host) after.set(host, [...(after.get(host) ?? []), e])
    else head.push(e)
  }
  // in pack order under each host
  for (const list of after.values()) list.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
  head.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
  return [...head, ...rows.flatMap((r) => [r, ...(after.get(r.key) ?? [])]), ...tail]
}

/** What became of a document's attached file, for what can be done to it. */
export type FileState = 'none' | 'local' | 'stored' | 'held'

/**
 * `local`: kept by this browser only (static mode, or not stored by HIVE), so it can simply be taken
 * off. `held`: inserted from the vault, which the service can take out again. `stored`: uploaded to
 * HIVE, which keeps it (no route removes a team upload): it can be replaced, or taken out of the pack.
 */
export function fileState(d: Pick<PackItem, 'key' | 'upload'>, live: boolean, heldInserted: ReadonlySet<string> | ReadonlyMap<string, unknown>): FileState {
  if (!d.upload) return 'none'
  if (live && heldInserted.has(d.key)) return 'held'
  if (d.upload.key.startsWith('srv:')) return 'stored'
  if (live && d.upload.documentId) return 'stored'
  return 'local'
}

export type MoreActionId = 'replace' | 'remove-file' | 'add-after' | 'remove' | 'put-back' | 'open-in-pack' | 'word' | 'view-task'

export interface MoreAction {
  id: MoreActionId
  label: string
  hint: string
  disabled?: boolean
  /** Changes or takes something away: drawn in the danger tone. */
  danger?: boolean
}

export interface DocActionState {
  live: boolean
  kind: PackItem['kind']
  /** The row's status as the list shows it ('out': a generated page taken out of the pack). */
  status: PackItem['status'] | 'out'
  generatedBy?: PackItem['generatedBy']
  inPack: boolean
  /** A generated section (Past work, Team): its picks decide whether it is in the pack. */
  fixed: boolean
  /** Left out by Kieth from the start (submitted separately, after award…), not by the team. */
  leftOut: boolean
  file: FileState
  /** The document has pages in the pack now (for the Word download). */
  hasPages: boolean
  /** The service lets this document be edited (the "Edit" button covers the Word download then). */
  canWord: boolean
  /** A generated page stands in for it in the pack. */
  standIn: boolean
}

/**
 * The secondary actions of a document, behind "More" in its preview header (the main ones, Attach
 * file / Replace file / Edit / Approve, stay on the header itself).
 */
export function moreActions(s: DocActionState): MoreAction[] {
  const out: MoreAction[] = []
  const doc = s.kind === 'doc'
  if (doc && canReplaceWithFile({ kind: s.kind, generatedBy: s.generatedBy }) && s.status !== 'missing' && s.status !== 'attached')
    out.push({ id: 'replace', label: 'Replace with a file', hint: 'Attach a PDF or image: the pack prints it instead of this document.' })
  if (s.file === 'local' || s.file === 'held')
    out.push({
      id: 'remove-file',
      label: 'Remove file',
      hint: s.file === 'held' ? 'Takes the vault file out: the document waits for a file again.' : 'Takes the attached file off this document.',
      danger: true,
    })
  if (s.kind !== 'sys' || s.fixed)
    out.push({
      id: 'add-after',
      label: 'Add pages after',
      hint: s.inPack ? 'Attach a PDF or image that goes right after this document in the pack.' : 'Put it back in the pack first.',
      disabled: !s.inPack,
    })
  if (!s.fixed) {
    if (s.inPack) out.push({ id: 'remove', label: 'Remove from the pack', hint: 'It stays in this list, greyed, so you can put it back.', danger: true })
    else
      out.push({
        id: 'put-back',
        label: s.leftOut ? 'Add to the pack' : 'Put back in the pack',
        hint: s.leftOut ? 'Kieth left it out (see why above): it goes where the RFP lists it.' : 'It goes back where it was in the RFP order.',
      })
  }
  if (s.standIn && s.inPack) out.push({ id: 'open-in-pack', label: 'Open in bid pack', hint: 'See the generated page among the rest of the pack.' })
  if (!s.canWord && !(s.live && s.status === 'missing') && !isExtra({ kind: s.kind }))
    out.push({
      id: 'word',
      label: 'Download as Word',
      hint: s.hasPages ? 'This document as an editable Word file.' : 'Add it to the bid pack to export it.',
      disabled: !s.hasPages,
    })
  if (doc && s.status === 'missing') out.push({ id: 'view-task', label: 'View task', hint: 'Who is getting this document, in Plan & Tasks.' })
  return out
}
