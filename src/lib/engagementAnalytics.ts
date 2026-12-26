import { createServerClient } from './supabaseServer'
import { BOT_UA, fetchAll } from './superuserAnalytics'
import { SITE_URL } from './siteUrl'

/**
 * Engagement, exit-page and sign-up funnel report for /admin/engagement.
 *
 * Built from the same tables as the other dashboards:
 *  - user_sessions     one row per visit (session ends after 30 min idle)
 *  - analytics_events  page_view rows + client events: page_engagement (time
 *                      on page, scroll depth), outbound_click, auth_cta_click,
 *                      cta_click, wishlist_steam, signup_* funnel steps
 *  - auth_events       accounts actually created (any method)
 *
 * Definitions (GA4-compatible, so numbers line up with Google Analytics):
 *  - Engaged session: ≥ 10 s of foreground time, or ≥ 2 page views, or a
 *    conversion (account created / Steam wishlist click).
 *  - Bounce rate: share of sessions that were NOT engaged.
 *  - Exit page: the last page viewed in a session. Exit rate = exits / views.
 * Only visits by people are counted. Left out, and reported in `excluded`:
 *  - bots         the user agent says so (BOT_UA)
 *  - staff        signed in as staff, or on a browser staff have ever signed
 *                 in on (so the owner's logged-out visits don't count)
 *  - unconfirmed  nothing showed a person was there: no time-on-page report,
 *                 click or funnel step, no session end, no account. A real
 *                 browser reports when its tab is hidden or closed, however
 *                 short the visit, so real bounces still count; crawlers
 *                 posing as Chrome load one page and never report. A visit
 *                 still open in its tab also waits here until it reports.
 */

const STAFF_ROLES = ['admin', 'staff', 'moderator']
const ENGAGED_SECONDS = 10
/** One page view can't count for more than this (tab left open). */
const MAX_VIEW_MS = 30 * 60 * 1000
const SIGNUP_ATTRIBUTION_MS = 30 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

const CLIENT_EVENTS = [
  'page_engagement',
  'outbound_click',
  'auth_cta_click',
  'cta_click',
  'wishlist_steam',
  'demo_signup_click',
  'signup_view',
  'signup_form_start',
  'signup_submit',
  'signup_error',
  'signup_complete',
  'auth_provider_click',
]

// ─── Output shape ────────────────────────────────────────────────────────────

export interface SegmentRow {
  key: string
  sessions: number
  visitors: number
  bounceRate: number // %
  avgEngagedSeconds: number
  pagesPerSession: number
  signups: number
  signupRate: number // % of sessions
  wishlists: number
}

export interface PageRow {
  path: string
  views: number
  avgEngagedSeconds: number | null
  avgScrollPct: number | null
  /** % of measured views that scrolled at least 75% of the page. */
  scrolled75Pct: number | null
  exits: number
  exitRate: number // %
  /** Sessions that started here and saw nothing else. */
  bounces: number
}

export interface FunnelStep {
  key: string
  label: string
  sessions: number
}

export interface EngagementReport {
  window: { days: number; since: string; generatedAt: string; trackingSince: string | null }
  summary: {
    sessions: number
    visitors: number
    engagedSessions: number
    bounceRate: number
    singlePageRate: number
    avgEngagedSeconds: number
    pagesPerSession: number
    signups: number
    attributedSignups: number
    signupRate: number
    wishlistClicks: number
    returningVisitorRate: number
  }
  /** Visits left out of every number above and below. */
  excluded: { bots: number; staff: number; unconfirmed: number }
  funnel: FunnelStep[]
  signupMethods: { method: string; signups: number }[]
  providerClicks: { provider: string; mode: string; clicks: number }[]
  signupErrors: { reason: string; count: number }[]
  retention: {
    signups: number
    returnedEligible: number
    returned: number
    returned7Eligible: number
    returned7: number
  }
  landingPages: SegmentRow[]
  pages: PageRow[]
  channels: SegmentRow[]
  devices: SegmentRow[]
  flows: { from: string; to: string; count: number }[]
  clicks: { kind: string; label: string; placement: string; page: string; clicks: number }[]
  daily: { date: string; sessions: number; bounceRate: number; signups: number }[]
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Group URLs into pages: drop query/hash, collapse IDs and secrets. */
export function normalizePath(url: string | null | undefined): string {
  let p = String(url || '/').split(/[?#]/)[0] || '/'
  try {
    if (/^https?:\/\//.test(p)) p = new URL(p).pathname
  } catch {}
  if (p.length > 1) p = p.replace(/\/+$/, '')
  p = p
    .replace(/^\/profile\/[^/]+/, '/profile/[user]')
    .replace(/^\/invite\/[^/]+/, '/invite/[token]')
    .split('/')
    .map((seg) => (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(seg) || /^\d{4,}$/.test(seg) ? '[id]' : seg))
    .join('/')
  return p.slice(0, 120) || '/'
}

const SITE_HOST = new URL(SITE_URL).hostname.replace(/^www\./, '')

export function classifyChannel(s: { utm_source?: string | null; utm_medium?: string | null; referrer?: string | null }): string {
  if (s.utm_source) {
    const src = s.utm_source.toLowerCase().slice(0, 40)
    return s.utm_medium ? `${src} / ${s.utm_medium.toLowerCase().slice(0, 20)}` : src
  }
  if (!s.referrer) return 'Direct'
  let host: string
  try {
    host = new URL(s.referrer).hostname.replace(/^www\./, '')
  } catch {
    return 'Referral'
  }
  if (host === SITE_HOST || host === 'localhost' || host.endsWith('.vercel.app')) return 'Direct'
  if (/(^|\.)google\.|(^|\.)bing\.com$|duckduckgo\.com$|(^|\.)yahoo\.|ecosia\.org$|brave\.com$|yandex\./.test(host)) {
    return 'Organic Search'
  }
  if (/steampowered\.com$|steamcommunity\.com$/.test(host)) return 'Steam'
  if (/(^|\.)reddit\.com$/.test(host)) return 'Reddit'
  if (/discord(app)?\.(com|gg)$/.test(host)) return 'Discord'
  if (/youtube\.com$|youtu\.be$/.test(host)) return 'YouTube'
  if (/^t\.co$|twitter\.com$|^x\.com$/.test(host)) return 'X / Twitter'
  if (/facebook\.com$|instagram\.com$|threads\.net$/.test(host)) return 'Meta'
  if (/tiktok\.com$/.test(host)) return 'TikTok'
  if (/bsky\.app$/.test(host)) return 'Bluesky'
  if (/itch\.io$/.test(host)) return 'itch.io'
  if (/chatgpt\.com$|openai\.com$|perplexity\.ai$|claude\.ai$|gemini\.google/.test(host)) return 'AI assistants'
  return host
}

function visitorKey(visitorId: unknown, userId: string | null, ip: string | null, ua: string | null) {
  if (typeof visitorId === 'string' && visitorId) return `v:${visitorId}`
  if (userId) return `u:${userId}`
  return `a:${ip || '?'}|${ua || '?'}`
}

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0)
const round1 = (n: number) => Math.round(n * 10) / 10

// ─── Session model ───────────────────────────────────────────────────────────

interface View {
  path: string
  at: number
  viewId: string | null
  engagedMs: number | null
  scrollPct: number | null
}

interface Session {
  id: string
  startedAt: number
  lastAt: number
  visitor: string
  users: Set<string>
  channel: string
  device: string
  views: View[]
  events: { name: string; at: number; page: string; meta: any }[]
  signups: number
  wishlists: number
  /** Something showed a person was there (see the header comment). */
  confirmed: boolean
}

export async function getEngagementReport(days: number): Promise<EngagementReport> {
  const supabase = createServerClient()
  const now = Date.now()
  const since = new Date(now - days * DAY_MS).toISOString()

  const [rawSessions, rawViews, rawEvents, rawSignups, staff] = await Promise.all([
    fetchAll<any>((a, b) =>
      (supabase.from('user_sessions') as any)
        .select('session_id, user_id, started_at, ended_at, entry_page, referrer, utm_source, utm_medium, device_type, ip_address, metadata')
        .gte('started_at', since)
        .order('started_at', { ascending: true })
        .range(a, b)
    ),
    fetchAll<any>((a, b) =>
      (supabase.from('analytics_events') as any)
        .select('session_id, user_id, page_url, user_agent, ip_address, device_type, metadata, created_at')
        .eq('event_type', 'page_view')
        .gte('created_at', since)
        .order('created_at', { ascending: true })
        .range(a, b)
    ),
    fetchAll<any>((a, b) =>
      (supabase.from('analytics_events') as any)
        .select('session_id, user_id, event_name, page_url, metadata, created_at')
        .in('event_name', CLIENT_EVENTS)
        .gte('created_at', since)
        .order('created_at', { ascending: true })
        .range(a, b)
    ),
    fetchAll<any>((a, b) =>
      (supabase.from('auth_events') as any)
        .select('user_id, method, created_at')
        .eq('event_type', 'signup')
        .gte('created_at', since)
        .order('created_at', { ascending: true })
        .range(a, b)
    ),
    fetchAll<any>((a, b) =>
      (supabase.from('profiles') as any)
        .select('id')
        .or(`role.in.(${STAFF_ROLES.join(',')}),is_superuser.eq.true`)
        .order('id', { ascending: true })
        .range(a, b)
    ),
  ])

  const staffIds = new Set<string>(staff.map((p: any) => p.id))

  // Browsers staff have signed in on, at any time (not just in this window).
  const staffVisitors = new Set<string>()
  if (staffIds.size) {
    const rows = await fetchAll<any>((a, b) =>
      (supabase.from('analytics_events') as any)
        .select('id, metadata')
        .eq('event_type', 'page_view')
        .in('user_id', Array.from(staffIds))
        .order('id', { ascending: true })
        .range(a, b)
    )
    for (const row of rows) {
      const id = row.metadata?.visitor_id
      if (typeof id === 'string' && id) staffVisitors.add(id)
    }
  }
  const isStaff = (row: any) =>
    (row.user_id && staffIds.has(row.user_id)) || staffVisitors.has(row.metadata?.visitor_id)

  // ── Exclude bots and staff ──
  const botSessions = new Set<string>()
  const staffSessions = new Set<string>()
  for (const s of rawSessions) {
    if (BOT_UA.test(s.metadata?.user_agent || '')) botSessions.add(s.session_id)
    if (isStaff(s)) staffSessions.add(s.session_id)
  }
  for (const v of rawViews) {
    if (BOT_UA.test(v.user_agent || '')) botSessions.add(v.session_id)
    if (isStaff(v)) staffSessions.add(v.session_id)
  }
  for (const e of rawEvents) {
    if (isStaff(e)) staffSessions.add(e.session_id)
  }
  // A visit that is both counts once, as a bot.
  botSessions.forEach((id) => staffSessions.delete(id))
  const excluded = new Set<string>([...Array.from(botSessions), ...Array.from(staffSessions)])

  // ── Build sessions ──
  const sessions = new Map<string, Session>()
  const blank = (id: string, at: number, visitor: string): Session => ({
    id,
    startedAt: at,
    lastAt: at,
    visitor,
    users: new Set(),
    channel: 'Direct',
    device: 'unknown',
    views: [],
    events: [],
    signups: 0,
    wishlists: 0,
    confirmed: false,
  })

  for (const s of rawSessions) {
    if (excluded.has(s.session_id)) continue
    const at = new Date(s.started_at).getTime()
    const sess = blank(s.session_id, at, visitorKey(s.metadata?.visitor_id, s.user_id, s.ip_address, s.metadata?.user_agent ?? null))
    sess.channel = classifyChannel(s)
    sess.device = s.device_type || 'unknown'
    if (s.user_id) sess.users.add(s.user_id)
    if (s.user_id || s.ended_at) sess.confirmed = true
    if (s.ended_at) sess.lastAt = Math.max(sess.lastAt, new Date(s.ended_at).getTime())
    ;(sess as any).entryPage = s.entry_page
    sessions.set(s.session_id, sess)
  }

  const viewById = new Map<string, View>()
  for (const v of rawViews) {
    if (excluded.has(v.session_id)) continue
    const at = new Date(v.created_at).getTime()
    let sess = sessions.get(v.session_id)
    if (!sess) {
      // Session row missing (failed insert, or started before the window).
      sess = blank(v.session_id, at, visitorKey(v.metadata?.visitor_id, v.user_id, v.ip_address, v.user_agent))
      sess.device = v.device_type || 'unknown'
      sessions.set(v.session_id, sess)
    }
    const view: View = { path: normalizePath(v.page_url), at, viewId: v.metadata?.view_id || null, engagedMs: null, scrollPct: null }
    sess.views.push(view)
    if (view.viewId) viewById.set(view.viewId, view)
    if (v.user_id) {
      sess.users.add(v.user_id)
      sess.confirmed = true
    }
    sess.lastAt = Math.max(sess.lastAt, at)
  }

  // Sessions with no recorded page view still had a landing page.
  sessions.forEach((sess) => {
    if (sess.views.length === 0) {
      const entry = (sess as any).entryPage
      if (!entry) {
        sessions.delete(sess.id)
        return
      }
      sess.views.push({ path: normalizePath(entry), at: sess.startedAt, viewId: null, engagedMs: null, scrollPct: null })
    }
    sess.views.sort((a, b) => a.at - b.at)
  })

  let trackingSince: number | null = null
  for (const e of rawEvents) {
    if (excluded.has(e.session_id)) continue
    const at = new Date(e.created_at).getTime()
    const meta = e.metadata || {}
    const reporting = sessions.get(e.session_id)
    if (reporting) reporting.confirmed = true

    if (e.event_name === 'page_engagement') {
      trackingSince = trackingSince === null ? at : Math.min(trackingSince, at)
      const view = meta.view_id ? viewById.get(meta.view_id) : undefined
      if (!view) continue
      const ms = Math.min(Math.max(Number(meta.engaged_ms) || 0, 0), MAX_VIEW_MS)
      const scroll = Math.min(Math.max(Number(meta.scroll_pct) || 0, 0), 100)
      view.engagedMs = Math.max(view.engagedMs ?? 0, ms)
      view.scrollPct = Math.max(view.scrollPct ?? 0, scroll)
      continue
    }

    const sess = sessions.get(e.session_id)
    if (!sess) continue
    if (e.user_id) sess.users.add(e.user_id)
    sess.events.push({ name: e.event_name, at, page: normalizePath(e.page_url), meta })
    sess.lastAt = Math.max(sess.lastAt, at)
    if (e.event_name === 'wishlist_steam' || (e.event_name === 'outbound_click' && /steampowered\.com$/.test(meta.host || ''))) {
      sess.wishlists++
    }
  }

  // ── Drop visits nothing confirmed (crawlers posing as browsers) ──
  let unconfirmed = 0
  sessions.forEach((sess, id) => {
    if (sess.confirmed) return
    unconfirmed++
    sessions.delete(id)
  })

  // ── Attribute account creations to the visit they happened in ──
  const sessionsByUser = new Map<string, Session[]>()
  sessions.forEach((sess) => {
    sess.users.forEach((u) => {
      if (!sessionsByUser.has(u)) sessionsByUser.set(u, [])
      sessionsByUser.get(u)!.push(sess)
    })
  })
  let attributedSignups = 0
  const signupMethods = new Map<string, number>()
  const signupTimes: { user: string; at: number }[] = []
  for (const su of rawSignups) {
    if (su.user_id && staffIds.has(su.user_id)) continue
    const at = new Date(su.created_at).getTime()
    signupMethods.set(su.method || 'unknown', (signupMethods.get(su.method || 'unknown') || 0) + 1)
    if (!su.user_id) continue
    signupTimes.push({ user: su.user_id, at })
    const candidates = (sessionsByUser.get(su.user_id) || []).filter(
      (s) => s.startedAt - 2 * 60 * 1000 <= at && at <= s.lastAt + SIGNUP_ATTRIBUTION_MS
    )
    // The visit that was going on when the account was created.
    const best = candidates.sort((a, b) => b.startedAt - a.startedAt)[0]
    if (best) {
      best.signups++
      attributedSignups++
    }
  }

  // ── Per-session derived metrics ──
  const list = Array.from(sessions.values())
  const engagedSeconds = (s: Session) => {
    const measured = s.views.filter((v) => v.engagedMs !== null)
    if (measured.length) return measured.reduce((a, v) => a + (v.engagedMs || 0), 0) / 1000
    // Older visits without time-on-page data: time between first and last hit.
    return Math.min((s.lastAt - s.startedAt) / 1000, MAX_VIEW_MS / 1000)
  }
  const isEngaged = (s: Session) =>
    s.views.length >= 2 || s.signups > 0 || s.wishlists > 0 || engagedSeconds(s) >= ENGAGED_SECONDS
  const has = (s: Session, name: string, pred?: (m: any) => boolean) =>
    s.events.some((e) => e.name === name && (!pred || pred(e.meta)))

  const segment = (key: string, group: Session[]): SegmentRow => {
    const visitors = new Set(group.map((s) => s.visitor))
    const signups = group.reduce((a, s) => a + s.signups, 0)
    return {
      key,
      sessions: group.length,
      visitors: visitors.size,
      bounceRate: pct(group.filter((s) => !isEngaged(s)).length, group.length),
      avgEngagedSeconds: Math.round(group.reduce((a, s) => a + engagedSeconds(s), 0) / (group.length || 1)),
      pagesPerSession: round1(group.reduce((a, s) => a + s.views.length, 0) / (group.length || 1)),
      signups,
      signupRate: pct(group.filter((s) => s.signups > 0).length, group.length),
      wishlists: group.filter((s) => s.wishlists > 0).length,
    }
  }
  const groupBy = (keyOf: (s: Session) => string, limit: number, minSessions = 1) => {
    const groups = new Map<string, Session[]>()
    for (const s of list) {
      const k = keyOf(s)
      if (!groups.has(k)) groups.set(k, [])
      groups.get(k)!.push(s)
    }
    return Array.from(groups.entries())
      .filter(([, g]) => g.length >= minSessions)
      .map(([k, g]) => segment(k, g))
      .sort((a, b) => b.sessions - a.sessions)
      .slice(0, limit)
  }

  // ── Pages: time on page, scroll, exits ──
  const pageMap = new Map<string, { views: number; ms: number; measured: number; scroll: number; scrolled: number; deep: number; exits: number; bounces: number }>()
  const page = (path: string) => {
    if (!pageMap.has(path)) pageMap.set(path, { views: 0, ms: 0, measured: 0, scroll: 0, scrolled: 0, deep: 0, exits: 0, bounces: 0 })
    return pageMap.get(path)!
  }
  const flowMap = new Map<string, number>()
  for (const s of list) {
    let prev: string | null = null
    for (const v of s.views) {
      const p = page(v.path)
      p.views++
      if (v.engagedMs !== null) {
        p.measured++
        p.ms += v.engagedMs
      }
      if (v.scrollPct !== null) {
        p.scrolled++
        p.scroll += v.scrollPct
        if (v.scrollPct >= 75) p.deep++
      }
      if (prev !== null && prev !== v.path) {
        const k = `${prev}\u0000${v.path}`
        flowMap.set(k, (flowMap.get(k) || 0) + 1)
      }
      prev = v.path
    }
    const last = s.views[s.views.length - 1]
    page(last.path).exits++
    if (!isEngaged(s)) page(s.views[0].path).bounces++
    const k = `${last.path}\u0000(exit)`
    flowMap.set(k, (flowMap.get(k) || 0) + 1)
  }
  const pages: PageRow[] = Array.from(pageMap.entries())
    .map(([path, p]) => ({
      path,
      views: p.views,
      avgEngagedSeconds: p.measured ? Math.round(p.ms / p.measured / 1000) : null,
      avgScrollPct: p.scrolled ? Math.round(p.scroll / p.scrolled) : null,
      scrolled75Pct: p.scrolled ? pct(p.deep, p.scrolled) : null,
      exits: p.exits,
      exitRate: pct(p.exits, p.views),
      bounces: p.bounces,
    }))
    .sort((a, b) => b.views - a.views)
    .slice(0, 40)

  const flows = Array.from(flowMap.entries())
    .map(([k, count]) => {
      const [from, to] = k.split('\u0000')
      return { from, to, count }
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 300)

  // ── Clicks ──
  const clickMap = new Map<string, { kind: string; label: string; placement: string; page: string; clicks: number }>()
  for (const s of list) {
    for (const e of s.events) {
      let kind: string
      let label: string
      if (e.name === 'outbound_click') {
        kind = 'Outbound'
        label = `${e.meta.host || '?'}${e.meta.path && e.meta.path !== '/' ? e.meta.path : ''}`
      } else if (e.name === 'auth_cta_click') {
        kind = e.meta.mode === 'signup' ? 'Sign-up link' : 'Sign-in link'
        label = e.meta.text || '(no text)'
      } else if (e.name === 'cta_click') {
        kind = 'CTA'
        label = e.meta.cta || e.meta.text || '?'
      } else if (e.name === 'wishlist_steam') {
        kind = 'Wishlist'
        label = `Steam wishlist${e.meta.intent ? ` (${e.meta.intent})` : ''}`
      } else if (e.name === 'demo_signup_click') {
        kind = 'CTA'
        label = 'Demo sign-up'
      } else continue
      const placement = String(e.meta.placement || '—').slice(0, 40)
      const key = [kind, label, placement, e.page].join('\u0000')
      const row = clickMap.get(key) || { kind, label: String(label).slice(0, 80), placement, page: e.page, clicks: 0 }
      row.clicks++
      clickMap.set(key, row)
    }
  }
  const clicks = Array.from(clickMap.values()).sort((a, b) => b.clicks - a.clicks).slice(0, 60)

  // ── Sign-up funnel (sessions reaching each step) ──
  const signupMode = (m: any) => m?.mode === 'signup'
  const funnel: FunnelStep[] = [
    { key: 'sessions', label: 'Visits', sessions: list.length },
    { key: 'engaged', label: 'Engaged visits', sessions: list.filter(isEngaged).length },
    {
      key: 'login_page',
      label: 'Reached sign-in / sign-up page',
      sessions: list.filter((s) => s.views.some((v) => v.path === '/login') || has(s, 'auth_cta_click')).length,
    },
    { key: 'signup_view', label: 'Opened the sign-up form', sessions: list.filter((s) => has(s, 'signup_view')).length },
    {
      key: 'signup_start',
      label: 'Started filling it in / chose a provider',
      sessions: list.filter((s) => has(s, 'signup_form_start') || has(s, 'auth_provider_click', signupMode)).length,
    },
    {
      key: 'signup_submit',
      label: 'Submitted',
      sessions: list.filter((s) => has(s, 'signup_submit') || has(s, 'auth_provider_click', signupMode)).length,
    },
    { key: 'signup', label: 'Account created', sessions: list.filter((s) => s.signups > 0).length },
  ]

  const providerMap = new Map<string, number>()
  const errorMap = new Map<string, number>()
  for (const s of list) {
    for (const e of s.events) {
      if (e.name === 'auth_provider_click') {
        const k = `${e.meta.provider || '?'}\u0000${e.meta.mode || '?'}`
        providerMap.set(k, (providerMap.get(k) || 0) + 1)
      } else if (e.name === 'signup_error') {
        const r = String(e.meta.reason || 'unknown')
        errorMap.set(r, (errorMap.get(r) || 0) + 1)
      }
    }
  }

  // ── Retention: did new accounts come back? ──
  const userViewTimes = new Map<string, number[]>()
  for (const v of rawViews) {
    if (!v.user_id || excluded.has(v.session_id)) continue
    if (!userViewTimes.has(v.user_id)) userViewTimes.set(v.user_id, [])
    userViewTimes.get(v.user_id)!.push(new Date(v.created_at).getTime())
  }
  const retention = { signups: signupTimes.length, returnedEligible: 0, returned: 0, returned7Eligible: 0, returned7: 0 }
  for (const { user, at } of signupTimes) {
    const times = userViewTimes.get(user) || []
    if (now - at >= DAY_MS) {
      retention.returnedEligible++
      if (times.some((t) => t >= at + DAY_MS)) retention.returned++
    }
    if (now - at >= 8 * DAY_MS) {
      retention.returned7Eligible++
      if (times.some((t) => t >= at + DAY_MS && t <= at + 8 * DAY_MS)) retention.returned7++
    }
  }

  // ── Returning visitors: seen on more than one day in the window ──
  const visitorDays = new Map<string, Set<string>>()
  for (const s of list) {
    if (!visitorDays.has(s.visitor)) visitorDays.set(s.visitor, new Set())
    visitorDays.get(s.visitor)!.add(new Date(s.startedAt).toISOString().slice(0, 10))
  }
  let returningVisitors = 0
  visitorDays.forEach((d) => {
    if (d.size > 1) returningVisitors++
  })

  // ── Daily trend ──
  const dailyMap = new Map<string, Session[]>()
  for (const s of list) {
    const d = new Date(s.startedAt).toISOString().slice(0, 10)
    if (!dailyMap.has(d)) dailyMap.set(d, [])
    dailyMap.get(d)!.push(s)
  }
  const daily = Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, g]) => ({
      date,
      sessions: g.length,
      bounceRate: pct(g.filter((s) => !isEngaged(s)).length, g.length),
      signups: g.reduce((a, s) => a + s.signups, 0),
    }))

  const engaged = list.filter(isEngaged).length
  const totalSignups = Array.from(signupMethods.values()).reduce((a, b) => a + b, 0)

  return {
    window: {
      days,
      since,
      generatedAt: new Date(now).toISOString(),
      trackingSince: trackingSince ? new Date(trackingSince).toISOString() : null,
    },
    summary: {
      sessions: list.length,
      visitors: visitorDays.size,
      engagedSessions: engaged,
      bounceRate: pct(list.length - engaged, list.length),
      singlePageRate: pct(list.filter((s) => s.views.length === 1).length, list.length),
      avgEngagedSeconds: Math.round(list.reduce((a, s) => a + engagedSeconds(s), 0) / (list.length || 1)),
      pagesPerSession: round1(list.reduce((a, s) => a + s.views.length, 0) / (list.length || 1)),
      signups: totalSignups,
      attributedSignups,
      signupRate: pct(list.filter((s) => s.signups > 0).length, list.length),
      wishlistClicks: list.filter((s) => s.wishlists > 0).length,
      returningVisitorRate: pct(returningVisitors, visitorDays.size),
    },
    excluded: { bots: botSessions.size, staff: staffSessions.size, unconfirmed },
    funnel,
    signupMethods: Array.from(signupMethods.entries())
      .map(([method, signups]) => ({ method, signups }))
      .sort((a, b) => b.signups - a.signups),
    providerClicks: Array.from(providerMap.entries())
      .map(([k, clicks]) => {
        const [provider, mode] = k.split('\u0000')
        return { provider, mode, clicks }
      })
      .sort((a, b) => b.clicks - a.clicks),
    signupErrors: Array.from(errorMap.entries())
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
    retention,
    landingPages: groupBy((s) => s.views[0].path, 25),
    pages,
    channels: groupBy((s) => s.channel, 20),
    devices: groupBy((s) => s.device, 6),
    flows,
    clicks,
    daily,
  }
}
