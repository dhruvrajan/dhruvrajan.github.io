/**
 * PUT    /api/playlists/:id/songs — replace ordered song slug list
 * POST   /api/playlists/:id/songs — add one song { songSlug }
 * DELETE /api/playlists/:id/songs?songSlug=… — remove one song
 */
import { resolveAccessIdentity } from '../../../_lib/access';
import type { LibraryEnv } from '../../../_lib/env';
import {
  badRequest,
  jsonResponse,
  notFound,
  readJsonBody,
  unauthorized,
} from '../../../_lib/http';
import {
  addSongToPlaylist,
  removeSongFromPlaylist,
  setPlaylistSongs,
} from '../../../_lib/library-db';

export const onRequestPut: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const id = context.params['id'];
  if (typeof id !== 'string' || !id) return badRequest('missing id');

  const body = await readJsonBody<{ songSlugs?: unknown }>(context.request);
  if (!body) return badRequest('invalid json');

  const result = await setPlaylistSongs(db, id, body.songSlugs);
  if ('error' in result) {
    return result.status === 404 ? notFound(result.error) : badRequest(result.error);
  }
  return jsonResponse(result);
};

export const onRequestPost: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const id = context.params['id'];
  if (typeof id !== 'string' || !id) return badRequest('missing id');

  const body = await readJsonBody<{ songSlug?: unknown }>(context.request);
  if (!body) return badRequest('invalid json');

  const result = await addSongToPlaylist(db, id, body.songSlug);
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

  const url = new URL(context.request.url);
  const songSlug = url.searchParams.get('songSlug') || '';
  const result = await removeSongFromPlaylist(db, id, songSlug);
  if ('error' in result) {
    return result.status === 404 ? notFound(result.error) : badRequest(result.error);
  }
  return jsonResponse(result);
};
