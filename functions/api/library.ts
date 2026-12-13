/**
 * GET /api/library — silent auth probe + library snapshot.
 * Unauthenticated / not-allowlisted → 200 { authenticated: false }.
 */
import { resolveAccessIdentity } from '../_lib/access';
import type { LibraryEnv } from '../_lib/env';
import { jsonResponse } from '../_lib/http';
import { listDontKnowYet, listSetlists } from '../_lib/library-db';

export const onRequestGet: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) {
    return jsonResponse({ authenticated: false });
  }

  const db = context.env.LIBRARY_DB;
  if (!db) {
    return jsonResponse({
      authenticated: true,
      email: identity.email,
      setlists: [],
      dontKnowYet: [],
      warning: 'library database unavailable',
    });
  }

  const [setlists, dontKnowYet] = await Promise.all([
    listSetlists(db),
    listDontKnowYet(db),
  ]);

  return jsonResponse({
    authenticated: true,
    email: identity.email,
    setlists,
    dontKnowYet,
  });
};
