/**
 * A player's bestiary record: cleaning what the game sends, and merging two
 * records of the same player (BESTIARY-01, docs/GAME_API.md section 11).
 *
 * The shape is the game's own `BestiaryProgress.to_dict()["scanned"]`, less
 * the bookkeeping the website has no use for (`sources`, `target_ids`).
 * Pure functions, no I/O.
 */

/** Limits the game keeps to in etu.memory.bestiary. */
const TEXT_LIMIT = 64
const ID_LIMIT = 96
const SPECIMEN_LIMIT = 48
const FIND_LIMIT = 32
const FACT_LIMIT = 8
/** Rows kept per player, far above the catalog plus any unfiled sightings. */
const ROW_LIMIT = 600

const COUNT_LIMIT = 1_000_000_000
const EARLIEST = Date.UTC(2020, 0, 1) / 1000
const CLOCK_SLACK_SECONDS = 24 * 60 * 60

export interface Specimen {
  name: string
  scan_count: number
  first_scanned_at: number
  last_scanned_at: number
}

export interface Find {
  name: string
  count: number
  best: string
  rank: number
  first_found_at: number
  last_found_at: number
}

export interface ScanRecord {
  catalogued: boolean
  name: string
  category: string
  scan_count: number
  /** Unix seconds; 0 when unknown. */
  first_scanned_at: number
  last_scanned_at: number
  first_found?: { where?: string; mode?: string }
  specimens?: Record<string, Specimen>
  facts?: [string, string][]
  finds?: Record<string, Find>
  defeated_count?: number
  first_defeated_at?: number
  last_defeated_at?: number
}

export type BestiaryRecord = Record<string, ScanRecord>

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** One line of plain text: no control or text-direction characters. */
function text(value: unknown, limit = TEXT_LIMIT): string {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  const line = String(value)
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(line).slice(0, limit).join('').trim()
}

function count(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), COUNT_LIMIT) : 0
}

/** Unix seconds, or 0 for a missing time or one from a badly set clock. */
function time(value: unknown, now: number): number {
  const n = Number(value)
  return Number.isFinite(n) && n >= EARLIEST && n <= now + CLOCK_SLACK_SECONDS ? Math.round(n) : 0
}

const earliest = (a: number, b: number) => (a && b ? Math.min(a, b) : a || b)

/** The `limit` most recent entries of a keyed list. */
function newest<T>(rows: [string, T][], limit: number, at: (row: T) => number): Record<string, T> {
  const kept = rows.length <= limit ? rows : [...rows].sort((a, b) => at(b[1]) - at(a[1])).slice(0, limit)
  return Object.fromEntries(kept)
}

const newestSpecimens = (rows: [string, Specimen][]) => newest(rows, SPECIMEN_LIMIT, (r) => r.last_scanned_at)
const newestFinds = (rows: [string, Find][]) => newest(rows, FIND_LIMIT, (r) => r.last_found_at)

function cleanRow(id: string, raw: Record<string, unknown>, now: number): ScanRecord | null {
  const scans = count(raw.scan_count)
  const defeats = count(raw.defeated_count)
  // As in game: beating a catalogued unit files it even if it was never scanned.
  const catalogued = raw.catalogued === true
  if (!scans && !(catalogued && defeats)) return null

  const row: ScanRecord = {
    catalogued,
    name: text(raw.name) || text(id),
    category: text(raw.category, 32) || 'unknown',
    scan_count: scans,
    first_scanned_at: time(raw.first_scanned_at, now),
    last_scanned_at: time(raw.last_scanned_at, now),
  }

  if (isObject(raw.first_found)) {
    const where = text(raw.first_found.where)
    const mode = text(raw.first_found.mode)
    if (where || mode) row.first_found = { ...(where && { where }), ...(mode && { mode }) }
  }

  if (isObject(raw.specimens)) {
    const specimens: [string, Specimen][] = []
    for (const [rawKey, item] of Object.entries(raw.specimens)) {
      const key = text(rawKey, ID_LIMIT)
      if (!key || !isObject(item)) continue
      const name = text(item.name)
      if (!name) continue
      specimens.push([
        key,
        {
          name,
          scan_count: Math.max(1, count(item.scan_count)),
          first_scanned_at: time(item.first_scanned_at, now),
          last_scanned_at: time(item.last_scanned_at, now),
        },
      ])
    }
    if (specimens.length) row.specimens = newestSpecimens(specimens)
  }

  if (Array.isArray(raw.facts)) {
    const facts: [string, string][] = []
    for (const fact of raw.facts.slice(0, FACT_LIMIT)) {
      if (!Array.isArray(fact) || fact.length !== 2) continue
      const label = text(fact[0])
      const value = text(fact[1])
      if (label && value) facts.push([label, value])
    }
    if (facts.length) row.facts = facts
  }

  if (isObject(raw.finds)) {
    const finds: [string, Find][] = []
    for (const [rawKey, item] of Object.entries(raw.finds)) {
      const key = text(rawKey, ID_LIMIT)
      if (!key || !isObject(item)) continue
      const name = text(item.name)
      const found = count(item.count)
      if (!name || !found) continue
      finds.push([
        key,
        {
          name,
          count: found,
          best: text(item.best),
          rank: count(item.rank),
          first_found_at: time(item.first_found_at, now),
          last_found_at: time(item.last_found_at, now),
        },
      ])
    }
    if (finds.length) row.finds = newestFinds(finds)
  }

  if (defeats) {
    row.defeated_count = defeats
    row.first_defeated_at = time(raw.first_defeated_at, now)
    row.last_defeated_at = time(raw.last_defeated_at, now)
  }
  return row
}

const seenAt = (row: ScanRecord) => Math.max(row.last_scanned_at, row.last_defeated_at ?? 0)

/** Catalogued rows first, then the most recent sightings, up to the row limit. */
function capRows(record: BestiaryRecord): BestiaryRecord {
  const rows = Object.entries(record)
  if (rows.length <= ROW_LIMIT) return record
  rows.sort((a, b) => Number(b[1].catalogued) - Number(a[1].catalogued) || seenAt(b[1]) - seenAt(a[1]))
  return Object.fromEntries(rows.slice(0, ROW_LIMIT))
}

/**
 * The `scanned` object of a game save, cleaned. Rows that don't make sense
 * are dropped rather than failing the sync. Null when it isn't an object.
 */
export function cleanScanned(scanned: unknown, now = Date.now() / 1000): BestiaryRecord | null {
  if (!isObject(scanned)) return null
  const rows: [string, ScanRecord][] = []
  for (const [id, raw] of Object.entries(scanned)) {
    if (!id || id.length > ID_LIMIT || text(id, ID_LIMIT) !== id || !isObject(raw)) continue
    const row = cleanRow(id, raw, now)
    if (row) rows.push([id, row])
  }
  return capRows(Object.fromEntries(rows))
}

/** Union of two keyed lists, combining entries both have. */
function union<T>(a: Record<string, T> | undefined, b: Record<string, T> | undefined, join: (a: T, b: T) => T) {
  const rows = new Map(Object.entries(a ?? {}))
  for (const [key, row] of Object.entries(b ?? {})) {
    const had = rows.get(key)
    rows.set(key, had === undefined ? row : join(had, row))
  }
  return [...rows]
}

function mergeRow(a: ScanRecord, b: ScanRecord): ScanRecord {
  // `b` is what just arrived, so it wins a tie.
  const [older, latest] = seenAt(a) > seenAt(b) ? [b, a] : [a, b]
  const firstFound =
    (b.first_scanned_at && (!a.first_scanned_at || b.first_scanned_at < a.first_scanned_at)
      ? b.first_found ?? a.first_found
      : a.first_found ?? b.first_found)

  const merged: ScanRecord = {
    catalogued: a.catalogued || b.catalogued,
    name: latest.name,
    category: latest.category,
    // The higher count, not the sum: both copies usually descend from one save.
    scan_count: Math.max(a.scan_count, b.scan_count),
    first_scanned_at: earliest(a.first_scanned_at, b.first_scanned_at),
    last_scanned_at: Math.max(a.last_scanned_at, b.last_scanned_at),
  }
  if (firstFound) merged.first_found = firstFound

  const specimens = union(a.specimens, b.specimens, (x, y) => ({
    name: y.last_scanned_at >= x.last_scanned_at ? y.name : x.name,
    scan_count: Math.max(x.scan_count, y.scan_count),
    first_scanned_at: earliest(x.first_scanned_at, y.first_scanned_at),
    last_scanned_at: Math.max(x.last_scanned_at, y.last_scanned_at),
  }))
  if (specimens.length) merged.specimens = newestSpecimens(specimens)

  const facts = latest.facts ?? older.facts
  if (facts) merged.facts = facts

  const finds = union(a.finds, b.finds, (x, y) => ({
    name: y.last_found_at >= x.last_found_at ? y.name : x.name,
    count: Math.max(x.count, y.count),
    best: y.rank >= x.rank && y.best ? y.best : x.best,
    rank: Math.max(x.rank, y.rank),
    first_found_at: earliest(x.first_found_at, y.first_found_at),
    last_found_at: Math.max(x.last_found_at, y.last_found_at),
  }))
  if (finds.length) merged.finds = newestFinds(finds)

  const defeats = Math.max(a.defeated_count ?? 0, b.defeated_count ?? 0)
  if (defeats) {
    merged.defeated_count = defeats
    merged.first_defeated_at = earliest(a.first_defeated_at ?? 0, b.first_defeated_at ?? 0)
    merged.last_defeated_at = Math.max(a.last_defeated_at ?? 0, b.last_defeated_at ?? 0)
  }
  return merged
}

/**
 * Two records of one player as one. Nothing found is ever lost, counts only
 * go up, and merging the same record again changes nothing.
 */
export function mergeRecords(stored: BestiaryRecord, incoming: BestiaryRecord): BestiaryRecord {
  return capRows(Object.fromEntries(union(stored, incoming, mergeRow)))
}

/** Rows saved under an id the game has since renamed, moved to the new one. */
export function renameEntries(record: BestiaryRecord, renamed: Record<string, string>): BestiaryRecord {
  const names = new Map(Object.entries(renamed))
  const rows = new Map<string, ScanRecord>()
  for (const [id, row] of Object.entries(record)) {
    const current = names.get(id) ?? id
    const had = rows.get(current)
    rows.set(current, had ? mergeRow(had, row) : row)
  }
  return Object.fromEntries(rows)
}
