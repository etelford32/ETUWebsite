-- PLAYSTAT-01: playtime, actions and runs from the DEMOREL-01 events, summed
-- for the website's admin console.
--
-- Apply after demorel01_game_events.sql (and crashsend01_crash_report.sql).
-- Applied to the website project (osvrbwvxnbpwsmgvdmkm) as the migration
-- `playstat01_game_analytics`; the website keeps the same file under
-- supabase/migrations/.
--
-- What the game sends (src/etu/telemetry/play_analytics.py): heartbeat and
-- session_end carry running totals {menu_s, flight_s, actions,
-- flight_actions, actions_by}; run_end carries {run_s, wave, kills, score,
-- actions, actions_by}. Actions are counts of key presses (by category) and
-- mouse clicks, never which key.
--
-- Who reads what. Everything here is service role only, like the table:
--   * game_analytics_overview(days)  totals, per day, per mode, per version,
--                                    input mix: no install id anywhere in it.
--                                    The site's admin and staff see this.
--   * game_session_summary           one row per session, with the install
--                                    id. The site shows it to the superuser
--                                    only, with the id cut to 8 characters.
--   * game_run_summary               one row per finished run.
-- A day or group with fewer than SMALL_SAMPLE (5) installs keeps its counts
-- but gets small_sample = true, so a page can grey it out rather than read a
-- median off one or two players.

-- One row per session: how long, where the time went, how much input.
-- (Columns after quit_during_lesson are new; create or replace keeps order.)
create or replace view public.game_session_summary
with (security_invoker = true) as
select
    session_id,
    install_id,
    min(received_at) as first_seen,
    max(version) as version,
    max(platform) as platform,
    bool_or(name = 'session_start' and (props->>'first_session')::boolean) as first_session,
    max(t_session) as seconds,
    max((props->>'flight_s')::real) filter (where name in ('heartbeat', 'session_end')) as flight_s,
    max((props->>'menu_s')::real) filter (where name in ('heartbeat', 'session_end')) as menu_s,
    count(*) filter (where name = 'run_start') as runs,
    count(*) filter (where name = 'death') as deaths,
    max(props->>'reason') filter (where name = 'session_end') as end_reason,
    max(props->>'lesson') filter (where name = 'session_end') as quit_during_lesson,
    max((props->>'actions')::integer) filter (where name in ('heartbeat', 'session_end')) as actions,
    max((props->>'flight_actions')::integer) filter (where name in ('heartbeat', 'session_end')) as flight_actions,
    count(*) filter (where name in ('crash', 'native_crash')) as crashes,
    max(profile) as profile
from public.game_events
group by session_id, install_id;

-- One row per finished run; the mode comes from the run_start before it.
create or replace view public.game_run_summary
with (security_invoker = true) as
select
    e.session_id,
    e.install_id,
    e.received_at,
    e.version,
    e.platform,
    coalesce(nullif(s.props->>'mode', ''), 'unknown') as mode,
    coalesce(nullif(s.props->>'difficulty', ''), 'unknown') as difficulty,
    e.props->>'reason' as end_reason,
    (e.props->>'run_s')::real as run_s,
    (e.props->>'wave')::integer as wave,
    (e.props->>'kills')::real as kills,
    (e.props->>'score')::real as score,
    (e.props->>'actions')::integer as actions,
    e.props->'actions_by' as actions_by,
    case when (e.props->>'run_s')::real >= 10 and e.props ? 'actions'
         then round(((e.props->>'actions')::numeric * 60) / (e.props->>'run_s')::numeric, 1) end as apm
from public.game_events e
left join lateral (
    select r.props
      from public.game_events r
     where r.session_id = e.session_id and r.name = 'run_start' and r.seq < e.seq
     order by r.seq desc
     limit 1
) s on true
where e.name = 'run_end';

revoke all on public.game_session_summary from anon, authenticated;
revoke all on public.game_run_summary from anon, authenticated;

-- The admin overview, as one JSON document: nothing in it names an install.
create or replace function public.game_analytics_overview(p_days integer default 30)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
with params as (
    select greatest(1, least(coalesce(p_days, 30), 365)) as days, 5 as small_sample
),
since as (
    select now() - make_interval(days => (select days from params)) as t
),
sessions as (
    select *,
           case when flight_s >= 30 and flight_actions is not null
                then flight_actions * 60.0 / flight_s end as flight_apm
      from public.game_session_summary
     where first_seen >= (select t from since)
),
runs as (
    select * from public.game_run_summary where received_at >= (select t from since)
),
daily as (
    select date_trunc('day', first_seen)::date as day,
           count(distinct install_id) as installs,
           count(*) filter (where first_session) as new_installs,
           count(*) as sessions,
           round((sum(coalesce(seconds, 0)) / 3600.0)::numeric, 2) as hours,
           round((sum(coalesce(flight_s, 0)) / 3600.0)::numeric, 2) as flight_hours,
           round((percentile_cont(0.5) within group (order by seconds) / 60.0)::numeric, 1) as median_session_min,
           round(percentile_cont(0.5) within group (order by flight_apm)::numeric, 1) as median_flight_apm,
           sum(runs) as runs,
           sum(deaths) as deaths,
           sum(crashes) as crashes,
           count(distinct install_id) < (select small_sample from params) as small_sample
      from sessions
     group by 1
),
modes as (
    select mode,
           count(*) as runs,
           count(distinct install_id) as installs,
           round((percentile_cont(0.5) within group (order by run_s) / 60.0)::numeric, 1) as median_run_min,
           round(percentile_cont(0.5) within group (order by wave)::numeric, 1) as median_wave,
           round(percentile_cont(0.5) within group (order by score)::numeric, 0) as median_score,
           round(percentile_cont(0.5) within group (order by apm)::numeric, 1) as median_apm,
           count(distinct install_id) < (select small_sample from params) as small_sample
      from runs
     group by mode
),
versions as (
    select coalesce(version, '?') as version,
           count(distinct install_id) as installs,
           count(*) as sessions,
           round((sum(coalesce(seconds, 0)) / 3600.0)::numeric, 2) as hours,
           round((percentile_cont(0.5) within group (order by seconds) / 60.0)::numeric, 1) as median_session_min,
           sum(crashes) as crashes,
           round((100.0 * count(*) filter (where crashes > 0) / count(*))::numeric, 1) as pct_sessions_crashed,
           count(distinct install_id) < (select small_sample from params) as small_sample
      from sessions
     group by 1
),
mix as (
    select k as category, sum(v::text::bigint) as actions
      from runs, jsonb_each(case when jsonb_typeof(actions_by) = 'object' then actions_by else '{}'::jsonb end) as j(k, v)
     where jsonb_typeof(v) = 'number'
     group by k
),
ends as (
    select coalesce(end_reason, 'no end sent') as reason, count(*) as sessions
      from sessions group by 1
)
select jsonb_build_object(
    'days', (select days from params),
    'small_sample', (select small_sample from params),
    'generated_at', now(),
    'totals', (
        select jsonb_build_object(
            'installs', count(distinct install_id),
            'new_installs', count(*) filter (where first_session),
            'sessions', count(*),
            'hours', round((sum(coalesce(seconds, 0)) / 3600.0)::numeric, 1),
            'flight_hours', round((sum(coalesce(flight_s, 0)) / 3600.0)::numeric, 1),
            'menu_hours', round((sum(coalesce(menu_s, 0)) / 3600.0)::numeric, 1),
            'median_session_min', round((percentile_cont(0.5) within group (order by seconds) / 60.0)::numeric, 1),
            'p90_session_min', round((percentile_cont(0.9) within group (order by seconds) / 60.0)::numeric, 1),
            'median_flight_apm', round(percentile_cont(0.5) within group (order by flight_apm)::numeric, 1),
            'runs', coalesce(sum(runs), 0),
            'deaths', coalesce(sum(deaths), 0),
            'crashes', coalesce(sum(crashes), 0),
            'sessions_with_actions', count(*) filter (where actions is not null)
        ) from sessions
    ),
    'daily', coalesce((select jsonb_agg(to_jsonb(d) order by d.day) from daily d), '[]'::jsonb),
    'modes', coalesce((select jsonb_agg(to_jsonb(m) order by m.runs desc) from modes m), '[]'::jsonb),
    'versions', coalesce((select jsonb_agg(to_jsonb(v) order by v.version desc) from versions v), '[]'::jsonb),
    'action_mix', coalesce((select jsonb_agg(to_jsonb(x) order by x.actions desc) from mix x), '[]'::jsonb),
    'session_ends', coalesce((select jsonb_agg(to_jsonb(e) order by e.sessions desc) from ends e), '[]'::jsonb),
    'funnel', coalesce((select jsonb_agg(to_jsonb(f)) from public.game_first_session_funnel f), '[]'::jsonb)
);
$$;

comment on function public.game_analytics_overview(integer) is
    'PLAYSTAT-01: playtime, actions, runs, versions and the first-run funnel over the last p_days days, summed; no install id. Service role only.';

revoke all on function public.game_analytics_overview(integer) from public, anon, authenticated;
grant execute on function public.game_analytics_overview(integer) to service_role;

-- Signed-in runs the website stored (player_scores), counted for the same
-- console: by mode and by day. Counts only; no user id leaves the function.
create or replace function public.leaderboard_run_stats(p_days integer default 30)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
with runs as (
    select coalesce(mode, 'unknown') as mode, score, time_seconds, submitted_at, user_id
      from public.player_scores
     where submitted_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)))
)
select jsonb_build_object(
    'runs', (select count(*) from runs),
    'players', (select count(distinct user_id) from runs),
    'modes', coalesce((
        select jsonb_agg(to_jsonb(m) order by m.runs desc) from (
            select mode,
                   count(*) as runs,
                   count(distinct user_id) as players,
                   round(percentile_cont(0.5) within group (order by score)::numeric, 0) as median_score,
                   round((percentile_cont(0.5) within group (order by time_seconds) / 60.0)::numeric, 1) as median_minutes
              from runs group by mode
        ) m), '[]'::jsonb),
    'daily', coalesce((
        select jsonb_agg(to_jsonb(d) order by d.day) from (
            select submitted_at::date as day, count(*) as runs, count(distinct user_id) as players
              from runs group by 1
        ) d), '[]'::jsonb)
);
$$;

revoke all on function public.leaderboard_run_stats(integer) from public, anon, authenticated;
grant execute on function public.leaderboard_run_stats(integer) to service_role;
