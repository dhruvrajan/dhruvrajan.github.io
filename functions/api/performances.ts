/**
 * GET  /api/performances — list performances (Access)
 * POST /api/performances — start a performance (Access); ends any live one first
 */
import { resolveAccessIdentity } from '../_lib/access';
import type { LibraryEnv } from '../_lib/env';
import { badRequest, jsonResponse, readJsonBody, unauthorized } from '../_lib/http';
import { listPerformances, startPerformance } from '../_lib/performances-db';

export const onRequestGet: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const result = await listPerformances(db);
  if ('error' in result) return jsonResponse({ error: result.error }, result.status);
  return jsonResponse({ performances: result });
};

export const onRequestPost: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const body = (await readJsonBody<{ name?: unknown }>(context.request)) || {};
  const result = await startPerformance(db, { name: body.name });
  if ('error' in result) {
    return result.status === 400
      ? badRequest(result.error)
      : jsonResponse({ error: result.error }, result.status);
  }
  return jsonResponse(result, 201);
};
