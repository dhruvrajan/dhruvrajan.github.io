/**
 * GET /api/fitness/prs — current + history PRs by exercise
 * GET /api/fitness/prs?exercise=bench — one exercise (name or id)
 */
import type { LibraryEnv } from '../../_lib/env';
import { resolveFitnessIdentity } from '../../_lib/fitness-access';
import { listExercisePrs, listPrSummaries } from '../../_lib/fitness-db';
import { jsonResponse, notFound, unauthorized } from '../../_lib/http';

export const onRequestGet: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveFitnessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const url = new URL(context.request.url);
  const exercise = url.searchParams.get('exercise');
  if (exercise) {
    const result = await listExercisePrs(db, exercise);
    if ('error' in result) {
      return result.status === 404
        ? notFound(result.error)
        : jsonResponse({ error: result.error }, result.status);
    }
    return jsonResponse({ exercise: result });
  }

  const result = await listPrSummaries(db);
  if ('error' in result) return jsonResponse({ error: result.error }, result.status);
  return jsonResponse({ exercises: result });
};
