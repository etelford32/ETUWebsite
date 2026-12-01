/**
 * REPORT-01: bug reports (F1) and crash digests the game posts to
 * /api/game/report. The crash fields are the game's
 * src/etu/telemetry/crash_digest.py output, sent as-is.
 *
 * The game already scrubs what it sends; scrubText() runs again here so a
 * client bug can't put a player's paths, e-mail or Steam ID in the table.
 */

export const REPORT_KINDS = ['problem', 'crash', 'native_crash'] as const
export type ReportKind = (typeof REPORT_KINDS)[number]

export const REPORT_LIMITS = {
  bodyBytes: 16 * 1024,
  note: 500,
  message: 600,
  frames: 16,
  frame: 300,
  consoleLines: 60,
  consoleLine: 300,
  stateBytes: 4 * 1024,
} as const

export interface GameReport {
  report_id: string
  kind: ReportKind
  install_id: string | null
  note: string | null
  error: string | null
  message: string | null
  where: string | null
  frames: string[]
  fingerprint: string | null
  cause: string | null
  state: Record<string, unknown> | null
  console_tail: string[]
  mode: string | null
  game_version: string | null
  build: string | null
  profile: string | null
  platform: string | null
  submitted_at: string | null
}

export type ReportParse = { ok: true; report: GameReport } | { ok: false; error: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TOKEN = /^[A-Za-z0-9_.:\-]{1,40}$/
const FINGERPRINT = /^[0-9a-f]{6,64}$/i
const INT_MAX = 2 ** 31 - 1
const CLOCK_SLACK_MS = 7 * 24 * 60 * 60 * 1000

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g
const STEAM_ID = /\b7656119\d{10}\b/g
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g
const WIN_USER = /\b[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\\\s'"]+/gi
const POSIX_USER = /\/(?:Users|home)\/[^/\s'"]+/g
const WIN_PATH = /~?(?:[A-Za-z]:)?\\(?:[^\\\s'"<>|:*?]+\\)+([^\\\s'"<>|:*?]*)/g
const POSIX_PATH = /(?<![\w.])~?\/(?:[^/\s'"<>]+\/)+([^/\s'"<>]*)/g
const PACKAGE_ROOTS = ['etu', 'tools', 'tests']

function shortPath(full: string, file: string): string {
  const parts = full.replace(/\\/g, '/').split('/').filter(Boolean)
  for (const root of PACKAGE_ROOTS) {
    const at = parts.lastIndexOf(root)
    if (at >= 0 && at < parts.length - 1) return parts.slice(at).join('/')
  }
  return `<lib>/${file || '?'}`
}

/** Remove what would identify the player's machine or account. */
export function scrubText(value: string, limit: number): string {
  return value
    .replace(EMAIL, '<email>')
    .replace(STEAM_ID, '<steamid>')
    .replace(WIN_USER, '~')
    .replace(POSIX_USER, '~')
    .replace(WIN_PATH, (m, file) => shortPath(m, file))
    .replace(POSIX_PATH, (m, file) => shortPath(m, file))
    .replace(IPV4, '<ip>')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .trim()
    .slice(0, limit)
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const text = (v: unknown, limit: number): string | null => {
  if (typeof v !== 'string') return null
  const s = scrubText(v, limit)
  return s || null
}

const token = (v: unknown): string | null =>
  typeof v === 'string' && TOKEN.test(v.trim()) ? v.trim() : null

/** ETU_SHIP_BUILD_ID: a string ("checkout", a commit hash) or an older numeric build. */
const buildId = (v: unknown): string | null => {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= INT_MAX) return String(v)
  if (typeof v !== 'string') return null
  const s = v.trim().slice(0, 64)
  return /^[A-Za-z0-9_.:+\-]{1,64}$/.test(s) ? s : null
}

const lines = (v: unknown, count: number, limit: number): string[] =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === 'string')
        .slice(-count)
        .map(x => scrubText(x, limit))
    : []

function timestamp(v: unknown, now: number): string | null {
  if (typeof v !== 'string' || v.length > 40) return null
  const t = Date.parse(v)
  if (!Number.isFinite(t) || Math.abs(t - now) > CLOCK_SLACK_MS) return null
  return new Date(t).toISOString()
}

/** Strings inside the state object are scrubbed too; it is dropped if too big. */
function cleanState(v: unknown): Record<string, unknown> | null {
  if (!isObject(v)) return null
  const scrubbed = JSON.parse(JSON.stringify(v), (_k, value) =>
    typeof value === 'string' ? scrubText(value, 300) : value
  )
  const size = new TextEncoder().encode(JSON.stringify(scrubbed)).length
  return size <= REPORT_LIMITS.stateBytes ? scrubbed : { dropped: 'state_too_large', bytes: size }
}

/**
 * Check a request body. report_id and kind must be right, and a problem
 * report needs a note (else 400 bad_request, which the game drops). Every
 * other field is cleaned: scrubbed, cut to its limit, or null.
 */
export function parseReport(body: unknown, now = Date.now()): ReportParse {
  if (!isObject(body) || body.schema !== 1) return { ok: false, error: 'bad_request' }
  if (typeof body.report_id !== 'string' || !UUID.test(body.report_id)) {
    return { ok: false, error: 'bad_request' }
  }
  if (!REPORT_KINDS.includes(body.kind as ReportKind)) return { ok: false, error: 'bad_request' }
  const kind = body.kind as ReportKind

  const err = isObject(body.error) ? body.error : null
  const note = text(body.note, REPORT_LIMITS.note)
  if (kind === 'problem' && !note) return { ok: false, error: 'bad_request' }
  if (kind !== 'problem' && !err) return { ok: false, error: 'bad_request' }

  const installId = typeof body.install_id === 'string' && UUID.test(body.install_id) ? body.install_id.toLowerCase() : null
  const version = typeof body.game_version === 'string' ? body.game_version.trim().slice(0, 20) : ''
  const fingerprint = typeof err?.fingerprint === 'string' && FINGERPRINT.test(err.fingerprint) ? err.fingerprint.toLowerCase() : null

  return {
    ok: true,
    report: {
      report_id: body.report_id.toLowerCase(),
      kind,
      install_id: installId,
      note,
      error: text(err?.error, 120),
      message: text(err?.message, REPORT_LIMITS.message),
      where: text(err?.where, REPORT_LIMITS.frame),
      frames: lines(err?.frames, REPORT_LIMITS.frames, REPORT_LIMITS.frame),
      fingerprint,
      cause: text(err?.cause, 200),
      state: cleanState(body.state),
      console_tail: lines(body.console_tail, REPORT_LIMITS.consoleLines, REPORT_LIMITS.consoleLine),
      mode: token(body.mode),
      game_version: version || null,
      build: buildId(body.build),
      profile: token(body.profile),
      platform: token(body.platform),
      submitted_at: timestamp(body.submitted_at, now),
    },
  }
}
