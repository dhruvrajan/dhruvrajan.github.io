/**
 * Fitness-only allowlist helpers.
 * Lyrics allowlist must never grant fitness access.
 */

export const FITNESS_OWNER_EMAIL = 'dhruv@krishnaprem.com';

/** Parse FITNESS_ALLOWED_EMAILS; default to Dhruv only when unset/empty. */
export function parseFitnessAllowedEmails(
  csv: string | null | undefined,
): Set<string> {
  const set = new Set<string>();
  for (const part of String(csv || '').split(',')) {
    const email = part.trim().toLowerCase();
    if (email) set.add(email);
  }
  if (set.size === 0) set.add(FITNESS_OWNER_EMAIL);
  return set;
}

export function fitnessEmailAllowed(
  email: string | null | undefined,
  allowed: Set<string>,
): boolean {
  if (!email) return false;
  return allowed.has(String(email).trim().toLowerCase());
}

/** Paths under /fitness that may be fetched without credentials (PWA install). */
export function isPublicFitnessAssetPath(pathname: string): boolean {
  const p = pathname || '/';
  if (p === '/fitness-sw.js') return true;
  if (p === '/fitness/manifest.webmanifest') return true;
  if (p.startsWith('/fitness/icons/')) return true;
  return false;
}

/** True when the request path is a private fitness page or API. */
export function isPrivateFitnessPath(pathname: string): boolean {
  const p = pathname || '/';
  if (isPublicFitnessAssetPath(p)) return false;
  if (p === '/fitness' || p.startsWith('/fitness/')) return true;
  if (p === '/api/fitness' || p.startsWith('/api/fitness/')) return true;
  return false;
}
