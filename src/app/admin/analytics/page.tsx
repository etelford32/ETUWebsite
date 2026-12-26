"use client"

import { useState, useEffect } from 'react'
import { motion } from 'framer-motion'
import Header from '@/components/Header'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

interface AnalyticsData {
  summary: {
    totalSessions: number
    totalPageViews: number
    totalUsers: number
    avgSessionDuration: number
    bounceRate: number
  }
  timeSeriesData: Array<{
    date: string
    sessions: number
    pageViews: number
    users: number
  }>
  topPages: Array<{
    page_url: string
    views: number
  }>
  acquisitionSources: Array<{
    source: string
    sessions: number
    users: number
  }>
  deviceBreakdown: Array<{
    device_type: string
    count: number
    percentage: number
  }>
  recentSessions: Array<{
    session_id: string
    user_id: string | null
    started_at: string
    page_views: number
    duration_seconds: number
    device_type: string
  }>
}

export default function AnalyticsPage() {
  const router = useRouter()
  const [user, setUser] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null)
  const [timeRange, setTimeRange] = useState<7 | 30 | 90>(7)
  const [refreshing, setRefreshing] = useState(false)
  const [userStates, setUserStates] = useState<any>(null)

  useEffect(() => {
    checkAuth()
  }, [])

  useEffect(() => {
    if (isAdmin) {
      fetchAnalytics()
      fetchUserStates()
    }
  }, [timeRange, isAdmin])

  async function fetchUserStates() {
    try {
      const res = await fetch(`/api/admin/user-states?days=${timeRange}`)
      if (res.ok) setUserStates(await res.json())
    } catch (err) {
      console.error('Failed to load user states:', err)
    }
  }

  async function checkAuth() {
    setLoading(true)
    const sessionRes = await fetch('/api/auth/session')
    const sessionData = await sessionRes.json()

    if (!sessionData.authenticated) {
      router.push('/login?message=admin_auth_required')
      return
    }

    const role = sessionData.user.role

    if (role !== 'admin' && role !== 'staff') {
      router.push('/?error=unauthorized_admin_access')
      return
    }

    setUser(sessionData.user)
    setIsAdmin(role === 'admin' || role === 'staff')
    setLoading(false)
  }

  async function fetchAnalytics() {
    try {
      setRefreshing(true)
      const res = await fetch(`/api/admin/analytics?days=${timeRange}`)
      if (!res.ok) throw new Error(`Failed to load analytics (${res.status})`)
      const data = await res.json()
      setAnalytics(data)
    } catch (error) {
      console.error('Error fetching analytics:', error)
    } finally {
      setRefreshing(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950">
        <Header />
        <div className="container mx-auto px-4 py-20">
          <div className="text-center text-slate-400">
            Loading analytics...
          </div>
        </div>
      </div>
    )
  }

  if (!isAdmin) {
    return null
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950">
      <Header />

      <div className="container mx-auto px-4 py-8 max-w-7xl">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8"
        >
          <div className="flex items-center justify-between mb-4">
            <div>
              <h1 className="text-4xl font-bold bg-gradient-to-r from-green-400 to-emerald-400 bg-clip-text text-transparent">
                Analytics Dashboard
              </h1>
              <p className="text-slate-400 mt-2">
                Visits by people only. Bots and staff are not counted.
              </p>
            </div>
            <div className="flex items-center gap-4">
              <select
                value={timeRange}
                onChange={(e) => setTimeRange(Number(e.target.value) as 7 | 30 | 90)}
                className="px-4 py-2 bg-slate-800 border border-slate-700 rounded-lg text-white focus:outline-none focus:border-green-500"
              >
                <option value={7}>Last 7 days</option>
                <option value={30}>Last 30 days</option>
                <option value={90}>Last 90 days</option>
              </select>
              <button
                onClick={fetchAnalytics}
                disabled={refreshing}
                className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg transition-colors disabled:opacity-50"
              >
                {refreshing ? 'Refreshing...' : 'Refresh'}
              </button>
            </div>
          </div>

          {/* Navigation */}
          <div className="flex gap-4 overflow-x-auto pb-2">
            <Link
              href="/admin"
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-colors whitespace-nowrap"
            >
              Dashboard
            </Link>
            <Link
              href="/admin/security"
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-colors whitespace-nowrap"
            >
              Security
            </Link>
            <Link
              href="/admin/users"
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-colors whitespace-nowrap"
            >
              Users
            </Link>
            <Link
              href="/admin/analytics"
              className="px-4 py-2 bg-green-600 text-white rounded-lg whitespace-nowrap"
            >
              Analytics
            </Link>
            <Link
              href="/admin/engagement"
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-colors whitespace-nowrap"
            >
              Engagement &amp; Funnel
            </Link>
            <Link
              href="/admin/google-analytics"
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-colors whitespace-nowrap"
            >
              Google Analytics
            </Link>
            <Link
              href="/admin/feedback"
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-colors whitespace-nowrap"
            >
              Feedback
            </Link>
          </div>
        </motion.div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-6 mb-8">
          <MetricCard
            title="Total Sessions"
            value={analytics?.summary.totalSessions || 0}
            icon="📊"
            color="from-blue-500 to-cyan-500"
          />
          <MetricCard
            title="Page Views"
            value={analytics?.summary.totalPageViews || 0}
            icon="👁️"
            color="from-purple-500 to-pink-500"
          />
          <MetricCard
            title="Unique Users"
            value={analytics?.summary.totalUsers || 0}
            icon="👥"
            color="from-green-500 to-emerald-500"
          />
          <MetricCard
            title="Avg. Duration"
            value={`${Math.round(analytics?.summary.avgSessionDuration || 0)}s`}
            icon="⏱️"
            color="from-orange-500 to-red-500"
          />
          <MetricCard
            title="Bounce Rate"
            value={`${Math.round(analytics?.summary.bounceRate || 0)}%`}
            icon="↩️"
            color="from-yellow-500 to-orange-500"
          />
        </div>

        {/* User Lifecycle States + Auth Funnel */}
        <UserStatesSection data={userStates} />

        {/* Charts Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
          {/* Time Series Chart */}
          <ChartCard title="Traffic Over Time" icon="📈">
            {analytics?.timeSeriesData && analytics.timeSeriesData.length > 0 ? (
              <SimpleLineChart data={analytics.timeSeriesData} />
            ) : (
              <div className="h-64 flex items-center justify-center text-slate-400">
                No data available for selected time range
              </div>
            )}
          </ChartCard>

          {/* Device Breakdown */}
          <ChartCard title="Device Breakdown" icon="📱">
            {analytics?.deviceBreakdown && analytics.deviceBreakdown.length > 0 ? (
              <DeviceChart data={analytics.deviceBreakdown} />
            ) : (
              <div className="h-64 flex items-center justify-center text-slate-400">
                No device data available
              </div>
            )}
          </ChartCard>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Top Pages */}
          <ChartCard title="Top Pages" icon="📄">
            {analytics?.topPages && analytics.topPages.length > 0 ? (
              <div className="space-y-2">
                {analytics.topPages.map((page, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-3 bg-slate-800/50 rounded-lg"
                  >
                    <div className="flex-1 truncate text-slate-300">{page.page_url}</div>
                    <div className="text-white font-bold ml-4">{page.views}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="h-64 flex items-center justify-center text-slate-400">
                No page view data available
              </div>
            )}
          </ChartCard>

          {/* Acquisition Sources */}
          <ChartCard title="Acquisition Sources" icon="🎯">
            {analytics?.acquisitionSources && analytics.acquisitionSources.length > 0 ? (
              <div className="space-y-2">
                {analytics.acquisitionSources.map((source, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-3 bg-slate-800/50 rounded-lg"
                  >
                    <div className="text-slate-300">{source.source}</div>
                    <div className="text-white font-bold">{source.sessions} sessions</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="h-64 flex items-center justify-center text-slate-400">
                No acquisition data available
              </div>
            )}
          </ChartCard>
        </div>

        {/* Recent Sessions */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="mt-6 bg-slate-900/50 backdrop-blur-sm border border-slate-800 rounded-xl p-6"
        >
          <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-2">
            <span>🕐</span> Recent Sessions
          </h2>
          {analytics?.recentSessions && analytics.recentSessions.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="text-left text-slate-400 text-sm">
                  <tr>
                    <th className="pb-3">Session ID</th>
                    <th className="pb-3">Started</th>
                    <th className="pb-3">Page Views</th>
                    <th className="pb-3">Duration</th>
                    <th className="pb-3">Device</th>
                  </tr>
                </thead>
                <tbody className="text-slate-300">
                  {analytics.recentSessions.map((session) => (
                    <tr key={session.session_id} className="border-t border-slate-800">
                      <td className="py-3 font-mono text-xs">{session.session_id.slice(0, 8)}...</td>
                      <td className="py-3">{new Date(session.started_at).toLocaleString()}</td>
                      <td className="py-3">{session.page_views}</td>
                      <td className="py-3">{session.duration_seconds || 0}s</td>
                      <td className="py-3">{session.device_type || 'Unknown'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-slate-400">No recent sessions</div>
          )}
        </motion.div>
      </div>
    </div>
  )
}

// Metric Card Component
function MetricCard({
  title,
  value,
  icon,
  color,
}: {
  title: string
  value: number | string
  icon: string
  color: string
}) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      whileHover={{ scale: 1.02 }}
      className="bg-slate-900/50 backdrop-blur-sm border border-slate-800 rounded-xl p-6"
    >
      <div className="flex items-center justify-between mb-2">
        <div className="text-3xl">{icon}</div>
        <div className={`text-3xl font-bold bg-gradient-to-r ${color} bg-clip-text text-transparent`}>
          {value}
        </div>
      </div>
      <div className="text-slate-400">{title}</div>
    </motion.div>
  )
}

// Chart Card Component
function ChartCard({ title, icon, children }: { title: string; icon: string; children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-slate-900/50 backdrop-blur-sm border border-slate-800 rounded-xl p-6"
    >
      <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-2">
        <span>{icon}</span> {title}
      </h2>
      {children}
    </motion.div>
  )
}

// Simple Line Chart Component (SVG-based)
function SimpleLineChart({ data }: { data: Array<{ date: string; sessions: number; pageViews: number }> }) {
  if (!data || data.length === 0) return null

  const maxSessions = Math.max(...data.map(d => d.sessions), 1)
  const width = 600
  const height = 200
  const padding = 40

  const points = data.map((d, i) => {
    const x = padding + (i / (data.length - 1)) * (width - 2 * padding)
    const y = height - padding - (d.sessions / maxSessions) * (height - 2 * padding)
    return `${x},${y}`
  }).join(' ')

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-64">
        {/* Grid lines */}
        {[0, 0.25, 0.5, 0.75, 1].map((ratio, i) => {
          const y = padding + ratio * (height - 2 * padding)
          return (
            <line
              key={i}
              x1={padding}
              y1={y}
              x2={width - padding}
              y2={y}
              stroke="#334155"
              strokeWidth="1"
              strokeDasharray="4"
            />
          )
        })}

        {/* Line chart */}
        <polyline
          points={points}
          fill="none"
          stroke="url(#lineGradient)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Gradient definition */}
        <defs>
          <linearGradient id="lineGradient" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#10b981" />
            <stop offset="100%" stopColor="#34d399" />
          </linearGradient>
        </defs>

        {/* Data points */}
        {data.map((d, i) => {
          const x = padding + (i / (data.length - 1)) * (width - 2 * padding)
          const y = height - padding - (d.sessions / maxSessions) * (height - 2 * padding)
          return (
            <circle
              key={i}
              cx={x}
              cy={y}
              r="4"
              fill="#10b981"
              className="hover:r-6 transition-all cursor-pointer"
            >
              <title>{`${d.date}: ${d.sessions} sessions`}</title>
            </circle>
          )
        })}
      </svg>
      <div className="flex justify-between text-xs text-slate-500 mt-2 px-10">
        <span>{data[0]?.date}</span>
        <span>{data[data.length - 1]?.date}</span>
      </div>
    </div>
  )
}

// User Lifecycle States + Auth Funnel section
const STATE_META: Record<string, { label: string; color: string }> = {
  new: { label: 'New', color: 'from-cyan-500 to-blue-500' },
  active: { label: 'Active', color: 'from-green-500 to-emerald-500' },
  dormant: { label: 'Dormant', color: 'from-yellow-500 to-orange-500' },
  churned: { label: 'Churned', color: 'from-rose-500 to-red-500' },
  never_logged_in: { label: 'Never Logged In', color: 'from-slate-500 to-slate-600' },
  suspended: { label: 'Suspended', color: 'from-amber-600 to-amber-700' },
  banned: { label: 'Banned', color: 'from-red-700 to-red-900' },
  deleted: { label: 'Deleted', color: 'from-slate-700 to-slate-800' },
}

const FUNNEL_LABELS: Record<string, string> = {
  signup: 'Sign-ups',
  login_success: 'Logins',
  login_failed: 'Failed Logins',
  logout: 'Logouts',
  magic_link_requested: 'Magic Links Sent',
  magic_link_consumed: 'Magic Links Used',
  password_reset_requested: 'Resets Requested',
  password_reset_completed: 'Resets Completed',
  invite_accepted: 'Invites Accepted',
  email_verified: 'Emails Verified',
}

function UserStatesSection({ data }: { data: any }) {
  if (!data) {
    return (
      <div className="mb-8 bg-slate-900/50 backdrop-blur-sm border border-slate-800 rounded-xl p-6">
        <h2 className="text-2xl font-bold text-white mb-2 flex items-center gap-2">
          <span>🛸</span> User Lifecycle States
        </h2>
        <div className="text-slate-400">Loading lifecycle data…</div>
      </div>
    )
  }

  const states = data.stateCounts || {}
  const stateKeys = Object.keys(states).sort((a, b) => (states[b] || 0) - (states[a] || 0))
  const totalUsers = stateKeys.reduce((sum, k) => sum + (states[k] || 0), 0)
  const funnel = data.funnel || {}

  return (
    <div className="mb-8 space-y-6">
      {/* Lifecycle state cards */}
      <div className="bg-slate-900/50 backdrop-blur-sm border border-slate-800 rounded-xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-2xl font-bold text-white flex items-center gap-2">
            <span>🛸</span> User Lifecycle States
          </h2>
          <span className="text-slate-400 text-sm">{totalUsers} total users</span>
        </div>
        {stateKeys.length === 0 ? (
          <div className="text-slate-400">No users yet.</div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {stateKeys.map((key) => {
              const meta = STATE_META[key] || { label: key, color: 'from-slate-500 to-slate-600' }
              return (
                <div key={key} className="bg-slate-800/50 rounded-lg p-4">
                  <div
                    className={`text-3xl font-bold bg-gradient-to-r ${meta.color} bg-clip-text text-transparent`}
                  >
                    {states[key]}
                  </div>
                  <div className="text-slate-400 text-sm mt-1">{meta.label}</div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Auth funnel */}
      <div className="bg-slate-900/50 backdrop-blur-sm border border-slate-800 rounded-xl p-6">
        <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-2">
          <span>🔐</span> Auth Funnel
          <span className="text-slate-500 text-sm font-normal">
            (last {data.windowDays} days)
          </span>
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
          {Object.keys(FUNNEL_LABELS).map((key) => (
            <div key={key} className="bg-slate-800/50 rounded-lg p-4">
              <div className="text-2xl font-bold text-white">{funnel[key] ?? 0}</div>
              <div className="text-slate-400 text-xs mt-1">{FUNNEL_LABELS[key]}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Recent auth activity */}
      <div className="bg-slate-900/50 backdrop-blur-sm border border-slate-800 rounded-xl p-6">
        <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-2">
          <span>📡</span> Recent Auth Activity
        </h2>
        {data.recentEvents && data.recentEvents.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-slate-400">
                <tr>
                  <th className="pb-3">Event</th>
                  <th className="pb-3">Method</th>
                  <th className="pb-3">Email</th>
                  <th className="pb-3">IP</th>
                  <th className="pb-3">When</th>
                </tr>
              </thead>
              <tbody className="text-slate-300">
                {data.recentEvents.map((e: any) => (
                  <tr key={e.id} className="border-t border-slate-800">
                    <td className="py-2 font-mono text-xs">{e.event_type}</td>
                    <td className="py-2">{e.method || '—'}</td>
                    <td className="py-2 truncate max-w-[180px]">{e.email || '—'}</td>
                    <td className="py-2 font-mono text-xs">{e.ip_address || '—'}</td>
                    <td className="py-2">{new Date(e.created_at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-slate-400">No auth events recorded yet.</div>
        )}
      </div>
    </div>
  )
}

// Device Chart Component (Bar chart)
function DeviceChart({ data }: { data: Array<{ device_type: string; count: number; percentage: number }> }) {
  const maxCount = Math.max(...data.map(d => d.count), 1)

  return (
    <div className="space-y-4">
      {data.map((device, idx) => (
        <div key={idx}>
          <div className="flex justify-between text-sm mb-1">
            <span className="text-slate-300">{device.device_type}</span>
            <span className="text-slate-400">{device.count} ({Math.round(device.percentage)}%)</span>
          </div>
          <div className="w-full bg-slate-800 rounded-full h-3 overflow-hidden">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${(device.count / maxCount) * 100}%` }}
              transition={{ duration: 0.5, delay: idx * 0.1 }}
              className="bg-gradient-to-r from-green-500 to-emerald-500 h-full rounded-full"
            />
          </div>
        </div>
      ))}
    </div>
  )
}
