/**
 * Fitness Access gate — fails closed; lyrics allowlist never grants access.
 */
import {
  accessCertsUrl,
  identityEmail,
  importRsaPublicKeyJwk,
  verifyAccessJwt,
  type AccessJwtHeader,
} from '../../shared/access-auth';
import {
  FITNESS_OWNER_EMAIL,
  fitnessEmailAllowed,
  parseFitnessAllowedEmails,
} from '../../shared/fitness-auth';
import { extractAccessJwt, type AccessEnv, type AccessIdentity } from './access';

export interface FitnessAccessEnv extends AccessEnv {
  /** Comma-separated; defaults to dhruv@krishnaprem.com when unset. */
  FITNESS_ALLOWED_EMAILS?: string;
}

interface AccessJwk extends JsonWebKey {
  kid?: string;
}

interface AccessCertsResponse {
  keys?: AccessJwk[];
}

async function jwksGetKey(
  teamDomain: string,
  header: AccessJwtHeader,
): Promise<CryptoKey> {
  const res = await fetch(accessCertsUrl(teamDomain), {
    cf: { cacheTtl: 3600, cacheEverything: true },
  });
  if (!res.ok) {
    throw new Error('Could not load Access certs');
  }
  const data = (await res.json()) as AccessCertsResponse;
  const keys = Array.isArray(data.keys) ? data.keys : [];
  const jwk =
    (header.kid && keys.find((k) => k && k.kid === header.kid)) || keys[0];
  if (!jwk) {
    throw new Error('No Access signing key');
  }
  return importRsaPublicKeyJwk(jwk);
}

/**
 * Verify Access JWT + fitness allowlist (not LYRICS_ALLOWED_EMAILS).
 * Returns null when unsigned / invalid / not fitness-allowlisted.
 */
export async function resolveFitnessIdentity(
  request: Request,
  env: FitnessAccessEnv,
): Promise<AccessIdentity | null> {
  const allowed = parseFitnessAllowedEmails(env.FITNESS_ALLOWED_EMAILS);
  const team = env.CF_ACCESS_TEAM_DOMAIN;
  const aud = env.CF_ACCESS_AUD;

  if (!team || !aud) {
    const devEmail = env.LIBRARY_DEV_AUTH_EMAIL?.trim().toLowerCase();
    if (devEmail && fitnessEmailAllowed(devEmail, allowed)) {
      return { email: devEmail };
    }
    return null;
  }

  const token = extractAccessJwt(request);
  if (!token) return null;

  try {
    const claims = await verifyAccessJwt(token, {
      audience: aud,
      getKey: (header) => jwksGetKey(team, header),
    });
    const email = identityEmail(claims)?.toLowerCase() || null;
    if (!fitnessEmailAllowed(email, allowed)) return null;
    return { email: email || FITNESS_OWNER_EMAIL };
  } catch {
    return null;
  }
}
