import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabaseServer'
import { getSessionFromRequest } from '@/lib/session'
import { validateCSRFToken } from '@/lib/csrf'

/**
 * /api/admin/game-reports — what players send from the game (staff only).
 *
 * GET   ?kind=problem|crash|native_crash&status=…&limit=N
 *       → { reports, crash_groups, survey }
 *         reports:      newest first (default 200, max 1000)
 *         crash_groups: crash reports grouped by fingerprint, most reports first
 *         survey:       game_survey_summary rows (one per game version / build)
 * PATCH { report_id, status?, staff_note? }   (x-csrf-token required)
 */

const STAFF_ROLES = ['admin', 'staff']
const KINDS = ['problem', 'crash', 'native_crash']
const STATUSES = ['new', 'triaged', 'fixed', 'wont_fix', 'duplicate']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function requireStaff(request: NextRequest) {
  const session = await getSessionFromRequest(request)
  if (!session) return { error: 'Unauthorized', status: 401 as const }
  if (!STAFF_ROLES.includes(session.role || '')) {
    return { error: 'Forbidden - Admin access required', status: 403 as const }
  }
  return { session }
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

export async function GET(request: NextRequest) {
  const gate = await requireStaff(request)
  if ('error' in gate) return NextResponse.json({ error: gate.error }, { status: gate.status })

  const params = request.nextUrl.searchParams
  const limit = Math.min(Math.max(parseInt(params.get('limit') || '200', 10) || 200, 1), 1000)
  const kind = params.get('kind')
  const status = params.get('status')

  try {
    const supabase = createServerClient()
    let query = (supabase.from('game_reports') as any)
      .select('*, player:profiles(username)')
      .order('received_at', { ascending: false })
      .limit(limit)
    if (kind && KINDS.includes(kind)) query = query.eq('kind', kind)
    if (status && STATUSES.includes(status)) query = query.eq('status', status)

    const [reportsRes, crashesRes, surveyRes, analyticsRes] = await Promise.all([
      query,
      (supabase.from('game_reports') as any)
        .select('report_id, fingerprint, error, where, install_id, game_version, build, received_at')
        .in('kind', ['crash', 'native_crash'])
        .not('fingerprint', 'is', null)
        .order('received_at', { ascending: false })
        .limit(5000),
      (supabase.from('game_survey_summary') as any)
        .select('*')
        .order('last_received_at', { ascending: false }),
      (supabase.from('game_crash_report') as any)
        .select('fingerprint, error, where, events, installs, versions, last_seen')
        .order('last_seen', { ascending: false })
        .limit(200),
    ])
    const queryError = reportsRes.error || crashesRes.error || surveyRes.error
    if (queryError) {
      console.error('Admin game reports query failed:', queryError.code)
      return NextResponse.json({ error: 'Could not load game reports' }, { status: 500 })
    }

    const groups = new Map<string, CrashGroup & { _installs: Set<string>; _builds: Set<string> }>()
    for (const row of crashesRes.data || []) {
      let g = groups.get(row.fingerprint)
      if (!g) {
        g = {
          fingerprint: row.fingerprint,
          error: row.error,
          where: row.where,
          count: 0,
          installs: 0,
          first_seen: row.received_at,
          last_seen: row.received_at,
          builds: [],
          latest_report_id: row.report_id,
          _installs: new Set(),
          _builds: new Set(),
        }
        groups.set(row.fingerprint, g)
      }
      g.count++
      g.first_seen = row.received_at // rows are newest first
      if (row.install_id) g._installs.add(row.install_id)
      if (row.game_version) g._builds.add(`${row.game_version}${row.build != null ? ` (${row.build})` : ''}`)
    }
    const crashGroups: CrashGroup[] = Array.from(groups.values())
      .map(({ _installs, _builds, ...g }) => ({ ...g, installs: _installs.size, builds: Array.from(_builds) }))
      .sort((a, b) => b.count - a.count || b.last_seen.localeCompare(a.last_seen))

    return NextResponse.json(
      {
        reports: reportsRes.data || [],
        crash_groups: crashGroups,
        analytics_crashes: analyticsRes.error ? null : analyticsRes.data || [],
        survey: surveyRes.data || [],
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (error: any) {
    console.error('Admin game reports error:', error)
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  const gate = await requireStaff(request)
  if ('error' in gate) return NextResponse.json({ error: gate.error }, { status: gate.status })
  if (!validateCSRFToken(request.headers.get('x-csrf-token'), gate.session.csrfToken ?? null)) {
    return NextResponse.json({ error: 'Invalid CSRF token' }, { status: 403 })
  }

  try {
    const { report_id, status, staff_note } = await request.json()
    if (typeof report_id !== 'string' || !UUID.test(report_id)) {
      return NextResponse.json({ error: 'report_id is required' }, { status: 400 })
    }
    const updates: Record<string, unknown> = {}
    if (status !== undefined) {
      if (!STATUSES.includes(status)) return NextResponse.json({ error: 'Invalid status' }, { status: 400 })
      updates.status = status
    }
    if (staff_note !== undefined) {
      if (staff_note !== null && typeof staff_note !== 'string') {
        return NextResponse.json({ error: 'Invalid staff_note' }, { status: 400 })
      }
      updates.staff_note = staff_note ? staff_note.slice(0, 2000) : null
    }
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })
    }

    const supabase = createServerClient()
    const { data, error } = await (supabase.from('game_reports') as any)
      .update(updates)
      .eq('report_id', report_id)
      .select('report_id, status, staff_note')
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ report: data })
  } catch (error: any) {
    console.error('Admin game reports update error:', error)
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 })
  }
}
