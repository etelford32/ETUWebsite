/** What /bestiary sends to the browser. Safe to import on either side. */

export interface BestiaryTile {
  /** Position in the game's catalog; says nothing about the entry. */
  key: string
  race?: string
  image: string
  /** The one line a player gets about an entry they haven't resolved. */
  hint?: string
  /** Absent while the entry is locked. Nothing else about it is sent then. */
  entry?: BestiaryEntry
}

export interface BestiaryEntry {
  name: string
  rarity?: string
  notes?: string
  scans: number
  defeated: number
  /** What the last scan measured, as label and value. */
  facts: [string, string][]
  /** Ores found in it: "copper ×12 (rich)". */
  finds: string[]
  /** "Sol · Survival · 3d ago" */
  firstFound?: string
  /** Named places scanned under this entry, newest first. */
  specimens: string[]
  /** The boss's page on the site, when it has one. */
  href?: string
}

export interface BestiarySection {
  id: string
  label: string
  seen: number
  total: number
  tiles: BestiaryTile[]
}

export interface BestiaryView {
  sections: BestiarySection[]
  races: { id: string; label: string }[]
  discovered: number
  total: number
  /** "41 scans", "6 named places", "2 unfiled" */
  stats: string[]
}
