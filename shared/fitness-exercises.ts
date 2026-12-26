/**
 * Exercise name normalization so "Bench", "bench press", and "bp" share one record.
 */

const ALIASES: Record<string, string> = {
  bench: 'bench press',
  bp: 'bench press',
  'bench press': 'bench press',
  squat: 'back squat',
  'back squat': 'back squat',
  'front squat': 'front squat',
  dl: 'deadlift',
  deadlift: 'deadlift',
  'romanian deadlift': 'romanian deadlift',
  rdl: 'romanian deadlift',
  ohp: 'overhead press',
  'overhead press': 'overhead press',
  'strict press': 'overhead press',
  'shoulder press': 'overhead press',
  pu: 'pull-up',
  pullup: 'pull-up',
  pullups: 'pull-up',
  'pull up': 'pull-up',
  'pull ups': 'pull-up',
  'pull-up': 'pull-up',
  'pull-ups': 'pull-up',
  chinup: 'chin-up',
  'chin up': 'chin-up',
  'chin-up': 'chin-up',
  pushup: 'push-up',
  pushups: 'push-up',
  'push up': 'push-up',
  'push-up': 'push-up',
  row: 'barbell row',
  'barbell row': 'barbell row',
  'bent over row': 'barbell row',
  thruster: 'thruster',
  thrusters: 'thruster',
  cnb: 'clean and jerk',
  'clean and jerk': 'clean and jerk',
  'clean & jerk': 'clean and jerk',
  snatch: 'snatch',
  clean: 'clean',
  'power clean': 'power clean',
  'hang clean': 'hang clean',
  'box jump': 'box jump',
  boxjumps: 'box jump',
  'double under': 'double-under',
  'double unders': 'double-under',
  dus: 'double-under',
  'double-under': 'double-under',
  run: 'run',
  running: 'run',
  bike: 'bike',
  cycling: 'bike',
  hike: 'hike',
  hiking: 'hike',
  rowing: 'row erg',
  'row erg': 'row erg',
  'assault bike': 'assault bike',
  'echo bike': 'echo bike',
  wallball: 'wall ball',
  'wall ball': 'wall ball',
  'wall balls': 'wall ball',
  kbswing: 'kettlebell swing',
  'kb swing': 'kettlebell swing',
  'kettlebell swing': 'kettlebell swing',
};

function collapseKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[&]/g, ' and ')
    .replace(/[_/]+/g, ' ')
    .replace(/[^a-z0-9+\-\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Canonical display name for an exercise input. */
export function canonicalExerciseName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const key = collapseKey(raw);
  if (!key || key.length > 80) return null;
  const aliased = ALIASES[key] || key;
  return aliased.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bAnd\b/g, 'and');
}

/** Stable lookup key (lowercase canonical). */
export function exerciseNameKey(raw: unknown): string | null {
  const name = canonicalExerciseName(raw);
  if (!name) return null;
  return collapseKey(name);
}
