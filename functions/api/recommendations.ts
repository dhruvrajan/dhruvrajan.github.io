/**
 * GET /api/recommendations — unknown-song recommendations (Access)
 * Optional ?performanceId= to scope to one performance.
 */
import { resolveAccessIdentity } from '../_lib/access';
import type { LibraryEnv } from '../_lib/env';
import { jsonResponse, unauthorized } from '../_lib/http';
import { listRecommendations } from '../_lib/performances-db';

export const onRequestGet: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const url = new URL(context.request.url);
  const performanceId = url.searchParams.get('performanceId') || undefined;

  const result = await listRecommendations(db, performanceId || undefined);
  if ('error' in result) return jsonResponse({ error: result.error }, result.status);
  return jsonResponse({ recommendations: result });
};
