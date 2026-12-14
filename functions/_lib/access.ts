/**
 * Shared Cloudflare Access JWT verification for Pages Functions.
 * Accepts Cf-Access-Jwt-Assertion header or CF_Authorization cookie.
 */
import {
  accessCertsUrl,
  emailAllowed,
  identityEmail,
  importRsaPublicKeyJwk,
  parseAllowedEmails,
  verifyAccessJwt,
  type AccessJwtHeader,
} from '../../shared/access-auth';

export interface AccessEnv {
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  LYRICS_ALLOWED_EMAILS?: string;
  /** Local wrangler only — when Access env is unset, treat this email as signed in. */
  LIBRARY_DEV_AUTH_EMAIL?: string;
}

export interface AccessIdentity {
  email: string;
}

interface AccessJwk extends JsonWebKey {
  kid?: string;
}

interface AccessCertsResponse {
  keys?: AccessJwk[];
}

function cookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (key !== name) continue;
    return part.slice(idx + 1).trim() || null;
  }
  return null;
}

/** JWT from Access assertion header or CF_Authorization cookie. */
export function extractAccessJwt(request: Request): string | null {
  const header = request.headers.get('Cf-Access-Jwt-Assertion');
  if (header && header.trim()) return header.trim();
  return cookieValue(request.headers.get('Cookie'), 'CF_Authorization');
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
 * Verify Access JWT + allowlist. Returns null when unsigned / invalid /
 * not allowlisted (never throws for auth failures).
 */
export async function resolveAccessIdentity(
  request: Request,
  env: AccessEnv,
): Promise<AccessIdentity | null> {
  const team = env.CF_ACCESS_TEAM_DOMAIN;
  const aud = env.CF_ACCESS_AUD;
  const allowedCsv = env.LYRICS_ALLOWED_EMAILS;
  if (!team || !aud || !allowedCsv) {
    const devEmail = env.LIBRARY_DEV_AUTH_EMAIL?.trim();
    if (devEmail) return { email: devEmail.toLowerCase() };
    return null;
  }

  const token = extractAccessJwt(request);
  if (!token) return null;

  try {
    const claims = await verifyAccessJwt(token, {
      audience: aud,
      getKey: (header) => jwksGetKey(team, header),
    });
    const email = identityEmail(claims);
    const allowed = parseAllowedEmails(allowedCsv);
    if (!emailAllowed(email, allowed) || !email) return null;
    return { email };
  } catch {
    return null;
  }
}
