/**
 * Validation and matching helpers for live performance song requests.
 * Pure functions — safe to unit test without D1.
 */

export const REQUEST_TITLE_MAX = 100;
export const REQUEST_ARTIST_MAX = 100;
export const REQUEST_NAME_MAX = 100;
export const REQUEST_NOTE_MAX = 200;
export const RATE_LIMIT_MAX = 10;
export const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

export type RequestStatus = 'pending' | 'next' | 'played' | 'skipped';
export type PerformanceStatus = 'live' | 'ended';

export const REQUEST_STATUSES: readonly RequestStatus[] = [
  'pending',
  'next',
  'played',
  'skipped',
] as const;

export const UNKNOWN_SONG_MESSAGE =
  "I don't know this song yet, but thanks for the recommendation. I'll learn it for next time.";

export const THANKS_MESSAGE = 'Thanks! Your request is in.';

export interface CatalogSongRef {
  slug: string;
  title: string;
  artist: string;
}

export interface NormalizedCatalogRequest {
  kind: 'catalog';
  songSlug: string;
  title: string;
  artist: string;
  requesterName: string | null;
  note: string | null;
}

export interface NormalizedUnknownRequest {
  kind: 'unknown';
  title: string;
  artist: string;
  requesterName: string | null;
  note: string | null;
}

export type NormalizedRequest = NormalizedCatalogRequest | NormalizedUnknownRequest;

export interface RequestValidationError {
  error: string;
}

function clipText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const s = value.trim().replace(/\s+/g, ' ');
  if (!s) return null;
  return s.slice(0, max);
}

export function normalizeOptionalName(value: unknown): string | null {
  return clipText(value, REQUEST_NAME_MAX);
}

export function normalizeOptionalNote(value: unknown): string | null {
  return clipText(value, REQUEST_NOTE_MAX);
}

export function normalizeRequiredTitle(value: unknown): string | null {
  return clipText(value, REQUEST_TITLE_MAX);
}

export function normalizeRequiredArtist(value: unknown): string | null {
  return clipText(value, REQUEST_ARTIST_MAX);
}

export function isRequestStatus(value: unknown): value is RequestStatus {
  return typeof value === 'string' && (REQUEST_STATUSES as readonly string[]).includes(value);
}

export function normalizeTitleKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Case-insensitive title match against known catalog songs.
 * Prefer exact normalized title; if multiple artists share a title, require
 * artist when provided, else take the first match.
 */
export function matchKnownCatalogSong(
  title: string,
  artist: string | null | undefined,
  catalog: readonly CatalogSongRef[],
): CatalogSongRef | undefined {
  const titleKey = normalizeTitleKey(title);
  if (!titleKey) return undefined;
  const titleMatches = catalog.filter((s) => normalizeTitleKey(s.title) === titleKey);
  if (!titleMatches.length) return undefined;
  if (artist) {
    const artistKey = normalizeTitleKey(artist);
    const withArtist = titleMatches.find((s) => normalizeTitleKey(s.artist) === artistKey);
    if (withArtist) return withArtist;
  }
  return titleMatches[0];
}

/**
 * Validate a public request body.
 * - catalog: { songSlug, title?, artist?, requesterName?, note? }
 * - unknown: { title, artist, requesterName?, note? } (no songSlug)
 * If an "unknown" title matches a catalog song case-insensitively, treat as catalog.
 */
export function validatePublicRequest(
  body: Record<string, unknown> | null | undefined,
  catalog: readonly CatalogSongRef[],
): NormalizedRequest | RequestValidationError {
  if (!body || typeof body !== 'object') return { error: 'invalid json' };

  const requesterName = normalizeOptionalName(body['requesterName']);
  const note = normalizeOptionalNote(body['note']);

  const rawSlug = body['songSlug'];
  if (typeof rawSlug === 'string' && rawSlug.trim()) {
    const songSlug = rawSlug.trim().toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(songSlug) || songSlug.length > 160) {
      return { error: 'invalid songSlug' };
    }
    const fromCatalog = catalog.find((s) => s.slug === songSlug);
    const title =
      normalizeRequiredTitle(body['title']) ||
      (fromCatalog ? fromCatalog.title : null) ||
      songSlug;
    const artist =
      normalizeRequiredArtist(body['artist']) ||
      (fromCatalog ? fromCatalog.artist : '') ||
      '';
    return {
      kind: 'catalog',
      songSlug,
      title: title.slice(0, REQUEST_TITLE_MAX),
      artist: artist.slice(0, REQUEST_ARTIST_MAX),
      requesterName,
      note,
    };
  }

  const title = normalizeRequiredTitle(body['title']);
  const artist = normalizeRequiredArtist(body['artist']);
  if (!title) return { error: 'title is required' };
  if (!artist) return { error: 'artist is required' };

  const matched = matchKnownCatalogSong(title, artist, catalog);
  if (matched) {
    return {
      kind: 'catalog',
      songSlug: matched.slug,
      title: matched.title,
      artist: matched.artist,
      requesterName,
      note,
    };
  }

  return {
    kind: 'unknown',
    title,
    artist,
    requesterName,
    note,
  };
}

/** Compact url-safe performance codes (8–10 chars). */
export function newPerformanceCode(bytes = 6): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let out = '';
  for (let i = 0; i < buf.length; i++) {
    out += alphabet[buf[i]! % alphabet.length];
  }
  // 6 bytes → 6 chars; pad to 8–10 with more entropy
  const extra = new Uint8Array(4);
  crypto.getRandomValues(extra);
  for (let i = 0; i < 4; i++) out += alphabet[extra[i]! % alphabet.length];
  return out.slice(0, 10);
}

export function defaultPerformanceName(now = new Date()): string {
  return now.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function rateLimitWindowStart(nowMs = Date.now()): string {
  const start = Math.floor(nowMs / RATE_LIMIT_WINDOW_MS) * RATE_LIMIT_WINDOW_MS;
  return new Date(start).toISOString();
}

export function audienceStatusLabel(status: RequestStatus): string {
  switch (status) {
    case 'pending':
      return 'Requested';
    case 'next':
      return 'Up next';
    case 'played':
      return 'Played';
    case 'skipped':
      return 'Skipped';
  }
}
