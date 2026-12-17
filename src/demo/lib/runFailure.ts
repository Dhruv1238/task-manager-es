/**
 * A failed run, said in plain words. The service reports failures as "ErrorClass: technical text";
 * the team running tenders needs to know what happened and what to do, not the class name. The raw
 * text stays available under "Details" for whoever looks into it.
 */

export interface RunFailure {
  /** What happened, in a sentence. */
  what: string
  /** What to do now. */
  next: string
  /** True when trying again straight away is the right move. */
  retry: boolean
}

const KINDS: readonly { test: RegExp; what: string; next: string; retry: boolean }[] = [
  {
    // the model's answer for one part of the report was not valid (a stray comma or quote in a long reply)
    test: /^OutputInvalid\b|invalid JSON|schema violations/i,
    what: "Kieth's answer for one section of the report came back garbled.",
    next: 'This happens now and then with long documents. Run it again: it usually works on the next try.',
    retry: true,
  },
  {
    test: /^OutputTruncated\b|output exceeded/i,
    what: 'One section of the report was too long for Kieth to finish in one go.',
    next: 'Run it again. If it repeats on this tender, tell the HIVE team.',
    retry: true,
  },
  {
    test: /^ModelRefused\b|model refused/i,
    what: 'The AI model declined to read part of this document.',
    next: 'Run it again. If it repeats on this tender, tell the HIVE team.',
    retry: true,
  },
  {
    test: /daily budget/i,
    what: "Today's AI usage limit for HIVE is used up.",
    next: 'Runs start again tomorrow, or ask the HIVE team to raise the limit.',
    retry: false,
  },
  {
    test: /^Interrupted\b|service restarted/i,
    what: 'HIVE was restarted while this run was going.',
    next: 'Run it again.',
    retry: true,
  },
  {
    test: /RateLimit|Overloaded|overloaded|\b429\b|\b529\b|APIConnection|APITimeout|timed out|Connection error|InternalServerError|\b50[0234]\b/,
    what: 'The AI service was busy or could not be reached.',
    next: 'Wait a minute, then run it again.',
    retry: true,
  },
  {
    test: /no RFP document|no readable|could not be read|not a PDF/i,
    what: 'Kieth could not read the uploaded file as a tender document.',
    next: 'Check that the PDF opens and has the tender in it, then upload it again.',
    retry: false,
  },
]

const UNKNOWN: RunFailure = {
  what: "Something went wrong on HIVE's side.",
  next: 'Run it again. If it repeats, share the details below with the HIVE team.',
  retry: true,
}

/** The plain-words reading of a run's error text. Never throws; an unknown error gets a general line. */
export function runFailure(error: string | null | undefined): RunFailure {
  const text = (error ?? '').trim()
  const hit = KINDS.find((k) => k.test.test(text))
  return hit ? { what: hit.what, next: hit.next, retry: hit.retry } : UNKNOWN
}

/** "The 2 sections already read are kept, so the next run only redoes the rest." ('' when none are). */
export function keptPartsLine(parts: readonly unknown[] | null | undefined): string {
  const n = Array.isArray(parts) ? parts.length : 0
  if (n <= 0) return ''
  return n === 1
    ? 'The section already read is kept, so the next run only redoes the rest.'
    : `The ${n} sections already read are kept, so the next run only redoes the rest.`
}
