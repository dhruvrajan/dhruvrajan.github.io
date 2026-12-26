/**
 * Structure free-text workouts/plans via Cloudflare Workers AI.
 * No heuristic fallback — callers surface errors and keep the original text.
 */
import {
  extractAiResponseText,
  extractJsonObject,
  isTruncatedAiResult,
} from '../../shared/fitness-ai-response';
import { canonicalExerciseName } from '../../shared/fitness-exercises';
import { expandWorkoutSets } from '../../shared/fitness-parse-expand';
import type {
  ParsedPlan,
  ParsedSet,
  ParsedWorkout,
  WorkoutType,
} from '../../shared/fitness-parse-types';

export type { ParsedPlan, ParsedSet, ParsedWorkout };
export { extractAiResponseText, extractJsonObject, expandWorkoutSets };

/** Currently supported Workers AI model for workout/plan structuring. */
export const FITNESS_PARSE_MODEL = '@cf/openai/gpt-oss-20b' as const;

/** Retries on empty / truncated / invalid JSON / empty parse results. */
export const FITNESS_PARSE_MAX_ATTEMPTS = 3;

export class FitnessParseError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'FitnessParseError';
    this.code = code;
  }
}

const WORKOUT_SYSTEM = `You convert workout logs into compact JSON. Reply with ONLY valid JSON (no markdown, no commentary).
Schema:
{
  "title": string,
  "notes": string,
  "workoutType": "strength"|"bodyweight"|"crossfit"|"cardio"|"mixed",
  "entries": [
    {
      "exerciseName": string,
      "setKind": "strength"|"bodyweight"|"cardio"|"amrap"|"for_time"|"other",
      "setCount": number,
      "reps": number|null,
      "weight": number|null,
      "weightUnit": "lb"|"kg"|null,
      "distance": number|null,
      "distanceUnit": "mi"|"km"|"m"|null,
      "durationSec": number|null,
      "rpe": number|null,
      "notes": string
    }
  ]
}
CRITICAL compactness rule: do NOT expand sets. One prescription → one entry with setCount.
Notation:
- "Squat 3x8 265" → one entry: exerciseName="Squat", setCount=3, reps=8, weight=265, weightUnit="lb".
- "bench 135x8, 155x5" → two entries (setCount 1 each) for 135/8 and 155/5.
- "10 pull-ups" → setCount=1, reps=10, weight=null, setKind="bodyweight".
- Header/instruction lines without numbers (e.g. "Save my personal bests") go in title/notes only — never entries.
Default weightUnit to "lb" when weight is present without a unit. Keep names short ("Bench Press", "Overhead Press").
Omit null optional fields when possible. Return the COMPLETE JSON object.`;

const PLAN_SYSTEM = `You convert workout plans into JSON. Reply with ONLY valid JSON (no markdown, no commentary).
Schema:
{
  "name": string,
  "notes": string,
  "items": [ { "exerciseName": string, "notes": string, "target": string } ]
}
Notation: "Squat 3x8 265" means 3 sets of 8 at 265 lb — put that in "target" (e.g. "3x8 @ 265lb").
Instruction/header lines without exercises go in name or notes, not items.
Keep exercise names short and normalized. Return the COMPLETE JSON object.`;

const RETRY_HINT =
  'Previous reply was incomplete or invalid. Reply again with ONLY complete valid JSON using the required schema. For workouts use compact entries with setCount (never expand identical sets).';

function asWorkoutType(value: unknown): WorkoutType {
  if (
    value === 'strength' ||
    value === 'bodyweight' ||
    value === 'crossfit' ||
    value === 'cardio' ||
    value === 'mixed'
  ) {
    return value;
  }
  return 'mixed';
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 400) : '';
}

function logParseFailure(kind: string, err: unknown): void {
  const message =
    err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
  console.error(`[fitness-parse] ${kind} failed: ${message}`);
}

function summarizeResultKeys(result: unknown): string {
  if (result == null) return 'null';
  if (typeof result !== 'object') return typeof result;
  const keys = Object.keys(result as object).slice(0, 12);
  const response = (result as Record<string, unknown>)['response'];
  const responseType = response == null ? 'missing' : typeof response;
  const hasChoices = Array.isArray((result as Record<string, unknown>)['choices']);
  return `keys=${keys.join(',')} responseType=${responseType} hasChoices=${hasChoices}`;
}

type AiJsonOk = { ok: true; json: unknown };
type AiJsonFail = { ok: false; code: string; message: string; retryable: boolean };

async function runAiJsonOnce(
  ai: Ai,
  system: string,
  user: string,
): Promise<AiJsonOk | AiJsonFail> {
  let result: unknown;
  try {
    result = await ai.run(FITNESS_PARSE_MODEL, {
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      max_tokens: 4096,
      // Keep reasoning short so completion tokens are available for full JSON.
      reasoning_effort: 'low',
    });
  } catch (err) {
    logParseFailure('ai.run', err);
    return {
      ok: false,
      code: 'ai_unavailable',
      message:
        'AI formatting failed. Your text was kept — try Format again, or enter sets manually.',
      retryable: true,
    };
  }

  const text = extractAiResponseText(result);
  if (!text.trim()) {
    console.error('[fitness-parse] empty AI text; ' + summarizeResultKeys(result));
    return {
      ok: false,
      code: 'ai_empty',
      message: 'AI returned an empty response. Your text was kept — try Format again.',
      retryable: true,
    };
  }

  if (isTruncatedAiResult(result, text)) {
    console.error('[fitness-parse] truncated AI JSON');
    return {
      ok: false,
      code: 'ai_truncated',
      message:
        'AI response was cut off. Your text was kept — try Format again.',
      retryable: true,
    };
  }

  const json = extractJsonObject(text);
  if (json == null || typeof json !== 'object') {
    console.error('[fitness-parse] could not parse JSON from AI text');
    return {
      ok: false,
      code: 'ai_invalid_json',
      message:
        'AI response was not valid JSON. Your text was kept — try Format again.',
      retryable: true,
    };
  }
  return { ok: true, json };
}

export async function parseWorkoutText(
  text: string,
  ai: Ai | undefined,
): Promise<ParsedWorkout> {
  const trimmed = text.trim().slice(0, 8000);
  if (!trimmed) {
    throw new FitnessParseError('empty', 'text is required');
  }
  if (!ai) {
    throw new FitnessParseError(
      'ai_missing',
      'AI formatting is unavailable right now. Your text was kept — try again later, or enter sets manually.',
    );
  }

  let lastNoSets: FitnessParseError | null = null;
  for (let attempt = 1; attempt <= FITNESS_PARSE_MAX_ATTEMPTS; attempt++) {
    const prompt =
      attempt === 1
        ? trimmed
        : `${trimmed}\n\n${RETRY_HINT} Include every lift with the correct setCount.`;
    let json: unknown;
    try {
      // Inner retries handle truncation/invalid JSON; outer loop handles empty sets.
      json = await runAiJsonOnce(ai, WORKOUT_SYSTEM, prompt).then((r) => {
        if (r.ok) return r.json;
        throw new FitnessParseError(r.code, r.message);
      });
    } catch (err) {
      if (err instanceof FitnessParseError && err.code !== 'empty') {
        // Retry truncated/invalid inside the outer loop as well.
        if (
          attempt < FITNESS_PARSE_MAX_ATTEMPTS &&
          (err.code === 'ai_truncated' ||
            err.code === 'ai_invalid_json' ||
            err.code === 'ai_empty' ||
            err.code === 'ai_unavailable')
        ) {
          console.error(
            `[fitness-parse] workout attempt ${attempt}/${FITNESS_PARSE_MAX_ATTEMPTS} code=${err.code}`,
          );
          lastNoSets = err;
          continue;
        }
      }
      throw err;
    }

    const rec = json as Record<string, unknown>;
    const sets = expandWorkoutSets(json);
    if (!sets.length) {
      lastNoSets = new FitnessParseError(
        'ai_no_sets',
        'AI could not find any sets in that text. Your text was kept — edit and try Format again, or enter sets manually.',
      );
      console.error(
        `[fitness-parse] workout attempt ${attempt}/${FITNESS_PARSE_MAX_ATTEMPTS} code=ai_no_sets`,
      );
      continue;
    }

    return {
      title: asText(rec['title']).slice(0, 120) || sets[0]!.exerciseName,
      notes: asText(rec['notes']).slice(0, 2000),
      workoutType: asWorkoutType(rec['workoutType']),
      sets,
      source: 'ai',
    };
  }

  throw (
    lastNoSets ||
    new FitnessParseError(
      'ai_no_sets',
      'AI could not find any sets in that text. Your text was kept — edit and try Format again, or enter sets manually.',
    )
  );
}

export async function parsePlanText(text: string, ai: Ai | undefined): Promise<ParsedPlan> {
  const trimmed = text.trim().slice(0, 8000);
  if (!trimmed) {
    throw new FitnessParseError('empty', 'text is required');
  }
  if (!ai) {
    throw new FitnessParseError(
      'ai_missing',
      'AI formatting is unavailable right now. Your text was kept — try again later, or enter the plan manually.',
    );
  }

  let lastFail: FitnessParseError | null = null;
  for (let attempt = 1; attempt <= FITNESS_PARSE_MAX_ATTEMPTS; attempt++) {
    const prompt =
      attempt === 1
        ? trimmed
        : `${trimmed}\n\n${RETRY_HINT} Include every plan exercise.`;
    let json: unknown;
    try {
      json = await runAiJsonOnce(ai, PLAN_SYSTEM, prompt).then((r) => {
        if (r.ok) return r.json;
        throw new FitnessParseError(r.code, r.message);
      });
    } catch (err) {
      if (
        err instanceof FitnessParseError &&
        attempt < FITNESS_PARSE_MAX_ATTEMPTS &&
        (err.code === 'ai_truncated' ||
          err.code === 'ai_invalid_json' ||
          err.code === 'ai_empty' ||
          err.code === 'ai_unavailable')
      ) {
        console.error(
          `[fitness-parse] plan attempt ${attempt}/${FITNESS_PARSE_MAX_ATTEMPTS} code=${err.code}`,
        );
        lastFail = err;
        continue;
      }
      throw err;
    }

    const rec = json as Record<string, unknown>;
    const itemsRaw = Array.isArray(rec['items']) ? rec['items'] : [];
    const items: ParsedPlan['items'] = [];
    for (const item of itemsRaw) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const exerciseName =
        canonicalExerciseName(row['exerciseName']) || asText(row['exerciseName']);
      if (!exerciseName) continue;
      items.push({
        exerciseName,
        notes: asText(row['notes']),
        target: asText(row['target']) || exerciseName,
      });
    }
    if (!items.length) {
      lastFail = new FitnessParseError(
        'ai_no_items',
        'AI could not find any plan exercises in that text. Your text was kept — edit and try Format again.',
      );
      console.error(
        `[fitness-parse] plan attempt ${attempt}/${FITNESS_PARSE_MAX_ATTEMPTS} code=ai_no_items`,
      );
      continue;
    }

    return {
      name: asText(rec['name']).slice(0, 120) || items[0]!.exerciseName,
      notes: asText(rec['notes']).slice(0, 2000),
      items,
      source: 'ai',
    };
  }

  throw (
    lastFail ||
    new FitnessParseError(
      'ai_no_items',
      'AI could not find any plan exercises in that text. Your text was kept — edit and try Format again.',
    )
  );
}
