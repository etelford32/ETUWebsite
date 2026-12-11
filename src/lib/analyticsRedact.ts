/**
 * Strip secrets from URLs before they are stored as analytics. Invite links
 * carry their token in the path (/invite/<token>), which would otherwise sit
 * in analytics_events.page_url readable by every staff member.
 */
export function redactAnalyticsUrl(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null
  return url.replace(/\/invite\/[^/?#]+/g, '/invite/[token]').slice(0, 500)
}
