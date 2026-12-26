import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type WorkoutType = 'strength' | 'bodyweight' | 'crossfit' | 'cardio' | 'mixed';
export type SetKind = 'strength' | 'bodyweight' | 'cardio' | 'amrap' | 'for_time' | 'other';
export type WeightUnit = 'lb' | 'kg';
export type DistanceUnit = 'mi' | 'km' | 'm';
export type PrKind = 'weight_reps' | 'max_weight' | 'max_reps' | 'time' | 'distance';

export interface FitnessSet {
  id?: number;
  exerciseId?: number;
  exerciseName: string;
  sortOrder?: number;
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

export interface FitnessWorkout {
  id: string;
  performedAt: string;
  title: string;
  notes: string;
  rawText: string;
  workoutType: WorkoutType;
  planId: string | null;
  sets: FitnessSet[];
  newPrs: FitnessPr[];
  createdAt: string;
  updatedAt: string;
}

export interface FitnessPr {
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

export interface ExercisePrSummary {
  exerciseId: number;
  exerciseName: string;
  current: FitnessPr[];
  history: FitnessPr[];
}

export interface FitnessPlan {
  id: string;
  name: string;
  notes: string;
  rawText: string;
  items: Array<{ exerciseName?: string; notes?: string; target?: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface ParsedWorkout {
  title: string;
  notes: string;
  workoutType: WorkoutType;
  sets: FitnessSet[];
  source: 'ai';
}

export interface ParsedPlan {
  name: string;
  notes: string;
  items: Array<{ exerciseName: string; notes?: string; target?: string }>;
  source: 'ai';
}

export interface FitnessWeekSummary {
  weekStart: string;
  weekEnd: string;
  startIso: string;
  endIso: string;
  isCurrent: boolean;
  workoutCount: number;
  setCount: number;
  exercises: string[];
  activities: WorkoutType[];
  volumeLb: number;
  distanceM: number;
  durationSec: number;
  prCount: number;
}

export interface FitnessWeekDetail {
  summary: FitnessWeekSummary;
  workouts: FitnessWorkout[];
  prs: FitnessPr[];
  earliestWeek: string | null;
  currentWeek: string;
  prevWeek: string | null;
  nextWeek: string | null;
}

@Injectable({ providedIn: 'root' })
export class FitnessService {
  private readonly http = inject(HttpClient);

  private readonly workoutsSig = signal<FitnessWorkout[]>([]);
  private readonly prsSig = signal<ExercisePrSummary[]>([]);
  private readonly plansSig = signal<FitnessPlan[]>([]);
  private readonly weekSig = signal<FitnessWeekDetail | null>(null);
  private readonly errorSig = signal<string | null>(null);
  private readonly busySig = signal(false);
  private readonly weekBusySig = signal(false);
  private loaded = false;

  readonly workouts = this.workoutsSig.asReadonly();
  readonly prs = this.prsSig.asReadonly();
  readonly plans = this.plansSig.asReadonly();
  readonly week = this.weekSig.asReadonly();
  readonly error = this.errorSig.asReadonly();
  readonly loading = this.busySig.asReadonly();
  readonly weekLoading = this.weekBusySig.asReadonly();

  readonly prByExerciseName = computed(() => {
    const map = new Map<string, ExercisePrSummary>();
    for (const row of this.prsSig()) {
      map.set(row.exerciseName.toLowerCase(), row);
    }
    return map;
  });

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    await this.refreshAll();
  }

  async refreshAll(): Promise<void> {
    this.busySig.set(true);
    this.errorSig.set(null);
    try {
      const [workoutsRes, prsRes, plansRes] = await Promise.all([
        firstValueFrom(this.http.get<{ workouts: FitnessWorkout[] }>('/api/fitness/workouts')),
        firstValueFrom(this.http.get<{ exercises: ExercisePrSummary[] }>('/api/fitness/prs')),
        firstValueFrom(this.http.get<{ plans: FitnessPlan[] }>('/api/fitness/plans')),
      ]);
      this.workoutsSig.set(workoutsRes.workouts || []);
      this.prsSig.set(prsRes.exercises || []);
      this.plansSig.set(plansRes.plans || []);
      this.loaded = true;
    } catch (err) {
      this.errorSig.set(this.describeError(err, 'Could not load fitness data'));
      throw err;
    } finally {
      this.busySig.set(false);
    }
  }

  async parseWorkout(text: string): Promise<ParsedWorkout> {
    try {
      const res = await firstValueFrom(
        this.http.post<{ kind: string; parsed: ParsedWorkout }>('/api/fitness/parse', {
          text,
          kind: 'workout',
        }),
      );
      this.errorSig.set(null);
      return res.parsed;
    } catch (err) {
      this.errorSig.set(this.describeError(err, 'AI formatting failed. Your text was kept.'));
      throw err;
    }
  }

  async parsePlan(text: string): Promise<ParsedPlan> {
    try {
      const res = await firstValueFrom(
        this.http.post<{ kind: string; parsed: ParsedPlan }>('/api/fitness/parse', {
          text,
          kind: 'plan',
        }),
      );
      this.errorSig.set(null);
      return res.parsed;
    } catch (err) {
      this.errorSig.set(this.describeError(err, 'AI formatting failed. Your text was kept.'));
      throw err;
    }
  }

  async saveWorkout(input: {
    performedAt?: string;
    title?: string;
    notes?: string;
    rawText?: string;
    workoutType?: WorkoutType;
    planId?: string | null;
    sets: FitnessSet[];
  }): Promise<FitnessWorkout> {
    const body = {
      performedAt: input.performedAt,
      title: input.title,
      notes: input.notes,
      rawText: input.rawText,
      workoutType: input.workoutType,
      planId: input.planId,
      sets: input.sets.map((s) => ({
        exerciseName: s.exerciseName,
        setKind: s.setKind,
        reps: s.reps,
        weight: s.weight,
        weightUnit: s.weightUnit,
        distance: s.distance,
        distanceUnit: s.distanceUnit,
        durationSec: s.durationSec,
        rpe: s.rpe,
        notes: s.notes,
      })),
    };
    try {
      const res = await firstValueFrom(
        this.http.post<{ workout: FitnessWorkout }>('/api/fitness/workouts', body),
      );
      const workout = res.workout;
      this.workoutsSig.set([workout, ...this.workoutsSig().filter((w) => w.id !== workout.id)]);
      await this.refreshPrsQuiet();
      this.errorSig.set(null);
      return workout;
    } catch (err) {
      this.errorSig.set(this.describeError(err, 'Could not save workout'));
      throw err;
    }
  }

  async updateWorkout(
    id: string,
    input: {
      performedAt?: string;
      title?: string;
      notes?: string;
      rawText?: string;
      workoutType?: WorkoutType;
      planId?: string | null;
      sets?: FitnessSet[];
    },
  ): Promise<FitnessWorkout> {
    const body: Record<string, unknown> = { ...input };
    if (input.sets) {
      body['sets'] = input.sets.map((s) => ({
        exerciseName: s.exerciseName,
        setKind: s.setKind,
        reps: s.reps,
        weight: s.weight,
        weightUnit: s.weightUnit,
        distance: s.distance,
        distanceUnit: s.distanceUnit,
        durationSec: s.durationSec,
        rpe: s.rpe,
        notes: s.notes,
      }));
    }
    try {
      const res = await firstValueFrom(
        this.http.patch<{ workout: FitnessWorkout }>(`/api/fitness/workouts/${id}`, body),
      );
      const workout = res.workout;
      this.workoutsSig.set(this.workoutsSig().map((w) => (w.id === id ? workout : w)));
      await this.refreshPrsQuiet();
      this.errorSig.set(null);
      return workout;
    } catch (err) {
      this.errorSig.set(this.describeError(err, 'Could not update workout'));
      throw err;
    }
  }

  async deleteWorkout(id: string): Promise<void> {
    try {
      await firstValueFrom(this.http.delete(`/api/fitness/workouts/${id}`));
      this.workoutsSig.set(this.workoutsSig().filter((w) => w.id !== id));
      await this.refreshPrsQuiet();
      this.errorSig.set(null);
    } catch (err) {
      this.errorSig.set(this.describeError(err, 'Could not delete workout'));
      throw err;
    }
  }

  async savePlan(input: {
    name: string;
    notes?: string;
    rawText?: string;
    items?: FitnessPlan['items'];
  }): Promise<FitnessPlan> {
    try {
      const res = await firstValueFrom(
        this.http.post<{ plan: FitnessPlan }>('/api/fitness/plans', input),
      );
      const plan = res.plan;
      this.plansSig.set([plan, ...this.plansSig().filter((p) => p.id !== plan.id)]);
      this.errorSig.set(null);
      return plan;
    } catch (err) {
      this.errorSig.set(this.describeError(err, 'Could not save plan'));
      throw err;
    }
  }

  async updatePlan(
    id: string,
    input: {
      name?: string;
      notes?: string;
      rawText?: string;
      items?: FitnessPlan['items'];
    },
  ): Promise<FitnessPlan> {
    try {
      const res = await firstValueFrom(
        this.http.patch<{ plan: FitnessPlan }>(`/api/fitness/plans/${id}`, input),
      );
      const plan = res.plan;
      this.plansSig.set(this.plansSig().map((p) => (p.id === id ? plan : p)));
      this.errorSig.set(null);
      return plan;
    } catch (err) {
      this.errorSig.set(this.describeError(err, 'Could not update plan'));
      throw err;
    }
  }

  async deletePlan(id: string): Promise<void> {
    try {
      await firstValueFrom(this.http.delete(`/api/fitness/plans/${id}`));
      this.plansSig.set(this.plansSig().filter((p) => p.id !== id));
      this.errorSig.set(null);
    } catch (err) {
      this.errorSig.set(this.describeError(err, 'Could not delete plan'));
      throw err;
    }
  }

  /** Load one LA Mon–Sun week (date-range API; not capped by history limit). */
  async loadWeek(weekStart?: string | null): Promise<FitnessWeekDetail> {
    this.weekBusySig.set(true);
    try {
      const params = weekStart ? `?week=${encodeURIComponent(weekStart)}` : '';
      const res = await firstValueFrom(
        this.http.get<FitnessWeekDetail>(`/api/fitness/weeks${params}`),
      );
      this.weekSig.set(res);
      this.errorSig.set(null);
      return res;
    } catch (err) {
      this.errorSig.set(this.describeError(err, 'Could not load week'));
      throw err;
    } finally {
      this.weekBusySig.set(false);
    }
  }

  clearError(): void {
    this.errorSig.set(null);
  }

  private async refreshPrsQuiet(): Promise<void> {
    try {
      const prsRes = await firstValueFrom(
        this.http.get<{ exercises: ExercisePrSummary[] }>('/api/fitness/prs'),
      );
      this.prsSig.set(prsRes.exercises || []);
    } catch {
      /* keep prior */
    }
  }

  private describeError(err: unknown, fallback: string): string {
    if (err instanceof HttpErrorResponse) {
      if (err.status === 401) return 'Sign in required to use fitness.';
      const body = err.error as { error?: string } | null;
      if (body && typeof body.error === 'string') return body.error;
    }
    return fallback;
  }
}
