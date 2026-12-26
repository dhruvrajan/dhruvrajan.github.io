/**
 * Shared types for fitness free-text → structured workout/plan parsing.
 */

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
  source: 'ai';
}

export interface ParsedPlan {
  name: string;
  notes: string;
  items: Array<{ exerciseName: string; notes?: string; target?: string }>;
  source: 'ai';
}
