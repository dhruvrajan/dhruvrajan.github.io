/**
 * POST /api/playlists — create playlist
 * PUT  /api/playlists — reorder playlists { playlistIds: string[] }
 */
import { resolveAccessIdentity } from '../_lib/access';
import type { LibraryEnv } from '../_lib/env';
import { badRequest, jsonResponse, readJsonBody, unauthorized } from '../_lib/http';
import { createPlaylist, reorderPlaylists } from '../_lib/library-db';

export const onRequestPost: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const body = await readJsonBody<{ name?: unknown; description?: unknown }>(
    context.request,
  );
  if (!body) return badRequest('invalid json');

  const result = await createPlaylist(db, {
    name: body.name,
    description: body.description,
  });
  if ('error' in result) return badRequest(result.error);
  return jsonResponse(result, 201);
};

export const onRequestPut: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const body = await readJsonBody<{ playlistIds?: unknown }>(context.request);
  if (!body) return badRequest('invalid json');

  const result = await reorderPlaylists(db, body.playlistIds);
  if ('error' in result) return badRequest(result.error);
  return jsonResponse({ playlists: result });
};
