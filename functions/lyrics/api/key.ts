/**
 * GET /lyrics/api/key — returns the lyrics passphrase only after a valid
 * Cloudflare Access JWT whose email is on the allowlist.
 * Never logs the passphrase. Never hardcodes it.
 */
import { resolveAccessIdentity } from '../../_lib/access';
import { jsonResponse, unauthorized } from '../../_lib/http';

interface Env {
  LYRICS_PASSPHRASE?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  LYRICS_ALLOWED_EMAILS?: string;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const passphrase = context.env.LYRICS_PASSPHRASE;
  if (!passphrase) return unauthorized();

  const identity = await resolveAccessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  return jsonResponse({ passphrase }, 200);
};
