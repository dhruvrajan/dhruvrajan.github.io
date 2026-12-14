/**
 * POST /api/performances/:id/end — end a live performance (Access)
 */
import { resolveAccessIdentity } from '../../../_lib/access';
import type { LibraryEnv } from '../../../_lib/env';
import { badRequest, jsonResponse, notFound, unauthorized } from '../../../_lib/http';
import { endPerformance } from '../../../_lib/performances-db';

export const onRequestPost: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const id = context.params['id'];
  if (typeof id !== 'string' || !id) return badRequest('missing id');

  const result = await endPerformance(db, id);
  if ('error' in result) {
    return result.status === 404
      ? notFound(result.error)
      : jsonResponse({ error: result.error }, result.status);
  }
  return jsonResponse(result);
};
