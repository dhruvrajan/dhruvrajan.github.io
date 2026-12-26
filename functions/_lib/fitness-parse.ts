/**
 * Structure free-text workouts/plans via Cloudflare Workers AI.
 * No heuristic fallback — callers surface errors and keep the original text.
 */
import { extractAiResponseText, extractJsonObject } from '../../shared/fitness-ai-response';
import { canonicalExerciseName } from '../../shared/fitness-exercises';
import type {
  ParsedPlan,
  ParsedSet,
  ParsedWorkout,
  SetKind,
  WorkoutType,
} from '../../shared/fitness-parse-types';

export type { ParsedPlan, ParsedSet, ParsedWorkout };
export { extractAiResponseText, extractJsonObject };

/** Currently supported Workers AI model for workout/plan structuring. */
export const FITNESS_PARSE_MODEL = '@cf/openai/gpt-oss-20b' as const;

export class FitnessParseError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'FitnessParseError';
    this.code = code;
  }
}

const WORKOUT_SYSTEM = `You convert workout logs into JSON. Reply with ONLY valid JSON (no markdown, no commentary).
Schema:
{
  "title": string,
  "notes": string,
  "workoutType": "strength"|"bodyweight"|"crossfit"|"cardio"|"mixed",
  "sets": [
    {
      "exerciseName": string,
      "setKind": "strength"|"bodyweight"|"cardio"|"amrap"|"for_time"|"other",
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
Notation rules (very important):
- "Exercise NxR W" means N sets of R reps at weight W (lb unless kg is written). Example: "Squat 3x8 265" → three strength sets, each reps=8 weight=265 weightUnit="lb".
- "Exercise W x R" or "Exercise WxR" (weight then reps) means one set at that weight/reps. Example: "bench 135x8" → one set reps=8 weight=135.
- Comma-separated weight/reps after an exercise are separate sets: "bench 135x8, 155x5" → two sets.
- Expand multi-set shorthand into one JSON object per set (do not leave "3x8" as a single set).
- Instruction/header lines without lift numbers (e.g. "Save my personal bests", "Warmup", "Day 1") are title or notes — never exercises.
- Default weightUnit to lb when weight is present without a unit. Bodyweight movements omit weight. Cardio may use distance/durationSec.
- Keep exercise names short and normalized (e.g. "Bench Press", "Overhead Press", "Barbell Row").`;

const PLAN_SYSTEM = `You convert workout plans into JSON. Reply with ONLY valid JSON (no markdown, no commentary).
Schema:
{
  "name": string,
  "notes": string,
  "items": [ { "exerciseName": string, "notes": string, "target": string } ]
}
Notation: "Squat 3x8 265" means 3 sets of 8 at 265 lb — put that prescription in "target" (e.g. "3x8 @ 265lb"), not as weight-first.
Instruction/header lines without exercises go in name or notes, not items.
Keep exercise names short and normalized (e.g. "Bench Press", "Pull-Up").`;

function asSetKind(value: unknown): SetKind {
  if (
    value === 'strength' ||
    value === 'bodyweight' ||
    value === 'cardio' ||
    value === 'amrap' ||
    value === 'for_time' ||
    value === 'other'
  ) {
    return value;
  }
  return 'strength';
}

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

function coerceSets(raw: unknown): ParsedSet[] {
  if (!Array.isArray(raw)) return [];
  const out: ParsedSet[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const exerciseName = canonicalExerciseName(rec.exerciseName) || asText(rec.exerciseName);
    if (!exerciseName) continue;
    const weightUnit =
      rec.weightUnit === 'kg' || rec.weightUnit === 'lb' ? rec.weightUnit : null;
    const distanceUnit =
      rec.distanceUnit === 'mi' || rec.distanceUnit === 'km' || rec.distanceUnit === 'm'
        ? rec.distanceUnit
        : null;
    out.push({
      exerciseName,
      setKind: asSetKind(rec.setKind),
      reps: numOrNull(rec.reps),
      weight: numOrNull(rec.weight),
      weightUnit,
      distance: numOrNull(rec.distance),
      distanceUnit,
      durationSec: intOrNull(rec.durationSec),
      rpe: numOrNull(rec.rpe),
      notes: asText(rec.notes),
    });
  }
  return out;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 400) : '';
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function intOrNull(value: unknown): number | null {
  const n = numOrNull(value);
  return n === null ? null : Math.trunc(n);
}

function logParseFailure(kind: string, err: unknown): void {
  const message =
    err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
  console.error(`[fitness-parse] ${kind} failed: ${message}`);
}

async function runAiJson(ai: Ai, system: string, user: string): Promise<unknown> {
  let result: unknown;
  try {
    result = await ai.run(FITNESS_PARSE_MODEL, {
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      max_tokens: 2048,
    });
  } catch (err) {
    logParseFailure('ai.run', err);
    throw new FitnessParseError(
      'ai_unavailable',
      'AI formatting failed. Your text was kept — try Format again, or enter sets manually.',
    );
  }

  const text = extractAiResponseText(result);
  if (!text.trim()) {
    console.error('[fitness-parse] empty AI text; keys=' + summarizeResultKeys(result));
    throw new FitnessParseError(
      'ai_empty',
      'AI returned an empty response. Your text was kept — try Format again.',
    );
  }

  const json = extractJsonObject(text);
  if (json == null || typeof json !== 'object') {
    console.error('[fitness-parse] could not parse JSON from AI text');
    throw new FitnessParseError(
      'ai_invalid_json',
      'AI response was not valid JSON. Your text was kept — try Format again.',
    );
  }
  return json;
}

function summarizeResultKeys(result: unknown): string {
  if (result == null) return 'null';
  if (typeof result !== 'object') return typeof result;
  const keys = Object.keys(result as object).slice(0, 12);
  const response = (result as Record<string, unknown>).response;
  const responseType = response == null ? 'missing' : typeof response;
  const hasChoices = Array.isArray((result as Record<string, unknown>).choices);
  return `keys=${keys.join(',')} responseType=${responseType} hasChoices=${hasChoices}`;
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

  const json = await runAiJson(ai, WORKOUT_SYSTEM, trimmed);
  const rec = json as Record<string, unknown>;
  const sets = coerceSets(rec.sets);
  if (!sets.length) {
    throw new FitnessParseError(
      'ai_no_sets',
      'AI could not find any sets in that text. Your text was kept — edit and try Format again, or enter sets manually.',
    );
  }

  return {
    title: asText(rec.title).slice(0, 120) || sets[0]!.exerciseName,
    notes: asText(rec.notes).slice(0, 2000),
    workoutType: asWorkoutType(rec.workoutType),
    sets,
    source: 'ai',
  };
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

  const json = await runAiJson(ai, PLAN_SYSTEM, trimmed);
  const rec = json as Record<string, unknown>;
  const itemsRaw = Array.isArray(rec.items) ? rec.items : [];
  const items: ParsedPlan['items'] = [];
  for (const item of itemsRaw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const exerciseName = canonicalExerciseName(row.exerciseName) || asText(row.exerciseName);
    if (!exerciseName) continue;
    items.push({
      exerciseName,
      notes: asText(row.notes),
      target: asText(row.target) || exerciseName,
    });
  }
  if (!items.length) {
    throw new FitnessParseError(
      'ai_no_items',
      'AI could not find any plan exercises in that text. Your text was kept — edit and try Format again.',
    );
  }

  return {
    name: asText(rec.name).slice(0, 120) || items[0]!.exerciseName,
    notes: asText(rec.notes).slice(0, 2000),
    items,
    source: 'ai',
  };
}
