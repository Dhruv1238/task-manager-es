import { renderToStaticMarkup } from 'react-dom/server'
import { ListChecks, Radar } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import PipelineStepper from './PipelineStepper'
import TypewriterLog from './TypewriterLog'
import { ConfirmButton, Countdown, Meter, Pill } from './primitives'

// Server-side renders of the shared pieces: no DOM, no effects. These pin the things a reader
// relies on when text is cut short or a control only shows an icon.

describe('Pill', () => {
  it('uses a plain-text label as its tooltip, so a cut label can still be read', () => {
    const html = renderToStaticMarkup(<Pill>Service contract: social media management</Pill>)
    expect(html).toContain('title="Service contract: social media management"')
  })

  it('keeps an explicit title', () => {
    const html = renderToStaticMarkup(<Pill title="Live data from the service">Live</Pill>)
    expect(html).toContain('title="Live data from the service"')
    expect(html).not.toContain('title="Live"')
  })
})

describe('Countdown', () => {
  it('shows the deadline as a formatted date in the tooltip, not the raw timestamp', () => {
    const html = renderToStaticMarkup(<Countdown to="2026-10-06" prefix="Bid closes · " />)
    expect(html).toMatch(/title="6 Oct 2026"/)
    expect(html).not.toContain('title="2026-10-06"')
  })

  it('leaves a deadline written as prose alone', () => {
    const html = renderToStaticMarkup(<Countdown to="Within six weeks of the award" />)
    expect(html).toContain('title="Within six weeks of the award"')
    expect(html).toContain('date not specified')
  })
})

describe('Meter', () => {
  it('names what it measures for screen readers', () => {
    const html = renderToStaticMarkup(<Meter value={0.3} label="Analysis progress" />)
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-label="Analysis progress"')
    expect(html).toContain('aria-valuenow="30"')
  })
})

describe('ConfirmButton', () => {
  it('rests on its own label and does not show the confirmation until clicked', () => {
    const html = renderToStaticMarkup(
      <ConfirmButton onConfirm={() => {}} confirmLabel="Confirm: run again">
        Run again
      </ConfirmButton>,
    )
    expect(html).toContain('Run again')
    expect(html).not.toContain('Confirm: run again')
    expect(html).toContain('type="button"')
  })
})

describe('PipelineStepper', () => {
  const steps = [
    { id: 'ingest', label: 'Get tender', icon: Radar, hint: 'Fetching the listing and files' },
    { id: 'extract', label: 'Fill report', icon: ListChecks, hint: 'Filling the 19 sections' },
  ]

  it('marks the step in progress and keeps the full detail readable on hover', () => {
    const html = renderToStaticMarkup(
      <PipelineStepper
        steps={steps}
        status={{ ingest: 'done', extract: 'active' }}
        details={{ ingest: 'Pulling from TenderTiger, the CPPP mirror' }}
      />,
    )
    expect(html).toContain('title="Pulling from TenderTiger, the CPPP mirror"')
    expect(html.match(/aria-current="step"/g)).toHaveLength(1)
    // No detail from the run yet: the active step falls back to its hint.
    expect(html).toContain('Filling the 19 sections')
  })

  it('says Queued, Done and Failed in plain words', () => {
    const html = renderToStaticMarkup(<PipelineStepper steps={steps} status={{ ingest: 'error' }} />)
    expect(html).toContain('Failed')
    expect(html).toContain('Queued')
  })
})

describe('TypewriterLog', () => {
  it('says what to expect before the first line arrives', () => {
    expect(renderToStaticMarkup(<TypewriterLog lines={[]} running={false} />)).toContain('Nothing yet.')
    expect(renderToStaticMarkup(<TypewriterLog lines={[]} running />)).toContain('Starting…')
  })

  it('is a labelled log region', () => {
    const html = renderToStaticMarkup(
      <TypewriterLog lines={[{ id: '1', kind: 'ok', text: 'Read 72 pages' }]} running={false} />,
    )
    expect(html).toContain('role="log"')
    expect(html).toContain('Read 72 pages')
    expect(html).toContain('finished')
  })
})
