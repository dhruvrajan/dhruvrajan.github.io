/**
 * GET /api/performances/:id/requests — live queue for performer (Access)
 */
import { resolveAccessIdentity } from '../../../_lib/access';
import type { LibraryEnv } from '../../../_lib/env';
import { badRequest, jsonResponse, notFound, unauthorized } from '../../../_lib/http';
import {
  getPerformance,
  groupRequests,
  listRecommendations,
  listRequestsForPerformance,
} from '../../../_lib/performances-db';

export const onRequestGet: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const id = context.params['id'];
  if (typeof id !== 'string' || !id) return badRequest('missing id');

  const perf = await getPerformance(db, id);
  if (perf && 'error' in perf) return jsonResponse({ error: perf.error }, perf.status);
  if (!perf) return notFound('performance not found');

  const rows = await listRequestsForPerformance(db, id);
  if ('error' in rows) return jsonResponse({ error: rows.error }, rows.status);

  const catalogRows = rows.filter((r) => r.song_id != null);
  const grouped = groupRequests(catalogRows);
  const pending = grouped.filter((g) => g.status === 'pending' || g.status === 'next');
  const history = grouped.filter((g) => g.status === 'played' || g.status === 'skipped');

  const recommendations = await listRecommendations(db, id);
  if ('error' in recommendations) {
    return jsonResponse({ error: recommendations.error }, recommendations.status);
  }

  return jsonResponse({
    performance: {
      id: perf.id,
      name: perf.name,
      status: perf.status,
      startedAt: perf.started_at,
      endedAt: perf.ended_at,
      requestUrlPath: `/request/${perf.id}`,
    },
    pending,
    history,
    recommendations,
    pendingCount: pending.reduce((n, g) => n + g.count, 0),
  });
};
