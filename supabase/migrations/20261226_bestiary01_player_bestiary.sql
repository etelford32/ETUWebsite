-- BESTIARY-01: each player's in-game bestiary, stored on their account.
--
-- The game keeps the record itself (BestiaryProgress in its save) and posts
-- it to POST /api/game/bestiary; see docs/GAME_API.md section 11. The website
-- shows it back at /bestiary.
--
-- One row per player. `record` holds the game's `scanned` rows, cleaned by
-- src/lib/bestiary/record.ts. The merge (nothing a player has found is ever
-- lost) runs in that code too: the server reads the row, merges, and writes
-- only if `revision` hasn't moved, retrying when it has.
--
-- Only the server touches this table, with the service role; there are no
-- policies, so anon and authenticated can neither read nor write it.

create table if not exists public.player_bestiary (
  user_id        uuid primary key references public.profiles(id) on delete cascade,
  record         jsonb not null default '{}'::jsonb check (jsonb_typeof(record) = 'object'),
  schema_version integer not null,
  discovered     integer not null default 0 check (discovered >= 0),
  revision       integer not null default 1,
  created_at     timestamptz not null default now(),
  synced_at      timestamptz not null default now()
);

alter table public.player_bestiary enable row level security;
revoke all on public.player_bestiary from anon, authenticated;
grant select, insert, update, delete on public.player_bestiary to service_role;

comment on table public.player_bestiary is
  'BESTIARY-01: what each player has scanned in game. Written by POST /api/game/bestiary, read by /bestiary. Server only.';
comment on column public.player_bestiary.record is
  'Entry id -> scan record, in the shape of the game save''s bestiary.scanned.';
comment on column public.player_bestiary.discovered is
  'Catalogued entries the player has resolved, as of the last sync.';
