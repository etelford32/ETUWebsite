"use client"

import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import {
  initializeSession,
  trackPageView,
  endSession,
} from '@/lib/analytics'
import { beginPageView, installEngagementTracking, setSessionRotationHandler } from '@/lib/engagement'
import { SIGNUP_COOKIE, isGtagLoaded, sendGtagEvent } from '@/lib/gtag'

const SIGNUP_METHODS = new Set(['email', 'google', 'steam', 'invite'])

function readSignUpCookie(): string | null {
  const row = document.cookie.split('; ').find(r => r.startsWith(`${SIGNUP_COOKIE}=`))
  return row ? decodeURIComponent(row.slice(SIGNUP_COOKIE.length + 1)) : null
}

function clearSignUpCookie() {
  document.cookie = `${SIGNUP_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`
}

/**
 * Report GA4's recommended `sign_up` event for an account the server just
 * created (flagged by markSignUpForAnalytics). gtag loads once the page has
 * finished loading, so wait briefly for it; the cookie is cleared only once the event is sent,
 * so it can't be counted twice. Returns a cleanup for the wait.
 */
function reportPendingSignUp(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let tries = 0
  const attempt = () => {
    const method = readSignUpCookie()
    if (!method) return
    if (!SIGNUP_METHODS.has(method)) {
      clearSignUpCookie()
      return
    }
    if (isGtagLoaded()) {
      clearSignUpCookie()
      sendGtagEvent('sign_up', { method })
      return
    }
    // gtag never showed up (blocked or slow): leave the cookie for the next
    // page, it expires on its own after 10 minutes.
    if (++tries < 20) timer = setTimeout(attempt, 500)
  }
  try {
    attempt()
  } catch {
    // Cookies unavailable: analytics is best effort.
  }
  return () => clearTimeout(timer)
}

/**
 * Mounts the client-side analytics pipeline:
 *  - initializes a session + records the first page view on load
 *  - records a page view on every client-side route change
 *  - measures time on page + scroll depth per view, and outbound / CTA clicks
 *  - starts a new session (and landing page view) after 30 minutes idle
 *  - updates the session's end time on tab hide / unload
 *  - reports GA4 `sign_up` after the server creates an account
 *
 * Rendered once from the root layout. All tracking is best-effort and silent.
 */
export default function AnalyticsTracker() {
  const pathname = usePathname()
  const initialized = useRef(false)

  // One-time session init + lifecycle listeners.
  useEffect(() => {
    // Listeners are (re)attached on every mount (React strict mode runs this
    // effect twice in dev); the session itself is initialized only once.
    if (!initialized.current) {
      initialized.current = true
      initializeSession()
    }
    const uninstall = installEngagementTracking()
    // Coming back to an idle tab: GA4-style new session on the same page.
    setSessionRotationHandler(() => {
      const path = window.location.pathname
      initializeSession(true)
      void trackPageView(path, undefined, beginPageView(path))
    })

    const handleHidden = () => {
      if (document.visibilityState === 'hidden') endSession()
    }
    window.addEventListener('beforeunload', endSession)
    document.addEventListener('visibilitychange', handleHidden)

    return () => {
      uninstall()
      setSessionRotationHandler(null)
      window.removeEventListener('beforeunload', endSession)
      document.removeEventListener('visibilitychange', handleHidden)
    }
  }, [])

  // Track every navigation (including the first paint).
  useEffect(() => {
    if (!pathname) return
    void trackPageView(pathname, undefined, beginPageView(pathname))
    return reportPendingSignUp()
  }, [pathname])

  return null
}
