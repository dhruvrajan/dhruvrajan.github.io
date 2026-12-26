/**
 * Fail closed: every /api/fitness/* request requires fitness identity.
 */
import { resolveFitnessIdentity } from '../../_lib/fitness-access';
import type { LibraryEnv } from '../../_lib/env';
import { unauthorized } from '../../_lib/http';

export const onRequest: PagesFunction<LibraryEnv> = async (context) => {
  if (context.request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Cf-Access-Jwt-Assertion',
        'Cache-Control': 'no-store, private',
      },
    });
  }

  const identity = await resolveFitnessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  return context.next();
};
