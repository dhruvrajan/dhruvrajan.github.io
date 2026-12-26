/**
 * In-memory fitness store for local mock API (no Access / D1).
 */
import { randomUUID } from 'node:crypto';

const ALIASES = {
  bench: 'bench press',
  bp: 'bench press',
  squat: 'back squat',
  dl: 'deadlift',
  pu: 'pull-up',
  pullup: 'pull-up',
  pullups: 'pull-up',
  'pull up': 'pull-up',
  'pull-ups': 'pull-up',
  row: 'barbell row',
};

function collapseKey(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9+\-\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonicalExerciseName(raw) {
  const key = collapseKey(raw);
  if (!key) return null;
  const aliased = ALIASES[key] || key;
  return aliased.replace(/\b\w/g, (c) => c.toUpperCase());
}

function exerciseNameKey(raw) {
  const name = canonicalExerciseName(raw);
  return name ? collapseKey(name) : null;
}

function toLb(weight, unit) {
  if (!Number.isFinite(weight)) return null;
  if (unit === 'kg') return weight * 2.2046226218;
  return weight;
}

function toMeters(distance, unit) {
  if (!Number.isFinite(distance)) return null;
  if (unit === 'mi') return distance * 1609.344;
  if (unit === 'km') return distance * 1000;
  return distance;
}

const FITNESS_WEEK_TZ = 'America/Los_Angeles';
const WEEKDAY_TO_MON = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

function pad2(n) {
  return String(n).padStart(2, '0');
}

function addCivilDays(year, month, day, delta) {
  const d = new Date(Date.UTC(year, month - 1, day + delta));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function laWallTimeToUtcIso(year, month, day, hour = 0, minute = 0, second = 0) {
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
      const sign = off[1].startsWith('-') ? -1 : 1;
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

function weekStartForInstant(instant) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: FITNESS_WEEK_TZ,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (type) => parts.find((p) => p.type === type)?.value || '0';
  const offset = WEEKDAY_TO_MON[get('weekday')] ?? 0;
  const mon = addCivilDays(Number(get('year')), Number(get('month')), Number(get('day')), -offset);
  return `${mon.year}-${pad2(mon.month)}-${pad2(mon.day)}`;
}

function weekBoundsFor(weekOrInstant) {
  let weekStart;
  if (typeof weekOrInstant === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(weekOrInstant)) {
    const [y, m, d] = weekOrInstant.split('-').map(Number);
    const noon = laWallTimeToUtcIso(y, m, d, 12, 0, 0);
    weekStart = weekStartForInstant(noon);
  } else {
    weekStart = weekStartForInstant(weekOrInstant || new Date());
  }
  const [ys, ms, ds] = weekStart.split('-').map(Number);
  const endDay = addCivilDays(ys, ms, ds, 6);
  const nextMon = addCivilDays(ys, ms, ds, 7);
  return {
    weekStart,
    weekEnd: `${endDay.year}-${pad2(endDay.month)}-${pad2(endDay.day)}`,
    startIso: laWallTimeToUtcIso(ys, ms, ds, 0, 0, 0),
    endIso: laWallTimeToUtcIso(nextMon.year, nextMon.month, nextMon.day, 0, 0, 0),
  };
}

function shiftWeekStart(weekStart, deltaWeeks) {
  const [y, m, d] = weekStart.split('-').map(Number);
  const next = addCivilDays(y, m, d, deltaWeeks * 7);
  return `${next.year}-${pad2(next.month)}-${pad2(next.day)}`;
}

function summarizeWeek(bounds, weekWorkouts, weekPrs, now = new Date()) {
  const currentStart = weekStartForInstant(now);
  const exercises = new Set();
  const activities = new Set();
  let setCount = 0;
  let volumeLb = 0;
  let distanceM = 0;
  let durationSec = 0;
  for (const w of weekWorkouts) {
    activities.add(w.workoutType);
    for (const s of w.sets || []) {
      setCount += 1;
      if (s.exerciseName) exercises.add(s.exerciseName);
      if (s.weight != null && s.reps != null && s.reps > 0) {
        const lb = toLb(s.weight, s.weightUnit);
        if (lb != null) volumeLb += lb * s.reps;
      }
      if (s.distance != null) {
        const meters = toMeters(s.distance, s.distanceUnit);
        if (meters != null) distanceM += meters;
      }
      if (s.durationSec != null && s.durationSec > 0) durationSec += s.durationSec;
    }
  }
  return {
    weekStart: bounds.weekStart,
    weekEnd: bounds.weekEnd,
    startIso: bounds.startIso,
    endIso: bounds.endIso,
    isCurrent: bounds.weekStart === currentStart,
    workoutCount: weekWorkouts.length,
    setCount,
    exercises: [...exercises].sort((a, b) => a.localeCompare(b)),
    activities: [...activities].sort((a, b) => a.localeCompare(b)),
    volumeLb: Math.round(volumeLb * 100) / 100,
    distanceM: Math.round(distanceM * 1000) / 1000,
    durationSec,
    prCount: weekPrs.length,
  };
}

function buildWeekDetail(weekParam) {
  const now = new Date();
  const currentWeek = weekStartForInstant(now);
  let bounds = weekBoundsFor(weekParam || currentWeek);
  if (bounds.weekStart > currentWeek) bounds = weekBoundsFor(currentWeek);
  const weekWorkouts = workouts
    .filter((w) => w.performedAt >= bounds.startIso && w.performedAt < bounds.endIso)
    .slice()
    .sort((a, b) => (a.performedAt < b.performedAt ? 1 : -1));
  const weekPrs = prs
    .filter((p) => p.achievedAt >= bounds.startIso && p.achievedAt < bounds.endIso)
    .slice()
    .sort((a, b) => (a.achievedAt < b.achievedAt ? -1 : 1));
  const earliestAt = workouts.reduce((min, w) => {
    if (!min || w.performedAt < min) return w.performedAt;
    return min;
  }, null);
  const earliestWeek = earliestAt ? weekStartForInstant(earliestAt) : null;
  let prevWeek = shiftWeekStart(bounds.weekStart, -1);
  if (!earliestWeek || prevWeek < earliestWeek) prevWeek = null;
  let nextWeek = shiftWeekStart(bounds.weekStart, 1);
  if (nextWeek > currentWeek) nextWeek = null;
  return {
    summary: summarizeWeek(bounds, weekWorkouts, weekPrs, now),
    workouts: weekWorkouts,
    prs: weekPrs,
    earliestWeek,
    currentWeek,
    prevWeek,
    nextWeek,
  };
}

function fallbackParseWorkout(text) {
  const sets = [];
  for (const chunk of String(text || '')
    .split(/[;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const weightSets = chunk.match(
      /^(.+?)\s+((?:\d+(?:\.\d+)?(?:\s*(?:lb|lbs|kg|kgs))?\s*x\s*\d+\s*(?:,\s*)?)+)/i,
    );
    if (weightSets) {
      const name = canonicalExerciseName(weightSets[1]) || weightSets[1].trim();
      for (const part of weightSets[2].split(',').map((p) => p.trim()).filter(Boolean)) {
        const m = part.match(/^(\d+(?:\.\d+)?)\s*(lb|lbs|kg|kgs)?\s*x\s*(\d+)$/i);
        if (!m) continue;
        sets.push({
          exerciseName: name,
          setKind: 'strength',
          reps: Number(m[3]),
          weight: Number(m[1]),
          weightUnit: m[2] && /^kg/i.test(m[2]) ? 'kg' : 'lb',
          distance: null,
          distanceUnit: null,
          durationSec: null,
          rpe: null,
          notes: '',
        });
      }
      continue;
    }
    const bodyweight = chunk.match(/^(\d+)\s+(.+)$/i);
    if (bodyweight) {
      sets.push({
        exerciseName: canonicalExerciseName(bodyweight[2]) || bodyweight[2].trim(),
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
    sets.push({
      exerciseName: canonicalExerciseName(chunk) || chunk,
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
  return {
    title: sets[0]?.exerciseName || 'Workout',
    notes: '',
    workoutType: 'mixed',
    sets,
    source: 'fallback',
  };
}

function fallbackParsePlan(text) {
  const items = String(text || '')
    .split(/\n+/)
    .map((l) => l.replace(/^[-*•\d.\)\s]+/, '').trim())
    .filter(Boolean)
    .map((line) => ({
      exerciseName: canonicalExerciseName(line) || line,
      notes: '',
      target: line,
    }));
  return {
    name: items[0]?.exerciseName || 'Plan',
    notes: '',
    items,
    source: 'fallback',
  };
}

/** @type {Map<string, { id: number, name: string, nameKey: string }>} */
const exercises = new Map();
let nextExerciseId = 1;
/** @type {any[]} */
let workouts = [];
/** @type {any[]} */
let plans = [];
/** @type {any[]} */
let prs = [];
let nextSetId = 1;
let nextPrId = 1;

function ensureExercise(nameInput) {
  const name = canonicalExerciseName(nameInput) || String(nameInput || '').trim();
  const key = exerciseNameKey(nameInput) || collapseKey(name);
  if (!key) return null;
  let row = exercises.get(key);
  if (!row) {
    row = { id: nextExerciseId++, name, nameKey: key };
    exercises.set(key, row);
  }
  return row;
}

function detectPrs(workout, insertedSets) {
  const newPrs = [];
  for (const { id: setId, set } of insertedSets) {
    const exId = set.exercise.id;
    if (set.weight != null && set.reps != null && set.reps > 0) {
      const weightLb = toLb(set.weight, set.weightUnit || 'lb');
      const prev = prs
        .filter((p) => p.exerciseId === exId && p.prKind === 'weight_reps' && p.reps === set.reps)
        .sort((a, b) => (b.weightLb || 0) - (a.weightLb || 0))[0];
      if (weightLb != null && (!prev || weightLb > prev.weightLb + 1e-6)) {
        const pr = {
          id: nextPrId++,
          exerciseId: exId,
          exerciseName: set.exercise.name,
          workoutId: workout.id,
          setId,
          prKind: 'weight_reps',
          reps: set.reps,
          weight: set.weight,
          weightUnit: set.weightUnit || 'lb',
          weightLb,
          distance: null,
          distanceUnit: null,
          durationSec: null,
          achievedAt: workout.performedAt,
        };
        prs.push(pr);
        newPrs.push(pr);
      }
    }
    if (set.weight == null && set.reps != null && set.reps > 0 && set.distance == null) {
      const prev = prs
        .filter((p) => p.exerciseId === exId && p.prKind === 'max_reps')
        .sort((a, b) => (b.reps || 0) - (a.reps || 0))[0];
      if (!prev || set.reps > prev.reps) {
        const pr = {
          id: nextPrId++,
          exerciseId: exId,
          exerciseName: set.exercise.name,
          workoutId: workout.id,
          setId,
          prKind: 'max_reps',
          reps: set.reps,
          weight: null,
          weightUnit: null,
          distance: null,
          distanceUnit: null,
          durationSec: null,
          achievedAt: workout.performedAt,
        };
        prs.push(pr);
        newPrs.push(pr);
      }
    }
  }
  return newPrs;
}

function summarizePrs() {
  /** @type {Map<number, any>} */
  const byEx = new Map();
  for (const pr of [...prs].sort((a, b) => b.achievedAt.localeCompare(a.achievedAt))) {
    let row = byEx.get(pr.exerciseId);
    if (!row) {
      row = {
        exerciseId: pr.exerciseId,
        exerciseName: pr.exerciseName,
        current: [],
        history: [],
      };
      byEx.set(pr.exerciseId, row);
    }
    row.history.push(pr);
  }
  for (const row of byEx.values()) {
    const best = new Map();
    for (const pr of row.history) {
      let key = pr.prKind;
      if (pr.prKind === 'weight_reps') key += `:r${pr.reps}`;
      const cur = best.get(key);
      let better = !cur;
      if (cur && pr.prKind === 'weight_reps') {
        better =
          (pr.weightLb || toLb(pr.weight, pr.weightUnit) || 0) >
          (cur.weightLb || toLb(cur.weight, cur.weightUnit) || 0);
      } else if (cur && pr.prKind === 'max_reps') {
        better = (pr.reps || 0) > (cur.reps || 0);
      }
      if (better) best.set(key, pr);
    }
    row.current = [...best.values()];
  }
  return [...byEx.values()].sort((a, b) => a.exerciseName.localeCompare(b.exerciseName));
}

export function handleFitness(req, res, path, method, url, readBody, json, authenticated) {
  if (!path.startsWith('/api/fitness')) return false;

  if (!authenticated) {
    json(res, 401, { error: 'unauthorized' });
    return true;
  }

  if (method === 'POST' && path === '/api/fitness/parse') {
    return readBody(req).then((body) => {
      const text = String(body?.text || '');
      if (body?.kind === 'plan') {
        json(res, 200, { kind: 'plan', parsed: fallbackParsePlan(text) });
      } else {
        json(res, 200, { kind: 'workout', parsed: fallbackParseWorkout(text) });
      }
      return true;
    });
  }

  if (path === '/api/fitness/workouts') {
    if (method === 'GET') {
      json(res, 200, { workouts });
      return true;
    }
    if (method === 'POST') {
      return readBody(req).then((body) => {
        const now = new Date().toISOString();
        const id = randomUUID();
        const setsIn = Array.isArray(body?.sets) ? body.sets : [];
        const inserted = [];
        const sets = setsIn.map((s, i) => {
          const exercise = ensureExercise(s.exerciseName);
          const set = {
            id: nextSetId++,
            exerciseId: exercise?.id,
            exerciseName: exercise?.name || s.exerciseName,
            sortOrder: i,
            setKind: s.setKind || 'strength',
            reps: s.reps ?? null,
            weight: s.weight ?? null,
            weightUnit: s.weightUnit ?? null,
            distance: s.distance ?? null,
            distanceUnit: s.distanceUnit ?? null,
            durationSec: s.durationSec ?? null,
            rpe: s.rpe ?? null,
            notes: s.notes || '',
          };
          if (exercise) inserted.push({ id: set.id, set: { ...set, exercise } });
          return set;
        });
        const workout = {
          id,
          performedAt: body?.performedAt || now,
          title: body?.title || '',
          notes: body?.notes || '',
          rawText: body?.rawText || '',
          workoutType: body?.workoutType || 'mixed',
          planId: body?.planId || null,
          sets,
          newPrs: [],
          createdAt: now,
          updatedAt: now,
        };
        workout.newPrs = detectPrs(workout, inserted);
        const prSetIds = new Set(workout.newPrs.map((p) => p.setId));
        workout.sets = sets.map((s) => ({ ...s, isNewPr: prSetIds.has(s.id) }));
        workouts = [workout, ...workouts];
        json(res, 201, { workout });
        return true;
      });
    }
  }

  const wMatch = path.match(/^\/api\/fitness\/workouts\/([^/]+)$/);
  if (wMatch) {
    const id = decodeURIComponent(wMatch[1]);
    const idx = workouts.findIndex((w) => w.id === id);
    if (method === 'GET') {
      if (idx < 0) json(res, 404, { error: 'not found' });
      else json(res, 200, { workout: workouts[idx] });
      return true;
    }
    if (method === 'DELETE') {
      if (idx < 0) json(res, 404, { error: 'not found' });
      else {
        workouts.splice(idx, 1);
        prs = prs.filter((p) => p.workoutId !== id);
        json(res, 200, { ok: true });
      }
      return true;
    }
    if (method === 'PATCH') {
      if (idx < 0) {
        json(res, 404, { error: 'not found' });
        return true;
      }
      return readBody(req).then((body) => {
        const prev = workouts[idx];
        prs = prs.filter((p) => p.workoutId !== id);
        const setsIn = Array.isArray(body?.sets) ? body.sets : prev.sets;
        const inserted = [];
        const sets = setsIn.map((s, i) => {
          const exercise = ensureExercise(s.exerciseName);
          const set = {
            id: nextSetId++,
            exerciseId: exercise?.id,
            exerciseName: exercise?.name || s.exerciseName,
            sortOrder: i,
            setKind: s.setKind || 'strength',
            reps: s.reps ?? null,
            weight: s.weight ?? null,
            weightUnit: s.weightUnit ?? null,
            distance: s.distance ?? null,
            distanceUnit: s.distanceUnit ?? null,
            durationSec: s.durationSec ?? null,
            rpe: s.rpe ?? null,
            notes: s.notes || '',
          };
          if (exercise) inserted.push({ id: set.id, set: { ...set, exercise } });
          return set;
        });
        const workout = {
          ...prev,
          performedAt: body?.performedAt || prev.performedAt,
          title: body?.title ?? prev.title,
          notes: body?.notes ?? prev.notes,
          rawText: body?.rawText ?? prev.rawText,
          workoutType: body?.workoutType || prev.workoutType,
          planId: body?.planId !== undefined ? body.planId : prev.planId,
          sets,
          updatedAt: new Date().toISOString(),
        };
        workout.newPrs = detectPrs(workout, inserted);
        const prSetIds = new Set(workout.newPrs.map((p) => p.setId));
        workout.sets = sets.map((s) => ({ ...s, isNewPr: prSetIds.has(s.id) }));
        workouts[idx] = workout;
        json(res, 200, { workout });
        return true;
      });
    }
  }

  if (method === 'GET' && path === '/api/fitness/weeks') {
    const week = url.searchParams.get('week');
    if (week && !/^\d{4}-\d{2}-\d{2}$/.test(week)) {
      json(res, 400, { error: 'invalid week' });
      return true;
    }
    json(res, 200, buildWeekDetail(week));
    return true;
  }

  if (method === 'GET' && path === '/api/fitness/prs') {
    const exercise = url.searchParams.get('exercise');
    const all = summarizePrs();
    if (exercise) {
      const found = all.find(
        (e) =>
          String(e.exerciseId) === exercise ||
          e.exerciseName.toLowerCase() === exercise.toLowerCase(),
      );
      if (!found) json(res, 404, { error: 'not found' });
      else json(res, 200, { exercise: found });
      return true;
    }
    json(res, 200, { exercises: all });
    return true;
  }

  if (path === '/api/fitness/plans') {
    if (method === 'GET') {
      json(res, 200, { plans });
      return true;
    }
    if (method === 'POST') {
      return readBody(req).then((body) => {
        const now = new Date().toISOString();
        const plan = {
          id: randomUUID(),
          name: String(body?.name || '').trim() || 'Plan',
          notes: body?.notes || '',
          rawText: body?.rawText || '',
          items: Array.isArray(body?.items) ? body.items : [],
          createdAt: now,
          updatedAt: now,
        };
        plans = [plan, ...plans];
        json(res, 201, { plan });
        return true;
      });
    }
  }

  const pMatch = path.match(/^\/api\/fitness\/plans\/([^/]+)$/);
  if (pMatch) {
    const id = decodeURIComponent(pMatch[1]);
    const idx = plans.findIndex((p) => p.id === id);
    if (method === 'GET') {
      if (idx < 0) json(res, 404, { error: 'not found' });
      else json(res, 200, { plan: plans[idx] });
      return true;
    }
    if (method === 'DELETE') {
      if (idx < 0) json(res, 404, { error: 'not found' });
      else {
        plans.splice(idx, 1);
        json(res, 200, { ok: true });
      }
      return true;
    }
    if (method === 'PATCH') {
      if (idx < 0) {
        json(res, 404, { error: 'not found' });
        return true;
      }
      return readBody(req).then((body) => {
        const plan = {
          ...plans[idx],
          name: body?.name ?? plans[idx].name,
          notes: body?.notes ?? plans[idx].notes,
          rawText: body?.rawText ?? plans[idx].rawText,
          items: body?.items ?? plans[idx].items,
          updatedAt: new Date().toISOString(),
        };
        plans[idx] = plan;
        json(res, 200, { plan });
        return true;
      });
    }
  }

  json(res, 404, { error: 'not found' });
  return true;
}

function makeSet(exercise, partial) {
  return {
    id: nextSetId++,
    exerciseId: exercise.id,
    exerciseName: exercise.name,
    sortOrder: 0,
    setKind: 'strength',
    reps: null,
    weight: null,
    weightUnit: null,
    distance: null,
    distanceUnit: null,
    durationSec: null,
    rpe: null,
    notes: '',
    ...partial,
  };
}

function finalizeWorkout(workout) {
  const inserted = workout.sets.map((s) => ({
    id: s.id,
    set: {
      ...s,
      exercise: exercises.get(exerciseNameKey(s.exerciseName)),
    },
  }));
  workout.newPrs = detectPrs(workout, inserted);
  const prSetIds = new Set(workout.newPrs.map((p) => p.setId));
  workout.sets = workout.sets.map((s, i) => ({
    ...s,
    sortOrder: i,
    isNewPr: prSetIds.has(s.id),
  }));
  return workout;
}

export function seedFitnessDemo() {
  const now = new Date().toISOString();
  const bench = ensureExercise('Bench Press');
  const pull = ensureExercise('Pull-Up');
  const squat = ensureExercise('Back Squat');
  const run = ensureExercise('Run');
  const bike = ensureExercise('Bike');
  const hike = ensureExercise('Hike');
  const thruster = ensureExercise('Thruster');

  const daysAgo = (n, hour = 9) => {
    const d = new Date(Date.now() - 86400000 * n);
    // Keep seed times in the afternoon UTC so LA civil dates stay stable in screenshots
    d.setUTCHours(hour + 8, 0, 0, 0);
    return d.toISOString();
  };

  const w1 = finalizeWorkout({
    id: randomUUID(),
    performedAt: daysAgo(2),
    title: 'Push day',
    notes: '',
    rawText: 'bench 135x8, 155x5; 10 pull-ups',
    workoutType: 'strength',
    planId: null,
    sets: [
      makeSet(bench, { setKind: 'strength', reps: 8, weight: 135, weightUnit: 'lb' }),
      makeSet(bench, { setKind: 'strength', reps: 5, weight: 155, weightUnit: 'lb' }),
      makeSet(pull, { setKind: 'bodyweight', reps: 10 }),
    ],
    newPrs: [],
    createdAt: now,
    updatedAt: now,
  });

  const w2 = finalizeWorkout({
    id: randomUUID(),
    performedAt: daysAgo(1, 7),
    title: 'Morning run',
    notes: '',
    rawText: 'run 3.2 mi 32:00',
    workoutType: 'cardio',
    planId: null,
    sets: [
      makeSet(run, {
        setKind: 'cardio',
        distance: 3.2,
        distanceUnit: 'mi',
        durationSec: 32 * 60,
      }),
    ],
    newPrs: [],
    createdAt: now,
    updatedAt: now,
  });

  const w3 = finalizeWorkout({
    id: randomUUID(),
    performedAt: daysAgo(4),
    title: 'CrossFit Fran',
    notes: '',
    rawText: '21-15-9 thrusters + pull-ups',
    workoutType: 'crossfit',
    planId: null,
    sets: [
      makeSet(thruster, { setKind: 'for_time', reps: 21, weight: 95, weightUnit: 'lb' }),
      makeSet(pull, { setKind: 'for_time', reps: 21 }),
      makeSet(thruster, { setKind: 'for_time', reps: 15, weight: 95, weightUnit: 'lb' }),
      makeSet(pull, { setKind: 'for_time', reps: 15 }),
    ],
    newPrs: [],
    createdAt: now,
    updatedAt: now,
  });

  const w4 = finalizeWorkout({
    id: randomUUID(),
    performedAt: daysAgo(9),
    title: 'Legs + hike',
    notes: '',
    rawText: 'squat 185x5; hike 4 mi',
    workoutType: 'mixed',
    planId: null,
    sets: [
      makeSet(squat, { setKind: 'strength', reps: 5, weight: 185, weightUnit: 'lb' }),
      makeSet(squat, { setKind: 'strength', reps: 5, weight: 185, weightUnit: 'lb' }),
      makeSet(hike, {
        setKind: 'cardio',
        distance: 4,
        distanceUnit: 'mi',
        durationSec: 75 * 60,
      }),
    ],
    newPrs: [],
    createdAt: now,
    updatedAt: now,
  });

  const w5 = finalizeWorkout({
    id: randomUUID(),
    performedAt: daysAgo(12, 17),
    title: 'Evening bike',
    notes: '',
    rawText: 'bike 12 mi',
    workoutType: 'cardio',
    planId: null,
    sets: [
      makeSet(bike, {
        setKind: 'cardio',
        distance: 12,
        distanceUnit: 'mi',
        durationSec: 48 * 60,
      }),
    ],
    newPrs: [],
    createdAt: now,
    updatedAt: now,
  });

  workouts = [w2, w1, w3, w4, w5];

  plans = [
    {
      id: randomUUID(),
      name: 'Strength A',
      notes: 'Gym + CrossFit mix',
      rawText: 'Squat 5x5\nBench 3x8\nRow 3x10',
      items: [
        { exerciseName: 'Back Squat', target: 'Squat 5x5', notes: '5x5' },
        { exerciseName: 'Bench Press', target: 'Bench 3x8', notes: '3x8' },
        { exerciseName: 'Barbell Row', target: 'Row 3x10', notes: '3x10' },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];
}
