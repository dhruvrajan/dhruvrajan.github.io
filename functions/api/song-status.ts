/**
 * PUT /api/song-status — { songSlug, dontKnowYet: boolean, title?, artist? }
 * Upserts a songs row (surrogate id) and toggles dont_know_yet.
 */
import { resolveAccessIdentity } from '../_lib/access';
import type { LibraryEnv } from '../_lib/env';
import { badRequest, jsonResponse, readJsonBody, unauthorized } from '../_lib/http';
import { setDontKnowYet } from '../_lib/library-db';

export const onRequestPut: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const body = await readJsonBody<{
    songSlug?: unknown;
    dontKnowYet?: unknown;
    title?: unknown;
    artist?: unknown;
  }>(context.request);
  if (!body) return badRequest('invalid json');

  const result = await setDontKnowYet(db, body.songSlug, body.dontKnowYet, {
    title: body.title,
    artist: body.artist,
  });
  if ('error' in result) return badRequest(result.error);
  return jsonResponse(result);
};
