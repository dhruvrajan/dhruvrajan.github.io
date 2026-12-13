/**
 * PATCH  /api/playlists/:id — rename / update description / sortOrder
 * DELETE /api/playlists/:id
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
import { deletePlaylist, updatePlaylist } from '../../_lib/library-db';

export const onRequestPatch: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const id = context.params['id'];
  if (typeof id !== 'string' || !id) return badRequest('missing id');

  const body = await readJsonBody<{
    name?: unknown;
    description?: unknown;
    sortOrder?: unknown;
  }>(context.request);
  if (!body) return badRequest('invalid json');

  const result = await updatePlaylist(db, id, body);
  if ('error' in result) {
    return result.status === 404 ? notFound(result.error) : badRequest(result.error);
  }
  return jsonResponse(result);
};

export const onRequestDelete: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const id = context.params['id'];
  if (typeof id !== 'string' || !id) return badRequest('missing id');

  const result = await deletePlaylist(db, id);
  if ('error' in result) {
    return result.status === 404 ? notFound(result.error) : badRequest(result.error);
  }
  return jsonResponse({ ok: true });
};
