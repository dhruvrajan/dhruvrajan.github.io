/**
 * PATCH /api/requests/:id — { status: pending|next|played|skipped } (Access)
 */
import { resolveAccessIdentity } from '../../_lib/access';
import type { LibraryEnv } from '../../_lib/env';
import {
  badRequest,
  jsonResponse,
  notFound,
  readJsonBody,
  unauthorized,
} from '../../_lib/http';
import { updateRequestStatus } from '../../_lib/performances-db';

export const onRequestPatch: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const idRaw = context.params['id'];
  const id = typeof idRaw === 'string' ? Number(idRaw) : NaN;
  if (!Number.isFinite(id) || id < 1) return badRequest('invalid id');

  const body = await readJsonBody<{ status?: unknown }>(context.request);
  if (!body) return badRequest('invalid json');

  const result = await updateRequestStatus(db, Math.trunc(id), body.status);
  if ('error' in result) {
    return result.status === 404
      ? notFound(result.error)
      : badRequest(result.error);
  }
  return jsonResponse(result);
};
