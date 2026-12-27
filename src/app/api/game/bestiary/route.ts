import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit, getIdentifier, RateLimiters } from '@/lib/ratelimit'
import { resolveGameCaller } from '@/lib/gameAuth'
import { BESTIARY_SCHEMA_VERSION, BESTIARY_TOTAL, countDiscovered } from '@/lib/bestiary/catalog'
import { cleanScanned } from '@/lib/bestiary/record'
import { BestiaryNotConfigured, loadBestiary, mergeBestiary, type StoredBestiary } from '@/lib/bestiary/store'

/**
 * POST /api/game/bestiary — store the signed-in player's bestiary
 * (BESTIARY-01, docs/GAME_API.md section 11).
 * GET  /api/game/bestiary — read the stored one back.
 *
 * Auth as for /api/game/stats: bearer token and, on POST, optionally a
 * Steam ticket.
 *
 * POST body: { ticket?: string, bestiary: BestiaryProgress.to_dict() }
 *
 * The record is merged into the stored one, never swapped for it: an old
 * save or a second computer adds what it has and takes nothing away. So the
 * game can send its whole record every time, and resending is harmless.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }
const MAX_BODY_BYTES = 2 * 1024 * 1024

function fail(status: number, error: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, error, ...extra }, { status, headers: NO_STORE })
}

function failFrom(error: unknown, action: string) {
  if (error instanceof BestiaryNotConfigured) return fail(503, 'not_configured')
  console.error(`game/bestiary ${action} failed:`, error)
  return fail(500, 'server_error')
}

function summary(stored: StoredBestiary | null) {
  return {
    discovered: stored ? countDiscovered(stored.record) : 0,
    total: BESTIARY_TOTAL,
    synced_at: stored?.syncedAt ?? null,
  }
}

const bestiaryLimit = (subject: string) => checkRateLimit(`game-bestiary:${subject}`, 120, 60 * 60 * 1000)

export async function GET(request: NextRequest) {
  const auth = await resolveGameCaller(request, null, { rateLimit: bestiaryLimit })
  if (!auth.ok) {
    return fail(auth.status, auth.error, auth.retryAfter != null ? { retry_after: auth.retryAfter } : {})
  }
  try {
    const stored = await loadBestiary(auth.caller.userId)
    return NextResponse.json(
      {
        ok: true,
        ...summary(stored),
        bestiary: { schema_version: BESTIARY_SCHEMA_VERSION, scanned: stored?.record ?? {} },
      },
      { headers: NO_STORE }
    )
  } catch (error) {
    return failFrom(error, 'read')
  }
}

export async function POST(request: NextRequest) {
  if (!RateLimiters.api(`game-bestiary-ip:${getIdentifier(request)}`).allowed) {
    return fail(429, 'rate_limited')
  }

  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return fail(413, 'too_large')
  let body: any
  try {
    const raw = await request.text()
    if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return fail(413, 'too_large')
    body = JSON.parse(raw)
  } catch {
    return fail(400, 'bad_request')
  }

  // The per-account limit runs inside, before any ticket is sent to Steam.
  let limitedAs = null as string | null
  const auth = await resolveGameCaller(request, body, {
    rateLimit: (subject) => {
      limitedAs = subject
      return bestiaryLimit(subject)
    },
  })
  if (!auth.ok) {
    return fail(auth.status, auth.error, auth.retryAfter != null ? { retry_after: auth.retryAfter } : {})
  }
  const { userId } = auth.caller
  if (limitedAs !== `user:${userId}`) {
    const limit = bestiaryLimit(`user:${userId}`)
    if (!limit.allowed) return fail(429, 'rate_limited', { retry_after: limit.retryAfter })
  }

  const incoming = cleanScanned(body?.bestiary?.scanned)
  if (!incoming) return fail(400, 'bad_request', { message: 'bestiary.scanned object required' })

  try {
    const stored = await mergeBestiary(userId, incoming)
    return NextResponse.json({ ok: true, ...summary(stored) }, { headers: NO_STORE })
  } catch (error) {
    return failFrom(error, 'write')
  }
}
