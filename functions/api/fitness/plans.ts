/**
 * GET  /api/fitness/plans
 * POST /api/fitness/plans
 */
import type { LibraryEnv } from '../../_lib/env';
import { resolveFitnessIdentity } from '../../_lib/fitness-access';
import { createPlan, listPlans } from '../../_lib/fitness-db';
import { badRequest, jsonResponse, readJsonBody, unauthorized } from '../../_lib/http';

export const onRequestGet: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveFitnessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const plans = await listPlans(db);
  return jsonResponse({ plans });
};

export const onRequestPost: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveFitnessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const db = context.env.LIBRARY_DB;
  if (!db) return jsonResponse({ error: 'library database unavailable' }, 503);

  const body = (await readJsonBody<Record<string, unknown>>(context.request)) || {};
  const result = await createPlan(db, body);
  if ('error' in result) {
    return result.status === 400
      ? badRequest(result.error)
      : jsonResponse({ error: result.error }, result.status);
  }
  return jsonResponse({ plan: result }, 201);
};
