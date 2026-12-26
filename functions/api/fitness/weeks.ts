/**
 * GET /api/fitness/weeks?week=YYYY-MM-DD — week summary + workouts (LA Mon–Sun)
 *
 * Date-range query; not limited by the recent history list cap.
 */
import type { LibraryEnv } from '../../_lib/env';
import { resolveFitnessIdentity } from '../../_lib/fitness-access';
import { getWeekDetail } from '../../_lib/fitness-db';
import { jsonResponse, unauthorized } from '../../_lib/http';

export const onRequestGet: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveFitnessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const url = new URL(context.request.url);
  const week = url.searchParams.get('week');
  const result = await getWeekDetail(db, week);
  if ('error' in result) return jsonResponse({ error: result.error }, result.status);
  return jsonResponse(result);
};
