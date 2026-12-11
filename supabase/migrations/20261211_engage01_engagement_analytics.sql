-- ENGAGE-01: engagement, exit-page and sign-up funnel analytics.
--
-- 1. end_user_session only recorded the FIRST time a tab was hidden
--    (WHERE ended_at IS NULL), so a visitor who switched tabs after 5 seconds
--    and then read for 10 minutes was stored as a 5-second visit. It now
--    moves the end time forward on every hide / unload.
-- 2. Indexes for the /admin/engagement report, which reads events by name
--    (page_engagement, outbound_click, signup_* ...) over a date range.
--
-- No table changes: the new client events live in analytics_events with
-- their details in metadata.

CREATE OR REPLACE FUNCTION public.end_user_session(p_session_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.user_sessions
  SET ended_at = now(),
      duration_seconds = GREATEST(
        COALESCE(duration_seconds, 0),
        EXTRACT(EPOCH FROM (now() - started_at))::integer
      )
  WHERE session_id = p_session_id;
END;
$$;

REVOKE ALL ON FUNCTION public.end_user_session(text) FROM PUBLIC, anon, authenticated;

CREATE INDEX IF NOT EXISTS idx_analytics_events_name_created
  ON public.analytics_events(event_name, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_events_type_created
  ON public.analytics_events(event_type, created_at DESC);
