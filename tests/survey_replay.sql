-- Run with psql -v ON_ERROR_STOP=1 against a disposable migrated database.
begin;
do $$
declare
  rid uuid := gen_random_uuid();
  result text;
  row_data public.game_survey_responses%rowtype;
  stamp timestamptz := now();
begin
  perform public.upsert_game_survey_response(rid, null, 2::smallint, null, null,
    null, null, null, 'fixture', 16, null, null, null);
  perform public.upsert_game_survey_response(rid, null, 5::smallint, null, 'yes',
    null, null, null, 'fixture', 16, null, null, stamp);

  -- The API supplies NULL for a replay older than its seven-day clock window.
  result := public.upsert_game_survey_response(rid, null, 1::smallint, null, null,
    null, null, null, 'fixture', 15, null, null, null);
  if result is distinct from 'stale' then
    raise exception 'Undated replay returned %', result;
  end if;
  select * into strict row_data from public.game_survey_responses where response_id = rid;
  if (row_data.rating, row_data.play_again, row_data.build, row_data.submitted_at, row_data.revisions)
     is distinct from (5::smallint, 'yes'::text, 16, stamp, 2) then
    raise exception 'Replay changed a dated answer';
  end if;
end;
$$;
rollback;
