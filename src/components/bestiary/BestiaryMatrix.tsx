'use client'

import { useMemo, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import type { BestiarySection, BestiaryTile, BestiaryView } from '@/lib/bestiary/types'

const ALL = 'all'
const LOCKED_TITLE = '???'

/** The matrix from the game's bestiary: a tab per race, a section per kind. */
export default function BestiaryMatrix({ view }: { view: BestiaryView }) {
  const [race, setRace] = useState(ALL)
  // Null until the player picks one: a wide screen then shows the first they
  // have resolved, a narrow one leaves the panel closed.
  const [picked, setPicked] = useState<string | null>(null)

  const sections = useMemo(() => {
    if (race === ALL) return view.sections
    return view.sections
      .map((section) => {
        const tiles = section.tiles.filter((tile) => tile.race === race)
        return { ...section, tiles, seen: tiles.filter((tile) => tile.entry).length, total: tiles.length }
      })
      .filter((section) => section.total > 0)
  }, [view.sections, race])

  const tiles = sections.flatMap((section) => section.tiles.map((tile) => ({ tile, section })))
  const chosen = tiles.find(({ tile }) => tile.key === picked)
  const shown = chosen ?? tiles.find(({ tile }) => tile.entry) ?? tiles[0]

  return (
    <section className="mx-auto max-w-7xl px-4 pb-20 lg:px-6">
      <div className="mb-8 flex flex-wrap gap-2" role="group" aria-label="Race">
        {[{ id: ALL, label: 'All' }, ...view.races].map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={race === id}
            onClick={() => setRace(id)}
            className={`rounded-full border px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.16em] transition-all ${
              race === id
                ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                : 'border-white/10 bg-white/[0.03] text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid items-start gap-8 lg:grid-cols-[1fr_360px]">
        <div className="space-y-8">
          {sections.map((section) => (
            <div key={section.id}>
              <h2 className="mb-3 flex items-baseline justify-between gap-4 border-b border-white/10 pb-2 font-display text-sm font-semibold uppercase tracking-[0.16em] text-slate-200">
                {section.label}
                <span className="font-mono text-xs tracking-normal text-cyan-300">
                  {section.seen} / {section.total}
                </span>
              </h2>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-2">
                {section.tiles.map((tile) => (
                  <li key={tile.key}>
                    <Tile
                      tile={tile}
                      picked={tile.key === chosen?.tile.key}
                      shown={tile.key === shown?.tile.key}
                      onPick={() => setPicked(tile.key)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {shown && (
          <aside
            aria-live="polite"
            className={`fixed inset-x-0 bottom-0 z-40 max-h-[60vh] overflow-y-auto border-t border-cyan-400/30 bg-deep-900/95 p-5 backdrop-blur lg:sticky lg:top-24 lg:z-auto lg:block lg:max-h-[calc(100vh-8rem)] lg:rounded-2xl lg:border lg:border-white/10 lg:bg-white/[0.03] ${
              chosen ? 'block' : 'hidden'
            }`}
          >
            <button
              type="button"
              onClick={() => setPicked(null)}
              className="absolute right-3 top-3 rounded-full border border-white/15 px-3 py-1 text-xs text-slate-300 hover:text-white lg:hidden"
            >
              Close
            </button>
            <Card tile={shown.tile} section={shown.section} />
          </aside>
        )}
      </div>
    </section>
  )
}

function Tile({ tile, picked, shown, onPick }: { tile: BestiaryTile; picked: boolean; shown: boolean; onPick: () => void }) {
  const name = tile.entry?.name
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={picked}
      aria-label={name ?? `Not resolved. ${tile.hint ?? ''}`.trim()}
      title={name ?? LOCKED_TITLE}
      className={`flex aspect-square w-full items-center justify-center rounded-lg border transition-colors ${
        name ? 'border-white/15 bg-white/[0.05] hover:border-cyan-400/60' : 'border-white/[0.06] bg-white/[0.015] hover:border-white/25'
      } ${picked ? '!border-cyan-300' : ''} ${shown ? 'lg:!border-cyan-300' : ''}`}
    >
      <Image src={tile.image} alt="" width={128} height={128} unoptimized className="h-[82%] w-[82%] object-contain" />
    </button>
  )
}

function Card({ tile, section }: { tile: BestiaryTile; section: BestiarySection }) {
  const { entry } = tile
  const counts = entry
    ? [
        entry.rarity,
        entry.scans > 0 && `${entry.scans.toLocaleString('en-US')} scan${entry.scans === 1 ? '' : 's'}`,
        entry.defeated > 0 && `Defeated ×${entry.defeated.toLocaleString('en-US')}`,
      ].filter(Boolean)
    : []

  return (
    <div className="flex gap-4 lg:block">
      <Image
        src={tile.image}
        alt=""
        width={128}
        height={128}
        unoptimized
        className="h-20 w-20 shrink-0 object-contain lg:mx-auto lg:mb-4 lg:h-32 lg:w-32"
      />
      <div className="min-w-0 flex-1 pr-12 lg:pr-0">
        <div className="text-xs uppercase tracking-[0.16em] text-slate-400">{section.label}</div>
        <h3 className="mt-1 break-words font-display text-xl font-bold text-white">{entry?.name ?? LOCKED_TITLE}</h3>
        {counts.length > 0 && <p className="mt-1 text-sm text-cyan-300 first-letter:uppercase">{counts.join(' · ')}</p>}
        <p className="mt-3 leading-relaxed text-slate-300">{entry ? entry.notes : tile.hint}</p>

        {entry && (
          <dl className="mt-4 space-y-3 text-sm">
            {entry.facts.length > 0 && (
              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                {entry.facts.map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-slate-500">{label}</dt>
                    <dd className="font-mono text-slate-200">{value}</dd>
                  </div>
                ))}
              </div>
            )}
            <Line label="Ores found" text={entry.finds.join(', ')} />
            <Line label="First found" text={entry.firstFound} />
            <Line label="Scanned" text={entry.specimens.join(', ')} />
          </dl>
        )}
        {entry?.href && (
          <Link href={entry.href} className="mt-4 inline-block text-sm text-cyan-300 underline-offset-4 hover:underline">
            Boss page
          </Link>
        )}
      </div>
    </div>
  )
}

function Line({ label, text }: { label: string; text?: string }) {
  if (!text) return null
  return (
    <div>
      <dt className="text-slate-500">{label}</dt>
      <dd className="break-words text-slate-200">{text}</dd>
    </div>
  )
}
