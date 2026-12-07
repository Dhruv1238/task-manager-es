import type { ImportantDate } from '../data/types'
import { fmtDate, isIsoDate } from '../lib/format'

/**
 * Small readers for the report's free-text values (amounts, dates, times), shared
 * by the Overview, Financials and Risks tabs. They only change how a value is
 * shown: the tender's own wording always stays available in full.
 */

const tidy = (v: string) => v.replace(/\s+/g, ' ').trim()

/** Empty, or the report's own "Not specified …" wording. */
export function notSpecified(v: string | undefined | null): boolean {
  return !v || /^not specified/i.test(v.trim())
}

/** A time worth printing: not empty, "Not specified" or "Not applicable". */
export function hasTime(v: string | undefined | null): boolean {
  return Boolean(v) && !notSpecified(v) && !/^(not applicable|n\/?a)\b/i.test((v as string).trim())
}

/**
 * Splits a stated amount into its leading figure and the wording after it:
 * "INR 11,800 (Rupees Eleven Thousand Eight Hundred Only), inclusive of GST"
 * → head "INR 11,800", rest "(Rupees Eleven Thousand Eight Hundred Only), inclusive of GST".
 */
export function splitAmount(v: string): { head: string; rest: string } {
  const t = tidy(v)
  const cut = t.indexOf(' (')
  if (cut < 2) return { head: t, rest: '' }
  return { head: t.slice(0, cut), rest: t.slice(cut + 1) }
}

// "Rs. 12 Crore" and "approx. 5%" are not sentence ends.
const ABBREVIATION = /\b(Rs|INR|No|Nos|approx|incl|excl)\.\s/gi
const LEAD_END =
  /\s[([]|[;:]\s|\.\s|,\s(?!\d)|\s[—–-]\s|\s(?:from|via|through|towards|payable|inclusive|including|in the form|in favour|by way|to be)\s/i

/**
 * The leading figure of a stated value, short enough for a chip:
 * "INR 30,00,000 (Rupees Thirty Lakh) via DD or BG" → "INR 30,00,000",
 * "180 days from the proposal due date" → "180 days".
 */
export function leadValue(v: string, max = 26): string {
  const t = tidy(v)
  // Same length as `t`, so a cut found here is a cut in `t`.
  const masked = t.replace(ABBREVIATION, (m) => `${m.slice(0, -1)}_`)
  const cut = masked.search(LEAD_END)
  const head = cut > 1 ? t.slice(0, cut) : t
  return head.length > max ? `${head.slice(0, max - 1).trimEnd()}…` : head
}

const ISO_DAY = /\d{4}-\d{2}-\d{2}/g

/** Every calendar date written inside a tender's date text, in order. */
export function isoDays(v: string | undefined | null): string[] {
  return (v ?? '').match(ISO_DAY) ?? []
}

/**
 * A tender's date text with every date in the app's format:
 * "2026-10-23 to 2026-10-30" → "23 Oct 2026 to 30 Oct 2026"; prose stays prose.
 */
export function fmtDateText(v: string): string {
  if (isIsoDate(v)) return fmtDate(v)
  return v.replace(ISO_DAY, (d) => fmtDate(d))
}

/** "in 6 days" / "tomorrow" / "today" / "3 days ago"; empty when there is no date. */
export function relDays(days: number | null): string {
  if (days === null) return ''
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days === -1) return 'yesterday'
  return days < 0 ? `${-days} days ago` : `in ${days} days`
}

/**
 * The last date for pre-bid queries. A tender often lists when the query
 * window opens as well; this picks the event that closes it, and prefers one
 * that carries a real date.
 */
export function queryDeadline(dates: ImportantDate[]): ImportantDate | undefined {
  const about = dates.filter((d) => /quer|clarification/i.test(d.event))
  const opens = (d: ImportantDate) => /\bstart/i.test(d.event)
  const closes = (d: ImportantDate) => /last date|end date|deadline|closing|cut.?off|\bdue\b/i.test(d.event) && !opens(d)
  const dated = (d: ImportantDate) => isoDays(d.date).length > 0
  return (
    about.find((d) => closes(d) && dated(d)) ??
    about.find(closes) ??
    about.find((d) => dated(d) && !opens(d)) ??
    about[0]
  )
}
