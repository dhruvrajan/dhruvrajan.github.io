/**
 * POST /api/public/performances/:code/requests — audience song request (public)
 * No Access required. Rate-limited per IP-hash.
 */
import { CATALOG_SONGS } from '../../../../../shared/catalog-songs';
import {
  THANKS_MESSAGE,
  UNKNOWN_SONG_MESSAGE,
  validatePublicRequest,
} from '../../../../../shared/performance-requests';
import type { LibraryEnv } from '../../../../_lib/env';
import {
  badRequest,
  jsonResponse,
  readJsonBody,
} from '../../../../_lib/http';
import {
  assertRateLimit,
  createSongRequest,
} from '../../../../_lib/performances-db';

export const onRequestPost: PagesFunction<LibraryEnv> = async (context) => {
  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const code = context.params['code'];
  if (typeof code !== 'string' || !code) return badRequest('missing code');

  const body = await readJsonBody<Record<string, unknown>>(context.request);
  const normalized = validatePublicRequest(body, CATALOG_SONGS);
  if ('error' in normalized) return badRequest(normalized.error);

  const limited = await assertRateLimit(db, code, context.request);
  if ('error' in limited) return jsonResponse({ error: limited.error }, limited.status);

  const result = await createSongRequest(db, code, normalized);
  if ('error' in result) {
    return jsonResponse({ error: result.error }, result.status);
  }

  return jsonResponse(
    {
      ok: true,
      kind: result.kind,
      message: result.kind === 'unknown' ? UNKNOWN_SONG_MESSAGE : THANKS_MESSAGE,
      request: {
        id: result.request.id,
        status: result.request.status,
        title: result.request.title,
        artist: result.request.artist,
        isRecommendation: result.request.isRecommendation,
      },
    },
    201,
  );
};
