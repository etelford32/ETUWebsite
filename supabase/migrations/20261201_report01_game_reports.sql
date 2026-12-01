-- REPORT-01: bug reports sent from the game (F1), and crash digests.
--
-- The game posts them to POST /api/game/report (docs/GAME_API.md §10). Only
-- that route writes this table, with the service role, and only the admin
-- API reads it (/admin/game-reports). No policies: anon and authenticated
-- can neither read nor write it.
--
-- report_id is made by the game, so a retried report is a no-op.

create table if not exists public.game_reports (
  report_id    uuid primary key,
  kind         text not null check (kind in ('problem','crash','native_crash')),
  user_id      uuid references public.profiles(id) on delete set null,
  install_id   uuid,
  note         text check (char_length(note) <= 500),
  error        text,
  message      text,
  "where"      text,
  frames       text[] not null default '{}',
  fingerprint  text,
  cause        text,
  state        jsonb,
  console_tail text[] not null default '{}',
  mode         text,
  game_version text,
  build        integer,
  profile      text,
  platform     text,
  submitted_at timestamptz,
  received_at  timestamptz not null default now(),
  status       text not null default 'new'
                 check (status in ('new','triaged','fixed','wont_fix','duplicate')),
  staff_note   text
);

create index if not exists game_reports_received_idx
  on public.game_reports (received_at desc);
create index if not exists game_reports_fingerprint_idx
  on public.game_reports (fingerprint) where fingerprint is not null;
create index if not exists game_reports_version_idx
  on public.game_reports (game_version, build);
create index if not exists game_reports_status_idx
  on public.game_reports (status, received_at desc);

alter table public.game_reports enable row level security;
revoke all on public.game_reports from anon, authenticated;
grant select, insert, update, delete on public.game_reports to service_role;
