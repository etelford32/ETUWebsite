-- SURVEY-01: answers to the game over survey.
--
-- The game posts them to POST /api/game/survey (see docs/GAME_API.md §9 and,
-- in the game repo, docs/architecture/SURVEY_01_THE_GAME_OVER_SURVEY.md).
-- Only that route writes this table, with the service role; there are no
-- policies, so anon and authenticated can neither read nor write it.
--
-- A player who changes an answer after it was sent sends the same
-- response_id again with the full set of answers. The newest submission
-- (by the game's submitted_at) wins, so a stale copy retried from the
-- game's offline queue never overwrites a newer one.

create table if not exists public.game_survey_responses (
  response_id  uuid primary key,
  user_id      uuid references auth.users(id) on delete set null,
  rating       smallint check (rating between 1 and 5),
  difficulty   text check (difficulty in ('too_easy','just_right','too_hard')),
  play_again   text check (play_again in ('yes','maybe','no')),
  run_id       uuid,
  mode         text,
  score        integer,
  game_version text,
  build        integer,
  profile      text,
  platform     text,
  submitted_at timestamptz,
  received_at  timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  revisions    integer not null default 1
);

create index if not exists game_survey_responses_received_idx
  on public.game_survey_responses (received_at desc);
create index if not exists game_survey_responses_version_idx
  on public.game_survey_responses (game_version, build);
create index if not exists game_survey_responses_run_idx
  on public.game_survey_responses (run_id) where run_id is not null;
create index if not exists game_survey_responses_user_idx
  on public.game_survey_responses (user_id) where user_id is not null;

alter table public.game_survey_responses enable row level security;
revoke all on public.game_survey_responses from anon, authenticated;
grant select, insert, update, delete on public.game_survey_responses to service_role;

-- Insert, or replace with a newer submission of the same response.
-- Returns 'inserted', 'updated' or 'stale' (an older copy; nothing changed).
-- user_id is set once: a later anonymous resend (expired token) keeps it.
create or replace function public.upsert_game_survey_response(
  p_response_id  uuid,
  p_user_id      uuid,
  p_rating       smallint,
  p_difficulty   text,
  p_play_again   text,
  p_run_id       uuid,
  p_mode         text,
  p_score        integer,
  p_game_version text,
  p_build        integer,
  p_profile      text,
  p_platform     text,
  p_submitted_at timestamptz
) returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_inserted boolean;
begin
  insert into public.game_survey_responses as t (
    response_id, user_id, rating, difficulty, play_again, run_id, mode,
    score, game_version, build, profile, platform, submitted_at
  ) values (
    p_response_id, p_user_id, p_rating, p_difficulty, p_play_again, p_run_id,
    p_mode, p_score, p_game_version, p_build, p_profile, p_platform,
    p_submitted_at
  )
  on conflict (response_id) do update set
    user_id      = coalesce(t.user_id, excluded.user_id),
    rating       = excluded.rating,
    difficulty   = excluded.difficulty,
    play_again   = excluded.play_again,
    run_id       = coalesce(excluded.run_id, t.run_id),
    mode         = coalesce(excluded.mode, t.mode),
    score        = coalesce(excluded.score, t.score),
    game_version = excluded.game_version,
    build        = excluded.build,
    profile      = excluded.profile,
    platform     = excluded.platform,
    submitted_at = excluded.submitted_at,
    updated_at   = now(),
    revisions    = t.revisions + 1
  where t.submitted_at is null
     or excluded.submitted_at is null
     or excluded.submitted_at >= t.submitted_at
  returning (xmax = 0) into v_inserted;

  if v_inserted is null then
    return 'stale';
  end if;
  return case when v_inserted then 'inserted' else 'updated' end;
end;
$$;

revoke all on function public.upsert_game_survey_response(
  uuid, uuid, smallint, text, text, uuid, text, integer, text, integer, text, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.upsert_game_survey_response(
  uuid, uuid, smallint, text, text, uuid, text, integer, text, integer, text, text, timestamptz
) to service_role;

-- Summary for the admin side: one row per build.
create or replace view public.game_survey_summary
with (security_invoker = true) as
select
  game_version,
  build,
  count(*)                                              as responses,
  count(rating)                                         as rated,
  round(avg(rating)::numeric, 2)                        as avg_rating,
  count(*) filter (where difficulty = 'too_easy')       as too_easy,
  count(*) filter (where difficulty = 'just_right')     as just_right,
  count(*) filter (where difficulty = 'too_hard')       as too_hard,
  count(*) filter (where play_again = 'yes')            as play_again_yes,
  count(*) filter (where play_again = 'maybe')          as play_again_maybe,
  count(*) filter (where play_again = 'no')             as play_again_no,
  count(user_id)                                        as signed_in,
  max(received_at)                                      as last_received_at
from public.game_survey_responses
group by game_version, build;

revoke all on public.game_survey_summary from anon, authenticated;
grant select on public.game_survey_summary to service_role;
