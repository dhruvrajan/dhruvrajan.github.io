/**
 * Structure free-text workouts/plans via Workers AI, with a local fallback parser.
 */
import { canonicalExerciseName } from '../../shared/fitness-exercises';
import {
  fallbackParsePlan,
  fallbackParseWorkout,
  type ParsedPlan,
  type ParsedSet,
  type ParsedWorkout,
  type SetKind,
  type WorkoutType,
} from '../../shared/fitness-parse-fallback';

export type { ParsedPlan, ParsedSet, ParsedWorkout };

const WORKOUT_SYSTEM = `You convert workout logs into JSON. Reply with ONLY valid JSON (no markdown).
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
Rules: default weightUnit to lb when weight is present without a unit. Expand each set separately (135x8, 155x5 becomes two sets). Bodyweight movements omit weight. Cardio may use distance/durationSec.`;

const PLAN_SYSTEM = `You convert workout plans into JSON. Reply with ONLY valid JSON (no markdown).
Schema:
{
  "name": string,
  "notes": string,
  "items": [ { "exerciseName": string, "notes": string, "target": string } ]
}
Keep exercise names short and normalized (e.g. "Bench Press", "Pull-Up").`;

function extractJsonObject(text: string): unknown | null {
  const trimmed = text.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fence ? fence[1]!.trim() : trimmed;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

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

async function runAiJson(
  ai: Ai,
  system: string,
  user: string,
): Promise<unknown | null> {
  try {
    const result = (await ai.run('@cf/meta/llama-3.1-8b-instruct', {
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      max_tokens: 1200,
    })) as { response?: string };
    const text = typeof result?.response === 'string' ? result.response : '';
    return extractJsonObject(text);
  } catch {
    return null;
  }
}

export { fallbackParsePlan, fallbackParseWorkout };

export async function parseWorkoutText(
  text: string,
  ai: Ai | undefined,
): Promise<ParsedWorkout> {
  const trimmed = text.trim().slice(0, 8000);
  if (!trimmed) {
    return { title: '', notes: '', workoutType: 'mixed', sets: [], source: 'fallback' };
  }

  if (ai) {
    const json = await runAiJson(ai, WORKOUT_SYSTEM, trimmed);
    if (json && typeof json === 'object') {
      const rec = json as Record<string, unknown>;
      const sets = coerceSets(rec.sets);
      if (sets.length) {
        return {
          title: asText(rec.title).slice(0, 120) || sets[0]!.exerciseName,
          notes: asText(rec.notes).slice(0, 2000),
          workoutType: asWorkoutType(rec.workoutType),
          sets,
          source: 'ai',
        };
      }
    }
  }

  return fallbackParseWorkout(trimmed);
}

export async function parsePlanText(
  text: string,
  ai: Ai | undefined,
): Promise<ParsedPlan> {
  const trimmed = text.trim().slice(0, 8000);
  if (!trimmed) {
    return { name: '', notes: '', items: [], source: 'fallback' };
  }

  if (ai) {
    const json = await runAiJson(ai, PLAN_SYSTEM, trimmed);
    if (json && typeof json === 'object') {
      const rec = json as Record<string, unknown>;
      const itemsRaw = Array.isArray(rec.items) ? rec.items : [];
      const items: ParsedPlan['items'] = [];
      for (const item of itemsRaw) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        const exerciseName =
          canonicalExerciseName(row.exerciseName) || asText(row.exerciseName);
        if (!exerciseName) continue;
        items.push({
          exerciseName,
          notes: asText(row.notes),
          target: asText(row.target) || exerciseName,
        });
      }
      if (items.length) {
        return {
          name: asText(rec.name).slice(0, 120) || items[0]!.exerciseName,
          notes: asText(rec.notes).slice(0, 2000),
          items,
          source: 'ai',
        };
      }
    }
  }

  return fallbackParsePlan(trimmed);
}
