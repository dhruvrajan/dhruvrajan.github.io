import {
  FITNESS_OWNER_EMAIL,
  fitnessEmailAllowed,
  isPrivateFitnessPath,
  isPublicFitnessAssetPath,
  parseFitnessAllowedEmails,
} from '../../../../shared/fitness-auth';
import { extractAiResponseText, extractJsonObject } from '../../../../shared/fitness-ai-response';
import { canonicalExerciseName, exerciseNameKey } from '../../../../shared/fitness-exercises';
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

describe('fitness AI response extraction', () => {
  const sampleJson = JSON.stringify({
    title: 'Personal bests',
    notes: 'Save my personal bests',
    workoutType: 'strength',
    sets: [
      {
        exerciseName: 'Squat',
        setKind: 'strength',
        reps: 8,
        weight: 265,
        weightUnit: 'lb',
        distance: null,
        distanceUnit: null,
        durationSec: null,
        rpe: null,
        notes: '',
      },
    ],
  });

  it('reads legacy string response', () => {
    const text = extractAiResponseText({ response: sampleJson });
    expect(text).toContain('"Squat"');
    const json = extractJsonObject(text) as { sets: unknown[] };
    expect(json.sets).toHaveLength(1);
  });

  it('reads choices[0].message.content and ignores non-string response object', () => {
    const text = extractAiResponseText({
      response: { id: 'resp_1', output: [] },
      choices: [{ message: { role: 'assistant', content: sampleJson } }],
    });
    expect(text).toBe(sampleJson);
    const json = extractJsonObject(text) as { title: string; sets: Array<{ weight: number }> };
    expect(json.title).toBe('Personal bests');
    expect(json.sets[0]!.weight).toBe(265);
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
