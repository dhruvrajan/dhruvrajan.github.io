/**
 * GET/PATCH/DELETE /api/fitness/workouts/:id
 */
import type { LibraryEnv } from '../../../_lib/env';
import { resolveFitnessIdentity } from '../../../_lib/fitness-access';
import { deleteWorkout, getWorkout, updateWorkout } from '../../../_lib/fitness-db';
import {
  badRequest,
  jsonResponse,
  notFound,
  readJsonBody,
  unauthorized,
} from '../../../_lib/http';

export const onRequestGet: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveFitnessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const id = context.params.id;
  if (typeof id !== 'string' || !id) return badRequest('invalid id');

  const result = await getWorkout(db, id);
  if ('error' in result) {
    return result.status === 404 ? notFound(result.error) : jsonResponse({ error: result.error }, result.status);
  }
  return jsonResponse({ workout: result });
};

export const onRequestPatch: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveFitnessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const id = context.params.id;
  if (typeof id !== 'string' || !id) return badRequest('invalid id');

  const body = (await readJsonBody<Record<string, unknown>>(context.request)) || {};
  const result = await updateWorkout(db, id, body);
  if ('error' in result) {
    if (result.status === 404) return notFound(result.error);
    if (result.status === 400) return badRequest(result.error);
    return jsonResponse({ error: result.error }, result.status);
  }
  return jsonResponse({ workout: result });
};

export const onRequestDelete: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveFitnessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const id = context.params.id;
  if (typeof id !== 'string' || !id) return badRequest('invalid id');

  const result = await deleteWorkout(db, id);
  if ('error' in result) {
    return result.status === 404 ? notFound(result.error) : jsonResponse({ error: result.error }, result.status);
  }
  return jsonResponse({ ok: true });
};
