/**
 * Week boundaries and training summaries for the fitness tracker.
 * Weeks are Monday–Sunday in America/Los_Angeles (DST-aware).
 */
import { toLb, toMeters, type DistanceUnit, type WeightUnit } from './fitness-units';

export const FITNESS_WEEK_TZ = 'America/Los_Angeles';

export type WeekWorkoutType =
  | 'strength'
  | 'bodyweight'
  | 'crossfit'
  | 'cardio'
  | 'mixed';

export interface WeekSetLike {
  exerciseName: string;
  reps: number | null;
  weight: number | null;
  weightUnit: WeightUnit | null;
  distance: number | null;
  distanceUnit: DistanceUnit | null;
  durationSec: number | null;
}

export interface WeekWorkoutLike {
  id: string;
  performedAt: string;
  title: string;
  workoutType: WeekWorkoutType;
  sets: WeekSetLike[];
}

export interface WeekPrLike {
  id: number;
  exerciseName: string;
  workoutId: string;
  prKind: string;
  reps: number | null;
  weight: number | null;
  weightUnit: WeightUnit | null;
  distance: number | null;
  distanceUnit: DistanceUnit | null;
  durationSec: number | null;
  achievedAt: string;
}

export interface WeekBounds {
  /** Monday date in LA, YYYY-MM-DD */
  weekStart: string;
  /** Sunday date in LA, YYYY-MM-DD */
  weekEnd: string;
  /** Inclusive UTC instant for Monday 00:00:00 LA */
  startIso: string;
  /** Exclusive UTC instant for next Monday 00:00:00 LA */
  endIso: string;
}

export interface WeekSummary {
  weekStart: string;
  weekEnd: string;
  startIso: string;
  endIso: string;
  isCurrent: boolean;
  workoutCount: number;
  setCount: number;
  /** Unique exercise names, sorted */
  exercises: string[];
  /** Workout types present that week, sorted */
  activities: WeekWorkoutType[];
  /** Total lifting volume in pounds (weight × reps, kg converted) */
  volumeLb: number;
  /** Total cardio/move distance in meters */
  distanceM: number;
  /** Total logged duration in seconds */
  durationSec: number;
  prCount: number;
}

type LaParts = {
  year: number;
  month: number;
  day: number;
  weekday: string;
  hour: number;
  minute: number;
  second: number;
};

const WEEKDAY_TO_MON_OFFSET: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function ymd(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function getLaParts(date: Date): LaParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: FITNESS_WEEK_TZ,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '0';
  let hour = Number(get('hour'));
  // en-US hour12:false can still emit "24" for midnight in some engines
  if (hour === 24) hour = 0;
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    weekday: get('weekday'),
    hour,
    minute: Number(get('minute')),
    second: Number(get('second')),
  };
}

/** Civil calendar add/subtract days (Gregorian), no timezone. */
export function addCivilDays(
  year: number,
  month: number,
  day: number,
  delta: number,
): { year: number; month: number; day: number } {
  const utc = Date.UTC(year, month - 1, day + delta);
  const d = new Date(utc);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

/**
 * Convert a wall-clock time in America/Los_Angeles to a UTC ISO string.
 * Handles PST/PDT via Intl shortOffset (including DST transition days).
 */
export function laWallTimeToUtcIso(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): string {
  // Guess UTC, read LA offset at that instant, correct. Iterate for DST edges.
  let guess = Date.UTC(year, month - 1, day, hour, minute, second);
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: FITNESS_WEEK_TZ,
      timeZoneName: 'shortOffset',
      hour12: false,
    }).formatToParts(new Date(guess));
    const tz = parts.find((p) => p.type === 'timeZoneName')?.value || 'GMT-8';
    const off = tz.match(/GMT([+-]\d{1,2})(?::?(\d{2}))?/);
    let offsetMin = -8 * 60;
    if (off) {
      const sign = off[1]!.startsWith('-') ? -1 : 1;
      const hours = Math.abs(Number(off[1]));
      const mins = off[2] ? Number(off[2]) : 0;
      offsetMin = sign * (hours * 60 + mins);
    }
    const next = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMin * 60_000;
    if (next === guess) break;
    guess = next;
  }
  return new Date(guess).toISOString();
}

/** Parse YYYY-MM-DD; returns null if invalid. */
export function parseYmd(
  value: string | null | undefined,
): { year: number; month: number; day: number } | null {
  if (!value || typeof value !== 'string') return null;
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Reject impossible civil dates (e.g. 2026-02-31)
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/** Monday YYYY-MM-DD in LA for the week containing `instant`. */
export function weekStartForInstant(instant: Date | string | number): string {
  const date = instant instanceof Date ? instant : new Date(instant);
  const parts = getLaParts(date);
  const offset = WEEKDAY_TO_MON_OFFSET[parts.weekday];
  if (offset === undefined) {
    // Fallback: treat as Monday
    return ymd(parts.year, parts.month, parts.day);
  }
  const mon = addCivilDays(parts.year, parts.month, parts.day, -offset);
  return ymd(mon.year, mon.month, mon.day);
}

/** Bounds for the week containing `instant` (or for an explicit Monday YYYY-MM-DD). */
export function weekBoundsFor(
  instantOrWeekStart: Date | string | number = new Date(),
): WeekBounds {
  let weekStart: string;
  if (typeof instantOrWeekStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(instantOrWeekStart)) {
    const parsed = parseYmd(instantOrWeekStart);
    if (!parsed) {
      return weekBoundsFor(new Date());
    }
    // Snap any date to that week's Monday
    const noonUtcGuess = laWallTimeToUtcIso(parsed.year, parsed.month, parsed.day, 12, 0, 0);
    weekStart = weekStartForInstant(noonUtcGuess);
  } else {
    weekStart = weekStartForInstant(instantOrWeekStart);
  }

  const start = parseYmd(weekStart)!;
  const endDay = addCivilDays(start.year, start.month, start.day, 6);
  const nextMon = addCivilDays(start.year, start.month, start.day, 7);

  return {
    weekStart,
    weekEnd: ymd(endDay.year, endDay.month, endDay.day),
    startIso: laWallTimeToUtcIso(start.year, start.month, start.day, 0, 0, 0),
    endIso: laWallTimeToUtcIso(nextMon.year, nextMon.month, nextMon.day, 0, 0, 0),
  };
}

/** Shift a Monday weekStart by `deltaWeeks` (negative = earlier). */
export function shiftWeekStart(weekStart: string, deltaWeeks: number): string {
  const parsed = parseYmd(weekStart);
  if (!parsed) return weekStartForInstant(new Date());
  const next = addCivilDays(parsed.year, parsed.month, parsed.day, deltaWeeks * 7);
  return ymd(next.year, next.month, next.day);
}

/** True when `iso` falls in [startIso, endIso). */
export function isoInWeek(iso: string, bounds: WeekBounds): boolean {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return false;
  const a = new Date(bounds.startIso).getTime();
  const b = new Date(bounds.endIso).getTime();
  return t >= a && t < b;
}

export function compareYmd(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Aggregate workouts + PRs into a concise week summary. */
export function summarizeWeek(input: {
  bounds: WeekBounds;
  workouts: WeekWorkoutLike[];
  prs?: WeekPrLike[];
  now?: Date | string | number;
}): WeekSummary {
  const { bounds, workouts } = input;
  const now = input.now ?? new Date();
  const currentStart = weekStartForInstant(now);
  const exerciseSet = new Set<string>();
  const activitySet = new Set<WeekWorkoutType>();
  let setCount = 0;
  let volumeLb = 0;
  let distanceM = 0;
  let durationSec = 0;

  for (const w of workouts) {
    activitySet.add(w.workoutType);
    for (const s of w.sets || []) {
      setCount += 1;
      if (s.exerciseName?.trim()) exerciseSet.add(s.exerciseName.trim());
      if (s.weight != null && s.reps != null && s.reps > 0) {
        const lb = toLb(s.weight, s.weightUnit);
        if (lb != null) volumeLb += lb * s.reps;
      }
      if (s.distance != null) {
        const m = toMeters(s.distance, s.distanceUnit);
        if (m != null) distanceM += m;
      }
      if (s.durationSec != null && s.durationSec > 0) {
        durationSec += s.durationSec;
      }
    }
  }

  const prs = input.prs || [];

  return {
    weekStart: bounds.weekStart,
    weekEnd: bounds.weekEnd,
    startIso: bounds.startIso,
    endIso: bounds.endIso,
    isCurrent: bounds.weekStart === currentStart,
    workoutCount: workouts.length,
    setCount,
    exercises: [...exerciseSet].sort((a, b) => a.localeCompare(b)),
    activities: [...activitySet].sort((a, b) => a.localeCompare(b)) as WeekWorkoutType[],
    volumeLb: Math.round(volumeLb * 100) / 100,
    distanceM: Math.round(distanceM * 1000) / 1000,
    durationSec,
    prCount: prs.length,
  };
}

/** Format a week range label in LA, e.g. "Dec 22 – Dec 28, 2026". */
export function formatWeekRangeLabel(weekStart: string, weekEnd: string): string {
  const start = parseYmd(weekStart);
  const end = parseYmd(weekEnd);
  if (!start || !end) return weekStart;
  const startLabel = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  }).format(new Date(Date.UTC(start.year, start.month - 1, start.day)));
  const endLabel = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(Date.UTC(end.year, end.month - 1, end.day)));
  return `${startLabel} – ${endLabel}`;
}
