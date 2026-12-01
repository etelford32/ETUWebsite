/**
 * SURVEY-01: the game over survey the game posts to /api/game/survey.
 *
 * Mirrors the game's src/etu/survey/contracts.py. Three optional,
 * click-only questions; a response carries at least one answer.
 */

export const SURVEY_QUESTIONS = {
  rating: ['1', '2', '3', '4', '5'],
  difficulty: ['too_easy', 'just_right', 'too_hard'],
  play_again: ['yes', 'maybe', 'no'],
} as const

export type SurveyKey = keyof typeof SURVEY_QUESTIONS

export interface SurveyResponse {
  response_id: string
  rating: number | null
  difficulty: string | null
  play_again: string | null
  submitted_at: string | null
  run_id: string | null
  mode: string | null
  score: number | null
  game_version: string | null
  build: number | null
  profile: string | null
  platform: string | null
}

export type SurveyParse = { ok: true; response: SurveyResponse } | { ok: false; error: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TOKEN = /^[A-Za-z0-9_.:\-]{1,40}$/
const INT_MAX = 2 ** 31 - 1
// A game clock can be off; accept a week either side of the server's.
const CLOCK_SLACK_MS = 7 * 24 * 60 * 60 * 1000

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Optional metadata is cleaned, never a reason to refuse an answer. */
function token(v: unknown): string | null {
  return typeof v === 'string' && TOKEN.test(v.trim()) ? v.trim() : null
}

function whole(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isInteger(v)) return null
  return Math.max(0, Math.min(v, INT_MAX))
}

function timestamp(v: unknown, now: number): string | null {
  if (typeof v !== 'string' || v.length > 40) return null
  const t = Date.parse(v)
  if (!Number.isFinite(t) || Math.abs(t - now) > CLOCK_SLACK_MS) return null
  return new Date(t).toISOString()
}

/**
 * Check a request body. The answers and response_id must be exactly right
 * (else `bad_answers` / `bad_request`, which the game drops without retrying);
 * the metadata around them is cleaned to null when it is malformed.
 */
export function parseSurvey(body: unknown, now = Date.now()): SurveyParse {
  if (!isObject(body)) return { ok: false, error: 'bad_request' }
  if (body.schema !== 1) return { ok: false, error: 'bad_request' }
  if (typeof body.response_id !== 'string' || !UUID.test(body.response_id)) {
    return { ok: false, error: 'bad_request' }
  }

  const answers = body.answers
  if (!isObject(answers)) return { ok: false, error: 'bad_answers' }
  const keys = Object.keys(answers)
  if (keys.length === 0) return { ok: false, error: 'bad_answers' }
  for (const key of keys) {
    const allowed = (SURVEY_QUESTIONS as Record<string, readonly string[]>)[key]
    const value = answers[key]
    if (!allowed || typeof value !== 'string' || !allowed.includes(value)) {
      return { ok: false, error: 'bad_answers' }
    }
  }

  const runId = typeof body.run_id === 'string' && UUID.test(body.run_id) ? body.run_id.toLowerCase() : null
  const version = typeof body.game_version === 'string' ? body.game_version.trim().slice(0, 20) : ''

  return {
    ok: true,
    response: {
      response_id: body.response_id.toLowerCase(),
      rating: typeof answers.rating === 'string' ? Number(answers.rating) : null,
      difficulty: (answers.difficulty as string | undefined) ?? null,
      play_again: (answers.play_again as string | undefined) ?? null,
      submitted_at: timestamp(body.submitted_at, now),
      run_id: runId,
      mode: token(body.mode),
      score: whole(body.score),
      game_version: version || null,
      build: whole(body.build),
      profile: token(body.profile),
      platform: token(body.platform),
    },
  }
}
