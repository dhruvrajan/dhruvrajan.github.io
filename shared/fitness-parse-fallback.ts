/**
 * Offline heuristic parser when Workers AI is unavailable.
 */
import { canonicalExerciseName } from './fitness-exercises';

export type WorkoutType = 'strength' | 'bodyweight' | 'crossfit' | 'cardio' | 'mixed';
export type SetKind = 'strength' | 'bodyweight' | 'cardio' | 'amrap' | 'for_time' | 'other';

export interface ParsedSet {
  exerciseName: string;
  setKind: SetKind;
  reps: number | null;
  weight: number | null;
  weightUnit: 'lb' | 'kg' | null;
  distance: number | null;
  distanceUnit: 'mi' | 'km' | 'm' | null;
  durationSec: number | null;
  rpe: number | null;
  notes: string;
}

export interface ParsedWorkout {
  title: string;
  notes: string;
  workoutType: WorkoutType;
  sets: ParsedSet[];
  source: 'ai' | 'fallback';
}

export interface ParsedPlan {
  name: string;
  notes: string;
  items: Array<{ exerciseName: string; notes?: string; target?: string }>;
  source: 'ai' | 'fallback';
}

/** Heuristic parser when Workers AI is unavailable. */
export function fallbackParseWorkout(text: string): ParsedWorkout {
  const raw = text.trim();
  const sets: ParsedSet[] = [];
  const chunks = raw.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);

  for (const chunk of chunks) {
    const cardio = chunk.match(
      /^(.+?)\s+(\d+(?:\.\d+)?)\s*(mi|km|m|miles?|kilometers?)\b(?:\s+in\s+(\d+)(?::(\d{2}))?)?/i,
    );
    if (cardio) {
      const name = canonicalExerciseName(cardio[1]) || cardio[1]!.trim();
      let unit: 'mi' | 'km' | 'm' = 'mi';
      const u = cardio[3]!.toLowerCase();
      if (u.startsWith('km')) unit = 'km';
      else if (u === 'm' || u.startsWith('meter')) unit = 'm';
      let durationSec: number | null = null;
      if (cardio[4]) {
        const mins = Number(cardio[4]);
        const secs = cardio[5] ? Number(cardio[5]) : 0;
        durationSec = mins * 60 + secs;
      }
      sets.push({
        exerciseName: name,
        setKind: 'cardio',
        reps: null,
        weight: null,
        weightUnit: null,
        distance: Number(cardio[2]),
        distanceUnit: unit,
        durationSec,
        rpe: null,
        notes: '',
      });
      continue;
    }

    const bodyweight = chunk.match(/^(\d+)\s+(.+)$/i);
    const weightSets = chunk.match(
      /^(.+?)\s+((?:\d+(?:\.\d+)?(?:\s*(?:lb|lbs|kg|kgs))?\s*x\s*\d+\s*(?:,\s*)?)+)/i,
    );

    if (weightSets) {
      const name = canonicalExerciseName(weightSets[1]) || weightSets[1]!.trim();
      const parts = weightSets[2]!.split(',').map((p) => p.trim()).filter(Boolean);
      for (const part of parts) {
        const m = part.match(/^(\d+(?:\.\d+)?)\s*(lb|lbs|kg|kgs)?\s*x\s*(\d+)$/i);
        if (!m) continue;
        const unit = m[2] && /^kg/i.test(m[2]) ? 'kg' : 'lb';
        sets.push({
          exerciseName: name,
          setKind: 'strength',
          reps: Number(m[3]),
          weight: Number(m[1]),
          weightUnit: unit,
          distance: null,
          distanceUnit: null,
          durationSec: null,
          rpe: null,
          notes: '',
        });
      }
      continue;
    }

    if (bodyweight) {
      const name = canonicalExerciseName(bodyweight[2]) || bodyweight[2]!.trim();
      sets.push({
        exerciseName: name,
        setKind: 'bodyweight',
        reps: Number(bodyweight[1]),
        weight: null,
        weightUnit: null,
        distance: null,
        distanceUnit: null,
        durationSec: null,
        rpe: null,
        notes: '',
      });
      continue;
    }

    const name = canonicalExerciseName(chunk) || chunk;
    sets.push({
      exerciseName: name,
      setKind: 'other',
      reps: null,
      weight: null,
      weightUnit: null,
      distance: null,
      distanceUnit: null,
      durationSec: null,
      rpe: null,
      notes: '',
    });
  }

  let workoutType: WorkoutType = 'mixed';
  if (sets.length && sets.every((s) => s.setKind === 'strength')) workoutType = 'strength';
  else if (sets.length && sets.every((s) => s.setKind === 'bodyweight')) {
    workoutType = 'bodyweight';
  } else if (sets.length && sets.every((s) => s.setKind === 'cardio')) workoutType = 'cardio';

  return {
    title: sets[0]?.exerciseName || 'Workout',
    notes: '',
    workoutType,
    sets,
    source: 'fallback',
  };
}

export function fallbackParsePlan(text: string): ParsedPlan {
  const lines = text
    .split(/\n+/)
    .map((l) => l.replace(/^[-*•\d.\)\s]+/, '').trim())
    .filter(Boolean);
  const items = lines.map((line) => {
    const name = canonicalExerciseName(line) || line;
    return { exerciseName: name, notes: '', target: line };
  });
  return {
    name: items[0]?.exerciseName || 'Plan',
    notes: '',
    items,
    source: 'fallback',
  };
}
