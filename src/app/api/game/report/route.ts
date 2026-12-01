import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabaseServer'
import { checkRateLimit, getIdentifier } from '@/lib/ratelimit'
import { optionalGameUserId } from '@/lib/gameAuth'
import { REPORT_LIMITS, parseReport } from '@/lib/gameReport'

/**
 * POST /api/game/report — a bug report from the game's F1 key, or a crash
 * digest (REPORT-01). Contract: docs/GAME_API.md §10.
 *
 * Anonymous posts are allowed; a bearer token that checks out attaches the
 * report to that account, and one that doesn't is ignored (never a 401, for
 * the same reason as /api/game/survey). report_id is made by the game, so a
 * retry of a stored report is a 200 that changes nothing.
 *
 * Every free-text field is scrubbed again here (e-mail, Steam ID, IPv4,
 * home directories, absolute paths) and cut to its limit.
 *
 * Success: 200 { ok: true, report_id, duplicate }
 * Errors:  400 bad_request (game drops it), 413 too_large (game drops it),
 *          429 rate_limited + retry_after (game retries), 500 server_error.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }
const PER_IP = { max: 10, windowMs: 10 * 60 * 1000 }
const PER_USER = { max: 10, windowMs: 10 * 60 * 1000 }

function fail(status: number, error: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, error, ...extra }, { status, headers: NO_STORE })
}

export async function POST(request: NextRequest) {
  const ipLimit = checkRateLimit(`report-ip:${getIdentifier(request)}`, PER_IP.max, PER_IP.windowMs)
  if (!ipLimit.allowed) return fail(429, 'rate_limited', { retry_after: ipLimit.retryAfter })

  if (Number(request.headers.get('content-length') || 0) > REPORT_LIMITS.bodyBytes) {
    return fail(413, 'too_large')
  }
  let raw: string
  try {
    raw = await request.text()
  } catch {
    return fail(400, 'bad_request')
  }
  if (new TextEncoder().encode(raw).length > REPORT_LIMITS.bodyBytes) return fail(413, 'too_large')

  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return fail(400, 'bad_request')
  }
  const parsed = parseReport(body)
  if (!parsed.ok) return fail(400, parsed.error)
  const report = parsed.report

  try {
    const supabase = createServerClient()
    const userId = await optionalGameUserId(request, supabase)
    if (userId) {
      const limit = checkRateLimit(`report-user:${userId}`, PER_USER.max, PER_USER.windowMs)
      if (!limit.allowed) return fail(429, 'rate_limited', { retry_after: limit.retryAfter })
    }

    const { data, error } = await (supabase.from('game_reports') as any)
      .upsert({ ...report, user_id: userId }, { onConflict: 'report_id', ignoreDuplicates: true })
      .select('report_id')
    if (error) {
      console.error('game/report: insert failed:', error.message)
      return fail(500, 'server_error')
    }

    return NextResponse.json(
      { ok: true, report_id: report.report_id, duplicate: !data || data.length === 0 },
      { headers: NO_STORE }
    )
  } catch (err) {
    console.error('game/report: error:', (err as Error).message)
    return fail(500, 'server_error')
  }
}
