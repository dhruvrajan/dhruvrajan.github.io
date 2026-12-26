import {
  FITNESS_OWNER_EMAIL,
  fitnessEmailAllowed,
  isPrivateFitnessPath,
  isPublicFitnessAssetPath,
  parseFitnessAllowedEmails,
} from '../../../../shared/fitness-auth';
import { canonicalExerciseName, exerciseNameKey } from '../../../../shared/fitness-exercises';
import {
  fallbackParsePlan,
  fallbackParseWorkout,
} from '../../../../shared/fitness-parse-fallback';
import { toLb, toMeters } from '../../../../shared/fitness-units';
import { formatPrLine, formatSetLine, localInputToIso } from './fitness-format';

describe('fitness-auth', () => {
  it('defaults allowlist to Dhruv only so lyrics friends are denied', () => {
    const set = parseFitnessAllowedEmails(undefined);
    expect(set.has(FITNESS_OWNER_EMAIL)).toBe(true);
    expect(fitnessEmailAllowed('friend@example.com', set)).toBe(false);
    expect(fitnessEmailAllowed('dhruv@krishnaprem.com', set)).toBe(true);
    expect(fitnessEmailAllowed('Dhruv@Krishnaprem.com', set)).toBe(true);
  });

  it('treats install assets as public and fitness pages/APIs as private', () => {
    expect(isPublicFitnessAssetPath('/fitness/manifest.webmanifest')).toBe(true);
    expect(isPublicFitnessAssetPath('/fitness/icons/icon-192.png')).toBe(true);
    expect(isPublicFitnessAssetPath('/fitness-sw.js')).toBe(true);
    expect(isPrivateFitnessPath('/fitness')).toBe(true);
    expect(isPrivateFitnessPath('/api/fitness/workouts')).toBe(true);
    expect(isPrivateFitnessPath('/fitness/manifest.webmanifest')).toBe(false);
    expect(isPrivateFitnessPath('/api/public/performances/x')).toBe(false);
  });
});

describe('fitness-exercises', () => {
  it('normalizes aliases onto one key', () => {
    expect(exerciseNameKey('Bench')).toBe(exerciseNameKey('bench press'));
    expect(exerciseNameKey('bp')).toBe(exerciseNameKey('Bench Press'));
    expect(canonicalExerciseName('pu')).toBe('Pull-Up');
    expect(exerciseNameKey('pull-ups')).toBe('pull-up');
  });
});

describe('fitness-units', () => {
  it('compares kg and lb via pounds', () => {
    const a = toLb(100, 'kg');
    const b = toLb(220.46, 'lb');
    expect(Math.abs(a! - b!)).toBeLessThan(0.05);
  });

  it('normalizes distance to meters', () => {
    expect(toMeters(1, 'km')).toBe(1000);
    expect(toMeters(1, 'mi')).toBeCloseTo(1609.344, 3);
  });
});

describe('fitness-parse fallback', () => {
  it('parses a mixed strength/bodyweight log', () => {
    const parsed = fallbackParseWorkout('bench 135x8, 155x5, 155x5; 10 pull-ups');
    expect(parsed.sets.length).toBeGreaterThanOrEqual(4);
    expect(parsed.sets[0]!.exerciseName.toLowerCase()).toContain('bench');
    expect(parsed.sets[0]!.weight).toBe(135);
    expect(parsed.sets[0]!.reps).toBe(8);
    expect(parsed.sets[0]!.weightUnit).toBe('lb');
    const pull = parsed.sets.find((s) => s.exerciseName.toLowerCase().includes('pull'));
    expect(pull?.reps).toBe(10);
    expect(pull?.weight).toBeNull();
  });

  it('parses a simple plan list', () => {
    const parsed = fallbackParsePlan('Squat 5x5\nBench 3x8\nRow 3x10');
    expect(parsed.items.length).toBe(3);
    expect(parsed.items[0]!.exerciseName.toLowerCase()).toContain('squat');
  });
});

describe('fitness-format', () => {
  it('formats sets and PRs', () => {
    expect(
      formatSetLine({
        exerciseName: 'Bench Press',
        setKind: 'strength',
        reps: 5,
        weight: 155,
        weightUnit: 'lb',
        distance: null,
        distanceUnit: null,
        durationSec: null,
        rpe: null,
        notes: '',
      }),
    ).toContain('155lb');
    expect(
      formatPrLine({
        id: 1,
        exerciseId: 1,
        exerciseName: 'Bench Press',
        workoutId: 'w',
        setId: 1,
        prKind: 'weight_reps',
        reps: 5,
        weight: 155,
        weightUnit: 'lb',
        distance: null,
        distanceUnit: null,
        durationSec: null,
        achievedAt: '2026-01-01T00:00:00.000Z',
      }),
    ).toContain('155lb');
  });

  it('round-trips a local datetime roughly', () => {
    const iso = localInputToIso('2026-06-15T09:30');
    expect(iso).toMatch(/2026-06-15T/);
  });
});
