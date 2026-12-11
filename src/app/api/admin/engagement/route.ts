import { NextRequest, NextResponse } from 'next/server'
import { getSessionFromRequest } from '@/lib/session'
import { getEngagementReport } from '@/lib/engagementAnalytics'

const STAFF_ROLES = ['admin', 'staff']

export const dynamic = 'force-dynamic'

// GET /api/admin/engagement?days=30 — bounce, exit pages, sign-up funnel (staff+)
export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!STAFF_ROLES.includes(session.role || '')) {
    return NextResponse.json({ error: 'Forbidden - Admin access required' }, { status: 403 })
  }

  try {
    const days = Math.min(Math.max(parseInt(request.nextUrl.searchParams.get('days') || '30') || 30, 1), 90)
    return NextResponse.json(await getEngagementReport(days))
  } catch (error: any) {
    console.error('Admin engagement error:', error)
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 })
  }
}
