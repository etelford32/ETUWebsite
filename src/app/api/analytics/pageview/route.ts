import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabaseServer'
import { getSession } from '@/lib/session'
import { getClientInfo } from '@/lib/authEvents'
import { RateLimiters, getIdentifier } from '@/lib/ratelimit'
import { redactAnalyticsUrl } from '@/lib/analyticsRedact'

/** A client-generated ID, if it is a sane one. */
function shortId(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= 64 ? v : null
}

/**
 * POST /api/analytics/pageview — record a page view and bump the session's
 * page_views counter. Best-effort.
 */
export async function POST(request: NextRequest) {
  try {
    if (!RateLimiters.public(getIdentifier(request)).allowed) {
      return NextResponse.json({ ok: false }, { status: 429 })
    }

    const body = await request.json().catch(() => null)
    const sessionId = body?.session_id
    if (!sessionId) {
      return NextResponse.json({ ok: false, error: 'session_id required' }, { status: 400 })
    }

    const session = await getSession()
    const { ip } = getClientInfo(request)
    const supabase = createServerClient()

    await (supabase.from('analytics_events') as any).insert({
      session_id: sessionId,
      user_id: session?.userId ?? null,
      event_type: 'page_view',
      event_name: body.page_title || body.page_url || 'page_view',
      page_url: redactAnalyticsUrl(body.page_url),
      page_title: body.page_title ?? null,
      referrer: redactAnalyticsUrl(body.referrer),
      user_agent: body.user_agent ?? null,
      device_type: body.device_type ?? null,
      browser: body.browser ?? null,
      os: body.os ?? null,
      ip_address: ip,
      metadata: {
        visitor_id: shortId(body.visitor_id),
        // Joins later page_engagement events (time on page, scroll) to this view.
        view_id: shortId(body.view_id),
      },
    })

    // Bump the rolling page-view count + exit page on the session.
    await (supabase.rpc as any)('increment_session_pageview', {
      p_session_id: sessionId,
      p_exit_page: redactAnalyticsUrl(body.page_url),
    }).then(
      () => {},
      // Function is optional; ignore if not present.
      () => {}
    )

    return NextResponse.json({ ok: true })
  } catch (error: any) {
    console.error('analytics/pageview error:', error?.message || error)
    return NextResponse.json({ ok: false }, { status: 200 })
  }
}
