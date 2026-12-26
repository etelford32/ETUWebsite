"use client"

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import Header from '@/components/Header'
import type { EngagementReport, FunnelStep, PageRow, SegmentRow } from '@/lib/engagementAnalytics'

type Range = 7 | 30 | 90

const fmtSeconds = (s: number | null) => {
  if (s === null || s === undefined) return '—'
  if (s < 60) return `${Math.round(s)}s`
  const m = Math.floor(s / 60)
  return `${m}m ${Math.round(s % 60)}s`
}
const fmtPct = (n: number | null) => (n === null || n === undefined ? '—' : `${n}%`)

/** Rate that is "bad when high" (bounce, exit): label + color, never color alone. */
function RateBadge({ value, warn = 50, bad = 70, volume }: { value: number; warn?: number; bad?: number; volume: number }) {
  // Tiny samples are noise; don't flag them.
  const tone = volume < 10 ? 'text-slate-300' : value >= bad ? 'text-rose-300' : value >= warn ? 'text-amber-300' : 'text-emerald-300'
  const mark = volume < 10 ? '' : value >= bad ? ' ▲ high' : ''
  return (
    <span className={tone}>
      {value}%<span className="text-xs">{mark}</span>
    </span>
  )
}

function Card({ title, children, subtitle }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="bg-slate-900/50 border border-slate-800 rounded-xl p-5">
      <h2 className="text-lg font-semibold text-white">{title}</h2>
      {subtitle && <p className="text-xs text-slate-400 mt-1 mb-3">{subtitle}</p>}
      <div className={subtitle ? '' : 'mt-3'}>{children}</div>
    </section>
  )
}

function Kpi({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-4">
      <div className="text-xs uppercase tracking-wide text-slate-400">{label}</div>
      <div className="text-2xl font-bold text-white mt-1 tabular-nums">{value}</div>
      {note && <div className="text-xs text-slate-400 mt-1">{note}</div>}
    </div>
  )
}

/** Bars for visits reaching each step, with the drop from the step before. */
function Funnel({ steps }: { steps: FunnelStep[] }) {
  const top = steps[0]?.sessions || 1
  return (
    <div className="space-y-2">
      {steps.map((step, i) => {
        const prev = i ? steps[i - 1].sessions : step.sessions
        const drop = i && prev ? Math.round((1 - step.sessions / prev) * 100) : null
        const share = (step.sessions / top) * 100
        return (
          <div key={step.key} className="grid grid-cols-[minmax(160px,260px)_1fr_120px] items-center gap-3 text-sm" title={`${step.label}: ${step.sessions} visits (${share.toFixed(1)}% of the first step)`}>
            <div className="text-slate-300">{step.label}</div>
            <div className="h-6 bg-slate-800/60 rounded">
              <div className="h-6 bg-emerald-500/80 rounded-r" style={{ width: `${Math.max(share, step.sessions ? 0.5 : 0)}%` }} />
            </div>
            <div className="text-right tabular-nums">
              <span className="text-white font-semibold">{step.sessions.toLocaleString()}</span>
              {drop !== null && <span className="text-xs text-slate-400 ml-2">−{drop}%</span>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** Generic sortable table. */
function SortTable<T extends Record<string, any>>({
  rows,
  columns,
  initialSort,
  empty = 'No data yet for this range.',
}: {
  rows: T[]
  columns: { key: keyof T & string; label: string; align?: 'left' | 'right'; render?: (r: T) => React.ReactNode; title?: string }[]
  initialSort: keyof T & string
  empty?: string
}) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: initialSort, dir: -1 })
  const sorted = useMemo(() => {
    return [...rows].sort((a, b) => {
      const av = a[sort.key]
      const bv = b[sort.key]
      if (av === bv) return 0
      if (av === null || av === undefined) return 1
      if (bv === null || bv === undefined) return -1
      return (av > bv ? 1 : -1) * sort.dir
    })
  }, [rows, sort])
  if (!rows.length) return <p className="text-sm text-slate-400 py-6 text-center">{empty}</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-slate-400 border-b border-slate-800">
            {columns.map((c) => (
              <th
                key={c.key}
                title={c.title}
                className={`py-2 px-2 font-medium cursor-pointer select-none whitespace-nowrap ${c.align === 'left' ? 'text-left' : 'text-right'}`}
                onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? ((-s.dir) as 1 | -1) : -1 }))}
              >
                {c.label}
                {sort.key === c.key ? (sort.dir === -1 ? ' ↓' : ' ↑') : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r, i) => (
            <tr key={i} className="border-b border-slate-800/60 hover:bg-slate-800/40">
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={`py-2 px-2 tabular-nums ${c.align === 'left' ? 'text-left text-slate-200 max-w-[280px] truncate' : 'text-right text-slate-300'}`}
                  title={c.align === 'left' ? String(r[c.key] ?? '') : undefined}
                >
                  {c.render ? c.render(r) : r[c.key] ?? '—'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const segmentColumns = (keyLabel: string) => [
  { key: 'key' as const, label: keyLabel, align: 'left' as const },
  { key: 'sessions' as const, label: 'Visits' },
  { key: 'visitors' as const, label: 'Visitors' },
  {
    key: 'bounceRate' as const,
    label: 'Bounce',
    title: 'Visits under 10 s with one page and no conversion',
    render: (r: SegmentRow) => <RateBadge value={r.bounceRate} volume={r.sessions} />,
  },
  { key: 'avgEngagedSeconds' as const, label: 'Avg time', render: (r: SegmentRow) => fmtSeconds(r.avgEngagedSeconds) },
  { key: 'pagesPerSession' as const, label: 'Pages / visit' },
  { key: 'signups' as const, label: 'Sign-ups' },
  { key: 'signupRate' as const, label: 'Conv.', title: 'Visits that created an account', render: (r: SegmentRow) => fmtPct(r.signupRate) },
  { key: 'wishlists' as const, label: 'Wishlist', title: 'Visits with a Steam wishlist / store click' },
]

export default function EngagementPage() {
  const router = useRouter()
  const [authorized, setAuthorized] = useState(false)
  const [range, setRange] = useState<Range>(30)
  const [data, setData] = useState<EngagementReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [flowFrom, setFlowFrom] = useState('/')

  useEffect(() => {
    ;(async () => {
      const res = await fetch('/api/auth/session')
      const s = await res.json()
      if (!s.authenticated) return router.push('/login?message=admin_auth_required')
      if (!['admin', 'staff'].includes(s.user.role)) return router.push('/?error=unauthorized_admin_access')
      setAuthorized(true)
    })()
  }, [router])

  useEffect(() => {
    if (!authorized) return
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authorized, range])

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/engagement?days=${range}`)
      if (!res.ok) throw new Error(`Failed to load (${res.status})`)
      setData(await res.json())
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  const flowSources = useMemo(() => {
    if (!data) return []
    const totals = new Map<string, number>()
    for (const f of data.flows) totals.set(f.from, (totals.get(f.from) || 0) + f.count)
    return Array.from(totals.entries()).sort((a, b) => b[1] - a[1]).map(([p]) => p).slice(0, 30)
  }, [data])
  const flowRows = useMemo(() => (data ? data.flows.filter((f) => f.from === flowFrom).slice(0, 12) : []), [data, flowFrom])
  const flowTotal = flowRows.reduce((a, f) => a + f.count, 0)

  if (!authorized) {
    return (
      <div className="min-h-screen bg-slate-950">
        <Header />
        <p className="text-center text-slate-400 py-20">Loading…</p>
      </div>
    )
  }

  const s = data?.summary
  const trackingNote =
    data && (!data.window.trackingSince || data.window.trackingSince > data.window.since)
      ? data.window.trackingSince
        ? `Time-on-page, scroll and sign-up funnel tracking began ${new Date(data.window.trackingSince).toLocaleDateString()}. Earlier visits use time between page views, and the funnel's form steps only count from then.`
        : 'No time-on-page or funnel events yet in this range: they start arriving once this version is deployed. Until then, time is estimated from page views.'
      : null
  const maxDaily = Math.max(1, ...(data?.daily.map((d) => d.sessions) || [1]))

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950">
      <Header />
      <div className="container mx-auto px-4 py-8 max-w-7xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold bg-gradient-to-r from-emerald-400 to-cyan-400 bg-clip-text text-transparent">
              Engagement &amp; Sign-up Funnel
            </h1>
            <p className="text-slate-400 mt-1 text-sm">
              Bounce, exit pages, time on page and where visitors drop out before creating an account. Only visits by people are counted.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <select
              value={range}
              onChange={(e) => setRange(Number(e.target.value) as Range)}
              className="px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-white text-sm"
              aria-label="Date range"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
            <button
              onClick={load}
              disabled={loading}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm disabled:opacity-50"
            >
              {loading ? 'Loading…' : 'Refresh'}
            </button>
          </div>
        </div>

        <nav className="flex gap-3 overflow-x-auto pb-1 text-sm">
          <Link href="/admin" className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg whitespace-nowrap">Dashboard</Link>
          <Link href="/admin/analytics" className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg whitespace-nowrap">Analytics</Link>
          <span className="px-3 py-2 bg-emerald-600 text-white rounded-lg whitespace-nowrap">Engagement</span>
          <Link href="/admin/google-analytics" className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg whitespace-nowrap">Google Analytics</Link>
        </nav>

        {error && <div className="p-4 rounded-lg bg-rose-900/30 border border-rose-500/40 text-rose-300 text-sm">{error}</div>}
        {trackingNote && <div className="p-3 rounded-lg bg-amber-900/20 border border-amber-500/30 text-amber-200 text-sm">{trackingNote}</div>}

        {s && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Kpi label="Visits" value={s.sessions.toLocaleString()} note={`${s.visitors.toLocaleString()} visitors`} />
            <Kpi label="Bounce rate" value={`${s.bounceRate}%`} note={`${s.singlePageRate}% saw only one page`} />
            <Kpi label="Avg engaged time" value={fmtSeconds(s.avgEngagedSeconds)} note={`${s.pagesPerSession} pages / visit`} />
            <Kpi label="Returning visitors" value={`${s.returningVisitorRate}%`} note="came back on another day" />
            <Kpi label="Sign-ups" value={s.signups.toLocaleString()} note={`${s.attributedSignups} traced to a website visit`} />
            <Kpi label="Visit → sign-up" value={`${s.signupRate}%`} note="visits that created an account" />
            <Kpi label="Wishlist clicks" value={s.wishlistClicks.toLocaleString()} note="visits that clicked to Steam" />
            <Kpi
              label="Sign-ups that came back"
              value={data!.retention.returnedEligible ? `${Math.round((data!.retention.returned / data!.retention.returnedEligible) * 100)}%` : '—'}
              note={`${data!.retention.returned} of ${data!.retention.returnedEligible} visited again ≥ 1 day later`}
            />
          </div>
        )}

        {data && (
          <p className="text-sm text-slate-400">
            Not counted: <span className="text-slate-200 tabular-nums">{data.excluded.bots.toLocaleString()}</span> known bots,{' '}
            <span className="text-slate-200 tabular-nums">{data.excluded.unconfirmed.toLocaleString()}</span> likely bots (loaded a page but
            never reported time, a click or leaving) and{' '}
            <span className="text-slate-200 tabular-nums">{data.excluded.staff.toLocaleString()}</span> staff visits, including logged-out
            visits on a browser staff have signed in on.
          </p>
        )}

        {data && (
          <>
            <Card title="Sign-up funnel" subtitle="Visits reaching each step. The drop-off column shows where people leave.">
              <Funnel steps={data.funnel} />
            </Card>

            <Card title="Trailer" subtitle="Visits reaching each step on the home page. Skipping ahead doesn't count as watching.">
              {data.trailer.steps[0].sessions ? (
                <>
                  <Funnel steps={data.trailer.steps} />
                  <p className="text-sm text-slate-400 mt-4">
                    {data.trailer.steamAfterPlay.toLocaleString()} of {data.trailer.steps[1].sessions.toLocaleString()} visits that pressed play went on to Steam.
                    {data.trailer.medianStartMs !== null && ` Typical wait for the video to start: ${(data.trailer.medianStartMs / 1000).toFixed(1)}s.`}
                  </p>
                </>
              ) : (
                <p className="text-sm text-slate-400 py-6 text-center">No trailer data yet for this range.</p>
              )}
            </Card>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <Card title="How accounts were created">
                <SortTable
                  rows={data.signupMethods}
                  initialSort="signups"
                  columns={[
                    { key: 'method', label: 'Method', align: 'left' },
                    { key: 'signups', label: 'Sign-ups' },
                  ]}
                />
                <h3 className="text-sm font-medium text-slate-300 mt-4 mb-1">Provider buttons clicked</h3>
                <SortTable
                  rows={data.providerClicks}
                  initialSort="clicks"
                  empty="No clicks recorded yet."
                  columns={[
                    { key: 'provider', label: 'Provider', align: 'left' },
                    { key: 'mode', label: 'Tab' },
                    { key: 'clicks', label: 'Clicks' },
                  ]}
                />
              </Card>
              <Card title="Why sign-ups fail" subtitle="Error messages shown on the sign-up form (emails removed).">
                <SortTable
                  rows={data.signupErrors}
                  initialSort="count"
                  empty="No sign-up errors recorded."
                  columns={[
                    { key: 'reason', label: 'Error', align: 'left' },
                    { key: 'count', label: 'Times' },
                  ]}
                />
              </Card>
              <Card title="Do new accounts stick?" subtitle="Website visits after sign-up (playing the game without visiting the site doesn't count here).">
                <dl className="space-y-3 text-sm">
                  <div className="flex justify-between">
                    <dt className="text-slate-400">Sign-ups in range</dt>
                    <dd className="text-white tabular-nums">{data.retention.signups}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-400">Came back ≥ 1 day later</dt>
                    <dd className="text-white tabular-nums">
                      {data.retention.returned} / {data.retention.returnedEligible}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-400">Came back within days 1–7</dt>
                    <dd className="text-white tabular-nums">
                      {data.retention.returned7} / {data.retention.returned7Eligible}
                    </dd>
                  </div>
                  <p className="text-xs text-slate-500">Only accounts old enough to have had the chance are counted.</p>
                </dl>
              </Card>
            </div>

            <Card title="Landing pages" subtitle="Where visits start. High bounce + high traffic = the page to fix first. Click a column to sort.">
              <SortTable rows={data.landingPages} initialSort="sessions" columns={segmentColumns('Landing page')} />
            </Card>

            <Card title="Pages: time, scroll depth and exits" subtitle="Exit rate = share of this page's views that were the last page of the visit.">
              <SortTable<PageRow>
                rows={data.pages}
                initialSort="views"
                columns={[
                  { key: 'path', label: 'Page', align: 'left' },
                  { key: 'views', label: 'Views' },
                  { key: 'avgEngagedSeconds', label: 'Avg time', render: (r) => fmtSeconds(r.avgEngagedSeconds) },
                  { key: 'avgScrollPct', label: 'Avg scroll', render: (r) => fmtPct(r.avgScrollPct) },
                  { key: 'scrolled75Pct', label: '≥75% scrolled', render: (r) => fmtPct(r.scrolled75Pct) },
                  { key: 'exits', label: 'Exits' },
                  { key: 'exitRate', label: 'Exit rate', render: (r) => <RateBadge value={r.exitRate} warn={50} bad={75} volume={r.views} /> },
                  { key: 'bounces', label: 'Bounces', title: 'Visits that landed here and left without engaging' },
                ]}
              />
            </Card>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card title="Where visitors go next" subtitle="Next step after a page, including leaving the site.">
                <select
                  value={flowFrom}
                  onChange={(e) => setFlowFrom(e.target.value)}
                  className="mb-3 px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-white text-sm w-full"
                  aria-label="From page"
                >
                  {!flowSources.includes(flowFrom) && <option value={flowFrom}>{flowFrom}</option>}
                  {flowSources.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                {flowRows.length ? (
                  <div className="space-y-1.5">
                    {flowRows.map((f) => {
                      const share = Math.round((f.count / flowTotal) * 100)
                      return (
                        <div key={f.to} className="grid grid-cols-[minmax(120px,1fr)_2fr_70px] items-center gap-2 text-sm" title={`${f.from} → ${f.to}: ${f.count} (${share}%)`}>
                          <div className={`truncate ${f.to === '(exit)' ? 'text-slate-400 italic' : 'text-slate-200'}`}>{f.to === '(exit)' ? 'Left the site' : f.to}</div>
                          <div className="h-4 bg-slate-800/60 rounded">
                            <div className="h-4 bg-emerald-500/70 rounded-r" style={{ width: `${share}%` }} />
                          </div>
                          <div className="text-right tabular-nums text-slate-300">{share}%</div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p className="text-sm text-slate-400">No navigation from this page in range.</p>
                )}
              </Card>

              <Card title="Visits per day" subtitle="UTC days. Hover a bar for its bounce rate and sign-ups.">
                {data.daily.length ? (
                  <>
                    <div className="flex items-end gap-[2px] h-40">
                      {data.daily.map((d) => (
                        <div
                          key={d.date}
                          className="flex-1 bg-emerald-500/70 hover:bg-emerald-400 rounded-t"
                          style={{ height: `${Math.max((d.sessions / maxDaily) * 100, 1)}%` }}
                          title={`${d.date}: ${d.sessions} visits, ${d.bounceRate}% bounce, ${d.signups} sign-ups`}
                        />
                      ))}
                    </div>
                    <div className="flex justify-between text-xs text-slate-500 mt-1">
                      <span>{data.daily[0].date}</span>
                      <span>{data.daily[data.daily.length - 1].date}</span>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-slate-400">No visits in range.</p>
                )}
              </Card>
            </div>

            <div className="grid grid-cols-1 gap-6">
              <Card title="Traffic sources" subtitle="Which channels bring visitors who stay and sign up.">
                <SortTable rows={data.channels} initialSort="sessions" columns={segmentColumns('Source')} />
              </Card>
              <Card title="Devices" subtitle="A much higher mobile bounce usually means a mobile layout or load-time problem.">
                <SortTable rows={data.devices} initialSort="sessions" columns={segmentColumns('Device')} />
              </Card>
            </div>

            <Card
              title="Clicks: CTAs, sign-up links and outbound"
              subtitle='Recorded automatically. Add data-track="name" to any button to track it, and data-track-placement="hero" to label where it sits.'
            >
              <SortTable
                rows={data.clicks}
                initialSort="clicks"
                empty="No clicks recorded yet."
                columns={[
                  { key: 'kind', label: 'Type', align: 'left' },
                  { key: 'label', label: 'Link / button', align: 'left' },
                  { key: 'placement', label: 'Where', align: 'left' },
                  { key: 'page', label: 'Page', align: 'left' },
                  { key: 'clicks', label: 'Clicks' },
                ]}
              />
            </Card>

            <p className="text-xs text-slate-500">
              Definitions match GA4: an engaged visit lasts ≥ 10 s, or views ≥ 2 pages, or converts (account or Steam wishlist). Bounce = not engaged. A visit ends after 30 minutes idle.
              Generated {new Date(data.window.generatedAt).toLocaleString()}.
            </p>
          </>
        )}
      </div>
    </div>
  )
}
