/**
 * GET /api/public/performances/:code — public performance + known songs + board
 * No Access required.
 */
import type { LibraryEnv } from '../../../_lib/env';
import { badRequest, jsonResponse } from '../../../_lib/http';
import {
  getPerformance,
  knownSongsForPublic,
  listRequestsForPerformance,
  toPublicBoard,
} from '../../../_lib/performances-db';

export const onRequestGet: PagesFunction<LibraryEnv> = async (context) => {
  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const code = context.params['code'];
  if (typeof code !== 'string' || !code) return badRequest('missing code');

  const perf = await getPerformance(db, code);
  if (perf && 'error' in perf) return jsonResponse({ error: perf.error }, perf.status);
  if (!perf) {
    return jsonResponse(
      { error: 'This performance has ended', status: 'ended', name: null, songs: [], board: [] },
      404,
    );
  }

  const songs = await knownSongsForPublic(db);
  if ('error' in songs) return jsonResponse({ error: songs.error }, songs.status);

  const rows = await listRequestsForPerformance(db, code);
  if ('error' in rows) return jsonResponse({ error: rows.error }, rows.status);

  // Public board: catalog requests only (no unknown recommendations / no names/notes)
  const board = toPublicBoard(rows.filter((r) => r.song_id != null));

  return jsonResponse({
    id: perf.id,
    name: perf.name,
    status: perf.status,
    startedAt: perf.started_at,
    endedAt: perf.ended_at,
    songs,
    board,
  });
};
