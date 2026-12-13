/**
 * PUT    /api/setlists/:id/songs — replace ordered song slug list
 * POST   /api/setlists/:id/songs — add one song { songSlug, title?, artist? }
 * DELETE /api/setlists/:id/songs?songSlug=… — remove one song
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
  addSongToSetlist,
  removeSongFromSetlist,
  setSetlistSongs,
} from '../../../_lib/library-db';

export const onRequestPut: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const id = context.params['id'];
  if (typeof id !== 'string' || !id) return badRequest('missing id');

  const body = await readJsonBody<{
    songSlugs?: unknown;
    songs?: { slug?: unknown; title?: unknown; artist?: unknown }[];
  }>(context.request);
  if (!body) return badRequest('invalid json');

  const slugs = Array.isArray(body.songs)
    ? body.songs.map((s) => s?.slug)
    : body.songSlugs;
  const extras = Array.isArray(body.songs)
    ? body.songs.map((s) => ({ title: s?.title, artist: s?.artist }))
    : undefined;

  const result = await setSetlistSongs(db, id, slugs, extras);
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

  const body = await readJsonBody<{
    songSlug?: unknown;
    title?: unknown;
    artist?: unknown;
  }>(context.request);
  if (!body) return badRequest('invalid json');

  const result = await addSongToSetlist(db, id, body.songSlug, {
    title: body.title,
    artist: body.artist,
  });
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
  const result = await removeSongFromSetlist(db, id, songSlug);
  if ('error' in result) {
    return result.status === 404 ? notFound(result.error) : badRequest(result.error);
  }
  return jsonResponse(result);
};
