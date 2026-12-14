/**
 * D1 helpers for live performances and song requests.
 * Metadata only — never lyrics or passphrases. All SQL lowercase.
 */
import { CATALOG_SONGS } from '../../shared/catalog-songs';
import {
  RATE_LIMIT_MAX,
  RATE_LIMIT_WINDOW_MS,
  REQUEST_STATUSES,
  defaultPerformanceName,
  isRequestStatus,
  newPerformanceCode,
  rateLimitWindowStart,
  type NormalizedRequest,
  type RequestStatus,
} from '../../shared/performance-requests';
import { ensureSong } from './library-db';

export interface PerformanceRow {
  id: string;
  name: string;
  status: 'live' | 'ended';
  started_at: string;
  ended_at: string | null;
}

export interface SongRequestRow {
  id: number;
  performance_id: string;
  song_id: number | null;
  requested_title: string | null;
  requested_artist: string | null;
  requester_name: string | null;
  note: string | null;
  status: RequestStatus;
  created_at: string;
  song_slug?: string | null;
  song_title?: string | null;
  song_artist?: string | null;
}

export interface PerformanceDto {
  id: string;
  name: string;
  status: 'live' | 'ended';
  startedAt: string;
  endedAt: string | null;
  requestUrlPath: string;
}

export interface RequestDetailDto {
  id: number;
  performanceId: string;
  songId: number | null;
  songSlug: string | null;
  title: string;
  artist: string;
  requesterName: string | null;
  note: string | null;
  status: RequestStatus;
  createdAt: string;
  isRecommendation: boolean;
}

export interface GroupedRequestDto {
  key: string;
  songId: number | null;
  songSlug: string | null;
  title: string;
  artist: string;
  status: RequestStatus;
  count: number;
  newestAt: string;
  requestIds: number[];
  requesters: { name: string | null; note: string | null; createdAt: string; id: number }[];
  isRecommendation: boolean;
}

export interface PublicBoardItem {
  key: string;
  title: string;
  artist: string;
  status: RequestStatus;
  count: number;
  songSlug: string | null;
  isRecommendation: boolean;
}

export interface PublicSongDto {
  id: number | null;
  slug: string;
  title: string;
  artist: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function toPerformanceDto(row: PerformanceRow): PerformanceDto {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    requestUrlPath: `/request/${row.id}`,
  };
}

function requestTitle(row: SongRequestRow): string {
  return row.song_title || row.requested_title || row.song_slug || 'Unknown';
}

function requestArtist(row: SongRequestRow): string {
  return row.song_artist || row.requested_artist || '';
}

function toRequestDetail(row: SongRequestRow): RequestDetailDto {
  return {
    id: row.id,
    performanceId: row.performance_id,
    songId: row.song_id,
    songSlug: row.song_slug || null,
    title: requestTitle(row),
    artist: requestArtist(row),
    requesterName: row.requester_name,
    note: row.note,
    status: row.status,
    createdAt: row.created_at,
    isRecommendation: row.song_id == null,
  };
}

function groupKey(row: SongRequestRow): string {
  if (row.song_id != null) return `song:${row.song_id}`;
  const t = (row.requested_title || '').trim().toLowerCase();
  const a = (row.requested_artist || '').trim().toLowerCase();
  return `unk:${t}|${a}`;
}

export function groupRequests(rows: SongRequestRow[]): GroupedRequestDto[] {
  const map = new Map<string, GroupedRequestDto>();
  for (const row of rows) {
    const key = groupKey(row);
    const existing = map.get(key);
    const requester = {
      name: row.requester_name,
      note: row.note,
      createdAt: row.created_at,
      id: row.id,
    };
    if (!existing) {
      map.set(key, {
        key,
        songId: row.song_id,
        songSlug: row.song_slug || null,
        title: requestTitle(row),
        artist: requestArtist(row),
        status: row.status,
        count: 1,
        newestAt: row.created_at,
        requestIds: [row.id],
        requesters: [requester],
        isRecommendation: row.song_id == null,
      });
      continue;
    }
    existing.count += 1;
    existing.requestIds.push(row.id);
    existing.requesters.push(requester);
    if (row.created_at > existing.newestAt) {
      existing.newestAt = row.created_at;
      // Prefer active status priority: next > pending > played > skipped among group
      if (row.status === 'next' || existing.status === 'skipped' || existing.status === 'played') {
        if (row.status === 'next' || row.status === 'pending') existing.status = row.status;
      }
    }
  }

  const statusRank: Record<RequestStatus, number> = {
    next: 0,
    pending: 1,
    played: 2,
    skipped: 3,
  };

  return [...map.values()].sort((a, b) => {
    const sr = statusRank[a.status] - statusRank[b.status];
    if (sr !== 0) return sr;
    return b.newestAt.localeCompare(a.newestAt);
  });
}

export function toPublicBoard(rows: SongRequestRow[]): PublicBoardItem[] {
  return groupRequests(rows).map((g) => ({
    key: g.key,
    title: g.title,
    artist: g.artist,
    status: g.status,
    count: g.count,
    songSlug: g.songSlug,
    isRecommendation: g.isRecommendation,
  }));
}

function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /no such table|no such view/i.test(msg);
}

export async function listPerformances(
  db: D1Database,
): Promise<PerformanceDto[] | { error: string; status: number }> {
  try {
    const rows = await db
      .prepare(
        'select id, name, status, started_at, ended_at from performances order by started_at desc',
      )
      .all<PerformanceRow>();
    return (rows.results || []).map(toPerformanceDto);
  } catch (err) {
    if (isMissingTableError(err)) {
      return { error: 'performances not set up yet — apply the D1 migration', status: 503 };
    }
    throw err;
  }
}

export async function getPerformance(
  db: D1Database,
  id: string,
): Promise<PerformanceRow | null | { error: string; status: number }> {
  try {
    return await db
      .prepare(
        'select id, name, status, started_at, ended_at from performances where id = ?',
      )
      .bind(id)
      .first<PerformanceRow>();
  } catch (err) {
    if (isMissingTableError(err)) {
      return { error: 'performances not set up yet — apply the D1 migration', status: 503 };
    }
    throw err;
  }
}

export async function startPerformance(
  db: D1Database,
  input: { name?: unknown },
): Promise<PerformanceDto | { error: string; status: number }> {
  try {
    const ts = nowIso();
    let name =
      typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ').slice(0, 120) : '';
    if (!name) name = defaultPerformanceName(new Date(ts));

    const live = await db
      .prepare("select id from performances where status = 'live'")
      .all<{ id: string }>();
    const stmts: D1PreparedStatement[] = [];
    for (const row of live.results || []) {
      stmts.push(
        db
          .prepare("update performances set status = 'ended', ended_at = ? where id = ?")
          .bind(ts, row.id),
      );
    }

    let id = newPerformanceCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      const clash = await db
        .prepare('select id from performances where id = ?')
        .bind(id)
        .first<{ id: string }>();
      if (!clash) break;
      id = newPerformanceCode();
    }

    stmts.push(
      db
        .prepare(
          "insert into performances (id, name, status, started_at, ended_at) values (?, ?, 'live', ?, null)",
        )
        .bind(id, name, ts),
    );
    await db.batch(stmts);

    return {
      id,
      name,
      status: 'live',
      startedAt: ts,
      endedAt: null,
      requestUrlPath: `/request/${id}`,
    };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { error: 'performances not set up yet — apply the D1 migration', status: 503 };
    }
    throw err;
  }
}

export async function endPerformance(
  db: D1Database,
  id: string,
): Promise<PerformanceDto | { error: string; status: number }> {
  try {
    const existing = await getPerformance(db, id);
    if (existing && 'error' in existing) return existing;
    if (!existing) return { error: 'not found', status: 404 };
    if (existing.status === 'ended') return toPerformanceDto(existing);

    const ts = nowIso();
    await db
      .prepare("update performances set status = 'ended', ended_at = ? where id = ?")
      .bind(ts, id)
      .run();
    return toPerformanceDto({ ...existing, status: 'ended', ended_at: ts });
  } catch (err) {
    if (isMissingTableError(err)) {
      return { error: 'performances not set up yet — apply the D1 migration', status: 503 };
    }
    throw err;
  }
}

const REQUEST_SELECT = `select r.id, r.performance_id, r.song_id, r.requested_title, r.requested_artist,
  r.requester_name, r.note, r.status, r.created_at,
  s.slug as song_slug, s.title as song_title, s.artist as song_artist
  from song_requests r
  left join songs s on s.id = r.song_id`;

export async function listRequestsForPerformance(
  db: D1Database,
  performanceId: string,
): Promise<SongRequestRow[] | { error: string; status: number }> {
  try {
    const rows = await db
      .prepare(`${REQUEST_SELECT} where r.performance_id = ? order by r.created_at desc`)
      .bind(performanceId)
      .all<SongRequestRow>();
    return rows.results || [];
  } catch (err) {
    if (isMissingTableError(err)) {
      return { error: 'performances not set up yet — apply the D1 migration', status: 503 };
    }
    throw err;
  }
}

export async function listRecommendations(
  db: D1Database,
  performanceId?: string,
): Promise<RequestDetailDto[] | { error: string; status: number }> {
  try {
    const sql = performanceId
      ? `${REQUEST_SELECT} where r.song_id is null and r.performance_id = ? order by r.created_at desc`
      : `${REQUEST_SELECT} where r.song_id is null order by r.created_at desc limit 200`;
    const stmt = performanceId ? db.prepare(sql).bind(performanceId) : db.prepare(sql);
    const rows = await stmt.all<SongRequestRow>();
    return (rows.results || []).map(toRequestDetail);
  } catch (err) {
    if (isMissingTableError(err)) {
      return { error: 'performances not set up yet — apply the D1 migration', status: 503 };
    }
    throw err;
  }
}

export async function updateRequestStatus(
  db: D1Database,
  requestId: number,
  statusInput: unknown,
): Promise<RequestDetailDto | { error: string; status: number }> {
  if (!isRequestStatus(statusInput)) {
    return {
      error: `status must be one of ${REQUEST_STATUSES.join(', ')}`,
      status: 400,
    };
  }
  try {
    const existing = await db
      .prepare(`${REQUEST_SELECT} where r.id = ?`)
      .bind(requestId)
      .first<SongRequestRow>();
    if (!existing) return { error: 'not found', status: 404 };

    // When marking played/skipped/next, update sibling duplicates in the same group
    // that share the same song (or unknown title/artist) within the performance.
    if (existing.song_id != null) {
      await db
        .prepare(
          `update song_requests set status = ? where performance_id = ? and song_id = ? and status in ('pending', 'next', 'played', 'skipped')`,
        )
        .bind(statusInput, existing.performance_id, existing.song_id)
        .run();
    } else {
      await db
        .prepare(
          `update song_requests set status = ?
           where performance_id = ? and song_id is null
             and lower(coalesce(requested_title, '')) = lower(coalesce(?, ''))
             and lower(coalesce(requested_artist, '')) = lower(coalesce(?, ''))`,
        )
        .bind(
          statusInput,
          existing.performance_id,
          existing.requested_title,
          existing.requested_artist,
        )
        .run();
    }

    const updated = await db
      .prepare(`${REQUEST_SELECT} where r.id = ?`)
      .bind(requestId)
      .first<SongRequestRow>();
    if (!updated) return { error: 'not found', status: 404 };
    return toRequestDetail(updated);
  } catch (err) {
    if (isMissingTableError(err)) {
      return { error: 'performances not set up yet — apply the D1 migration', status: 503 };
    }
    throw err;
  }
}

async function hashIp(ip: string, performanceId: string): Promise<string> {
  const data = new TextEncoder().encode(`${performanceId}:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export function clientIp(request: Request): string {
  const cf = request.headers.get('CF-Connecting-IP');
  if (cf && cf.trim()) return cf.trim();
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'unknown';
}

export async function assertRateLimit(
  db: D1Database,
  performanceId: string,
  request: Request,
): Promise<{ ok: true } | { error: string; status: number }> {
  const ip = clientIp(request);
  const ipHash = await hashIp(ip, performanceId);
  const windowStart = rateLimitWindowStart();
  try {
    const row = await db
      .prepare(
        'select request_count from request_rate_limits where performance_id = ? and ip_hash = ? and window_start = ?',
      )
      .bind(performanceId, ipHash, windowStart)
      .first<{ request_count: number }>();

    const count = row?.request_count ?? 0;
    if (count >= RATE_LIMIT_MAX) {
      return { error: 'too many requests — try again in a few minutes', status: 429 };
    }

    await db
      .prepare(
        `insert into request_rate_limits (performance_id, ip_hash, window_start, request_count)
         values (?, ?, ?, 1)
         on conflict(performance_id, ip_hash, window_start)
         do update set request_count = request_count + 1`,
      )
      .bind(performanceId, ipHash, windowStart)
      .run();

    // Best-effort prune of old windows
    const cutoff = new Date(Date.now() - RATE_LIMIT_WINDOW_MS * 3).toISOString();
    await db
      .prepare('delete from request_rate_limits where window_start < ?')
      .bind(cutoff)
      .run();

    return { ok: true };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { error: 'performances not set up yet — apply the D1 migration', status: 503 };
    }
    throw err;
  }
}

export async function createSongRequest(
  db: D1Database,
  performanceId: string,
  normalized: NormalizedRequest,
): Promise<
  | { request: RequestDetailDto; message: string; kind: 'catalog' | 'unknown' }
  | { error: string; status: number }
> {
  try {
    const perf = await getPerformance(db, performanceId);
    if (perf && 'error' in perf) return perf;
    if (!perf) return { error: 'This performance has ended', status: 404 };
    if (perf.status !== 'live') {
      return { error: 'This performance has ended', status: 410 };
    }

    const ts = nowIso();
    if (normalized.kind === 'catalog') {
      const song = await ensureSong(db, normalized.songSlug, {
        title: normalized.title,
        artist: normalized.artist,
      });
      if ('error' in song) return { error: song.error, status: 400 };

      const inserted = await db
        .prepare(
          `insert into song_requests
            (performance_id, song_id, requested_title, requested_artist, requester_name, note, status, created_at)
           values (?, ?, ?, ?, ?, ?, 'pending', ?)
           returning id`,
        )
        .bind(
          performanceId,
          song.id,
          normalized.title,
          normalized.artist,
          normalized.requesterName,
          normalized.note,
          ts,
        )
        .first<{ id: number }>();

      if (!inserted) return { error: 'could not create request', status: 500 };

      return {
        kind: 'catalog',
        message: 'Thanks! Your request is in.',
        request: {
          id: inserted.id,
          performanceId,
          songId: song.id,
          songSlug: song.slug,
          title: song.title || normalized.title,
          artist: song.artist || normalized.artist,
          requesterName: normalized.requesterName,
          note: normalized.note,
          status: 'pending',
          createdAt: ts,
          isRecommendation: false,
        },
      };
    }

    const inserted = await db
      .prepare(
        `insert into song_requests
          (performance_id, song_id, requested_title, requested_artist, requester_name, note, status, created_at)
         values (?, null, ?, ?, ?, ?, 'pending', ?)
         returning id`,
      )
      .bind(
        performanceId,
        normalized.title,
        normalized.artist,
        normalized.requesterName,
        normalized.note,
        ts,
      )
      .first<{ id: number }>();

    if (!inserted) return { error: 'could not create request', status: 500 };

    return {
      kind: 'unknown',
      message:
        "I don't know this song yet, but thanks for the recommendation. I'll learn it for next time.",
      request: {
        id: inserted.id,
        performanceId,
        songId: null,
        songSlug: null,
        title: normalized.title,
        artist: normalized.artist,
        requesterName: normalized.requesterName,
        note: normalized.note,
        status: 'pending',
        createdAt: ts,
        isRecommendation: true,
      },
    };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { error: 'performances not set up yet — apply the D1 migration', status: 503 };
    }
    throw err;
  }
}

export async function knownSongsForPublic(
  db: D1Database,
): Promise<PublicSongDto[] | { error: string; status: number }> {
  try {
    const flagged = await db
      .prepare('select slug from songs where dont_know_yet = 1')
      .all<{ slug: string }>();
    const dontKnow = new Set((flagged.results || []).map((r) => r.slug));

    const idRows = await db.prepare('select id, slug from songs').all<{ id: number; slug: string }>();
    const idBySlug = new Map((idRows.results || []).map((r) => [r.slug, r.id]));

    return CATALOG_SONGS.filter((s) => !dontKnow.has(s.slug)).map((s) => ({
      id: idBySlug.get(s.slug) ?? null,
      slug: s.slug,
      title: s.title,
      artist: s.artist,
    }));
  } catch (err) {
    if (isMissingTableError(err)) {
      // Songs table may exist while performances do not — still serve catalog.
      if (/songs/i.test(String(err))) {
        return CATALOG_SONGS.map((s) => ({
          id: null,
          slug: s.slug,
          title: s.title,
          artist: s.artist,
        }));
      }
      return { error: 'performances not set up yet — apply the D1 migration', status: 503 };
    }
    throw err;
  }
}

export { toRequestDetail, groupKey };
