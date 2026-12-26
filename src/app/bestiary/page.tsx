import type { Metadata } from 'next'
import Link from 'next/link'
import Header from '@/components/Header'
import Footer from '@/components/Footer'
import EtuTitle from '@/components/EtuTitle'
import BestiaryMatrix from '@/components/bestiary/BestiaryMatrix'
import { ageLabel, buildBestiaryView } from '@/lib/bestiary/catalog'
import { BestiaryNotConfigured, loadBestiary, type StoredBestiary } from '@/lib/bestiary/store'
import { getSession } from '@/lib/session'
import { createServerClient } from '@/lib/supabaseServer'

export const metadata: Metadata = {
  title: "Cyl's Bestiary | Explore the Universe 2175",
  description:
    'Everything Cyl can scan in Explore the Universe 2175. Sign in to see the ships, creatures, stations and bosses you have resolved so far.',
  alternates: { canonical: '/bestiary' },
}

// The page is one player's own record.
export const dynamic = 'force-dynamic'

type Status = 'signed-out' | 'unavailable' | 'empty' | 'synced'

async function hasSteam(userId: string): Promise<boolean> {
  const { data } = await (createServerClient().from('profiles') as any)
    .select('steam_id')
    .eq('id', userId)
    .maybeSingle()
  return !!data?.steam_id
}

export default async function BestiaryPage() {
  const session = await getSession()
  let status: Status = 'signed-out'
  let stored: StoredBestiary | null = null
  let steamLinked = true

  if (session) {
    try {
      stored = await loadBestiary(session.userId)
      status = stored ? 'synced' : 'empty'
      if (!stored) steamLinked = await hasSteam(session.userId)
    } catch (error) {
      status = 'unavailable'
      if (!(error instanceof BestiaryNotConfigured)) console.error('Bestiary load failed:', error)
    }
  }

  const now = Date.now() / 1000
  const view = buildBestiaryView(stored?.record ?? {}, now)

  return (
    <>
      <Header />

      <main className="min-h-screen bg-deep-900 text-slate-100">
        <section className="mx-auto max-w-7xl px-4 pb-8 pt-12 md:pt-16 lg:px-6">
          <EtuTitle as="h1" text="Cyl's Bestiary" fit preload className="text-4xl md:text-6xl" />

          <div className="mt-6 max-w-2xl text-lg leading-relaxed text-slate-300">
            {status === 'signed-out' && (
              <>
                <p>Everything Cyl can scan in the game. Sign in to see the ones you have resolved.</p>
                <Link href="/login?redirect=/bestiary" className="btn-ghost mt-5">
                  Sign in
                </Link>
              </>
            )}
            {status === 'unavailable' && <p role="alert">Your bestiary can&apos;t be loaded right now. Try again in a little while.</p>}
            {status === 'empty' && (
              <>
                <p>Nothing from the game has reached this account yet.</p>
                {!steamLinked && (
                  <p className="mt-3">
                    The game saves to the account your Steam is linked to, and this one has no Steam linked.{' '}
                    <Link href="/dashboard" className="text-cyan-300 underline underline-offset-4 hover:text-cyan-200">
                      Link Steam
                    </Link>
                  </p>
                )}
              </>
            )}
            {status === 'synced' && stored && (
              <div>
                <p>
                  <span className="font-mono text-2xl text-cyan-300">
                    {view.discovered} / {view.total}
                  </span>{' '}
                  resolved
                </p>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden>
                  <div
                    className="h-full rounded-full bg-cyan-400"
                    style={{ width: `${(100 * view.discovered) / view.total}%` }}
                  />
                </div>
                <p className="mt-3 text-sm text-slate-400">
                  {[...view.stats, `synced ${ageLabel(Date.parse(stored.syncedAt) / 1000, now)}`].join(' · ')}
                </p>
              </div>
            )}
          </div>
        </section>

        <BestiaryMatrix view={view} />
      </main>

      <Footer />
    </>
  )
}
