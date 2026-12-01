import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabaseServer'
import { checkRateLimit, getIdentifier } from '@/lib/ratelimit'
import { parseSurvey } from '@/lib/gameSurvey'

/**
 * POST /api/game/survey — one answer set from the game over survey (SURVEY-01).
 *
 * Contract: docs/GAME_API.md §9, and in the game repo
 * docs/architecture/SURVEY_01_THE_GAME_OVER_SURVEY.md.
 *
 * Anonymous posts are allowed. `Authorization: Bearer <access_token>` (the
 * session from /api/game/steam-session) attaches the answers to that account.
 * A token that no longer checks out is NOT a 401: the game drops a response
 * on any 4xx but 429, and a stale token in its offline queue must not cost
 * the answers. The response is then stored without a user.
 *
 * The game sends the full answer set every time, under one response_id, and
 * resends it when the player changes an answer. Rows upsert on response_id
 * and the newest submitted_at wins (upsert_game_survey_response).
 *
 * Success: 200 { ok: true }
 * Errors:  400 { ok:false, error: bad_request | bad_answers } (game drops it)
 *          413 { ok:false, error: too_large }                  (game drops it)
 *          429 { ok:false, error: rate_limited, retry_after }  (game retries)
 *          500 { ok:false, error: server_error }               (game retries)
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }
const MAX_BODY_BYTES = 4 * 1024
// The game flushes up to 20 queued answers at once after an outage.
const PER_IP = { max: 60, windowMs: 10 * 60 * 1000 }
const PER_USER = { max: 60, windowMs: 10 * 60 * 1000 }

function fail(status: number, error: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, error, ...extra }, { status, headers: NO_STORE })
}

function bearerToken(request: NextRequest): string | null {
  const match = /^Bearer\s+(.+)$/i.exec((request.headers.get('authorization') || '').trim())
  return match ? match[1].trim() : null
}

export async function POST(request: NextRequest) {
  const ipLimit = checkRateLimit(`survey-ip:${getIdentifier(request)}`, PER_IP.max, PER_IP.windowMs)
  if (!ipLimit.allowed) return fail(429, 'rate_limited', { retry_after: ipLimit.retryAfter })

  const declared = Number(request.headers.get('content-length') || 0)
  if (declared > MAX_BODY_BYTES) return fail(413, 'too_large')
  let text: string
  try {
    text = await request.text()
  } catch {
    return fail(400, 'bad_request')
  }
  if (text.length > MAX_BODY_BYTES) return fail(413, 'too_large')

  let body: unknown = null
  try {
    body = JSON.parse(text)
  } catch {
    return fail(400, 'bad_request')
  }

  const parsed = parseSurvey(body)
  if (!parsed.ok) return fail(400, parsed.error)
  const survey = parsed.response

  try {
    const supabase = createServerClient()

    let userId: string | null = null
    const token = bearerToken(request)
    if (token) {
      const { data, error } = await supabase.auth.getUser(token)
      if (!error && data?.user) userId = data.user.id
    }
    if (userId) {
      const limit = checkRateLimit(`survey-user:${userId}`, PER_USER.max, PER_USER.windowMs)
      if (!limit.allowed) return fail(429, 'rate_limited', { retry_after: limit.retryAfter })
    }

    const { error } = await (supabase as any).rpc('upsert_game_survey_response', {
      p_response_id: survey.response_id,
      p_user_id: userId,
      p_rating: survey.rating,
      p_difficulty: survey.difficulty,
      p_play_again: survey.play_again,
      p_run_id: survey.run_id,
      p_mode: survey.mode,
      p_score: survey.score,
      p_game_version: survey.game_version,
      p_build: survey.build,
      p_profile: survey.profile,
      p_platform: survey.platform,
      p_submitted_at: survey.submitted_at,
    })
    if (error) {
      console.error('game/survey: upsert failed:', error.message)
      return fail(500, 'server_error')
    }

    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    console.error('game/survey: error:', (err as Error).message)
    return fail(500, 'server_error')
  }
}
