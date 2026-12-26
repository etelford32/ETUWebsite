import type { createServerClient } from './supabaseServer'

/**
 * Which visits are people. One rule, shared by every admin analytics page.
 *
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

type Supabase = ReturnType<typeof createServerClient>

const STAFF_ROLES = ['admin', 'staff', 'moderator']
const PAGE_SIZE = 1000

// Crawlers, link unfurlers and uptime checkers run our client JS too.
export const BOT_UA = /bot|spider|crawl|slurp|headless|lighthouse|preview|facebookexternalhit|^google$|python|curl|wget|monitor|dataprovider|claude\//i

/** Events sent by the page's own scripts. All but PASSIVE_EVENTS confirm a visit. */
export const CLIENT_EVENTS = [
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
  'trailer_view',
  'trailer_play',
  'trailer_progress',
]

/** Sent without the visitor doing anything: a crawler with a tall window sends them too. */
const PASSIVE_EVENTS = new Set(['trailer_view'])

/** Page through a query past PostgREST's 1000-row response cap. */
export async function fetchAll<T>(build: (from: number, to: number) => any): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1)
    if (error) throw error
    rows.push(...(data || []))
    if (!data || data.length < PAGE_SIZE) return rows
  }
}

export interface Staff {
  ids: Set<string>
  /** visitor_id of every browser staff have signed in on, at any time. */
  visitors: Set<string>
}

export async function loadStaff(supabase: Supabase): Promise<Staff> {
  const profiles = await fetchAll<any>((a, b) =>
    (supabase.from('profiles') as any)
      .select('id')
      .or(`role.in.(${STAFF_ROLES.join(',')}),is_superuser.eq.true`)
      .order('id', { ascending: true })
      .range(a, b)
  )
  const ids = new Set<string>(profiles.map((p: any) => p.id))
  const visitors = new Set<string>()
  if (ids.size) {
    const rows = await fetchAll<any>((a, b) =>
      (supabase.from('analytics_events') as any)
        .select('id, metadata')
        .eq('event_type', 'page_view')
        .in('user_id', Array.from(ids))
        .order('id', { ascending: true })
        .range(a, b)
    )
    for (const row of rows) {
      const id = row.metadata?.visitor_id
      if (typeof id === 'string' && id) visitors.add(id)
    }
  }
  return { ids, visitors }
}

/** Client events since `since`: what classifyVisits needs to confirm a visit. */
export function loadClientEvents(supabase: Supabase, since: string): Promise<any[]> {
  return fetchAll<any>((a, b) =>
    (supabase.from('analytics_events') as any)
      .select('session_id, user_id, event_name, page_url, metadata, created_at')
      .in('event_name', CLIENT_EVENTS)
      .gte('created_at', since)
      .order('created_at', { ascending: true })
      .range(a, b)
  )
}

/** Session IDs left out, each in exactly one group. */
export interface VisitGroups {
  bots: Set<string>
  staff: Set<string>
  unconfirmed: Set<string>
}

/**
 * `sessions` need session_id, user_id, ended_at, metadata; `views` need
 * session_id, user_id, user_agent, metadata; `events` come from
 * loadClientEvents.
 */
export function classifyVisits(sessions: any[], views: any[], events: any[], staff: Staff): VisitGroups {
  const bots = new Set<string>()
  const staffVisits = new Set<string>()
  const confirmed = new Set<string>()
  const isStaff = (row: any) =>
    (row.user_id && staff.ids.has(row.user_id)) || staff.visitors.has(row.metadata?.visitor_id)

  for (const s of sessions) {
    if (BOT_UA.test(s.metadata?.user_agent || '')) bots.add(s.session_id)
    if (isStaff(s)) staffVisits.add(s.session_id)
    if (s.user_id || s.ended_at) confirmed.add(s.session_id)
  }
  for (const v of views) {
    if (BOT_UA.test(v.user_agent || '')) bots.add(v.session_id)
    if (isStaff(v)) staffVisits.add(v.session_id)
    if (v.user_id) confirmed.add(v.session_id)
  }
  for (const e of events) {
    if (isStaff(e)) staffVisits.add(e.session_id)
    if (!PASSIVE_EVENTS.has(e.event_name)) confirmed.add(e.session_id)
  }

  // A visit that is both counts once, as a bot.
  bots.forEach((id) => staffVisits.delete(id))
  const unconfirmed = new Set<string>()
  for (const row of [...sessions, ...views]) {
    const id = row.session_id
    if (!confirmed.has(id) && !bots.has(id) && !staffVisits.has(id)) unconfirmed.add(id)
  }
  return { bots, staff: staffVisits, unconfirmed }
}
