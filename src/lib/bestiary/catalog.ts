import 'server-only'
import { createHash } from 'crypto'
import { getBoss } from '@/data/bosses'
import catalog from './catalog.json'
import { renameEntries, type BestiaryRecord, type ScanRecord } from './record'
import type { BestiaryEntry, BestiarySection, BestiaryTile, BestiaryView } from './types'

/**
 * The game's bestiary (catalog.json, written by scripts/export-bestiary.py)
 * joined with one player's record.
 *
 * Server only: the catalog names every entry, and a player who hasn't
 * resolved one must not find its name in the page source. A locked entry
 * leaves here as a silhouette and a hint, which is all the game shows.
 */

interface CatalogEntry {
  /** The game's entry id. Absent on entries the site hasn't announced. */
  id?: string
  /** Hash of the entry id, on unannounced entries only. */
  key?: string
  name?: string
  rarity?: string
  notes?: string
  category: string
  race?: string
  hint: string
  icon: string
  silhouette: string
}

const ENTRIES: CatalogEntry[] = catalog.entries
const RENAMED: Record<string, string> = catalog.renamed
const UNFILED = 'unknown'

export const BESTIARY_SCHEMA_VERSION = catalog.schema_version
export const BESTIARY_TOTAL = ENTRIES.length

const hashed = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 16)

const INDEX_BY_ID = new Map<string, number>()
ENTRIES.forEach((entry, index) => INDEX_BY_ID.set(entry.id ?? entry.key!, index))

const catalogIndex = (id: string) => INDEX_BY_ID.get(id) ?? INDEX_BY_ID.get(hashed(id))

const picture = (file: string) => `/bestiary/${file}`

const plural = (n: number, noun: string) => `${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`

/** "3d ago", as the game's card writes it. */
export function ageLabel(then: number, now: number): string {
  if (!then) return ''
  const age = Math.max(0, now - then)
  if (age < 60) return 'just now'
  if (age < 3600) return `${Math.floor(age / 60)}m ago`
  if (age < 86400) return `${Math.floor(age / 3600)}h ago`
  return `${Math.floor(age / 86400)}d ago`
}

/** How many catalogued entries a record resolves. */
export function countDiscovered(record: BestiaryRecord): number {
  return Object.keys(renameEntries(record, RENAMED)).filter((id) => catalogIndex(id) !== undefined).length
}

function entryFor(row: ScanRecord, known: CatalogEntry | undefined, now: number): BestiaryEntry {
  const boss = known?.id ? getBoss(known.id.replace(/_/g, '-')) : undefined
  const firstFound = [
    row.first_found?.where,
    row.first_found?.mode,
    ageLabel(row.first_scanned_at, now),
  ].filter(Boolean)
  // An unfiled sighting is saved under its token ("glimmer_moth").
  const sighting = row.name.replace(/_/g, ' ').trim()

  return {
    name: known?.name ?? (row.catalogued ? row.name : sighting.charAt(0).toUpperCase() + sighting.slice(1)),
    rarity: known?.rarity,
    notes: known?.notes ?? boss?.tagline,
    scans: row.scan_count,
    defeated: row.defeated_count ?? 0,
    // "Type" is left out, as in game: the entry's name says it.
    facts: (row.facts ?? []).filter(([label]) => label !== 'Type'),
    finds: Object.values(row.finds ?? {})
      .sort((a, b) => b.rank - a.rank || b.count - a.count)
      .map((find) => `${find.name} ×${find.count.toLocaleString('en-US')}${find.best ? ` (${find.best})` : ''}`),
    firstFound: firstFound.length ? firstFound.join(' · ') : undefined,
    specimens: Object.values(row.specimens ?? {})
      .sort((a, b) => b.last_scanned_at - a.last_scanned_at)
      .map((specimen) => specimen.name),
    href: boss ? `/bosses/${boss.id}` : undefined,
  }
}

const byName = (a: BestiaryTile, b: BestiaryTile) =>
  (a.entry?.name ?? '').localeCompare(b.entry?.name ?? '', 'en', { sensitivity: 'base' })

/** The page for a player's record; every entry is locked for an empty one. */
export function buildBestiaryView(stored: BestiaryRecord, now = Date.now() / 1000): BestiaryView {
  const record = renameEntries(stored, RENAMED)
  const resolved = new Map<number, ScanRecord>()
  const unfiled: BestiaryTile[] = []
  for (const [id, row] of Object.entries(record)) {
    const index = catalogIndex(id)
    if (index !== undefined) {
      resolved.set(index, row)
    } else {
      unfiled.push({
        key: `u${unfiled.length}`,
        image: picture(catalog.unfiled.icon),
        entry: entryFor(row, undefined, now),
      })
    }
  }

  // Within a section: what the player has resolved, by name, then the rest
  // in catalog order.
  const sections: BestiarySection[] = catalog.categories.map(({ id, label }) => {
    const seen: BestiaryTile[] = []
    const locked: BestiaryTile[] = []
    ENTRIES.forEach((entry, index) => {
      if (entry.category !== id) return
      const tile = { key: String(index), race: entry.race }
      const row = resolved.get(index)
      if (row) seen.push({ ...tile, image: picture(entry.icon), entry: entryFor(row, entry, now) })
      else locked.push({ ...tile, image: picture(entry.silhouette), hint: entry.hint })
    })
    return { id, label, seen: seen.length, total: seen.length + locked.length, tiles: [...seen.sort(byName), ...locked] }
  })
  if (unfiled.length) {
    sections.push({
      id: UNFILED,
      label: catalog.unfiled.label,
      seen: unfiled.length,
      total: unfiled.length,
      tiles: unfiled.sort(byName),
    })
  }

  const rows = Object.values(record)
  const scans = rows.reduce((sum, row) => sum + row.scan_count, 0)
  const places = rows.reduce((sum, row) => sum + Object.keys(row.specimens ?? {}).length, 0)
  const stats: string[] = []
  if (scans) stats.push(plural(scans, 'scan'))
  if (places) stats.push(plural(places, 'named place'))
  if (unfiled.length) stats.push(`${unfiled.length} unfiled`)

  return {
    sections: sections.filter((section) => section.total > 0),
    races: catalog.races,
    discovered: resolved.size,
    total: BESTIARY_TOTAL,
    stats,
  }
}
