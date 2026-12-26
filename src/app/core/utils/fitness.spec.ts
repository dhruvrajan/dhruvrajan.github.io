import {
  FITNESS_OWNER_EMAIL,
  fitnessEmailAllowed,
  isPrivateFitnessPath,
  isPublicFitnessAssetPath,
  parseFitnessAllowedEmails,
} from '../../../../shared/fitness-auth';
import {
  aiFinishReason,
  extractAiResponseText,
  extractJsonObject,
  isLikelyTruncatedJson,
  isTruncatedAiResult,
} from '../../../../shared/fitness-ai-response';
import { canonicalExerciseName, exerciseNameKey } from '../../../../shared/fitness-exercises';
import { expandWorkoutSets } from '../../../../shared/fitness-parse-expand';
import { toLb, toMeters } from '../../../../shared/fitness-units';
import {
  isoInWeek,
  laWallTimeToUtcIso,
  shiftWeekStart,
  summarizeWeek,
  weekBoundsFor,
  weekStartForInstant,
} from '../../../../shared/fitness-weeks';
import {
  formatDistanceTotal,
  formatPrLine,
  formatSetLine,
  formatVolume,
  localInputToIso,
} from './fitness-format';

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
    expect(isPrivateFitnessPath('/api/fitness/weeks')).toBe(true);
    expect(isPrivateFitnessPath('/fitness/weeks')).toBe(true);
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

describe('fitness AI response extraction', () => {
  const sampleJson = JSON.stringify({
    title: 'Personal bests',
    notes: 'Save my personal bests',
    workoutType: 'strength',
    entries: [
      {
        exerciseName: 'Squat',
        setKind: 'strength',
        setCount: 3,
        reps: 8,
        weight: 265,
        weightUnit: 'lb',
      },
    ],
  });

  it('reads legacy string response', () => {
    const text = extractAiResponseText({ response: sampleJson });
    expect(text).toContain('"Squat"');
    const json = extractJsonObject(text) as { entries: unknown[] };
    expect(json.entries).toHaveLength(1);
  });

  it('reads choices[0].message.content and ignores non-string response object', () => {
    const text = extractAiResponseText({
      response: { id: 'resp_1', output: [] },
      choices: [{ message: { role: 'assistant', content: sampleJson } }],
    });
    expect(text).toBe(sampleJson);
    const json = extractJsonObject(text) as {
      title: string;
      entries: Array<{ weight: number; setCount: number }>;
    };
    expect(json.title).toBe('Personal bests');
    expect(json.entries[0]!.weight).toBe(265);
    expect(json.entries[0]!.setCount).toBe(3);
  });

  it('reads gpt-oss style choices-only payload', () => {
    const text = extractAiResponseText({
      choices: [{ index: 0, message: { content: sampleJson } }],
    });
    expect(extractJsonObject(text)).toMatchObject({ workoutType: 'strength' });
  });

  it('joins array message content parts', () => {
    const text = extractAiResponseText({
      choices: [
        {
          message: {
            content: [{ type: 'text', text: '{"title":"' }, { type: 'text', text: 'A"}' }],
          },
        },
      ],
    });
    expect(extractJsonObject(text)).toEqual({ title: 'A' });
  });

  it('extracts JSON from fenced markdown', () => {
    const fenced = 'Here you go:\n```json\n' + sampleJson + '\n```\n';
    expect(extractJsonObject(fenced)).toMatchObject({ title: 'Personal bests' });
  });

  it('returns empty for unusable payloads', () => {
    expect(extractAiResponseText({ response: { nested: true } })).toBe('');
    expect(extractAiResponseText(null)).toBe('');
    expect(extractJsonObject('not json')).toBeNull();
  });

  it('detects truncated JSON and length finish_reason', () => {
    const truncated = '{"title":"PBs","entries":[{"exerciseName":"Squat","setCount":3,"reps":';
    expect(isLikelyTruncatedJson(truncated)).toBe(true);
    expect(extractJsonObject(truncated)).toBeNull();
    expect(aiFinishReason({ choices: [{ finish_reason: 'length', message: { content: truncated } }] })).toBe(
      'length',
    );
    expect(
      isTruncatedAiResult(
        { choices: [{ finish_reason: 'length', message: { content: truncated } }] },
        truncated,
      ),
    ).toBe(true);
    expect(isLikelyTruncatedJson(sampleJson)).toBe(false);
  });
});

describe('fitness compact set expansion', () => {
  it('expands setCount entries for a five-lift personal-bests log', () => {
    const sets = expandWorkoutSets({
      title: 'Personal bests',
      notes: 'Save my personal bests',
      workoutType: 'strength',
      entries: [
        { exerciseName: 'Squat', setCount: 3, reps: 8, weight: 265, weightUnit: 'lb' },
        { exerciseName: 'Bench', setCount: 3, reps: 8, weight: 165, weightUnit: 'lb' },
        { exerciseName: 'Overhead Press', setCount: 3, reps: 10, weight: 75, weightUnit: 'lb' },
        { exerciseName: 'Row', setCount: 3, reps: 5, weight: 115, weightUnit: 'lb' },
        { exerciseName: 'Deadlift', setCount: 3, reps: 6, weight: 325, weightUnit: 'lb' },
      ],
    });
    expect(sets).toHaveLength(15);
    expect(sets.filter((s) => s.exerciseName.toLowerCase().includes('squat'))).toHaveLength(3);
    expect(sets.filter((s) => s.exerciseName.toLowerCase().includes('bench'))).toHaveLength(3);
    expect(sets[0]).toMatchObject({ reps: 8, weight: 265, weightUnit: 'lb' });
    expect(sets[sets.length - 1]).toMatchObject({ reps: 6, weight: 325 });
  });

  it('keeps distinct prescriptions as separate entries', () => {
    const sets = expandWorkoutSets({
      entries: [
        { exerciseName: 'Bench Press', setCount: 1, reps: 8, weight: 135 },
        { exerciseName: 'Bench Press', setCount: 2, reps: 5, weight: 155 },
      ],
    });
    expect(sets).toHaveLength(3);
    expect(sets.map((s) => s.weight)).toEqual([135, 155, 155]);
  });

  it('still accepts a legacy expanded sets array', () => {
    const sets = expandWorkoutSets({
      sets: [{ exerciseName: 'Pull-Up', setKind: 'bodyweight', reps: 10, weight: null }],
    });
    expect(sets).toHaveLength(1);
    expect(sets[0]!.exerciseName).toBe('Pull-Up');
    expect(sets[0]!.reps).toBe(10);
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

  it('formats volume and distance with consistent units', () => {
    expect(formatVolume(1080, 'lb')).toBe('1080 lb');
    expect(formatVolume(1080, 'kg')).toContain('kg');
    expect(formatDistanceTotal(1609.344, 'mi')).toContain('1');
    expect(formatDistanceTotal(5000, 'km')).toBe('5 km');
  });
});

describe('fitness-weeks boundaries (America/Los_Angeles, Mon–Sun)', () => {
  it('snaps mid-week dates to Monday and ends Sunday', () => {
    // Wednesday 2026-01-07 LA → week Mon Jan 5 – Sun Jan 11
    const bounds = weekBoundsFor('2026-01-07');
    expect(bounds.weekStart).toBe('2026-01-05');
    expect(bounds.weekEnd).toBe('2026-01-11');
    expect(weekStartForInstant(laWallTimeToUtcIso(2026, 1, 7, 15, 0, 0))).toBe(
      '2026-01-05',
    );
  });

  it('treats Sunday evening LA as still in the same week', () => {
    // 2026-01-11 23:30 PST = 2026-01-12T07:30:00.000Z
    const sundayNight = laWallTimeToUtcIso(2026, 1, 11, 23, 30, 0);
    const bounds = weekBoundsFor(sundayNight);
    expect(bounds.weekStart).toBe('2026-01-05');
    expect(isoInWeek(sundayNight, bounds)).toBe(true);
  });

  it('starts the next week at Monday 00:00 LA', () => {
    const mondayMidnight = laWallTimeToUtcIso(2026, 1, 12, 0, 0, 0);
    const prevSunday = laWallTimeToUtcIso(2026, 1, 11, 23, 59, 59);
    const weekA = weekBoundsFor(prevSunday);
    const weekB = weekBoundsFor(mondayMidnight);
    expect(weekA.weekStart).toBe('2026-01-05');
    expect(weekB.weekStart).toBe('2026-01-12');
    expect(weekA.endIso).toBe(weekB.startIso);
    expect(isoInWeek(mondayMidnight, weekA)).toBe(false);
    expect(isoInWeek(mondayMidnight, weekB)).toBe(true);
  });

  it('uses PST offset (UTC-8) in winter', () => {
    // Monday 2026-01-05 00:00 PST = 08:00 UTC
    const bounds = weekBoundsFor('2026-01-05');
    expect(bounds.startIso).toBe('2026-01-05T08:00:00.000Z');
    expect(bounds.endIso).toBe('2026-01-12T08:00:00.000Z');
  });

  it('uses PDT offset (UTC-7) in summer', () => {
    // Monday 2026-07-06 00:00 PDT = 07:00 UTC
    const bounds = weekBoundsFor('2026-07-06');
    expect(bounds.weekStart).toBe('2026-07-06');
    expect(bounds.startIso).toBe('2026-07-06T07:00:00.000Z');
    expect(bounds.endIso).toBe('2026-07-13T07:00:00.000Z');
  });

  it('handles the spring-forward week (DST starts Sunday)', () => {
    // 2026-03-08: clocks spring forward 2am → 3am PDT
    // Week Mon Mar 2 – Sun Mar 8; next week starts Mon Mar 9 00:00 PDT
    const bounds = weekBoundsFor('2026-03-08');
    expect(bounds.weekStart).toBe('2026-03-02');
    expect(bounds.weekEnd).toBe('2026-03-08');
    // Start still PST (before transition): Mon Mar 2 00:00 PST = 08:00 UTC
    expect(bounds.startIso).toBe('2026-03-02T08:00:00.000Z');
    // End is next Monday after DST: Mon Mar 9 00:00 PDT = 07:00 UTC
    expect(bounds.endIso).toBe('2026-03-09T07:00:00.000Z');

    const justBeforeNext = laWallTimeToUtcIso(2026, 3, 8, 23, 30, 0);
    const justAfterNext = laWallTimeToUtcIso(2026, 3, 9, 0, 0, 0);
    expect(isoInWeek(justBeforeNext, bounds)).toBe(true);
    expect(isoInWeek(justAfterNext, bounds)).toBe(false);
  });

  it('handles the fall-back week (DST ends Sunday)', () => {
    // 2025-11-02: clocks fall back 2am → 1am PST
    // Week Mon Oct 27 – Sun Nov 2
    const bounds = weekBoundsFor('2025-11-02');
    expect(bounds.weekStart).toBe('2025-10-27');
    expect(bounds.weekEnd).toBe('2025-11-02');
    // Start still PDT: Mon Oct 27 00:00 PDT = 07:00 UTC
    expect(bounds.startIso).toBe('2025-10-27T07:00:00.000Z');
    // End after fall-back: Mon Nov 3 00:00 PST = 08:00 UTC
    expect(bounds.endIso).toBe('2025-11-03T08:00:00.000Z');
  });

  it('shifts weeks by Monday keys', () => {
    expect(shiftWeekStart('2026-01-05', -1)).toBe('2025-12-29');
    expect(shiftWeekStart('2026-01-05', 1)).toBe('2026-01-12');
  });
});

describe('fitness-weeks aggregation', () => {
  it('sums sets, volume in lb, distance, duration, and unique exercises', () => {
    const bounds = weekBoundsFor('2026-01-05');
    const summary = summarizeWeek({
      bounds,
      now: laWallTimeToUtcIso(2026, 1, 7, 12, 0, 0),
      workouts: [
        {
          id: 'a',
          performedAt: laWallTimeToUtcIso(2026, 1, 6, 10, 0, 0),
          title: 'Gym',
          workoutType: 'strength',
          sets: [
            {
              exerciseName: 'Bench Press',
              reps: 5,
              weight: 100,
              weightUnit: 'kg',
              distance: null,
              distanceUnit: null,
              durationSec: null,
            },
            {
              exerciseName: 'Bench Press',
              reps: 5,
              weight: 135,
              weightUnit: 'lb',
              distance: null,
              distanceUnit: null,
              durationSec: null,
            },
          ],
        },
        {
          id: 'b',
          performedAt: laWallTimeToUtcIso(2026, 1, 7, 8, 0, 0),
          title: 'Run',
          workoutType: 'cardio',
          sets: [
            {
              exerciseName: 'Run',
              reps: null,
              weight: null,
              weightUnit: null,
              distance: 5,
              distanceUnit: 'km',
              durationSec: 1800,
            },
          ],
        },
      ],
      prs: [
        {
          id: 1,
          exerciseName: 'Bench Press',
          workoutId: 'a',
          prKind: 'max_weight',
          reps: 5,
          weight: 135,
          weightUnit: 'lb',
          distance: null,
          distanceUnit: null,
          durationSec: null,
          achievedAt: laWallTimeToUtcIso(2026, 1, 6, 10, 0, 0),
        },
      ],
    });

    expect(summary.workoutCount).toBe(2);
    expect(summary.setCount).toBe(3);
    expect(summary.exercises).toEqual(['Bench Press', 'Run']);
    expect(summary.activities).toEqual(['cardio', 'strength']);
    expect(summary.prCount).toBe(1);
    expect(summary.isCurrent).toBe(true);
    // 100kg×5 + 135lb×5 ≈ 1102.31 + 675 = 1777.31
    expect(summary.volumeLb).toBeGreaterThan(1770);
    expect(summary.volumeLb).toBeLessThan(1780);
    expect(summary.distanceM).toBe(5000);
    expect(summary.durationSec).toBe(1800);
  });

  it('marks non-current weeks correctly', () => {
    const bounds = weekBoundsFor('2025-12-01');
    const summary = summarizeWeek({
      bounds,
      workouts: [],
      now: laWallTimeToUtcIso(2026, 1, 7, 12, 0, 0),
    });
    expect(summary.isCurrent).toBe(false);
    expect(summary.workoutCount).toBe(0);
  });
});
