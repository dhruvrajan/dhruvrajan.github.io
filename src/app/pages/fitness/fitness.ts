import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Meta, Title } from '@angular/platform-browser';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map, startWith } from 'rxjs/operators';
import {
  FitnessPlan,
  FitnessService,
  FitnessSet,
  FitnessWorkout,
  ParsedWorkout,
  WorkoutType,
} from '../../core/services/fitness.service';
import {
  formatDistanceTotal,
  formatDuration,
  formatFitnessDate,
  formatFitnessDateTime,
  formatPrLine,
  formatSetLine,
  formatVolume,
  formatWeekRangeLabel,
  isoToLocalInput,
  localInputToIso,
  prKindLabel,
} from '../../core/utils/fitness-format';

type Tab = 'log' | 'weeks' | 'history' | 'prs' | 'plans';

function emptySet(): FitnessSet {
  return {
    exerciseName: '',
    setKind: 'strength',
    reps: null,
    weight: null,
    weightUnit: 'lb',
    distance: null,
    distanceUnit: 'mi',
    durationSec: null,
    rpe: null,
    notes: '',
  };
}

@Component({
  selector: 'app-fitness',
  imports: [FormsModule, RouterLink, RouterLinkActive],
  templateUrl: './fitness.html',
  styleUrl: './fitness.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FitnessPage {
  private readonly fitness = inject(FitnessService);
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);

  readonly formatDate = formatFitnessDate;
  readonly formatDateTime = formatFitnessDateTime;
  readonly formatSet = formatSetLine;
  readonly formatPr = formatPrLine;
  readonly formatVol = formatVolume;
  readonly formatDist = formatDistanceTotal;
  readonly formatDur = formatDuration;
  readonly formatWeek = formatWeekRangeLabel;
  readonly prLabel = prKindLabel;

  readonly rawText = signal('');
  readonly performedAtLocal = signal(isoToLocalInput(new Date().toISOString()));
  readonly titleText = signal('');
  readonly notesText = signal('');
  readonly workoutType = signal<WorkoutType>('mixed');
  readonly planId = signal<string | null>(null);
  readonly draftSets = signal<FitnessSet[]>([]);
  readonly parseSource = signal<'ai' | null>(null);
  readonly parseBusy = signal(false);
  readonly parseFailed = signal(false);
  readonly saveBusy = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly weightUnitPref = signal<'lb' | 'kg'>('lb');

  readonly planRaw = signal('');
  readonly planName = signal('');
  readonly planNotes = signal('');
  readonly planItems = signal<FitnessPlan['items']>([]);
  readonly editingPlanId = signal<string | null>(null);
  readonly expandedPr = signal<number | null>(null);
  readonly weekWorkoutsOpen = signal(true);
  private weekLoadedFor: string | null = null;

  readonly workouts = this.fitness.workouts;
  readonly prs = this.fitness.prs;
  readonly plans = this.fitness.plans;
  readonly week = this.fitness.week;
  readonly error = this.fitness.error;
  readonly loading = this.fitness.loading;
  readonly weekLoading = this.fitness.weekLoading;

  readonly path = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map(() => this.router.url.split('?')[0] || '/fitness'),
      startWith(this.router.url.split('?')[0] || '/fitness'),
    ),
    { initialValue: '/fitness' },
  );

  readonly tab = computed<Tab>(() => {
    const p = this.path() || '/fitness';
    if (p.startsWith('/fitness/weeks')) return 'weeks';
    if (p.startsWith('/fitness/history')) return 'history';
    if (p.startsWith('/fitness/prs')) return 'prs';
    if (p.startsWith('/fitness/plans')) return 'plans';
    return 'log';
  });

  readonly weekLabel = computed(() => {
    const w = this.week();
    if (!w) return '';
    return formatWeekRangeLabel(w.summary.weekStart, w.summary.weekEnd);
  });

  constructor() {
    this.title.setTitle('Fitness · Dhruv');
    this.meta.updateTag({ name: 'robots', content: 'noindex, nofollow' });
    this.meta.updateTag({ name: 'description', content: 'Private workout log' });
    this.ensureManifest();
    this.registerSw();
    effect(() => {
      if (this.tab() === 'weeks') {
        void this.ensureWeekLoaded();
      }
    });
    void this.bootstrap();
  }

  async bootstrap(): Promise<void> {
    try {
      await this.fitness.ensureLoaded();
      this.applyPlanQuery();
    } catch {
      /* error signal */
    }
  }

  async ensureWeekLoaded(weekStart?: string | null): Promise<void> {
    if (!weekStart && this.week() && this.weekLoadedFor) return;
    if (weekStart && this.week()?.summary.weekStart === weekStart) return;
    try {
      const detail = await this.fitness.loadWeek(weekStart || undefined);
      this.weekLoadedFor = detail.summary.weekStart;
      this.weekWorkoutsOpen.set(true);
    } catch {
      /* error signal */
    }
  }

  async goPrevWeek(): Promise<void> {
    const prev = this.week()?.prevWeek;
    if (!prev) return;
    await this.ensureWeekLoaded(prev);
  }

  async goNextWeek(): Promise<void> {
    const next = this.week()?.nextWeek;
    if (!next) return;
    await this.ensureWeekLoaded(next);
  }

  async goCurrentWeek(): Promise<void> {
    const cur = this.week()?.currentWeek;
    await this.ensureWeekLoaded(cur || undefined);
  }

  toggleWeekWorkouts(): void {
    this.weekWorkoutsOpen.update((v) => !v);
  }

  private async refreshWeekQuiet(): Promise<void> {
    const start = this.week()?.summary.weekStart;
    if (!start) return;
    try {
      const detail = await this.fitness.loadWeek(start);
      this.weekLoadedFor = detail.summary.weekStart;
    } catch {
      /* keep prior */
    }
  }

  private applyPlanQuery(): void {
    const params = new URL(location.href).searchParams;
    const planId = params.get('plan');
    if (!planId) return;
    const plan = this.plans().find((p) => p.id === planId);
    if (!plan) return;
    this.planId.set(plan.id);
    this.titleText.set(plan.name);
    this.notesText.set(plan.notes || '');
    this.rawText.set(plan.rawText || '');
    const sets: FitnessSet[] = (plan.items || []).map((item) => ({
      ...emptySet(),
      exerciseName: item.exerciseName || item.target || '',
      notes: item.notes || item.target || '',
      setKind: 'other',
      weightUnit: this.weightUnitPref(),
    }));
    this.draftSets.set(sets.length ? sets : [emptySet()]);
    void this.router.navigateByUrl('/fitness');
  }

  async formatWithAi(): Promise<void> {
    const text = this.rawText().trim();
    if (!text) return;
    this.parseBusy.set(true);
    this.notice.set(null);
    this.parseFailed.set(false);
    try {
      const parsed = await this.fitness.parseWorkout(text);
      this.applyParsedWorkout(parsed);
      this.parseFailed.set(false);
      this.notice.set('Formatted with AI — review before saving.');
    } catch {
      this.parseFailed.set(true);
      this.notice.set(null);
    } finally {
      this.parseBusy.set(false);
    }
  }

  applyParsedWorkout(parsed: ParsedWorkout): void {
    this.titleText.set(parsed.title || this.titleText());
    this.notesText.set(parsed.notes || this.notesText());
    this.workoutType.set(parsed.workoutType);
    this.parseSource.set(parsed.source);
    const unit = this.weightUnitPref();
    this.draftSets.set(
      (parsed.sets || []).map((s) => ({
        ...emptySet(),
        ...s,
        weightUnit: s.weightUnit || (s.weight != null ? unit : null),
      })),
    );
  }

  startManual(): void {
    this.draftSets.set([emptySet()]);
    this.parseSource.set(null);
    this.parseFailed.set(false);
    this.fitness.clearError();
    this.notice.set('Manual entry — edit sets below.');
  }

  addSet(): void {
    this.draftSets.update((sets) => [
      ...sets,
      { ...emptySet(), weightUnit: this.weightUnitPref() },
    ]);
  }

  removeSet(index: number): void {
    this.draftSets.update((sets) => sets.filter((_, i) => i !== index));
  }

  updateSet(index: number, patch: Partial<FitnessSet>): void {
    this.draftSets.update((sets) =>
      sets.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    );
  }

  async save(): Promise<void> {
    const sets = this.draftSets()
      .map((s) => ({
        ...s,
        exerciseName: s.exerciseName.trim(),
      }))
      .filter((s) => s.exerciseName);
    if (!sets.length) {
      this.notice.set('Add at least one set with an exercise name.');
      return;
    }
    this.saveBusy.set(true);
    this.notice.set(null);
    try {
      const payload = {
        performedAt: localInputToIso(this.performedAtLocal()),
        title: this.titleText().trim(),
        notes: this.notesText().trim(),
        rawText: this.rawText().trim(),
        workoutType: this.workoutType(),
        planId: this.planId(),
        sets,
      };
      const editing = this.editingId();
      const workout = editing
        ? await this.fitness.updateWorkout(editing, payload)
        : await this.fitness.saveWorkout(payload);
      const prCount = workout.newPrs?.length || 0;
      this.notice.set(
        prCount
          ? `Saved. ${prCount} new PR${prCount === 1 ? '' : 's'}!`
          : 'Workout saved.',
      );
      this.resetDraft();
      this.editingId.set(null);
      void this.refreshWeekQuiet();
    } catch {
      /* error */
    } finally {
      this.saveBusy.set(false);
    }
  }

  editWorkout(w: FitnessWorkout): void {
    this.editingId.set(w.id);
    this.rawText.set(w.rawText || '');
    this.titleText.set(w.title || '');
    this.notesText.set(w.notes || '');
    this.workoutType.set(w.workoutType);
    this.planId.set(w.planId);
    this.performedAtLocal.set(isoToLocalInput(w.performedAt));
    this.draftSets.set(
      w.sets.map((s) => ({
        ...emptySet(),
        ...s,
      })),
    );
    void this.router.navigateByUrl('/fitness');
    this.notice.set('Editing workout — save when ready.');
  }

  async deleteWorkout(w: FitnessWorkout): Promise<void> {
    if (!confirm(`Delete “${w.title || 'workout'}” from ${formatFitnessDate(w.performedAt)}?`)) {
      return;
    }
    try {
      await this.fitness.deleteWorkout(w.id);
      if (this.editingId() === w.id) this.resetDraft();
      this.notice.set('Workout deleted.');
      void this.refreshWeekQuiet();
    } catch {
      /* error */
    }
  }

  resetDraft(): void {
    this.editingId.set(null);
    this.rawText.set('');
    this.titleText.set('');
    this.notesText.set('');
    this.workoutType.set('mixed');
    this.planId.set(null);
    this.performedAtLocal.set(isoToLocalInput(new Date().toISOString()));
    this.draftSets.set([]);
    this.parseSource.set(null);
    this.parseFailed.set(false);
  }

  prHintsFor(name: string): string {
    if (!name.trim()) return '';
    const summary = this.fitness.prByExerciseName().get(name.trim().toLowerCase());
    if (!summary || !summary.current.length) return 'No PRs yet';
    return summary.current
      .slice(0, 3)
      .map((p) => `${prKindLabel(p.prKind)}: ${formatPrLine(p)} (${formatFitnessDate(p.achievedAt)})`)
      .join(' · ');
  }

  togglePrHistory(exerciseId: number): void {
    this.expandedPr.update((id) => (id === exerciseId ? null : exerciseId));
  }

  async formatPlan(): Promise<void> {
    const text = this.planRaw().trim();
    if (!text) return;
    this.parseBusy.set(true);
    this.parseFailed.set(false);
    this.notice.set(null);
    try {
      const parsed = await this.fitness.parsePlan(text);
      this.planName.set(parsed.name || this.planName());
      this.planNotes.set(parsed.notes || this.planNotes());
      this.planItems.set(parsed.items || []);
      this.parseFailed.set(false);
      this.notice.set('Plan formatted with AI — review before saving.');
    } catch {
      this.parseFailed.set(true);
      this.notice.set(null);
    } finally {
      this.parseBusy.set(false);
    }
  }

  async savePlan(): Promise<void> {
    const name = this.planName().trim();
    if (!name) {
      this.notice.set('Plan needs a name.');
      return;
    }
    this.saveBusy.set(true);
    try {
      const payload = {
        name,
        notes: this.planNotes().trim(),
        rawText: this.planRaw().trim(),
        items: this.planItems(),
      };
      const editing = this.editingPlanId();
      if (editing) await this.fitness.updatePlan(editing, payload);
      else await this.fitness.savePlan(payload);
      this.notice.set('Plan saved.');
      this.resetPlanDraft();
    } catch {
      /* error */
    } finally {
      this.saveBusy.set(false);
    }
  }

  editPlan(plan: FitnessPlan): void {
    this.editingPlanId.set(plan.id);
    this.planName.set(plan.name);
    this.planNotes.set(plan.notes || '');
    this.planRaw.set(plan.rawText || '');
    this.planItems.set(plan.items || []);
  }

  async deletePlan(plan: FitnessPlan): Promise<void> {
    if (!confirm(`Delete plan “${plan.name}”?`)) return;
    try {
      await this.fitness.deletePlan(plan.id);
      if (this.editingPlanId() === plan.id) this.resetPlanDraft();
      this.notice.set('Plan deleted.');
    } catch {
      /* error */
    }
  }

  startFromPlan(plan: FitnessPlan): void {
    void this.router.navigateByUrl(`/fitness?plan=${encodeURIComponent(plan.id)}`);
    this.planId.set(plan.id);
    this.titleText.set(plan.name);
    this.notesText.set(plan.notes || '');
    this.rawText.set(plan.rawText || '');
    const sets: FitnessSet[] = (plan.items || []).map((item) => ({
      ...emptySet(),
      exerciseName: item.exerciseName || item.target || '',
      notes: item.notes || item.target || '',
      setKind: 'other',
      weightUnit: this.weightUnitPref(),
    }));
    this.draftSets.set(sets.length ? sets : [emptySet()]);
    this.notice.set(`Logging from plan “${plan.name}”.`);
  }

  resetPlanDraft(): void {
    this.editingPlanId.set(null);
    this.planName.set('');
    this.planNotes.set('');
    this.planRaw.set('');
    this.planItems.set([]);
  }

  private ensureManifest(): void {
    if (typeof document === 'undefined') return;
    let link = document.querySelector<HTMLLinkElement>('link[rel="manifest"][data-fitness]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'manifest';
      link.dataset['fitness'] = '1';
      link.href = '/fitness/manifest.webmanifest';
      document.head.appendChild(link);
    }
    let apple = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"][data-fitness]');
    if (!apple) {
      apple = document.createElement('link');
      apple.rel = 'apple-touch-icon';
      apple.dataset['fitness'] = '1';
      apple.href = '/fitness/icons/icon-192.png';
      document.head.appendChild(apple);
    }
  }

  private registerSw(): void {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.register('/fitness-sw.js', { scope: '/fitness' }).catch(() => {
      /* ignore */
    });
  }
}
