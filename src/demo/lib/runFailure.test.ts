import { describe, expect, it } from 'vitest'
import { keptPartsLine, runFailure } from './runFailure'

describe('runFailure', () => {
  it('reads the garbled-answer failure the team saw on a real run', () => {
    const f = runFailure("OutputInvalid: extract.c: invalid JSON: Expecting ',' delimiter: line 1 column 20856 (char 20855)")
    expect(f.what).toBe("Kieth's answer for one section of the report came back garbled.")
    expect(f.next).toContain('Run it again')
    expect(f.retry).toBe(true)
  })

  it('tells the other known failures apart', () => {
    expect(runFailure('OutputTruncated: extract.d: output exceeded 64000 tokens twice').what).toContain('too long')
    expect(runFailure('ModelRefused: assess.core: model refused (policy)').what).toContain('declined')
    expect(runFailure('RuntimeError: daily budget of 2,000,000 output tokens reached')).toMatchObject({ retry: false })
    expect(runFailure('Interrupted: the HIVE service restarted during the run. Run it again.').what).toContain('restarted')
    expect(runFailure('RateLimitError: Error code: 429').what).toContain('busy')
    expect(runFailure('APIConnectionError: Connection error.').next).toContain('Wait a minute')
    expect(runFailure('tender has no RFP document')).toMatchObject({ retry: false })
  })

  it('gives a general line for anything else, and never shows a class name', () => {
    for (const raw of ['KeyError: snapshot', '', null, undefined]) {
      const f = runFailure(raw)
      expect(f.what).toBe("Something went wrong on HIVE's side.")
      expect(`${f.what} ${f.next}`).not.toMatch(/Error:|KeyError/)
    }
  })
})

describe('keptPartsLine', () => {
  it('says how many finished sections the next run reuses', () => {
    expect(keptPartsLine(['A', 'B'])).toBe('The 2 sections already read are kept, so the next run only redoes the rest.')
    expect(keptPartsLine(['A'])).toBe('The section already read is kept, so the next run only redoes the rest.')
    expect(keptPartsLine([])).toBe('')
    expect(keptPartsLine(undefined)).toBe('')
  })
})
