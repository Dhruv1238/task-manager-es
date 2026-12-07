import { useState } from 'react'
import { Box, Boxes, Hammer, Palette, Presentation, Scale, Video } from 'lucide-react'
import type { TenderBundle } from '../data/types'
import { fmtDate } from '../lib/format'
import { Button, Cell, Clamp, ClauseChip, Meter, MoreList, Pill, Row, Section, TableWrap } from '../ui/primitives'
import { DOT, TD, TH } from '../ui/tones'

const notSpecified = (v: string | undefined) => !v || /^not specified/i.test(v.trim())

/** "QCBS (Quality cum Cost…)" → "QCBS"; "Single-stage, single-envelope…" → "Single-stage" */
function methodShort(m: string): string {
  const t = m.split(/[(,:;]/)[0].trim()
  return t.length > 42 ? `${t.slice(0, 41).trimEnd()}…` : t
}

/** First "n / d", "n of d" or "n out of d" pair; prefers a /100 total when several exist. */
function parseScore(s: string): { got: number; of: number } | null {
  const re = /(\d+(?:\.\d+)?)\s*%?\s*(?:\/|of|out of)\s*(\d+)/gi
  const all: { got: number; of: number }[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) all.push({ got: Number(m[1]), of: Number(m[2]) })
  if (!all.length) return null
  return all.find((x) => x.of === 100) ?? all[all.length - 1]
}

function Checklist({ title, icon, items, tone }: { title: string; icon: React.ReactNode; items: string[]; tone: 'brandtone' | 'accent' | 'cool' | 'orange' }) {
  return (
    <div className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 p-4">
      <div className="flex items-center gap-2 text-xs font-semibold text-fg">
        {icon}
        {title}
        <span className="ml-auto font-mono text-[11px] text-fg-subtle">{items.length}</span>
      </div>
      {items.length ? (
        <MoreList items={items} initial={6} noun="items" className="mt-3 space-y-1.5">
          {(i) => (
            <div key={i} className="flex items-start gap-2 text-xs leading-snug text-fg-muted">
              <span aria-hidden className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${DOT[tone]}`} />
              <span className="line-clamp-2 min-w-0" title={i}>
                {i}
              </span>
            </div>
          )}
        </MoreList>
      ) : (
        <div className="mt-3 text-xs text-fg-subtle">Not required by this tender.</div>
      )}
    </div>
  )
}

export default function ScopeTab({ bundle }: { bundle: TenderBundle }) {
  const { report, assessment: a } = bundle
  const ev = report.evaluation
  const forecast = a.scoreForecast
  const pres = a.presentation
  const structure = pres.structure.length ? pres.structure : report.presentationStructure
  const [allSpecs, setAllSpecs] = useState(false)
  const [allComps, setAllComps] = useState(false)
  const specs = allSpecs ? report.scope.technicalSpecs : report.scope.technicalSpecs.slice(0, 6)
  const comps = allComps ? ev.components : ev.components.slice(0, 6)
  const expected = parseScore(forecast.expectedTotal)
  const minimum = parseScore(forecast.minimum) ?? parseScore(ev.minTechnicalScore)
  const creativeCount = report.creativeChecklist.twoD.length + report.creativeChecklist.threeD.length + report.creativeChecklist.video.length

  return (
    <div className="space-y-3">
      {/* §8 Scope */}
      <Section
        id="scope"
        number="8"
        title="Scope of work"
        navLabel="Scope"
        defaultOpen
        summary={
          <>
            <Pill tone="brandtone">{report.scope.components.length} work components</Pill>
            <Pill tone="neutral">{report.scope.technicalSpecs.length} specifications</Pill>
          </>
        }
      >
        <Clamp text={report.scope.summary} lines={3} className="text-sm leading-relaxed text-fg-muted" />
        <div className="mt-4 text-xs font-semibold text-fg">Major work components</div>
        <MoreList
          items={report.scope.components}
          initial={8}
          noun="components"
          className="mt-2 grid gap-2 md:grid-cols-2 [&>button]:col-span-full [&>button]:mt-0 [&>button]:justify-self-start"
        >
          {(c) => (
            <div key={c} className="flex items-start gap-2 rounded-xl border border-line-subtle bg-fill-1 px-3 py-2 text-sm leading-snug text-fg-muted">
              <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
              <span className="line-clamp-2 min-w-0" title={c}>
                {c}
              </span>
            </div>
          )}
        </MoreList>
        {report.scope.components.length === 0 && <p className="mt-2 text-sm text-fg-subtle">No work components were listed for this tender.</p>}
        {report.scope.technicalSpecs.length > 0 && (
          <div className="mt-5">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-xs font-semibold text-fg">Technical specifications & standards</div>
              {report.scope.technicalSpecs.length > 6 && (
                <Button size="sm" variant="ghost" aria-expanded={allSpecs} onClick={() => setAllSpecs((v) => !v)}>
                  {allSpecs ? 'Show fewer' : `Show all ${report.scope.technicalSpecs.length}`}
                </Button>
              )}
            </div>
            <TableWrap>
              <thead className="bg-fill-1">
                <tr>
                  <th className={TH}>Item</th>
                  <th className={TH}>Specification / quality standard</th>
                  <th className={TH}>Deliverable</th>
                  <th className={TH}>SLA / acceptance</th>
                  <th className={TH}>Page / clause</th>
                </tr>
              </thead>
              <tbody>
                {specs.map((s) => (
                  <Row key={s.item + s.pageClause}>
                    <td className={`${TD} max-w-[180px] break-words font-medium text-fg`}>
                      <Cell text={s.item} />
                    </td>
                    <td className={`${TD} max-w-[300px] text-xs`}>
                      <Cell text={s.specification} lines={3} />
                    </td>
                    <td className={`${TD} max-w-[200px] text-xs ${notSpecified(s.deliverable) ? 'italic text-fg-subtle' : ''}`}>
                      <Cell text={s.deliverable} />
                    </td>
                    <td className={`${TD} max-w-[200px] text-xs ${notSpecified(s.sla) ? 'italic text-fg-subtle' : ''}`}>
                      <Cell text={s.sla} />
                    </td>
                    <td className={TD}>
                      <ClauseChip refText={s.pageClause} />
                    </td>
                  </Row>
                ))}
              </tbody>
            </TableWrap>
          </div>
        )}
      </Section>

      {/* §4 Evaluation + forecast */}
      <Section
        id="evaluation"
        number="4"
        title="Evaluation method & score forecast"
        navLabel="Evaluation"
        summary={
          <>
            <Pill tone="info">{methodShort(ev.method)}</Pill>
            {expected && (
              <Pill tone="brandtone">
                forecast ≈ {expected.got} / {expected.of}
              </Pill>
            )}
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 px-3 py-2.5">
            <div className="text-[10.5px] font-medium uppercase tracking-wider text-fg-subtle">Method</div>
            <div className="mt-1 text-lg font-semibold leading-tight text-fg">{methodShort(ev.method)}</div>
            <Clamp text={ev.method} lines={2} className="mt-1 text-xs leading-snug text-fg-subtle" />
          </div>
          {(
            [
              ['Technical weightage', ev.technicalWeightage],
              ['Financial weightage', ev.financialWeightage],
            ] as const
          ).map(([k, v]) => {
            const pct = v.match(/\d+\s*%/)?.[0]
            return (
              <div key={k} className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 px-3 py-2.5">
                <div className="text-[10.5px] font-medium uppercase tracking-wider text-fg-subtle">{k}</div>
                <div className={`mt-1 text-lg font-semibold leading-tight ${notSpecified(v) ? 'italic text-fg-subtle' : 'text-fg'}`}>
                  {notSpecified(v) ? 'Not specified' : (pct ?? '—')}
                </div>
                {/* The wording under the figure only when it says more than the figure does. */}
                {!notSpecified(v) && v.trim() !== pct && <Clamp text={v} lines={2} className="mt-1 text-xs leading-snug text-fg-subtle" />}
              </div>
            )
          })}
          <div className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 px-3 py-2.5">
            <div className="text-[10.5px] font-medium uppercase tracking-wider text-fg-subtle">Minimum technical score</div>
            <div className={`mt-1 text-lg font-semibold leading-tight ${notSpecified(ev.minTechnicalScore) ? 'italic text-fg-subtle' : 'text-fg'}`}>
              {notSpecified(ev.minTechnicalScore) ? 'Not specified' : minimum ? `${minimum.got} / ${minimum.of}` : '—'}
            </div>
            {!notSpecified(ev.minTechnicalScore) && <Clamp text={ev.minTechnicalScore} lines={2} className="mt-1 text-xs leading-snug text-fg-subtle" />}
          </div>
        </div>
        <div className="mt-2 flex items-center gap-2 text-[11px] text-fg-faint">
          <ClauseChip refText={ev.pageClause} />
        </div>

        <div className="mt-5 grid gap-4 lg:grid-cols-5">
          <div className="min-w-0 self-start rounded-xl border border-brand-edge bg-brand-soft p-4 lg:col-span-2">
            <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-brand">
              <Scale size={12} aria-hidden />
              Kieth's expected score
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-4xl font-semibold tracking-tight text-fg">{expected ? `≈ ${expected.got}` : '—'}</span>
              {expected && <span className="text-lg text-fg-subtle">/ {expected.of}</span>}
              {minimum && (
                <Pill tone={expected && expected.got >= minimum.got ? 'success' : 'danger'} className="ml-auto shrink-0">
                  {expected && expected.got < minimum.got ? 'below ' : ''}minimum {minimum.got} / {minimum.of}
                </Pill>
              )}
            </div>
            {expected && (
              <Meter
                value={expected.got / expected.of}
                tone={minimum && expected.got >= minimum.got ? 'success' : 'warn'}
                className="mt-3"
                label={`Expected score ${expected.got} of ${expected.of}`}
              />
            )}
            {forecast.expectedTotal ? (
              <Clamp text={forecast.expectedTotal} lines={2} className="mt-3 text-xs leading-snug text-fg-muted" />
            ) : (
              !expected && <p className="mt-3 text-xs leading-snug text-fg-subtle">No score forecast for this tender.</p>
            )}
            {forecast.note && <Clamp text={forecast.note} lines={2} className="mt-2 text-xs leading-snug text-fg-subtle" />}
          </div>
          <div className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 p-4 lg:col-span-3">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Expected marks by component</div>
            {forecast.components.length === 0 && <p className="mt-3 text-xs text-fg-subtle">The tender does not break the marks down by component.</p>}
            <ul className="mt-3 space-y-2.5">
              {forecast.components.map((c) => {
                const ratio = c.max && c.expected !== null ? c.expected / c.max : 0
                return (
                  <li key={c.criteria} className="min-w-0">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="truncate text-fg-muted" title={`${c.criteria} — ${c.basis}`}>
                        {c.criteria}
                      </span>
                      <span className="shrink-0 font-mono text-fg">
                        {c.expected ?? '—'}
                        <span className="text-fg-subtle"> / {c.max ?? '—'}</span>
                      </span>
                    </div>
                    <Meter
                      value={ratio}
                      tone={ratio >= 0.8 ? 'success' : ratio >= 0.6 ? 'warn' : 'danger'}
                      className="mt-1"
                      height={5}
                      label={`${c.criteria}: ${c.expected ?? 'no forecast'} of ${c.max ?? 'unknown'}`}
                    />
                  </li>
                )
              })}
            </ul>
          </div>
        </div>

        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-xs font-semibold text-fg">Technical evaluation components, as written</div>
            {ev.components.length > 6 && (
              <Button size="sm" variant="ghost" aria-expanded={allComps} onClick={() => setAllComps((v) => !v)}>
                {allComps ? 'Show fewer' : `Show all ${ev.components.length}`}
              </Button>
            )}
          </div>
          <TableWrap>
            <thead className="bg-fill-1">
              <tr>
                <th className={TH}>Criteria</th>
                <th className={TH}>Marks</th>
                <th className={TH}>How scored</th>
                <th className={TH}>Page / clause</th>
              </tr>
            </thead>
            <tbody>
              {comps.map((c) => (
                <Row key={c.criteria + c.pageClause}>
                  <td className={`${TD} max-w-[260px] break-words font-medium text-fg`}>
                    <Cell text={c.criteria} />
                  </td>
                  <td className={`${TD} whitespace-nowrap font-mono text-xs`}>{c.marks}</td>
                  <td className={`${TD} max-w-[360px] text-xs`}>
                    <Cell text={c.howScored} lines={3} />
                  </td>
                  <td className={TD}>
                    <ClauseChip refText={c.pageClause} />
                  </td>
                </Row>
              ))}
            </tbody>
          </TableWrap>
        </div>
      </Section>

      {/* §13 Presentation */}
      <Section
        id="presentation"
        number="13"
        title="Technical presentation"
        navLabel="Presentation"
        summary={
          pres.required ? (
            <>
              <Pill tone="accent">
                <Presentation size={11} aria-hidden />
                {notSpecified(pres.deadline) ? 'date TBC' : fmtDate(pres.deadline)}
              </Pill>
              <Pill tone="neutral">deck by {fmtDate(pres.prepareBy)}</Pill>
            </>
          ) : (
            <Pill tone="neutral">not required</Pill>
          )
        }
      >
        {pres.required ? (
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="space-y-2">
              {[
                ['Presentation date', notSpecified(pres.deadline) ? 'Not specified' : fmtDate(pres.deadline)],
                ['Deck ready by (internal)', fmtDate(pres.prepareBy)],
                ['Weightage', pres.weightage],
                ['When', pres.when],
                ['Format', pres.format],
              ].map(([k, v]) => (
                <div key={k} className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 px-3 py-2.5">
                  <div className="text-[10.5px] font-medium uppercase tracking-wider text-fg-subtle">{k}</div>
                  <Clamp text={v} lines={2} className="mt-1 text-sm font-medium text-fg" />
                </div>
              ))}
            </div>
            <div className="lg:col-span-2">
              <div className="mb-2 text-xs font-semibold text-fg">Recommended structure</div>
              <ol className="grid gap-2 sm:grid-cols-2">
                {structure.map((s, i) => (
                  <li key={s} className="flex items-start gap-2 rounded-lg border border-line-subtle bg-fill-1 px-3 py-2 text-sm text-fg-muted">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-soft font-mono text-[10px] text-brand">{i + 1}</span>
                    <span className="line-clamp-2 min-w-0" title={s}>
                      {s}
                    </span>
                  </li>
                ))}
              </ol>
              {ev.presentationDetails && !notSpecified(ev.presentationDetails) && (
                <Clamp text={ev.presentationDetails} lines={2} className="mt-3 text-xs text-fg-subtle" />
              )}
            </div>
          </div>
        ) : (
          <div className="text-sm text-fg-subtle">
            {notSpecified(ev.presentationDetails) ? 'This tender does not ask for a presentation.' : ev.presentationDetails}
          </div>
        )}
      </Section>

      {/* §10 + §11 Checklists */}
      <Section
        id="checklists"
        number="10 · 11"
        title="Creative & production checklists"
        navLabel="Checklists"
        description="What each team has to produce for this tender, taken from the scope of work."
        summary={
          <>
            <Pill tone="brandtone">{creativeCount} creative</Pill>
            <Pill tone="orange">{report.productionChecklist.length} production</Pill>
          </>
        }
      >
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Checklist title="2D design" icon={<Palette size={13} className="text-brandtone-dot" />} items={report.creativeChecklist.twoD} tone="brandtone" />
          <Checklist title="3D design" icon={<Box size={13} className="text-accent-dot" />} items={report.creativeChecklist.threeD} tone="accent" />
          <Checklist title="Video / AV" icon={<Video size={13} className="text-cool-dot" />} items={report.creativeChecklist.video} tone="cool" />
          <Checklist title="Production" icon={<Hammer size={13} className="text-orange-dot" />} items={report.productionChecklist} tone="orange" />
        </div>
        {a.vertical.workType.length > 0 && (
          <div className="mt-3 flex items-center gap-2 text-xs text-fg-subtle">
            <Boxes size={12} aria-hidden />
            Work types: {a.vertical.workType.join(' · ')}
          </div>
        )}
      </Section>
    </div>
  )
}
