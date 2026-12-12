-- The API normalizes missing or out-of-window timestamps to NULL.
-- Accept those on first insert, but preserve existing dated answers on replay.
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
     or excluded.submitted_at >= t.submitted_at
  returning (xmax = 0) into v_inserted;

  if v_inserted is null then
    return 'stale';
  end if;
  return case when v_inserted then 'inserted' else 'updated' end;
end;
$$;
