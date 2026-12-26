/**
 * GET  /api/fitness/workouts — list recent workouts
 * POST /api/fitness/workouts — create workout
 */
import type { LibraryEnv } from '../../_lib/env';
import { resolveFitnessIdentity } from '../../_lib/fitness-access';
import { createWorkout, listWorkouts } from '../../_lib/fitness-db';
import { badRequest, jsonResponse, readJsonBody, unauthorized } from '../../_lib/http';

export const onRequestGet: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveFitnessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const url = new URL(context.request.url);
  const limit = Number(url.searchParams.get('limit') || '50');
  const result = await listWorkouts(db, limit);
  if ('error' in result) return jsonResponse({ error: result.error }, result.status);
  return jsonResponse({ workouts: result });
};

export const onRequestPost: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveFitnessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const body = (await readJsonBody<Record<string, unknown>>(context.request)) || {};
  const result = await createWorkout(db, body);
  if ('error' in result) {
    return result.status === 400
      ? badRequest(result.error)
      : jsonResponse({ error: result.error }, result.status);
  }
  return jsonResponse({ workout: result }, 201);
};
