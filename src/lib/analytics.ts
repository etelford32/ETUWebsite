/**
 * Client-side analytics. Everything posts to the /api/analytics/* routes,
 * which write user_sessions + analytics_events with the service role.
 *
 * Sessions follow GA4's definition: a session ends after 30 minutes without
 * activity, so a tab left open overnight starts a new session (with a fresh
 * landing page) when the visitor comes back, instead of inflating one visit.
 */

import { GA4_MIRRORED_EVENTS, sendGtagEvent } from '@/lib/gtag'

const SESSION_KEY = 'analytics_session_id'
const LAST_ACTIVITY_KEY = 'analytics_last_activity'
/** GA4's default session timeout. */
export const SESSION_TIMEOUT_MS = 30 * 60 * 1000

function newSessionId(): string {
  return `session_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`
}

// Current session ID (created on first use).
function getSessionId(): string {
  if (typeof window === 'undefined') return ''
  try {
    let sessionId = sessionStorage.getItem(SESSION_KEY)
    if (!sessionId) {
      sessionId = newSessionId()
      sessionStorage.setItem(SESSION_KEY, sessionId)
    }
    return sessionId
  } catch {
    return (memorySessionId ||= newSessionId())
  }
}
let memorySessionId = ''

/**
 * Record activity on the session. If the visitor has been inactive for longer
 * than SESSION_TIMEOUT_MS, rotate to a new session and return true so the
 * caller can initialize it.
 */
export function touchSession(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const now = Date.now()
    const last = Number(sessionStorage.getItem(LAST_ACTIVITY_KEY) || 0)
    sessionStorage.setItem(LAST_ACTIVITY_KEY, String(now))
    if (last && now - last > SESSION_TIMEOUT_MS && sessionStorage.getItem(SESSION_KEY)) {
      sessionStorage.setItem(SESSION_KEY, newSessionId())
      return true
    }
  } catch {
    // Storage blocked: one session per page load.
  }
  return false
}

/** Exposed so engagement events can carry the session they belong to. */
export function currentSessionId(): string {
  return getSessionId()
}

// Persistent per-browser ID, so unique visitors can be counted across sessions.
export function getVisitorId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    let visitorId = localStorage.getItem('analytics_visitor_id')
    if (!visitorId) {
      visitorId = `visitor_${Date.now()}_${Math.random().toString(36).substring(2, 10)}`
      localStorage.setItem('analytics_visitor_id', visitorId)
    }
    return visitorId
  } catch {
    // Storage blocked (private mode, cookies disabled) — fall back to IP + UA server-side.
    return null
  }
}

// Get device type
function getDeviceType(): string {
  if (typeof window === 'undefined') return 'unknown'

  const userAgent = navigator.userAgent.toLowerCase()
  if (/(tablet|ipad|playbook|silk)|(android(?!.*mobi))/i.test(userAgent)) {
    return 'tablet'
  }
  if (/Mobile|Android|iP(hone|od)|IEMobile|BlackBerry|Kindle|Silk-Accelerated|(hpw|web)OS|Opera M(obi|ini)/.test(userAgent)) {
    return 'mobile'
  }
  return 'desktop'
}

// Get browser info
function getBrowserInfo(): { browser: string; os: string } {
  if (typeof window === 'undefined') return { browser: 'unknown', os: 'unknown' }

  const userAgent = navigator.userAgent
  let browser = 'unknown'
  let os = 'unknown'

  // Detect browser
  if (userAgent.indexOf('Firefox') > -1) browser = 'Firefox'
  else if (userAgent.indexOf('Chrome') > -1) browser = 'Chrome'
  else if (userAgent.indexOf('Safari') > -1) browser = 'Safari'
  else if (userAgent.indexOf('Edge') > -1) browser = 'Edge'
  else if (userAgent.indexOf('MSIE') > -1 || userAgent.indexOf('Trident') > -1) browser = 'IE'

  // Detect OS
  if (userAgent.indexOf('Win') > -1) os = 'Windows'
  else if (userAgent.indexOf('Mac') > -1) os = 'macOS'
  else if (userAgent.indexOf('Linux') > -1) os = 'Linux'
  else if (userAgent.indexOf('Android') > -1) os = 'Android'
  else if (userAgent.indexOf('iOS') > -1) os = 'iOS'

  return { browser, os }
}

// Parse UTM parameters
function getUTMParams(): { source?: string; medium?: string; campaign?: string; content?: string; term?: string } {
  if (typeof window === 'undefined') return {}

  const params = new URLSearchParams(window.location.search)
  return {
    source: params.get('utm_source') || undefined,
    medium: params.get('utm_medium') || undefined,
    campaign: params.get('utm_campaign') || undefined,
    content: params.get('utm_content') || undefined,
    term: params.get('utm_term') || undefined,
  }
}

// In-flight session init, so the first page view waits for the session row
// (otherwise increment_session_pageview can run before the row exists).
let sessionReady: Promise<void> = Promise.resolve()

/**
 * Initialize the session row. `rotated` marks a session that started because
 * the old one timed out in an open tab: its referrer and UTM tags belong to
 * the original visit, so they are not repeated.
 */
export function initializeSession(rotated = false): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  touchSession()
  sessionReady = postSession(rotated)
  return sessionReady
}

async function postSession(rotated: boolean) {
  const sessionId = getSessionId()
  const { browser, os } = getBrowserInfo()
  const deviceType = getDeviceType()
  const utm = rotated ? {} : getUTMParams()

  try {
    await fetch('/api/analytics/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        visitor_id: getVisitorId(),
        entry_page: window.location.pathname,
        referrer: rotated ? null : document.referrer || null,
        utm_source: utm.source,
        utm_medium: utm.medium,
        utm_campaign: utm.campaign,
        device_type: deviceType,
        browser,
        os,
        metadata: {
          viewport: {
            width: window.innerWidth,
            height: window.innerHeight,
          },
          screen: {
            width: window.screen.width,
            height: window.screen.height,
          },
          ...(rotated ? { resumed: true } : {}),
          ...(utm.content ? { utm_content: utm.content } : {}),
          ...(utm.term ? { utm_term: utm.term } : {}),
        },
      }),
    })
  } catch (error) {
    // Silently fail - analytics should not break the app
    console.debug('Analytics session init skipped:', error)
  }
}

/**
 * Track a page view. `viewId` ties later engagement events (time on page,
 * scroll depth) to this view.
 */
export async function trackPageView(pageUrl?: string, pageTitle?: string, viewId?: string) {
  if (typeof window === 'undefined') return

  if (touchSession()) initializeSession(true)
  await sessionReady
  const sessionId = getSessionId()
  const { browser, os } = getBrowserInfo()
  const deviceType = getDeviceType()

  try {
    await fetch('/api/analytics/pageview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        visitor_id: getVisitorId(),
        view_id: viewId ?? null,
        page_url: pageUrl || window.location.pathname,
        page_title: pageTitle || document.title,
        referrer: document.referrer || null,
        user_agent: navigator.userAgent,
        device_type: deviceType,
        browser,
        os,
      }),
    })
  } catch (error) {
    // Silently fail - analytics should not break the app
    console.debug('Analytics pageview skipped:', error)
  }
}

// Track custom event - NOW USES API ROUTE
export async function trackEvent(
  eventName: string,
  eventType: string = 'custom',
  metadata?: Record<string, any>,
  options?: { keepalive?: boolean; pageUrl?: string }
) {
  if (typeof window === 'undefined') return
  // Engagement flushes fire on tab hide and must not count as activity.
  if (!options?.keepalive && touchSession()) initializeSession(true)

  // Mirror conversions / funnel steps to GA4 (allowlisted, PII-scrubbed,
  // no-op when gtag is missing). The Supabase POST below is unchanged.
  if (GA4_MIRRORED_EVENTS.has(eventName)) {
    sendGtagEvent(eventName, { ...metadata, event_category: eventType })
  }

  const sessionId = getSessionId()
  const { browser, os } = getBrowserInfo()
  const deviceType = getDeviceType()

  const payload = JSON.stringify({
    session_id: sessionId,
    visitor_id: getVisitorId(),
    event_type: eventType,
    event_name: eventName,
    page_url: options?.pageUrl || window.location.pathname,
    page_title: document.title,
    device_type: deviceType,
    browser,
    os,
    metadata: metadata || {},
  })

  // Sent as the page unloads: a beacon survives navigation in every browser.
  if (options?.keepalive && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      if (navigator.sendBeacon('/api/analytics/event', new Blob([payload], { type: 'application/json' }))) return
    } catch {
      // Fall through to fetch.
    }
  }

  try {
    await fetch('/api/analytics/event', {
      method: 'POST',
      keepalive: !!options?.keepalive,
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    })
  } catch (error) {
    // Silently fail - analytics should not break the app
    console.debug('Analytics event skipped:', error)
  }
}

// Track button click
export function trackClick(buttonName: string, metadata?: Record<string, any>) {
  return trackEvent(buttonName, 'click', metadata)
}

/** Steam store page for Explore the Universe 2175 (wishlist + playtest). */
export const STEAM_STORE_URL = 'https://store.steampowered.com/app/4094340/Explore_the_Universe_2175/'

/**
 * Wishlist / store click. `placement` says which button (header, hero,
 * dashboard, …) so the funnel can be compared across the site.
 */
export function trackWishlistClick(placement: string, metadata?: Record<string, any>) {
  return trackEvent('wishlist_steam', 'click', { placement, ...metadata })
}

/**
 * Trailer funnel. `trailer_view`: at least half of the player was on screen
 * for a second. `trailer_play`: the play button was pressed. `trailer_progress`:
 * percent 0 when the first frame plays (with the wait since the press), then
 * each share of the video actually watched; skipping ahead doesn't count.
 */
export type TrailerEvent = 'trailer_view' | 'trailer_play' | 'trailer_progress'
export const TRAILER_MILESTONES = [25, 50, 75, 95]

export function trackTrailer(event: TrailerEvent, metadata: { video: string; percent?: number; wait_ms?: number }) {
  return trackEvent(event, 'video', metadata)
}

/**
 * Steam account funnel: link started/completed, unlinked, ownership checks,
 * Steam sign-in landed. Counted on the superuser analytics console.
 */
export type SteamAnalyticsEvent =
  | 'steam_link_start'
  | 'steam_linked'
  | 'steam_unlinked'
  | 'steam_ownership_verified'
  | 'steam_ownership_not_owned'

export function trackSteamEvent(event: SteamAnalyticsEvent, metadata?: Record<string, any>) {
  return trackEvent(event, 'steam', metadata)
}

/**
 * Sign-up funnel on /login: the tab or link that opened sign-up, the first
 * field focused, submit, server error and success, plus which provider
 * button (Google / Steam / magic link) was used. Accounts actually created
 * are counted from auth_events on the server; these steps show where people
 * drop off before that.
 */
export type SignupFunnelStep =
  | 'signup_view'
  | 'signup_form_start'
  | 'signup_submit'
  | 'signup_error'
  | 'signup_complete'
  | 'auth_provider_click'

export function trackSignupStep(step: SignupFunnelStep, metadata?: Record<string, any>) {
  // Provider buttons navigate away (Google / Steam redirects) right after.
  return trackEvent(step, 'funnel', metadata, { keepalive: step === 'auth_provider_click' })
}

/** Short, PII-free reason for a failed sign-up (no addresses, no names). */
export function signupErrorReason(message: unknown): string {
  return String(message || 'unknown')
    .replace(/[^\s@]+@[^\s@]+/g, '[email]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}

// Track form submission
export function trackFormSubmit(formName: string, metadata?: Record<string, any>) {
  return trackEvent(formName, 'form_submit', metadata)
}

// Track authentication event
export function trackAuth(action: 'login' | 'logout' | 'signup', method?: string) {
  return trackEvent(`User ${action}`, 'auth', { action, method })
}

// Track error
export function trackError(errorMessage: string, errorType?: string, metadata?: Record<string, any>) {
  return trackEvent('Error', 'error', {
    message: errorMessage,
    type: errorType,
    ...metadata,
  })
}

// End session - NOW USES API ROUTE
export async function endSession() {
  if (typeof window === 'undefined') return

  const sessionId = getSessionId()

  try {
    await fetch('/api/analytics/end-session', {
      method: 'POST',
      // Lets the request outlive the page when fired from beforeunload.
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: sessionId }),
    })
  } catch (error) {
    // Silently fail - analytics should not break the app
    console.debug('Analytics end session skipped:', error)
  }
}

// Set up automatic session tracking
export function setupAnalytics() {
  if (typeof window === 'undefined') return

  // Initialize session on load
  initializeSession()

  // Track page views on navigation
  trackPageView()

  // End session on page unload
  window.addEventListener('beforeunload', () => {
    endSession()
  })

  // Track visibility changes
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      endSession()
    }
  })
}

// Hook for React components
export function useAnalytics() {
  return {
    trackPageView,
    trackEvent,
    trackClick,
    trackFormSubmit,
    trackAuth,
    trackError,
  }
}
