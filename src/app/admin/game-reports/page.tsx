"use client"

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import Header from '@/components/Header'

/**
 * /admin/game-reports — what players send from the game: F1 bug reports,
 * crash reports grouped by fingerprint, and the game over survey's totals.
 * Data: /api/admin/game-reports (staff only).
 */

interface GameReport {
  report_id: string
  kind: 'problem' | 'crash' | 'native_crash'
  user_id: string | null
  install_id: string | null
  note: string | null
  error: string | null
  message: string | null
  where: string | null
  frames: string[]
  fingerprint: string | null
  cause: string | null
  state: Record<string, unknown> | null
  console_tail: string[]
  mode: string | null
  game_version: string | null
  build: string | null
  profile: string | null
  platform: string | null
  submitted_at: string | null
  received_at: string
  status: string
  staff_note: string | null
  player?: { username: string | null } | null
}

interface CrashGroup {
  fingerprint: string
  error: string | null
  where: string | null
  count: number
  installs: number
  first_seen: string
  last_seen: string
  builds: string[]
  latest_report_id: string
}

interface AnalyticsCrash {
  fingerprint: string
  error: string | null
  where: string | null
  events: number
  installs: number
  versions: string[] | null
  last_seen: string
}

interface SurveyRow {
  game_version: string | null
  build: number | null
  responses: number
  rated: number
  avg_rating: number | null
  too_easy: number
  just_right: number
  too_hard: number
  play_again_yes: number
  play_again_maybe: number
  play_again_no: number
  signed_in: number
  last_received_at: string
}

type Tab = 'problems' | 'crashes' | 'survey'

const STATUSES = ['new', 'triaged', 'fixed', 'wont_fix', 'duplicate']
const STATUS_COLORS: Record<string, string> = {
  new: 'bg-blue-500/20 text-blue-300 border-blue-500/30',
  triaged: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/30',
  fixed: 'bg-green-500/20 text-green-300 border-green-500/30',
  wont_fix: 'bg-slate-500/20 text-slate-300 border-slate-500/30',
  duplicate: 'bg-purple-500/20 text-purple-300 border-purple-500/30',
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—')
const build = (r: { game_version: string | null; build: number | string | null }) =>
  r.game_version ? `${r.game_version}${r.build != null ? ` (${r.build})` : ''}` : '—'
const pct = (n: number, d: number) => (d > 0 ? `${Math.round((100 * n) / d)}%` : '—')

export default function AdminGameReportsPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('problems')
  const [reports, setReports] = useState<GameReport[]>([])
  const [groups, setGroups] = useState<CrashGroup[]>([])
  const [analytics, setAnalytics] = useState<AnalyticsCrash[] | null>(null)
  const [survey, setSurvey] = useState<SurveyRow[]>([])
  const [statusFilter, setStatusFilter] = useState('all')
  const [selected, setSelected] = useState<GameReport | null>(null)
  const [csrfToken, setCsrfToken] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    ;(async () => {
      const session = await fetch('/api/auth/session').then(r => r.json()).catch(() => null)
      if (!session?.authenticated) {
        router.push('/login?message=admin_auth_required')
        return
      }
      if (session.user.role !== 'admin' && session.user.role !== 'staff') {
        router.push('/?error=unauthorized_admin_access')
        return
      }
      const csrf = await fetch('/api/csrf-token').then(r => r.json()).catch(() => null)
      setCsrfToken(csrf?.csrfToken ?? null)
      await load()
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/game-reports?limit=500')
      if (!res.ok) throw new Error(`Failed to load reports (${res.status})`)
      const data = await res.json()
      setReports(data.reports || [])
      setGroups(data.crash_groups || [])
      setSurvey(data.survey || [])
      setAnalytics(data.analytics_crashes ?? null)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  async function update(report: GameReport, changes: { status?: string; staff_note?: string | null }) {
    setSaving(true)
    try {
      const res = await fetch('/api/admin/game-reports', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken || '' },
        body: JSON.stringify({ report_id: report.report_id, ...changes }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`)
      const { report: saved } = await res.json()
      setReports(rs => rs.map(r => (r.report_id === saved.report_id ? { ...r, ...saved } : r)))
      setSelected(s => (s && s.report_id === saved.report_id ? { ...s, ...saved } : s))
    } catch (err) {
      alert(`Could not save: ${(err as Error).message}`)
    } finally {
      setSaving(false)
    }
  }

  const ready = !loading && !error

  const problems = useMemo(
    () => reports.filter(r => r.kind === 'problem' && (statusFilter === 'all' || r.status === statusFilter)),
    [reports, statusFilter]
  )
  const surveyTotals = useMemo(
    () =>
      survey.reduce(
        (t, r) => ({
          responses: t.responses + r.responses,
          rated: t.rated + r.rated,
          ratingSum: t.ratingSum + (r.avg_rating ?? 0) * r.rated,
          too_hard: t.too_hard + r.too_hard,
          play_again_yes: t.play_again_yes + r.play_again_yes,
        }),
        { responses: 0, rated: 0, ratingSum: 0, too_hard: 0, play_again_yes: 0 }
      ),
    [survey]
  )

  function openGroup(g: CrashGroup) {
    const r = reports.find(x => x.report_id === g.latest_report_id)
    if (r) setSelected(r)
  }

  const tabButton = (id: Tab, label: string, count?: number) => (
    <button
      key={id}
      onClick={() => setTab(id)}
      className={`px-4 py-2 rounded-lg whitespace-nowrap transition-colors ${
        tab === id ? 'bg-purple-600 text-white' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
      }`}
    >
      {label} {count !== undefined && <span className="opacity-70">({count})</span>}
    </button>
  )

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200">
      <Header />
      <main className="max-w-7xl mx-auto px-4 pt-28 pb-16">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div>
            <Link href="/admin" className="text-sm text-slate-400 hover:text-slate-200">
              ← Admin dashboard
            </Link>
            <h1 className="text-3xl font-bold text-white mt-1">Game Reports</h1>
            <p className="text-slate-400 text-sm">
              Review submitted bug reports, crash activity, and game-over surveys.
            </p>
          </div>
          <button
            onClick={load}
            disabled={loading}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 rounded-lg disabled:opacity-50"
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>

        {ready && <div className="flex gap-3 overflow-x-auto pb-2 mb-6">
          {tabButton('problems', 'Bug reports', reports.filter(r => r.kind === 'problem').length)}
          {tabButton('crashes', 'Crashes')}
          {tabButton('survey', 'Survey', surveyTotals.responses)}
        </div>}

        {error && <div role="alert" className="mb-6 p-4 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300">{error}</div>}

        {ready && tab === 'problems' && (
          <section>
            <div className="mb-4">
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2"
              >
                <option value="all">All statuses</option>
                {STATUSES.map(s => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            {problems.length === 0 ? (
              <p className="text-slate-500">No bug reports yet.</p>
            ) : (
              <ul className="space-y-2">
                {problems.map(r => (
                  <li key={r.report_id}>
                    <button
                      onClick={() => setSelected(r)}
                      className="w-full text-left p-4 rounded-lg bg-slate-900 border border-slate-800 hover:border-slate-600"
                    >
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className={`text-xs px-2 py-0.5 rounded border ${STATUS_COLORS[r.status] || ''}`}>{r.status}</span>
                        <span className="text-xs text-slate-500">
                          {when(r.received_at)} · {build(r)} · {r.platform || '—'} · {r.player?.username || 'anonymous'}
                        </span>
                      </div>
                      <p className="text-slate-100 break-words">{r.note}</p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {ready && tab === 'crashes' && (
          <section className="overflow-x-auto">
            <h2 className="text-lg font-semibold text-white mb-1">Game crash analytics</h2>
            <p className="text-sm text-slate-400 mb-4">Consented game events grouped by crash fingerprint. Showing the latest 200 groups.</p>
            {analytics === null ? (
              <p role="alert" className="text-amber-300">Crash analytics could not be loaded. Use Refresh to try again.</p>
            ) : analytics.length === 0 ? (
              <p className="text-slate-400">No crash events received yet.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-slate-400">
                  <tr>{['Error', 'Location', 'Events', 'Installs', 'Versions', 'Last seen'].map(label => <th key={label} className="py-2 pr-4">{label}</th>)}</tr>
                </thead>
                <tbody>
                  {analytics.map(crash => (
                    <tr key={crash.fingerprint} className="border-t border-slate-800">
                      <td className="py-3 pr-4 font-mono text-red-300">{crash.error || crash.fingerprint}</td>
                      <td className="py-3 pr-4 font-mono break-all">{crash.where || '—'}</td>
                      <td>{crash.events}</td><td>{crash.installs}</td>
                      <td>{crash.versions?.join(', ') || '—'}</td><td>{when(crash.last_seen)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <h2 className="text-lg font-semibold text-white mt-8 mb-2">Direct crash reports</h2>
            {groups.length === 0 ? (
              <p className="text-slate-500">
                No direct crash reports received yet.
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-slate-400">
                  <tr>
                    <th className="py-2 pr-4">Error</th>
                    <th className="py-2 pr-4">Where</th>
                    <th className="py-2 pr-4 text-right">Reports</th>
                    <th className="py-2 pr-4 text-right">Installs</th>
                    <th className="py-2 pr-4">Builds</th>
                    <th className="py-2 pr-4">Last seen</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map(g => (
                    <tr
                      key={g.fingerprint}
                      onClick={() => openGroup(g)}
                      className="border-t border-slate-800 hover:bg-slate-900 cursor-pointer"
                    >
                      <td className="py-2 pr-4 font-mono text-red-300">{g.error || '—'}</td>
                      <td className="py-2 pr-4 font-mono text-slate-300 break-all">{g.where || '—'}</td>
                      <td className="py-2 pr-4 text-right">{g.count}</td>
                      <td className="py-2 pr-4 text-right">{g.installs}</td>
                      <td className="py-2 pr-4 text-slate-400">{g.builds.join(', ')}</td>
                      <td className="py-2 pr-4 text-slate-400 whitespace-nowrap">{when(g.last_seen)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}

        {ready && tab === 'survey' && (
          <section>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
              {[
                ['Responses', String(surveyTotals.responses)],
                ['Average rating', surveyTotals.rated ? (surveyTotals.ratingSum / surveyTotals.rated).toFixed(2) : '—'],
                ['Said too hard', pct(surveyTotals.too_hard, surveyTotals.responses)],
                ['Would play again', pct(surveyTotals.play_again_yes, surveyTotals.responses)],
              ].map(([label, value]) => (
                <div key={label} className="p-4 rounded-lg bg-slate-900 border border-slate-800">
                  <div className="text-xs text-slate-400">{label}</div>
                  <div className="text-2xl font-semibold text-white">{value}</div>
                </div>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-slate-400">
                  <tr>
                    <th className="py-2 pr-4">Build</th>
                    <th className="py-2 pr-4 text-right">Responses</th>
                    <th className="py-2 pr-4 text-right">Avg rating</th>
                    <th className="py-2 pr-4 text-right">Easy / Right / Hard</th>
                    <th className="py-2 pr-4 text-right">Again: yes / maybe / no</th>
                    <th className="py-2 pr-4 text-right">Signed in</th>
                    <th className="py-2 pr-4">Last</th>
                  </tr>
                </thead>
                <tbody>
                  {survey.map(r => (
                    <tr key={`${r.game_version}-${r.build}`} className="border-t border-slate-800">
                      <td className="py-2 pr-4">{build(r)}</td>
                      <td className="py-2 pr-4 text-right">{r.responses}</td>
                      <td className="py-2 pr-4 text-right">{r.avg_rating ?? '—'}</td>
                      <td className="py-2 pr-4 text-right">
                        {r.too_easy} / {r.just_right} / {r.too_hard}
                      </td>
                      <td className="py-2 pr-4 text-right">
                        {r.play_again_yes} / {r.play_again_maybe} / {r.play_again_no}
                      </td>
                      <td className="py-2 pr-4 text-right">{r.signed_in}</td>
                      <td className="py-2 pr-4 text-slate-400 whitespace-nowrap">{when(r.last_received_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {survey.length === 0 && <p className="text-slate-500 mt-4">No survey answers yet.</p>}
            </div>
          </section>
        )}
      </main>

      {selected && (
        <div className="fixed inset-0 z-50 bg-black/70 flex justify-end" onClick={() => setSelected(null)}>
          <aside
            className="w-full max-w-2xl h-full overflow-y-auto bg-slate-950 border-l border-slate-800 p-6"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <div className="text-xs text-slate-500 font-mono">{selected.report_id}</div>
                <h2 className="text-xl font-semibold text-white">
                  {selected.kind === 'problem' ? 'Bug report' : selected.error || 'Crash'}
                </h2>
              </div>
              <button onClick={() => setSelected(null)} className="text-slate-400 hover:text-white text-2xl leading-none">
                ×
              </button>
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm mb-4">
              <dt className="text-slate-500">Received</dt>
              <dd>{when(selected.received_at)}</dd>
              <dt className="text-slate-500">Build</dt>
              <dd>{build(selected)}</dd>
              <dt className="text-slate-500">Platform / profile</dt>
              <dd>
                {selected.platform || '—'} / {selected.profile || '—'}
              </dd>
              <dt className="text-slate-500">Mode</dt>
              <dd>{selected.mode || '—'}</dd>
              <dt className="text-slate-500">Player</dt>
              <dd>{selected.player?.username || 'anonymous'}</dd>
            </dl>

            {selected.note && (
              <div className="mb-4 p-3 rounded bg-slate-900 border border-slate-800 whitespace-pre-wrap break-words">
                {selected.note}
              </div>
            )}

            {(selected.message || selected.frames.length > 0) && (
              <div className="mb-4">
                <h3 className="text-sm text-slate-400 mb-1">Traceback {selected.fingerprint && <span className="font-mono">· {selected.fingerprint}</span>}</h3>
                <pre className="text-xs p-3 rounded bg-slate-900 border border-slate-800 overflow-x-auto whitespace-pre-wrap break-all">
                  {[...selected.frames, `${selected.error || ''}: ${selected.message || ''}`, selected.cause ? `(caused by ${selected.cause})` : '']
                    .filter(Boolean)
                    .join('\n')}
                </pre>
              </div>
            )}

            {selected.console_tail.length > 0 && (
              <div className="mb-4">
                <h3 className="text-sm text-slate-400 mb-1">Console tail</h3>
                <pre className="text-xs p-3 rounded bg-slate-900 border border-slate-800 overflow-x-auto whitespace-pre-wrap break-all max-h-80">
                  {selected.console_tail.join('\n')}
                </pre>
              </div>
            )}

            {selected.state && (
              <div className="mb-4">
                <h3 className="text-sm text-slate-400 mb-1">Game state</h3>
                <pre className="text-xs p-3 rounded bg-slate-900 border border-slate-800 overflow-x-auto max-h-80">
                  {JSON.stringify(selected.state, null, 2)}
                </pre>
              </div>
            )}

            <div className="border-t border-slate-800 pt-4 space-y-3">
              <label className="block text-sm">
                <span className="text-slate-400">Status</span>
                <select
                  value={selected.status}
                  disabled={saving}
                  onChange={e => update(selected, { status: e.target.value })}
                  className="mt-1 block w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2"
                >
                  {STATUSES.map(s => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <StaffNote
                key={selected.report_id}
                initial={selected.staff_note || ''}
                saving={saving}
                onSave={note => update(selected, { staff_note: note || null })}
              />
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}

function StaffNote({ initial, saving, onSave }: { initial: string; saving: boolean; onSave: (note: string) => void }) {
  const [note, setNote] = useState(initial)
  return (
    <label className="block text-sm">
      <span className="text-slate-400">Staff note</span>
      <textarea
        value={note}
        onChange={e => setNote(e.target.value)}
        rows={3}
        maxLength={2000}
        className="mt-1 block w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2"
      />
      <button
        onClick={() => onSave(note)}
        disabled={saving || note === initial}
        className="mt-2 px-4 py-2 bg-purple-600 hover:bg-purple-500 rounded-lg disabled:opacity-50"
      >
        {saving ? 'Saving…' : 'Save note'}
      </button>
    </label>
  )
}
