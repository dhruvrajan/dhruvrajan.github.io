/**
 * D1 helpers for the private fitness tracker.
 * All SQL lowercase. Never stores lyrics or passphrases.
 */
import { canonicalExerciseName, exerciseNameKey } from '../../shared/fitness-exercises';
import { toLb, toMeters, type DistanceUnit, type WeightUnit } from '../../shared/fitness-units';
import {
  compareYmd,
  parseYmd,
  shiftWeekStart,
  summarizeWeek,
  weekBoundsFor,
  weekStartForInstant,
  type WeekSummary,
} from '../../shared/fitness-weeks';

export type WorkoutType = 'strength' | 'bodyweight' | 'crossfit' | 'cardio' | 'mixed';
export type SetKind = 'strength' | 'bodyweight' | 'cardio' | 'amrap' | 'for_time' | 'other';
export type PrKind = 'weight_reps' | 'max_weight' | 'max_reps' | 'time' | 'distance';

export interface ExerciseRow {
  id: number;
  name: string;
  name_key: string;
  created_at: string;
}

export interface SetInput {
  exerciseName: unknown;
  setKind?: unknown;
  reps?: unknown;
  weight?: unknown;
  weightUnit?: unknown;
  distance?: unknown;
  distanceUnit?: unknown;
  durationSec?: unknown;
  rpe?: unknown;
  notes?: unknown;
}

export interface WorkoutInput {
  performedAt?: unknown;
  title?: unknown;
  notes?: unknown;
  rawText?: unknown;
  workoutType?: unknown;
  planId?: unknown;
  sets?: unknown;
}

export interface PlanInput {
  name?: unknown;
  notes?: unknown;
  rawText?: unknown;
  items?: unknown;
}

export interface SetDto {
  id: number;
  exerciseId: number;
  exerciseName: string;
  sortOrder: number;
  setKind: SetKind;
  reps: number | null;
  weight: number | null;
  weightUnit: WeightUnit | null;
  distance: number | null;
  distanceUnit: DistanceUnit | null;
  durationSec: number | null;
  rpe: number | null;
  notes: string;
  isNewPr?: boolean;
}

export interface WorkoutDto {
  id: string;
  performedAt: string;
  title: string;
  notes: string;
  rawText: string;
  workoutType: WorkoutType;
  planId: string | null;
  sets: SetDto[];
  newPrs: PrDto[];
  createdAt: string;
  updatedAt: string;
}

export interface PrDto {
  id: number;
  exerciseId: number;
  exerciseName: string;
  workoutId: string;
  setId: number | null;
  prKind: PrKind;
  reps: number | null;
  weight: number | null;
  weightUnit: WeightUnit | null;
  distance: number | null;
  distanceUnit: DistanceUnit | null;
  durationSec: number | null;
  achievedAt: string;
}

export interface PlanDto {
  id: string;
  name: string;
  notes: string;
  rawText: string;
  items: unknown[];
  createdAt: string;
  updatedAt: string;
}

export interface ExercisePrSummary {
  exerciseId: number;
  exerciseName: string;
  current: PrDto[];
  history: PrDto[];
}

function nowIso(): string {
  return new Date().toISOString();
}

function newId(): string {
  return crypto.randomUUID();
}

function asText(value: unknown, max: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, max);
}

function asOptionalNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return n;
}

function asOptionalInt(value: unknown): number | null {
  const n = asOptionalNumber(value);
  if (n === null) return null;
  return Math.trunc(n);
}

function normalizeWeightUnit(value: unknown): WeightUnit | null {
  if (value === 'kg' || value === 'lb') return value;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    if (s === 'kgs' || s === 'kilo' || s === 'kilos' || s === 'kilogram' || s === 'kilograms') {
      return 'kg';
    }
    if (s === 'lbs' || s === 'pound' || s === 'pounds' || s === '#') return 'lb';
  }
  return null;
}

function normalizeDistanceUnit(value: unknown): DistanceUnit | null {
  if (value === 'mi' || value === 'km' || value === 'm') return value;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    if (s === 'mile' || s === 'miles') return 'mi';
    if (s === 'kilometer' || s === 'kilometers' || s === 'kms') return 'km';
    if (s === 'meter' || s === 'meters' || s === 'metre' || s === 'metres') return 'm';
  }
  return null;
}

function normalizeSetKind(value: unknown): SetKind {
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

function normalizeWorkoutType(value: unknown): WorkoutType {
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

function normalizePerformedAt(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    return nowIso();
  }
  const d = new Date(value.trim());
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export async function ensureExercise(
  db: D1Database,
  nameInput: unknown,
): Promise<ExerciseRow | { error: string }> {
  const name = canonicalExerciseName(nameInput);
  const key = exerciseNameKey(nameInput);
  if (!name || !key) return { error: 'invalid exercise name' };

  const existing = await db
    .prepare('select id, name, name_key, created_at from fitness_exercises where name_key = ?')
    .bind(key)
    .first<ExerciseRow>();
  if (existing) return existing;

  const ts = nowIso();
  const inserted = await db
    .prepare(
      'insert into fitness_exercises (name, name_key, created_at) values (?, ?, ?) returning id, name, name_key, created_at',
    )
    .bind(name, key, ts)
    .first<ExerciseRow>();
  if (!inserted) return { error: 'could not create exercise' };
  return inserted;
}

function setDtoFromRow(
  row: {
    id: number;
    exercise_id: number;
    exercise_name: string;
    sort_order: number;
    set_kind: SetKind;
    reps: number | null;
    weight: number | null;
    weight_unit: WeightUnit | null;
    distance: number | null;
    distance_unit: DistanceUnit | null;
    duration_sec: number | null;
    rpe: number | null;
    notes: string;
  },
  isNewPr = false,
): SetDto {
  return {
    id: row.id,
    exerciseId: row.exercise_id,
    exerciseName: row.exercise_name,
    sortOrder: row.sort_order,
    setKind: row.set_kind,
    reps: row.reps,
    weight: row.weight,
    weightUnit: row.weight_unit,
    distance: row.distance,
    distanceUnit: row.distance_unit,
    durationSec: row.duration_sec,
    rpe: row.rpe,
    notes: row.notes || '',
    isNewPr,
  };
}

function prDtoFromRow(row: {
  id: number;
  exercise_id: number;
  exercise_name: string;
  workout_id: string;
  set_id: number | null;
  pr_kind: PrKind;
  reps: number | null;
  weight: number | null;
  weight_unit: WeightUnit | null;
  distance: number | null;
  distance_unit: DistanceUnit | null;
  duration_sec: number | null;
  achieved_at: string;
}): PrDto {
  return {
    id: row.id,
    exerciseId: row.exercise_id,
    exerciseName: row.exercise_name,
    workoutId: row.workout_id,
    setId: row.set_id,
    prKind: row.pr_kind,
    reps: row.reps,
    weight: row.weight,
    weightUnit: row.weight_unit,
    distance: row.distance,
    distanceUnit: row.distance_unit,
    durationSec: row.duration_sec,
    achievedAt: row.achieved_at,
  };
}

async function loadSets(db: D1Database, workoutId: string): Promise<SetDto[]> {
  const rows = await db
    .prepare(
      `select s.id, s.exercise_id, e.name as exercise_name, s.sort_order, s.set_kind,
              s.reps, s.weight, s.weight_unit, s.distance, s.distance_unit,
              s.duration_sec, s.rpe, s.notes
       from fitness_sets s
       join fitness_exercises e on e.id = s.exercise_id
       where s.workout_id = ?
       order by s.sort_order asc, s.id asc`,
    )
    .bind(workoutId)
    .all<{
      id: number;
      exercise_id: number;
      exercise_name: string;
      sort_order: number;
      set_kind: SetKind;
      reps: number | null;
      weight: number | null;
      weight_unit: WeightUnit | null;
      distance: number | null;
      distance_unit: DistanceUnit | null;
      duration_sec: number | null;
      rpe: number | null;
      notes: string;
    }>();
  return (rows.results || []).map((r) => setDtoFromRow(r));
}

async function loadPrsForWorkout(db: D1Database, workoutId: string): Promise<PrDto[]> {
  const rows = await db
    .prepare(
      `select p.id, p.exercise_id, e.name as exercise_name, p.workout_id, p.set_id,
              p.pr_kind, p.reps, p.weight, p.weight_unit, p.distance, p.distance_unit,
              p.duration_sec, p.achieved_at
       from fitness_prs p
       join fitness_exercises e on e.id = p.exercise_id
       where p.workout_id = ?
       order by p.id asc`,
    )
    .bind(workoutId)
    .all<{
      id: number;
      exercise_id: number;
      exercise_name: string;
      workout_id: string;
      set_id: number | null;
      pr_kind: PrKind;
      reps: number | null;
      weight: number | null;
      weight_unit: WeightUnit | null;
      distance: number | null;
      distance_unit: DistanceUnit | null;
      duration_sec: number | null;
      achieved_at: string;
    }>();
  return (rows.results || []).map(prDtoFromRow);
}

async function getWorkoutRow(db: D1Database, id: string) {
  return db
    .prepare(
      `select id, performed_at, title, notes, raw_text, workout_type, plan_id, created_at, updated_at
       from fitness_workouts where id = ?`,
    )
    .bind(id)
    .first<{
      id: string;
      performed_at: string;
      title: string;
      notes: string;
      raw_text: string;
      workout_type: WorkoutType;
      plan_id: string | null;
      created_at: string;
      updated_at: string;
    }>();
}

async function toWorkoutDto(
  db: D1Database,
  row: NonNullable<Awaited<ReturnType<typeof getWorkoutRow>>>,
  newPrSetIds?: Set<number>,
): Promise<WorkoutDto> {
  const sets = await loadSets(db, row.id);
  const newPrs = await loadPrsForWorkout(db, row.id);
  const marked = sets.map((s) => ({
    ...s,
    isNewPr: newPrSetIds ? newPrSetIds.has(s.id) : newPrs.some((p) => p.setId === s.id),
  }));
  return {
    id: row.id,
    performedAt: row.performed_at,
    title: row.title,
    notes: row.notes,
    rawText: row.raw_text,
    workoutType: row.workout_type,
    planId: row.plan_id,
    sets: marked,
    newPrs,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

type NormalizedSet = {
  exercise: ExerciseRow;
  setKind: SetKind;
  reps: number | null;
  weight: number | null;
  weightUnit: WeightUnit | null;
  distance: number | null;
  distanceUnit: DistanceUnit | null;
  durationSec: number | null;
  rpe: number | null;
  notes: string;
};

async function normalizeSets(
  db: D1Database,
  setsInput: unknown,
): Promise<NormalizedSet[] | { error: string }> {
  if (!Array.isArray(setsInput)) return { error: 'sets must be an array' };
  if (setsInput.length > 200) return { error: 'too many sets' };

  const out: NormalizedSet[] = [];
  for (const raw of setsInput) {
    if (!raw || typeof raw !== 'object') return { error: 'invalid set' };
    const item = raw as SetInput;
    const exercise = await ensureExercise(db, item.exerciseName);
    if ('error' in exercise) return exercise;

    const setKind = normalizeSetKind(item.setKind);
    let weightUnit = normalizeWeightUnit(item.weightUnit);
    const weight = asOptionalNumber(item.weight);
    if (weight !== null && !weightUnit) weightUnit = 'lb';
    if (weight !== null && weight < 0) return { error: 'invalid weight' };

    let distanceUnit = normalizeDistanceUnit(item.distanceUnit);
    const distance = asOptionalNumber(item.distance);
    if (distance !== null && !distanceUnit) distanceUnit = 'mi';
    if (distance !== null && distance < 0) return { error: 'invalid distance' };

    const reps = asOptionalInt(item.reps);
    if (reps !== null && reps < 0) return { error: 'invalid reps' };

    const durationSec = asOptionalInt(item.durationSec);
    if (durationSec !== null && durationSec < 0) return { error: 'invalid duration' };

    const rpe = asOptionalNumber(item.rpe);
    if (rpe !== null && (rpe < 0 || rpe > 10)) return { error: 'invalid rpe' };

    out.push({
      exercise,
      setKind,
      reps,
      weight,
      weightUnit: weight !== null ? weightUnit : null,
      distance,
      distanceUnit: distance !== null ? distanceUnit : null,
      durationSec,
      rpe,
      notes: asText(item.notes, 400),
    });
  }
  return out;
}

async function bestWeightRepsPr(
  db: D1Database,
  exerciseId: number,
  reps: number,
): Promise<{ weight_lb: number } | null> {
  return db
    .prepare(
      `select weight_lb from fitness_prs
       where exercise_id = ? and pr_kind = 'weight_reps' and reps = ? and weight_lb is not null
       order by weight_lb desc, achieved_at desc limit 1`,
    )
    .bind(exerciseId, reps)
    .first<{ weight_lb: number }>();
}

async function bestMaxWeightPr(
  db: D1Database,
  exerciseId: number,
): Promise<{ weight_lb: number } | null> {
  return db
    .prepare(
      `select weight_lb from fitness_prs
       where exercise_id = ? and pr_kind = 'max_weight' and weight_lb is not null
       order by weight_lb desc, achieved_at desc limit 1`,
    )
    .bind(exerciseId)
    .first<{ weight_lb: number }>();
}

async function bestMaxRepsPr(
  db: D1Database,
  exerciseId: number,
): Promise<{ reps: number } | null> {
  return db
    .prepare(
      `select reps from fitness_prs
       where exercise_id = ? and pr_kind = 'max_reps' and reps is not null
       order by reps desc, achieved_at desc limit 1`,
    )
    .bind(exerciseId)
    .first<{ reps: number }>();
}

async function bestTimePr(
  db: D1Database,
  exerciseId: number,
  distanceM: number | null,
): Promise<{ duration_sec: number } | null> {
  if (distanceM !== null) {
    return db
      .prepare(
        `select duration_sec from fitness_prs
         where exercise_id = ? and pr_kind = 'time' and duration_sec is not null
           and distance_m is not null and abs(distance_m - ?) < 1
         order by duration_sec asc, achieved_at desc limit 1`,
      )
      .bind(exerciseId, distanceM)
      .first<{ duration_sec: number }>();
  }
  return db
    .prepare(
      `select duration_sec from fitness_prs
       where exercise_id = ? and pr_kind = 'time' and duration_sec is not null and distance_m is null
       order by duration_sec asc, achieved_at desc limit 1`,
    )
    .bind(exerciseId)
    .first<{ duration_sec: number }>();
}

async function bestDistancePr(
  db: D1Database,
  exerciseId: number,
): Promise<{ distance_m: number } | null> {
  return db
    .prepare(
      `select distance_m from fitness_prs
       where exercise_id = ? and pr_kind = 'distance' and distance_m is not null
       order by distance_m desc, achieved_at desc limit 1`,
    )
    .bind(exerciseId)
    .first<{ distance_m: number }>();
}

async function detectAndInsertPrs(
  db: D1Database,
  workoutId: string,
  achievedAt: string,
  insertedSets: { id: number; set: NormalizedSet }[],
): Promise<Set<number>> {
  const newPrSetIds = new Set<number>();
  const ts = nowIso();

  for (const { id: setId, set } of insertedSets) {
    const exId = set.exercise.id;

    if (set.weight !== null && set.weightUnit && set.reps !== null && set.reps > 0) {
      const weightLb = toLb(set.weight, set.weightUnit);
      if (weightLb !== null) {
        const prev = await bestWeightRepsPr(db, exId, set.reps);
        if (!prev || weightLb > prev.weight_lb + 1e-6) {
          await db
            .prepare(
              `insert into fitness_prs
               (exercise_id, workout_id, set_id, pr_kind, reps, weight, weight_unit, weight_lb,
                distance, distance_unit, distance_m, duration_sec, achieved_at, created_at)
               values (?, ?, ?, 'weight_reps', ?, ?, ?, ?, null, null, null, null, ?, ?)`,
            )
            .bind(
              exId,
              workoutId,
              setId,
              set.reps,
              set.weight,
              set.weightUnit,
              weightLb,
              achievedAt,
              ts,
            )
            .run();
          newPrSetIds.add(setId);
        }

        const prevMax = await bestMaxWeightPr(db, exId);
        if (!prevMax || weightLb > prevMax.weight_lb + 1e-6) {
          await db
            .prepare(
              `insert into fitness_prs
               (exercise_id, workout_id, set_id, pr_kind, reps, weight, weight_unit, weight_lb,
                distance, distance_unit, distance_m, duration_sec, achieved_at, created_at)
               values (?, ?, ?, 'max_weight', ?, ?, ?, ?, null, null, null, null, ?, ?)`,
            )
            .bind(
              exId,
              workoutId,
              setId,
              set.reps,
              set.weight,
              set.weightUnit,
              weightLb,
              achievedAt,
              ts,
            )
            .run();
          newPrSetIds.add(setId);
        }
      }
    }

    if (
      (set.setKind === 'bodyweight' || set.weight === null) &&
      set.reps !== null &&
      set.reps > 0 &&
      set.durationSec === null &&
      set.distance === null
    ) {
      const prevReps = await bestMaxRepsPr(db, exId);
      if (!prevReps || set.reps > prevReps.reps) {
        await db
          .prepare(
            `insert into fitness_prs
             (exercise_id, workout_id, set_id, pr_kind, reps, weight, weight_unit, weight_lb,
              distance, distance_unit, distance_m, duration_sec, achieved_at, created_at)
             values (?, ?, ?, 'max_reps', ?, null, null, null, null, null, null, null, ?, ?)`,
          )
          .bind(exId, workoutId, setId, set.reps, achievedAt, ts)
          .run();
        newPrSetIds.add(setId);
      }
    }

    if (set.durationSec !== null && set.durationSec > 0) {
      const distanceM =
        set.distance !== null ? toMeters(set.distance, set.distanceUnit) : null;
      const prevTime = await bestTimePr(db, exId, distanceM);
      if (!prevTime || set.durationSec < prevTime.duration_sec) {
        await db
          .prepare(
            `insert into fitness_prs
             (exercise_id, workout_id, set_id, pr_kind, reps, weight, weight_unit, weight_lb,
              distance, distance_unit, distance_m, duration_sec, achieved_at, created_at)
             values (?, ?, ?, 'time', null, null, null, null, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            exId,
            workoutId,
            setId,
            set.distance,
            set.distanceUnit,
            distanceM,
            set.durationSec,
            achievedAt,
            ts,
          )
          .run();
        newPrSetIds.add(setId);
      }
    }

    if (set.distance !== null && set.distanceUnit) {
      const distanceM = toMeters(set.distance, set.distanceUnit);
      if (distanceM !== null) {
        const prevDist = await bestDistancePr(db, exId);
        if (!prevDist || distanceM > prevDist.distance_m + 1e-6) {
          await db
            .prepare(
              `insert into fitness_prs
               (exercise_id, workout_id, set_id, pr_kind, reps, weight, weight_unit, weight_lb,
                distance, distance_unit, distance_m, duration_sec, achieved_at, created_at)
               values (?, ?, ?, 'distance', null, null, null, null, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              exId,
              workoutId,
              setId,
              set.distance,
              set.distanceUnit,
              distanceM,
              set.durationSec,
              achievedAt,
              ts,
            )
            .run();
          newPrSetIds.add(setId);
        }
      }
    }
  }

  return newPrSetIds;
}

export async function listWorkouts(
  db: D1Database,
  limit = 50,
): Promise<WorkoutDto[] | { error: string; status: number }> {
  const capped = Math.min(Math.max(1, Math.trunc(limit) || 50), 100);
  const rows = await db
    .prepare(
      `select id, performed_at, title, notes, raw_text, workout_type, plan_id, created_at, updated_at
       from fitness_workouts
       order by performed_at desc, created_at desc
       limit ?`,
    )
    .bind(capped)
    .all<{
      id: string;
      performed_at: string;
      title: string;
      notes: string;
      raw_text: string;
      workout_type: WorkoutType;
      plan_id: string | null;
      created_at: string;
      updated_at: string;
    }>();

  const out: WorkoutDto[] = [];
  for (const row of rows.results || []) {
    out.push(await toWorkoutDto(db, row));
  }
  return out;
}

export async function getWorkout(
  db: D1Database,
  id: string,
): Promise<WorkoutDto | { error: string; status: number }> {
  const row = await getWorkoutRow(db, id);
  if (!row) return { error: 'not found', status: 404 };
  return toWorkoutDto(db, row);
}

export async function createWorkout(
  db: D1Database,
  input: WorkoutInput,
): Promise<WorkoutDto | { error: string; status: number }> {
  const performedAt = normalizePerformedAt(input.performedAt);
  if (!performedAt) return { error: 'invalid performedAt', status: 400 };

  const sets = await normalizeSets(db, input.sets ?? []);
  if ('error' in sets) return { error: sets.error, status: 400 };

  let planId: string | null = null;
  if (input.planId !== undefined && input.planId !== null && input.planId !== '') {
    if (typeof input.planId !== 'string') return { error: 'invalid planId', status: 400 };
    const plan = await db
      .prepare('select id from fitness_plans where id = ?')
      .bind(input.planId)
      .first<{ id: string }>();
    if (!plan) return { error: 'plan not found', status: 400 };
    planId = plan.id;
  }

  const id = newId();
  const ts = nowIso();
  const title = asText(input.title, 120);
  const notes = asText(input.notes, 2000);
  const rawText = asText(input.rawText, 8000);
  const workoutType = normalizeWorkoutType(input.workoutType);

  await db
    .prepare(
      `insert into fitness_workouts
       (id, performed_at, title, notes, raw_text, workout_type, plan_id, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, performedAt, title, notes, rawText, workoutType, planId, ts, ts)
    .run();

  const insertedSets: { id: number; set: NormalizedSet }[] = [];
  for (let i = 0; i < sets.length; i++) {
    const set = sets[i]!;
    const row = await db
      .prepare(
        `insert into fitness_sets
         (workout_id, exercise_id, sort_order, set_kind, reps, weight, weight_unit,
          distance, distance_unit, duration_sec, rpe, notes, created_at)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         returning id`,
      )
      .bind(
        id,
        set.exercise.id,
        i,
        set.setKind,
        set.reps,
        set.weight,
        set.weightUnit,
        set.distance,
        set.distanceUnit,
        set.durationSec,
        set.rpe,
        set.notes,
        ts,
      )
      .first<{ id: number }>();
    if (row) insertedSets.push({ id: row.id, set });
  }

  const newPrSetIds = await detectAndInsertPrs(db, id, performedAt, insertedSets);
  const workout = await getWorkoutRow(db, id);
  if (!workout) return { error: 'could not load workout', status: 500 };
  return toWorkoutDto(db, workout, newPrSetIds);
}

export async function updateWorkout(
  db: D1Database,
  id: string,
  input: WorkoutInput,
): Promise<WorkoutDto | { error: string; status: number }> {
  const existing = await getWorkoutRow(db, id);
  if (!existing) return { error: 'not found', status: 404 };

  const performedAt =
    input.performedAt !== undefined
      ? normalizePerformedAt(input.performedAt)
      : existing.performed_at;
  if (!performedAt) return { error: 'invalid performedAt', status: 400 };

  const title =
    input.title !== undefined ? asText(input.title, 120) : existing.title;
  const notes =
    input.notes !== undefined ? asText(input.notes, 2000) : existing.notes;
  const rawText =
    input.rawText !== undefined ? asText(input.rawText, 8000) : existing.raw_text;
  const workoutType =
    input.workoutType !== undefined
      ? normalizeWorkoutType(input.workoutType)
      : existing.workout_type;

  let planId = existing.plan_id;
  if (input.planId !== undefined) {
    if (input.planId === null || input.planId === '') {
      planId = null;
    } else if (typeof input.planId === 'string') {
      const plan = await db
        .prepare('select id from fitness_plans where id = ?')
        .bind(input.planId)
        .first<{ id: string }>();
      if (!plan) return { error: 'plan not found', status: 400 };
      planId = plan.id;
    } else {
      return { error: 'invalid planId', status: 400 };
    }
  }

  const sets =
    input.sets !== undefined ? await normalizeSets(db, input.sets) : null;
  if (sets && 'error' in sets) return { error: sets.error, status: 400 };

  const ts = nowIso();

  if (sets) {
    // Rebuild sets and recompute PRs for this workout only (delete prior PRs tied to it).
    await db.prepare('delete from fitness_prs where workout_id = ?').bind(id).run();
    await db.prepare('delete from fitness_sets where workout_id = ?').bind(id).run();
  }

  await db
    .prepare(
      `update fitness_workouts
       set performed_at = ?, title = ?, notes = ?, raw_text = ?, workout_type = ?,
           plan_id = ?, updated_at = ?
       where id = ?`,
    )
    .bind(performedAt, title, notes, rawText, workoutType, planId, ts, id)
    .run();

  let newPrSetIds = new Set<number>();
  if (sets) {
    const insertedSets: { id: number; set: NormalizedSet }[] = [];
    for (let i = 0; i < sets.length; i++) {
      const set = sets[i]!;
      const row = await db
        .prepare(
          `insert into fitness_sets
           (workout_id, exercise_id, sort_order, set_kind, reps, weight, weight_unit,
            distance, distance_unit, duration_sec, rpe, notes, created_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           returning id`,
        )
        .bind(
          id,
          set.exercise.id,
          i,
          set.setKind,
          set.reps,
          set.weight,
          set.weightUnit,
          set.distance,
          set.distanceUnit,
          set.durationSec,
          set.rpe,
          set.notes,
          ts,
        )
        .first<{ id: number }>();
      if (row) insertedSets.push({ id: row.id, set });
    }
    newPrSetIds = await detectAndInsertPrs(db, id, performedAt, insertedSets);
  }

  const workout = await getWorkoutRow(db, id);
  if (!workout) return { error: 'could not load workout', status: 500 };
  return toWorkoutDto(db, workout, sets ? newPrSetIds : undefined);
}

export async function deleteWorkout(
  db: D1Database,
  id: string,
): Promise<{ ok: true } | { error: string; status: number }> {
  const existing = await getWorkoutRow(db, id);
  if (!existing) return { error: 'not found', status: 404 };
  await db.prepare('delete from fitness_prs where workout_id = ?').bind(id).run();
  await db.prepare('delete from fitness_sets where workout_id = ?').bind(id).run();
  await db.prepare('delete from fitness_workouts where id = ?').bind(id).run();
  return { ok: true };
}

export async function listPrSummaries(
  db: D1Database,
): Promise<ExercisePrSummary[] | { error: string; status: number }> {
  const rows = await db
    .prepare(
      `select p.id, p.exercise_id, e.name as exercise_name, p.workout_id, p.set_id,
              p.pr_kind, p.reps, p.weight, p.weight_unit, p.distance, p.distance_unit,
              p.duration_sec, p.achieved_at, p.weight_lb, p.distance_m
       from fitness_prs p
       join fitness_exercises e on e.id = p.exercise_id
       order by e.name asc, p.achieved_at desc, p.id desc`,
    )
    .all<{
      id: number;
      exercise_id: number;
      exercise_name: string;
      workout_id: string;
      set_id: number | null;
      pr_kind: PrKind;
      reps: number | null;
      weight: number | null;
      weight_unit: WeightUnit | null;
      distance: number | null;
      distance_unit: DistanceUnit | null;
      duration_sec: number | null;
      achieved_at: string;
      weight_lb: number | null;
      distance_m: number | null;
    }>();

  const byExercise = new Map<number, ExercisePrSummary>();
  const bestKey = new Map<string, number>(); // key -> pr id currently best

  for (const row of rows.results || []) {
    let summary = byExercise.get(row.exercise_id);
    if (!summary) {
      summary = {
        exerciseId: row.exercise_id,
        exerciseName: row.exercise_name,
        current: [],
        history: [],
      };
      byExercise.set(row.exercise_id, summary);
    }
    const dto = prDtoFromRow(row);
    summary.history.push(dto);

    let key = `${row.exercise_id}:${row.pr_kind}`;
    if (row.pr_kind === 'weight_reps') key += `:r${row.reps ?? ''}`;
    if (row.pr_kind === 'time' && row.distance_m != null) {
      key += `:d${Math.round(row.distance_m)}`;
    }

    const existingBestId = bestKey.get(key);
    if (existingBestId === undefined) {
      bestKey.set(key, row.id);
      summary.current.push(dto);
      continue;
    }
    // Rows are ordered newest first; keep first (best by our secondary sort is not
    // guaranteed for weight). Re-evaluate against current.
    const current = summary.current.find((p) => p.id === existingBestId);
    if (!current) {
      bestKey.set(key, row.id);
      summary.current.push(dto);
      continue;
    }
    let isBetter = false;
    if (row.pr_kind === 'weight_reps' || row.pr_kind === 'max_weight') {
      const a = row.weight_lb ?? toLb(row.weight ?? 0, row.weight_unit) ?? 0;
      const b =
        toLb(current.weight ?? 0, current.weightUnit) ??
        (current.weight ?? 0);
      isBetter = a > b + 1e-6;
    } else if (row.pr_kind === 'max_reps') {
      isBetter = (row.reps ?? 0) > (current.reps ?? 0);
    } else if (row.pr_kind === 'time') {
      isBetter =
        row.duration_sec != null &&
        current.durationSec != null &&
        row.duration_sec < current.durationSec;
    } else if (row.pr_kind === 'distance') {
      const a = row.distance_m ?? 0;
      const b = toMeters(current.distance ?? 0, current.distanceUnit) ?? 0;
      isBetter = a > b + 1e-6;
    }
    if (isBetter) {
      summary.current = summary.current.filter((p) => p.id !== existingBestId);
      summary.current.push(dto);
      bestKey.set(key, row.id);
    }
  }

  return [...byExercise.values()].sort((a, b) =>
    a.exerciseName.localeCompare(b.exerciseName),
  );
}

export async function listExercisePrs(
  db: D1Database,
  exerciseIdOrKey: string,
): Promise<ExercisePrSummary | { error: string; status: number }> {
  let exercise: ExerciseRow | null = null;
  if (/^\d+$/.test(exerciseIdOrKey)) {
    exercise = await db
      .prepare('select id, name, name_key, created_at from fitness_exercises where id = ?')
      .bind(Number(exerciseIdOrKey))
      .first<ExerciseRow>();
  } else {
    const key = exerciseNameKey(exerciseIdOrKey);
    if (!key) return { error: 'invalid exercise', status: 400 };
    exercise = await db
      .prepare('select id, name, name_key, created_at from fitness_exercises where name_key = ?')
      .bind(key)
      .first<ExerciseRow>();
  }
  if (!exercise) return { error: 'not found', status: 404 };

  const all = await listPrSummaries(db);
  if ('error' in all) return all;
  const found = all.find((s) => s.exerciseId === exercise!.id);
  return (
    found || {
      exerciseId: exercise.id,
      exerciseName: exercise.name,
      current: [],
      history: [],
    }
  );
}

function parseItemsJson(raw: string): unknown[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function toPlanDto(row: {
  id: string;
  name: string;
  notes: string;
  raw_text: string;
  items_json: string;
  created_at: string;
  updated_at: string;
}): PlanDto {
  return {
    id: row.id,
    name: row.name,
    notes: row.notes,
    rawText: row.raw_text,
    items: parseItemsJson(row.items_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listPlans(db: D1Database): Promise<PlanDto[]> {
  const rows = await db
    .prepare(
      `select id, name, notes, raw_text, items_json, created_at, updated_at
       from fitness_plans
       order by updated_at desc, created_at desc`,
    )
    .all<{
      id: string;
      name: string;
      notes: string;
      raw_text: string;
      items_json: string;
      created_at: string;
      updated_at: string;
    }>();
  return (rows.results || []).map(toPlanDto);
}

export async function getPlan(
  db: D1Database,
  id: string,
): Promise<PlanDto | { error: string; status: number }> {
  const row = await db
    .prepare(
      `select id, name, notes, raw_text, items_json, created_at, updated_at
       from fitness_plans where id = ?`,
    )
    .bind(id)
    .first<{
      id: string;
      name: string;
      notes: string;
      raw_text: string;
      items_json: string;
      created_at: string;
      updated_at: string;
    }>();
  if (!row) return { error: 'not found', status: 404 };
  return toPlanDto(row);
}

function normalizePlanItems(items: unknown): string | { error: string } {
  if (items === undefined) return '[]';
  if (!Array.isArray(items)) return { error: 'items must be an array' };
  if (items.length > 200) return { error: 'too many plan items' };
  try {
    return JSON.stringify(items).slice(0, 50000);
  } catch {
    return { error: 'invalid items' };
  }
}

export async function createPlan(
  db: D1Database,
  input: PlanInput,
): Promise<PlanDto | { error: string; status: number }> {
  const name = asText(input.name, 120);
  if (!name) return { error: 'invalid name', status: 400 };
  const notes = asText(input.notes, 2000);
  const rawText = asText(input.rawText, 8000);
  const itemsJson = normalizePlanItems(input.items ?? []);
  if (typeof itemsJson !== 'string') return { error: itemsJson.error, status: 400 };

  const id = newId();
  const ts = nowIso();
  await db
    .prepare(
      `insert into fitness_plans (id, name, notes, raw_text, items_json, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, name, notes, rawText, itemsJson, ts, ts)
    .run();

  return {
    id,
    name,
    notes,
    rawText,
    items: parseItemsJson(itemsJson),
    createdAt: ts,
    updatedAt: ts,
  };
}

export async function updatePlan(
  db: D1Database,
  id: string,
  input: PlanInput,
): Promise<PlanDto | { error: string; status: number }> {
  const existing = await getPlan(db, id);
  if ('error' in existing) return existing;

  const name =
    input.name !== undefined ? asText(input.name, 120) : existing.name;
  if (!name) return { error: 'invalid name', status: 400 };
  const notes =
    input.notes !== undefined ? asText(input.notes, 2000) : existing.notes;
  const rawText =
    input.rawText !== undefined ? asText(input.rawText, 8000) : existing.rawText;
  let itemsJson = JSON.stringify(existing.items);
  if (input.items !== undefined) {
    const next = normalizePlanItems(input.items);
    if (typeof next !== 'string') return { error: next.error, status: 400 };
    itemsJson = next;
  }

  const ts = nowIso();
  await db
    .prepare(
      `update fitness_plans
       set name = ?, notes = ?, raw_text = ?, items_json = ?, updated_at = ?
       where id = ?`,
    )
    .bind(name, notes, rawText, itemsJson, ts, id)
    .run();

  return {
    id,
    name,
    notes,
    rawText,
    items: parseItemsJson(itemsJson),
    createdAt: existing.createdAt,
    updatedAt: ts,
  };
}

export async function deletePlan(
  db: D1Database,
  id: string,
): Promise<{ ok: true } | { error: string; status: number }> {
  const existing = await db
    .prepare('select id from fitness_plans where id = ?')
    .bind(id)
    .first<{ id: string }>();
  if (!existing) return { error: 'not found', status: 404 };
  await db
    .prepare('update fitness_workouts set plan_id = null where plan_id = ?')
    .bind(id)
    .run();
  await db.prepare('delete from fitness_plans where id = ?').bind(id).run();
  return { ok: true };
}

export interface WeekDetailDto {
  summary: WeekSummary;
  workouts: WorkoutDto[];
  prs: PrDto[];
  /** Monday YYYY-MM-DD of the earliest logged workout's week (null if none). */
  earliestWeek: string | null;
  /** Monday YYYY-MM-DD of the current week in America/Los_Angeles. */
  currentWeek: string;
  /** Previous calendar week (null when at earliestWeek or no history). */
  prevWeek: string | null;
  /** Next calendar week (null when at current week — no future weeks). */
  nextWeek: string | null;
}

async function earliestWorkoutPerformedAt(db: D1Database): Promise<string | null> {
  const row = await db
    .prepare(
      `select performed_at from fitness_workouts
       order by performed_at asc, created_at asc
       limit 1`,
    )
    .first<{ performed_at: string }>();
  return row?.performed_at || null;
}

async function listWorkoutsInRange(
  db: D1Database,
  startIso: string,
  endIso: string,
): Promise<WorkoutDto[]> {
  // Date-range query — not capped by the recent-history list limit.
  const rows = await db
    .prepare(
      `select id, performed_at, title, notes, raw_text, workout_type, plan_id, created_at, updated_at
       from fitness_workouts
       where performed_at >= ? and performed_at < ?
       order by performed_at desc, created_at desc`,
    )
    .bind(startIso, endIso)
    .all<{
      id: string;
      performed_at: string;
      title: string;
      notes: string;
      raw_text: string;
      workout_type: WorkoutType;
      plan_id: string | null;
      created_at: string;
      updated_at: string;
    }>();

  const out: WorkoutDto[] = [];
  for (const row of rows.results || []) {
    out.push(await toWorkoutDto(db, row));
  }
  return out;
}

async function listPrsInRange(
  db: D1Database,
  startIso: string,
  endIso: string,
): Promise<PrDto[]> {
  const rows = await db
    .prepare(
      `select p.id, p.exercise_id, e.name as exercise_name, p.workout_id, p.set_id,
              p.pr_kind, p.reps, p.weight, p.weight_unit, p.distance, p.distance_unit,
              p.duration_sec, p.achieved_at
       from fitness_prs p
       join fitness_exercises e on e.id = p.exercise_id
       where p.achieved_at >= ? and p.achieved_at < ?
       order by p.achieved_at asc, p.id asc`,
    )
    .bind(startIso, endIso)
    .all<{
      id: number;
      exercise_id: number;
      exercise_name: string;
      workout_id: string;
      set_id: number | null;
      pr_kind: PrKind;
      reps: number | null;
      weight: number | null;
      weight_unit: WeightUnit | null;
      distance: number | null;
      distance_unit: DistanceUnit | null;
      duration_sec: number | null;
      achieved_at: string;
    }>();
  return (rows.results || []).map(prDtoFromRow);
}

/**
 * Week-by-week training summary. `week` is any YYYY-MM-DD in the target week
 * (snapped to Monday). Omitting it uses the current LA week.
 */
export async function getWeekDetail(
  db: D1Database,
  week: string | null | undefined,
): Promise<WeekDetailDto | { error: string; status: number }> {
  if (week != null && week !== '' && !parseYmd(week)) {
    return { error: 'invalid week', status: 400 };
  }

  const now = new Date();
  const currentWeek = weekStartForInstant(now);
  const bounds = weekBoundsFor(week && week.trim() ? week.trim() : currentWeek);

  // Do not allow browsing future weeks past the current week.
  const effectiveStart =
    compareYmd(bounds.weekStart, currentWeek) > 0 ? currentWeek : bounds.weekStart;
  const effectiveBounds =
    effectiveStart === bounds.weekStart ? bounds : weekBoundsFor(effectiveStart);

  const [workouts, prs, earliestAt] = await Promise.all([
    listWorkoutsInRange(db, effectiveBounds.startIso, effectiveBounds.endIso),
    listPrsInRange(db, effectiveBounds.startIso, effectiveBounds.endIso),
    earliestWorkoutPerformedAt(db),
  ]);

  const earliestWeek = earliestAt ? weekStartForInstant(earliestAt) : null;
  const summary = summarizeWeek({
    bounds: effectiveBounds,
    workouts,
    prs,
    now,
  });

  let prevWeek: string | null = shiftWeekStart(effectiveBounds.weekStart, -1);
  if (earliestWeek && compareYmd(prevWeek, earliestWeek) < 0) {
    prevWeek = null;
  }
  if (!earliestWeek) {
    // No history: only the current week exists; no prev.
    prevWeek = null;
  }

  let nextWeek: string | null = shiftWeekStart(effectiveBounds.weekStart, 1);
  if (compareYmd(nextWeek, currentWeek) > 0) {
    nextWeek = null;
  }

  return {
    summary,
    workouts,
    prs,
    earliestWeek,
    currentWeek,
    prevWeek,
    nextWeek,
  };
}
