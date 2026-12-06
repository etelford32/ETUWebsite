"use client"

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import Header from '@/components/Header'

/**
 * /admin/game-analytics — how the game is played (PLAYSTAT-01).
 *
 * From the game's opt-in telemetry (game_events): playtime, flight vs menu
 * time, actions per minute, runs by mode, versions, the input mix and the
 * first-run funnel, all summed in SQL with no install id. Signed-in runs from
 * the leaderboard are counted beside them. The superuser also gets the
 * latest sessions one by one, with the install id cut to 8 characters.
 * Data: /api/admin/game-analytics (staff and superusers).
 */

interface Overview {
  days: number
  small_sample: number
  totals: {
    installs: number
    new_installs: number
    sessions: number
    hours: number | null
    flight_hours: number | null
    menu_hours: number | null
    median_session_min: number | null
    p90_session_min: number | null
    median_flight_apm: number | null
    runs: number
    deaths: number
    crashes: number
    sessions_with_actions: number
  }
  daily: Array<{
    day: string
    installs: number
    new_installs: number
    sessions: number
    hours: number
    flight_hours: number
    median_session_min: number | null
    median_flight_apm: number | null
    runs: number
    deaths: number
    crashes: number
    small_sample: boolean
  }>
  modes: Array<{
    mode: string
    runs: number
    installs: number
    median_run_min: number | null
    median_wave: number | null
    median_score: number | null
    median_apm: number | null
    small_sample: boolean
  }>
  versions: Array<{
    version: string
    installs: number
    sessions: number
    hours: number
    median_session_min: number | null
    crashes: number
    pct_sessions_crashed: number | null
    small_sample: boolean
  }>
  action_mix: Array<{ category: string; actions: number }>
  session_ends: Array<{ reason: string; sessions: number }>
  funnel: Array<{ step: string; sessions: number; pct_of_first_sessions: number | null; median_at_s: number | null }>
}

interface LeaderboardStats {
  runs: number
  players: number
  modes: Array<{ mode: string; runs: number; players: number; median_score: number | null; median_minutes: number | null }>
  daily: Array<{ day: string; runs: number; players: number }>
}

interface SessionRow {
  install_id: string | null
  first_seen: string
  version: string | null
  platform: string | null
  profile: string | null
  first_session: boolean | null
  seconds: number | null
  flight_s: number | null
  menu_s: number | null
  runs: number
  deaths: number
  crashes: number
  actions: number | null
  flight_actions: number | null
  flight_apm: number | null
  end_reason: string | null
  quit_during_lesson: string | null
}

interface Payload {
  days: number
  overview: Overview | null
  leaderboard: LeaderboardStats | null
  sessions: SessionRow[] | null
  setup_needed: boolean
}

const RANGES = [7, 30, 90]
const num = (n: number | null | undefined, digits = 0) =>
  n == null ? '—' : Number(n).toLocaleString(undefined, { maximumFractionDigits: digits })
const mins = (seconds: number | null | undefined) => (seconds == null ? '—' : `${num(seconds / 60, 1)} min`)

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="p-4 rounded-lg bg-slate-900 border border-slate-800">
      <div className="text-xs uppercase tracking-wide text-slate-500">{label}</div>
      <div className="text-2xl font-semibold text-white mt-1">{value}</div>
      {hint && <div className="text-xs text-slate-500 mt-1">{hint}</div>}
    </div>
  )
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="text-xl font-semibold text-white">{title}</h2>
      {note && <p className="text-sm text-slate-400 mb-3">{note}</p>}
      <div className={note ? '' : 'mt-3'}>{children}</div>
    </section>
  )
}

/** Bars per day; a day under the small-sample line is drawn faint. */
function DailyBars({
  rows,
  value,
  label,
}: {
  rows: Array<{ day: string; small_sample?: boolean } & Record<string, any>>
  value: string
  label: string
}) {
  if (!rows.length) return <p className="text-slate-500">No days with data in this range.</p>
  const width = 800
  const height = 180
  const pad = 24
  const max = Math.max(1, ...rows.map(r => Number(r[value]) || 0))
  const step = (width - 2 * pad) / rows.length
  const bar = Math.min(48, Math.max(2, step * 0.7))
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-48" role="img" aria-label={label}>
        <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} stroke="#334155" />
        {rows.map((r, i) => {
          const v = Number(r[value]) || 0
          const h = ((height - 2 * pad) * v) / max
          return (
            <g key={r.day}>
              <rect
                x={pad + i * step + (step - bar) / 2}
                y={height - pad - h}
                width={bar}
                height={h}
                rx={2}
                fill={r.small_sample ? '#475569' : '#8b5cf6'}
              >
                <title>{`${r.day}: ${num(v, 2)} ${label}${r.small_sample ? ' (small sample)' : ''}`}</title>
              </rect>
            </g>
          )
        })}
        <text x={pad} y={14} fill="#94a3b8" fontSize="12">
          {label} (max {num(max, 2)})
        </text>
        <text x={pad} y={height - 6} fill="#64748b" fontSize="11">
          {rows[0].day}
        </text>
        <text x={width - pad} y={height - 6} fill="#64748b" fontSize="11" textAnchor="end">
          {rows[rows.length - 1].day}
        </text>
      </svg>
    </div>
  )
}

function Table({ head, rows }: { head: string[]; rows: Array<{ key: string; faint?: boolean; cells: React.ReactNode[] }> }) {
  if (!rows.length) return <p className="text-slate-500">Nothing yet.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-slate-400 border-b border-slate-800">
            {head.map(h => (
              <th key={h} className="py-2 pr-4 font-medium whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.key} className={`border-b border-slate-900 ${r.faint ? 'text-slate-500' : 'text-slate-200'}`}>
              {r.cells.map((c, i) => (
                <td key={i} className="py-2 pr-4 whitespace-nowrap">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function AdminGameAnalyticsPage() {
  const router = useRouter()
  const [days, setDays] = useState(30)
  const [data, setData] = useState<Payload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    ;(async () => {
      const session = await fetch('/api/auth/session').then(r => r.json()).catch(() => null)
      if (!session?.authenticated) {
        router.push('/login?message=admin_auth_required')
        return
      }
      const role = session.user?.role
      if (role !== 'admin' && role !== 'staff' && !session.user?.isSuperuser) {
        router.push('/?error=unauthorized_admin_access')
        return
      }
      setReady(true)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (ready) load(days)
  }, [ready, days])

  async function load(range: number) {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/game-analytics?days=${range}`)
      if (!res.ok) throw new Error(`Failed to load game analytics (${res.status})`)
      setData(await res.json())
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  const o = data?.overview
  const t = o?.totals
  const lb = data?.leaderboard
  const mixTotal = (o?.action_mix || []).reduce((s, x) => s + Number(x.actions || 0), 0)

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200">
      <Header />
      <main className="max-w-7xl mx-auto px-4 pt-28 pb-16">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div>
            <Link href="/admin" className="text-sm text-slate-400 hover:text-slate-200">
              ← Admin dashboard
            </Link>
            <h1 className="text-3xl font-bold text-white mt-1">Game Analytics</h1>
            <p className="text-slate-400 text-sm max-w-3xl">
              Playtime, actions and runs from players who opted in to anonymous gameplay data (alpha and playtest
              builds). Totals are summed on the database and name no install. Groups with fewer than{' '}
              {o?.small_sample ?? 5} installs are greyed out.
            </p>
          </div>
          <div className="flex gap-2">
            {RANGES.map(r => (
              <button
                key={r}
                onClick={() => setDays(r)}
                className={`px-4 py-2 rounded-lg whitespace-nowrap transition-colors ${
                  days === r ? 'bg-purple-600 text-white' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                }`}
              >
                {r} days
              </button>
            ))}
            <button
              onClick={() => load(days)}
              disabled={loading}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 rounded-lg disabled:opacity-50"
            >
              {loading ? 'Loading…' : 'Refresh'}
            </button>
          </div>
        </div>

        {error && <div className="mb-6 p-4 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300">{error}</div>}
        {data?.setup_needed && (
          <div className="mb-6 p-4 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200">
            The PLAYSTAT-01 database migration is not applied yet
            (supabase/migrations/20261206_playstat01_game_analytics.sql), so some sections are empty.
          </div>
        )}

        {t && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-8">
            <Tile label="Players (installs)" value={num(t.installs)} hint={`${num(t.new_installs)} new`} />
            <Tile label="Sessions" value={num(t.sessions)} hint={`${num(t.runs)} runs · ${num(t.deaths)} deaths`} />
            <Tile
              label="Time played"
              value={`${num(t.hours, 1)} h`}
              hint={`${num(t.flight_hours, 1)} h flying · ${num(t.menu_hours, 1)} h in menus`}
            />
            <Tile
              label="Session length"
              value={`${num(t.median_session_min, 1)} min`}
              hint={`median · 90th percentile ${num(t.p90_session_min, 1)} min`}
            />
            <Tile
              label="Actions per minute"
              value={num(t.median_flight_apm, 1)}
              hint={`median in flight · ${num(t.sessions_with_actions)} sessions counted`}
            />
            <Tile label="Crashes" value={num(t.crashes)} hint="crash events in these sessions" />
            <Tile label="Leaderboard runs" value={num(lb?.runs)} hint={`${num(lb?.players)} signed-in players`} />
            <Tile label="Range" value={`${data?.days ?? days} days`} hint={loading ? 'loading…' : 'by first event'} />
          </div>
        )}

        {o && (
          <>
            <Section title="Per day" note="Hours played and installs seen each day.">
              <div className="grid md:grid-cols-2 gap-4">
                <div className="p-4 rounded-lg bg-slate-900 border border-slate-800">
                  <DailyBars rows={o.daily} value="hours" label="hours played" />
                </div>
                <div className="p-4 rounded-lg bg-slate-900 border border-slate-800">
                  <DailyBars rows={o.daily} value="installs" label="installs" />
                </div>
              </div>
              <div className="mt-4">
                <Table
                  head={['Day', 'Installs', 'New', 'Sessions', 'Hours', 'Flying h', 'Median session', 'Median APM', 'Runs', 'Deaths', 'Crashes']}
                  rows={[...o.daily].reverse().map(d => ({
                    key: d.day,
                    faint: d.small_sample,
                    cells: [
                      d.day,
                      num(d.installs),
                      num(d.new_installs),
                      num(d.sessions),
                      num(d.hours, 2),
                      num(d.flight_hours, 2),
                      `${num(d.median_session_min, 1)} min`,
                      num(d.median_flight_apm, 1),
                      num(d.runs),
                      num(d.deaths),
                      num(d.crashes),
                    ],
                  }))}
                />
              </div>
            </Section>

            <Section title="Runs by mode" note="Finished runs; actions per minute is inputs over the run's length.">
              <Table
                head={['Mode', 'Runs', 'Installs', 'Median length', 'Median wave', 'Median score', 'Median APM']}
                rows={o.modes.map(m => ({
                  key: m.mode,
                  faint: m.small_sample,
                  cells: [m.mode, num(m.runs), num(m.installs), `${num(m.median_run_min, 1)} min`, num(m.median_wave, 1), num(m.median_score), num(m.median_apm, 1)],
                }))}
              />
            </Section>

            <div className="grid md:grid-cols-2 gap-8">
              <Section title="Input mix" note="Key presses by category and mouse clicks, over finished runs.">
                {o.action_mix.length === 0 ? (
                  <p className="text-slate-500">No runs with action counts yet (needs a build with PLAYSTAT-01).</p>
                ) : (
                  <ul className="space-y-2">
                    {o.action_mix.map(x => (
                      <li key={x.category}>
                        <div className="flex justify-between text-sm">
                          <span>{x.category}</span>
                          <span className="text-slate-400">
                            {num(x.actions)} · {mixTotal ? Math.round((100 * x.actions) / mixTotal) : 0}%
                          </span>
                        </div>
                        <div className="h-2 rounded bg-slate-800">
                          <div
                            className="h-2 rounded bg-purple-500"
                            style={{ width: `${mixTotal ? (100 * x.actions) / mixTotal : 0}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              <Section title="How sessions end">
                <Table
                  head={['Reason', 'Sessions']}
                  rows={o.session_ends.map(e => ({ key: e.reason, cells: [e.reason, num(e.sessions)] }))}
                />
              </Section>
            </div>

            <Section title="Versions" note="Newest first.">
              <Table
                head={['Version', 'Installs', 'Sessions', 'Hours', 'Median session', 'Crashes', 'Sessions crashed']}
                rows={o.versions.map(v => ({
                  key: v.version,
                  faint: v.small_sample,
                  cells: [
                    v.version,
                    num(v.installs),
                    num(v.sessions),
                    num(v.hours, 2),
                    `${num(v.median_session_min, 1)} min`,
                    num(v.crashes),
                    v.pct_sessions_crashed == null ? '—' : `${num(v.pct_sessions_crashed, 1)}%`,
                  ],
                }))}
              />
            </Section>

            <Section
              title="First session funnel"
              note="Of the installs whose first session was seen (all time): who reached each step, and when (median seconds in)."
            >
              <Table
                head={['Step', 'Sessions', '% of first sessions', 'Median at']}
                rows={o.funnel.map(f => ({
                  key: f.step,
                  cells: [f.step, num(f.sessions), f.pct_of_first_sessions == null ? '—' : `${f.pct_of_first_sessions}%`, f.median_at_s == null ? '—' : `${num(f.median_at_s, 1)} s`],
                }))}
              />
            </Section>
          </>
        )}

        {lb && (
          <Section title="Leaderboard runs" note="Runs signed-in players submitted to the website in this range.">
            <div className="grid md:grid-cols-2 gap-4">
              <Table
                head={['Mode', 'Runs', 'Players', 'Median score', 'Median length']}
                rows={lb.modes.map(m => ({
                  key: m.mode,
                  cells: [m.mode, num(m.runs), num(m.players), num(m.median_score), `${num(m.median_minutes, 1)} min`],
                }))}
              />
              <div className="p-4 rounded-lg bg-slate-900 border border-slate-800">
                <DailyBars rows={lb.daily} value="runs" label="leaderboard runs" />
              </div>
            </div>
          </Section>
        )}

        {data?.sessions && (
          <Section
            title="Latest sessions (superuser)"
            note="One row per session, newest first. The install id is cut to 8 characters; it is a random id made on the player's machine, not an account."
          >
            <Table
              head={['Started', 'Install', 'Version', 'Platform', 'Length', 'Flying', 'Runs', 'Actions', 'APM', 'Deaths', 'Crashes', 'Ended', 'Quit in lesson']}
              rows={data.sessions.map((s, i) => ({
                key: `${s.first_seen}-${i}`,
                cells: [
                  new Date(s.first_seen).toLocaleString(),
                  <span key="i" className="font-mono">
                    {s.install_id ?? '—'}
                    {s.first_session ? ' · new' : ''}
                  </span>,
                  s.version ?? '—',
                  s.platform ?? '—',
                  mins(s.seconds),
                  mins(s.flight_s),
                  num(s.runs),
                  num(s.actions),
                  num(s.flight_apm, 1),
                  num(s.deaths),
                  num(s.crashes),
                  s.end_reason ?? 'no end sent',
                  s.quit_during_lesson ?? '',
                ],
              }))}
            />
          </Section>
        )}

        {!loading && !o && !error && !data?.setup_needed && (
          <p className="text-slate-500">No game analytics yet.</p>
        )}
      </main>
    </div>
  )
}
