import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabaseServer'
import { getSessionFromRequest } from '@/lib/session'

/**
 * /api/admin/game-analytics — how the game is played (PLAYSTAT-01).
 *
 * GET ?days=7|30|90 (default 30, 1..365)
 *   → {
 *       days,
 *       overview:    game_analytics_overview(days): playtime, actions per
 *                    minute, runs by mode, versions, input mix, the first-run
 *                    funnel. Summed in SQL; it names no install.
 *       leaderboard: leaderboard_run_stats(days): signed-in runs from
 *                    player_scores by mode and by day. Counts only.
 *       sessions:    superuser only: the latest sessions, one row each, with
 *                    the install id cut to 8 characters. null for staff.
 *       setup_needed: true when the PLAYSTAT-01 migration is not applied yet.
 *     }
 *
 * Staff (admin | staff) and superusers. Service role reads; the game's
 * telemetry tables are closed to anon and authenticated.
 */

const STAFF_ROLES = ['admin', 'staff']
const DAY_MS = 24 * 60 * 60 * 1000

async function requireStaff(request: NextRequest) {
  const session = await getSessionFromRequest(request)
  if (!session) return { error: 'Unauthorized', status: 401 as const }
  if (!STAFF_ROLES.includes(session.role || '') && !session.isSuperuser) {
    return { error: 'Forbidden - Admin access required', status: 403 as const }
  }
  return { session }
}

export async function GET(request: NextRequest) {
  const gate = await requireStaff(request)
  if ('error' in gate) return NextResponse.json({ error: gate.error }, { status: gate.status })

  const raw = parseInt(request.nextUrl.searchParams.get('days') || '30', 10)
  const days = Math.min(Math.max(Number.isFinite(raw) ? raw : 30, 1), 365)
  const since = new Date(Date.now() - days * DAY_MS).toISOString()

  try {
    const supabase = createServerClient()
    const [overviewRes, scoresRes, sessionsRes] = await Promise.all([
      (supabase as any).rpc('game_analytics_overview', { p_days: days }),
      (supabase as any).rpc('leaderboard_run_stats', { p_days: days }),
      gate.session.isSuperuser
        ? (supabase.from('game_session_summary') as any)
            .select(
              'install_id, first_seen, version, platform, profile, first_session, seconds, flight_s, menu_s, runs, deaths, crashes, actions, flight_actions, end_reason, quit_during_lesson',
            )
            .gte('first_seen', since)
            .order('first_seen', { ascending: false })
            .limit(200)
        : Promise.resolve({ data: null, error: null }),
    ])

    // PGRST202 / 42883: the function is not there yet (migration not applied).
    const missing = (e: any) => e && (e.code === 'PGRST202' || e.code === '42883' || e.code === '42703')
    if (overviewRes.error && !missing(overviewRes.error)) throw overviewRes.error
    if (scoresRes.error && !missing(scoresRes.error)) throw scoresRes.error
    if (sessionsRes.error && !missing(sessionsRes.error)) throw sessionsRes.error

    const sessions = Array.isArray(sessionsRes.data)
      ? sessionsRes.data.map((row: any) => ({
          ...row,
          install_id: typeof row.install_id === 'string' ? row.install_id.slice(0, 8) : null,
          flight_apm:
            row.flight_s >= 30 && typeof row.flight_actions === 'number'
              ? Math.round(((row.flight_actions * 60) / row.flight_s) * 10) / 10
              : null,
        }))
      : null

    return NextResponse.json(
      {
        days,
        overview: overviewRes.error ? null : overviewRes.data,
        leaderboard: scoresRes.error ? null : scoresRes.data,
        sessions,
        setup_needed: Boolean(missing(overviewRes.error) || missing(scoresRes.error) || missing(sessionsRes.error)),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    console.error('game-analytics:', err)
    return NextResponse.json({ error: 'Failed to load game analytics' }, { status: 500 })
  }
}
