import 'server-only'
import { createServerClient } from '@/lib/supabaseServer'
import { isMissingSchema } from '@/lib/audio/server'
import { BESTIARY_SCHEMA_VERSION, countDiscovered } from './catalog'
import { mergeRecords, type BestiaryRecord } from './record'

/**
 * public.player_bestiary, the account copy of a player's bestiary
 * (migration 20261226_bestiary01). Service role only; callers have already
 * worked out whose record it is.
 */

export interface StoredBestiary {
  record: BestiaryRecord
  revision: number
  syncedAt: string
}

/** The migration hasn't been applied to this database. */
export class BestiaryNotConfigured extends Error {}

const WRITE_ATTEMPTS = 4
const UNIQUE_VIOLATION = '23505'

// The generated Database types don't cover this table.
const table = () => (createServerClient() as any).from('player_bestiary')

function raise(error: { code?: string; message?: string }): never {
  if (isMissingSchema(error)) throw new BestiaryNotConfigured('player_bestiary is missing')
  throw error
}

export async function loadBestiary(userId: string): Promise<StoredBestiary | null> {
  const { data, error } = await table().select('record, revision, synced_at').eq('user_id', userId).maybeSingle()
  if (error) raise(error)
  return data ? { record: data.record, revision: data.revision, syncedAt: data.synced_at } : null
}

/**
 * Merge a record into the player's stored one and return the result. Safe
 * against two copies of the game syncing at once: a write only lands on the
 * revision it was merged from, and starts over when that has moved.
 */
export async function mergeBestiary(userId: string, incoming: BestiaryRecord): Promise<StoredBestiary> {
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
    const stored = await loadBestiary(userId)
    const record = stored ? mergeRecords(stored.record, incoming) : incoming
    const revision = (stored?.revision ?? 0) + 1
    const syncedAt = new Date().toISOString()
    const row = {
      record,
      revision,
      schema_version: BESTIARY_SCHEMA_VERSION,
      discovered: countDiscovered(record),
      synced_at: syncedAt,
    }

    if (!stored) {
      const { error } = await table().insert({ user_id: userId, ...row })
      if (!error) return { record, revision, syncedAt }
      if (error.code !== UNIQUE_VIOLATION) raise(error)
      continue
    }
    const { data, error } = await table()
      .update(row)
      .eq('user_id', userId)
      .eq('revision', stored.revision)
      .select('user_id')
    if (error) raise(error)
    if (data?.length) return { record, revision, syncedAt }
  }
  throw new Error(`player_bestiary for ${userId} kept changing; gave up after ${WRITE_ATTEMPTS} attempts`)
}

/**
 * Give one account's bestiary to another, when a Steam-only account is folded
 * into it (/api/steam/merge). The source row is left for the account
 * deletion to cascade.
 */
export async function moveBestiary(sourceUserId: string, targetUserId: string): Promise<void> {
  try {
    const source = await loadBestiary(sourceUserId)
    if (source) await mergeBestiary(targetUserId, source.record)
  } catch (error) {
    // No table yet: there is nothing to move or lose.
    if (!(error instanceof BestiaryNotConfigured)) throw error
  }
}
