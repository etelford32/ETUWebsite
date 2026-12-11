/**
 * Per-page engagement + automatic click tracking.
 *
 * Engagement: for each page view, measures foreground time (the tab is
 * visible and the visitor did something in the last IDLE_MS) and the deepest
 * scroll position, and reports both as a `page_engagement` event when the
 * visitor navigates away or hides the tab. A view can report more than once
 * (hide, come back, keep reading): every report carries the running total
 * for its `view_id`, and the server keeps the largest.
 *
 * Clicks: one delegated listener records
 *  - `outbound_click`  links that leave the site (Steam, Discord, YouTube…)
 *  - `auth_cta_click`  links into /login (sign up / sign in prompts)
 *  - `cta_click`       anything marked data-track="name"
 * Placement comes from the nearest data-track-placement, else the enclosing
 * header / nav / footer / section id, so the same CTA can be compared across
 * the page without editing every component.
 */

import { trackEvent, touchSession } from '@/lib/analytics'

/** Stop crediting time after this long without input (a tab left open). */
const IDLE_MS = 2 * 60 * 1000
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'scroll', 'wheel', 'touchstart'] as const

interface View {
  id: string
  path: string
  startedAt: number
  engagedMs: number
  lastActivity: number
  maxScroll: number
  sentMs: number
  sentScroll: number
}

let current: View | null = null
let installed = false
let onSessionRotated: (() => void) | null = null
let lastTouch = 0

/** Called when activity after a 30-minute gap starts a new session. */
export function setSessionRotationHandler(fn: (() => void) | null) {
  onSessionRotated = fn
}

/** Keep the session alive while the visitor is active (throttled). */
function touch(now = Date.now()) {
  if (now - lastTouch < 15_000) return
  lastTouch = now
  if (touchSession()) onSessionRotated?.()
}

function newViewId() {
  return `view_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function visible() {
  return document.visibilityState === 'visible'
}

/** Credit foreground time since the last activity, capped at IDLE_MS. */
function accrue(now = Date.now()) {
  if (!current) return
  if (visible()) current.engagedMs += Math.min(Math.max(now - current.lastActivity, 0), IDLE_MS)
  current.lastActivity = now
}

function scrollPercent(): number {
  const doc = document.documentElement
  const scrollable = Math.max(doc.scrollHeight, document.body?.scrollHeight || 0)
  if (scrollable <= window.innerHeight + 1) return 100
  const seen = window.scrollY + window.innerHeight
  return Math.min(100, Math.round((seen / scrollable) * 100))
}

let scrollQueued = false
function onActivity(e: Event) {
  if (!current) return
  accrue()
  touch()
  if (e.type === 'scroll' && !scrollQueued) {
    scrollQueued = true
    requestAnimationFrame(() => {
      scrollQueued = false
      if (current) current.maxScroll = Math.max(current.maxScroll, scrollPercent())
    })
  }
}

function flush(final: boolean) {
  const view = current
  if (!view) return
  accrue()
  const engagedMs = Math.round(view.engagedMs)
  // Nothing new since the last report.
  if (!final && engagedMs - view.sentMs < 1000 && view.maxScroll === view.sentScroll) return
  view.sentMs = engagedMs
  view.sentScroll = view.maxScroll
  void trackEvent(
    'page_engagement',
    'engagement',
    {
      view_id: view.id,
      engaged_ms: engagedMs,
      scroll_pct: view.maxScroll,
      final,
    },
    { keepalive: true, pageUrl: view.path }
  )
}

function onVisibility() {
  if (!current) return
  if (visible()) {
    // Don't credit the time the tab spent hidden.
    current.lastActivity = Date.now()
    lastTouch = 0
    touch()
  } else {
    flush(false)
  }
}

/** Close out the current view (if any) and start measuring a new one. Returns its view_id. */
export function beginPageView(path: string): string {
  if (typeof window === 'undefined') return ''
  if (current) flush(true)
  const now = Date.now()
  current = {
    id: newViewId(),
    path,
    startedAt: now,
    engagedMs: 0,
    lastActivity: now,
    maxScroll: 0,
    sentMs: -1,
    sentScroll: -1,
  }
  // Initial viewport counts as seen; measured after the new route renders.
  requestAnimationFrame(() => {
    if (current) current.maxScroll = Math.max(current.maxScroll, scrollPercent())
  })
  return current.id
}

// ─── Click tracking ──────────────────────────────────────────────────────────

function clean(text: string | null | undefined, max = 60): string {
  return (text || '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function placementOf(el: Element): string {
  const tagged = el.closest('[data-track-placement]')
  if (tagged) return clean(tagged.getAttribute('data-track-placement'), 40)
  const region = el.closest('header, nav, footer, section[id], [id^="section-"], aside, main')
  if (!region) return 'page'
  const tag = region.tagName.toLowerCase()
  if (tag === 'section' || region.id) return `${tag}#${clean(region.id, 30)}`
  return tag
}

function labelOf(el: Element): string {
  return clean(el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.textContent)
}

function onClick(e: MouseEvent) {
  const target = e.target as Element | null
  if (!target || typeof target.closest !== 'function') return

  const marked = target.closest('[data-track]')
  if (marked) {
    void trackEvent('cta_click', 'click', {
      cta: clean(marked.getAttribute('data-track'), 40),
      placement: placementOf(marked),
      text: labelOf(marked),
    })
    return
  }

  const anchor = target.closest('a[href]') as HTMLAnchorElement | null
  if (!anchor) return
  let url: URL
  try {
    url = new URL(anchor.href, window.location.href)
  } catch {
    return
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return

  if (url.origin !== window.location.origin) {
    void trackEvent(
      'outbound_click',
      'click',
      {
        host: url.hostname.replace(/^www\./, ''),
        path: url.pathname.slice(0, 100),
        placement: placementOf(anchor),
        text: labelOf(anchor),
      },
      // The page is probably about to unload.
      { keepalive: true }
    )
    return
  }

  if (url.pathname === '/login' && window.location.pathname !== '/login') {
    void trackEvent('auth_cta_click', 'click', {
      mode: url.searchParams.get('mode') === 'signup' ? 'signup' : 'login',
      redirect: (url.searchParams.get('redirect') || '').slice(0, 60) || null,
      placement: placementOf(anchor),
      text: labelOf(anchor),
    })
  }
}

/** Install the engagement + click listeners once per page load. */
export function installEngagementTracking(): () => void {
  if (typeof window === 'undefined' || installed) return () => {}
  installed = true
  const opts: AddEventListenerOptions = { passive: true, capture: true }
  for (const type of ACTIVITY_EVENTS) window.addEventListener(type, onActivity, opts)
  document.addEventListener('visibilitychange', onVisibility)
  // pagehide fires on bfcache navigations and mobile tab closes where
  // visibilitychange may not.
  const onPageHide = () => flush(false)
  window.addEventListener('pagehide', onPageHide)
  document.addEventListener('click', onClick, { capture: true })
  return () => {
    installed = false
    for (const type of ACTIVITY_EVENTS) window.removeEventListener(type, onActivity, opts)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onPageHide)
    document.removeEventListener('click', onClick, { capture: true })
  }
}
