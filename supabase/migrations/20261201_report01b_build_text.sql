-- REPORT-01b: the game's build id for reports is ETU_SHIP_BUILD_ID, a string
-- ("checkout" or a commit hash), not a number. Store it as text, ≤ 64 chars.
alter table public.game_reports
  alter column build type text using build::text;
alter table public.game_reports
  drop constraint if exists game_reports_build_len;
alter table public.game_reports
  add constraint game_reports_build_len check (char_length(build) <= 64);
