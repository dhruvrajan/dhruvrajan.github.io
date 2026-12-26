/**
 * Expand compact AI workout entries (setCount) into per-set rows.
 * Also accepts a legacy fully-expanded "sets" array.
 */
import { canonicalExerciseName } from './fitness-exercises';
import type { ParsedSet, SetKind } from './fitness-parse-types';

const MAX_SET_COUNT = 30;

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

function rowToSet(rec: Record<string, unknown>): ParsedSet | null {
  const exerciseName =
    canonicalExerciseName(rec['exerciseName'] ?? rec['n'] ?? rec['name']) ||
    asText(rec['exerciseName'] ?? rec['n'] ?? rec['name']);
  if (!exerciseName) return null;

  const weightUnitRaw = rec['weightUnit'] ?? rec['u'];
  const weightUnit =
    weightUnitRaw === 'kg' || weightUnitRaw === 'lb' ? weightUnitRaw : null;
  const distanceUnitRaw = rec['distanceUnit'];
  const distanceUnit =
    distanceUnitRaw === 'mi' || distanceUnitRaw === 'km' || distanceUnitRaw === 'm'
      ? distanceUnitRaw
      : null;

  const weight = numOrNull(rec['weight'] ?? rec['w']);
  return {
    exerciseName,
    setKind: asSetKind(rec['setKind'] ?? rec['k']),
    reps: numOrNull(rec['reps'] ?? rec['r']),
    weight,
    weightUnit: weightUnit ?? (weight != null ? 'lb' : null),
    distance: numOrNull(rec['distance'] ?? rec['d']),
    distanceUnit,
    durationSec: intOrNull(rec['durationSec'] ?? rec['sec']),
    rpe: numOrNull(rec['rpe']),
    notes: asText(rec['notes']),
  };
}

function setCountFrom(rec: Record<string, unknown>): number {
  const raw = rec['setCount'] ?? rec['sets'] ?? rec['sc'] ?? rec['count'];
  // Avoid treating an array "sets" field as a count.
  if (Array.isArray(raw)) return 1;
  const n = intOrNull(raw);
  if (n == null || n < 1) return 1;
  return Math.min(n, MAX_SET_COUNT);
}

/**
 * Turn AI JSON into expanded ParsedSet rows.
 * Prefers compact `entries` with setCount; falls back to expanded `sets`.
 */
export function expandWorkoutSets(json: unknown): ParsedSet[] {
  if (!json || typeof json !== 'object') return [];
  const root = json as Record<string, unknown>;

  const entries = Array.isArray(root['entries'])
    ? root['entries']
    : Array.isArray(root['lifts'])
      ? root['lifts']
      : null;

  if (entries) {
    const out: ParsedSet[] = [];
    for (const item of entries) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const base = rowToSet(rec);
      if (!base) continue;
      const count = setCountFrom(rec);
      for (let i = 0; i < count; i++) {
        out.push({ ...base });
      }
    }
    return out;
  }

  // Legacy: already-expanded sets array (no setCount expansion).
  const sets = root['sets'];
  if (!Array.isArray(sets)) return [];
  const out: ParsedSet[] = [];
  for (const item of sets) {
    if (!item || typeof item !== 'object') continue;
    const base = rowToSet(item as Record<string, unknown>);
    if (!base) continue;
    // If a legacy row still carries setCount, expand it.
    const count = setCountFrom(item as Record<string, unknown>);
    // setCountFrom defaults to 1; only expand when explicitly > 1 OR field present.
    const rec = item as Record<string, unknown>;
    const hasCount =
      rec['setCount'] != null ||
      (typeof rec['sets'] === 'number' || typeof rec['sets'] === 'string') ||
      rec['sc'] != null ||
      rec['count'] != null;
    const expandTo = hasCount ? count : 1;
    for (let i = 0; i < expandTo; i++) {
      out.push({ ...base });
    }
  }
  return out;
}
