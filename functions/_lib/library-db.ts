/**
 * D1 helpers for custom playlists and per-song status flags.
 * Stores metadata only — never lyrics or passphrases.
 * All SQL is lowercase.
 */

export interface PlaylistRow {
  id: string;
  name: string;
  description: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface PlaylistSongRow {
  playlist_id: string;
  song_slug: string;
  sort_order: number;
}

export interface PlaylistDto {
  id: string;
  name: string;
  description: string;
  sortOrder: number;
  songSlugs: string[];
  createdAt: string;
  updatedAt: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function newId(): string {
  return crypto.randomUUID();
}

function normalizeSlug(slug: unknown): string | null {
  if (typeof slug !== 'string') return null;
  const s = slug.trim().toLowerCase();
  if (!s || s.length > 160) return null;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s)) return null;
  return s;
}

function normalizeName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const s = name.trim().replace(/\s+/g, ' ');
  if (!s || s.length > 120) return null;
  return s;
}

function normalizeDescription(description: unknown): string {
  if (typeof description !== 'string') return '';
  return description.trim().slice(0, 500);
}

export async function listPlaylists(db: D1Database): Promise<PlaylistDto[]> {
  const playlists = await db
    .prepare(
      'select id, name, description, sort_order, created_at, updated_at from playlists order by sort_order asc, created_at asc',
    )
    .all<PlaylistRow>();

  const songs = await db
    .prepare(
      'select playlist_id, song_slug, sort_order from playlist_songs order by sort_order asc, song_slug asc',
    )
    .all<PlaylistSongRow>();

  const byPlaylist = new Map<string, string[]>();
  for (const row of songs.results || []) {
    const list = byPlaylist.get(row.playlist_id) || [];
    list.push(row.song_slug);
    byPlaylist.set(row.playlist_id, list);
  }

  return (playlists.results || []).map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    sortOrder: p.sort_order,
    songSlugs: byPlaylist.get(p.id) || [],
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  }));
}

export async function listDontKnowYet(db: D1Database): Promise<string[]> {
  const rows = await db
    .prepare(
      'select song_slug from song_status where dont_know_yet = 1 order by song_slug asc',
    )
    .all<{ song_slug: string }>();
  return (rows.results || []).map((r) => r.song_slug);
}

export async function createPlaylist(
  db: D1Database,
  input: { name: unknown; description?: unknown },
): Promise<PlaylistDto | { error: string }> {
  const name = normalizeName(input.name);
  if (!name) return { error: 'invalid name' };
  const description = normalizeDescription(input.description);
  const id = newId();
  const ts = nowIso();

  const maxOrder = await db
    .prepare('select coalesce(max(sort_order), -1) as m from playlists')
    .first<{ m: number }>();
  const sortOrder = (maxOrder?.m ?? -1) + 1;

  await db
    .prepare(
      'insert into playlists (id, name, description, sort_order, created_at, updated_at) values (?, ?, ?, ?, ?, ?)',
    )
    .bind(id, name, description, sortOrder, ts, ts)
    .run();

  return {
    id,
    name,
    description,
    sortOrder,
    songSlugs: [],
    createdAt: ts,
    updatedAt: ts,
  };
}

export async function updatePlaylist(
  db: D1Database,
  id: string,
  input: { name?: unknown; description?: unknown; sortOrder?: unknown },
): Promise<PlaylistDto | { error: string; status: number }> {
  const existing = await db
    .prepare(
      'select id, name, description, sort_order, created_at, updated_at from playlists where id = ?',
    )
    .bind(id)
    .first<PlaylistRow>();
  if (!existing) return { error: 'not found', status: 404 };

  let name = existing.name;
  let description = existing.description;
  let sortOrder = existing.sort_order;

  if (input.name !== undefined) {
    const next = normalizeName(input.name);
    if (!next) return { error: 'invalid name', status: 400 };
    name = next;
  }
  if (input.description !== undefined) {
    description = normalizeDescription(input.description);
  }
  if (input.sortOrder !== undefined) {
    if (typeof input.sortOrder !== 'number' || !Number.isFinite(input.sortOrder)) {
      return { error: 'invalid sortOrder', status: 400 };
    }
    sortOrder = Math.trunc(input.sortOrder);
  }

  const ts = nowIso();
  await db
    .prepare(
      'update playlists set name = ?, description = ?, sort_order = ?, updated_at = ? where id = ?',
    )
    .bind(name, description, sortOrder, ts, id)
    .run();

  const songRows = await db
    .prepare(
      'select song_slug from playlist_songs where playlist_id = ? order by sort_order asc, song_slug asc',
    )
    .bind(id)
    .all<{ song_slug: string }>();

  return {
    id,
    name,
    description,
    sortOrder,
    songSlugs: (songRows.results || []).map((r) => r.song_slug),
    createdAt: existing.created_at,
    updatedAt: ts,
  };
}

export async function deletePlaylist(
  db: D1Database,
  id: string,
): Promise<{ ok: true } | { error: string; status: number }> {
  const existing = await db
    .prepare('select id from playlists where id = ?')
    .bind(id)
    .first<{ id: string }>();
  if (!existing) return { error: 'not found', status: 404 };

  await db.prepare('delete from playlist_songs where playlist_id = ?').bind(id).run();
  await db.prepare('delete from playlists where id = ?').bind(id).run();
  return { ok: true };
}

export async function setPlaylistSongs(
  db: D1Database,
  playlistId: string,
  songSlugsInput: unknown,
): Promise<PlaylistDto | { error: string; status: number }> {
  if (!Array.isArray(songSlugsInput)) {
    return { error: 'songSlugs must be an array', status: 400 };
  }

  const existing = await db
    .prepare(
      'select id, name, description, sort_order, created_at, updated_at from playlists where id = ?',
    )
    .bind(playlistId)
    .first<PlaylistRow>();
  if (!existing) return { error: 'not found', status: 404 };

  const slugs: string[] = [];
  const seen = new Set<string>();
  for (const raw of songSlugsInput) {
    const slug = normalizeSlug(raw);
    if (!slug) return { error: 'invalid songSlug', status: 400 };
    if (seen.has(slug)) continue;
    seen.add(slug);
    slugs.push(slug);
  }

  const ts = nowIso();
  const stmts: D1PreparedStatement[] = [
    db.prepare('delete from playlist_songs where playlist_id = ?').bind(playlistId),
  ];
  slugs.forEach((slug, i) => {
    stmts.push(
      db
        .prepare(
          'insert into playlist_songs (playlist_id, song_slug, sort_order) values (?, ?, ?)',
        )
        .bind(playlistId, slug, i),
    );
  });
  stmts.push(
    db
      .prepare('update playlists set updated_at = ? where id = ?')
      .bind(ts, playlistId),
  );
  await db.batch(stmts);

  return {
    id: existing.id,
    name: existing.name,
    description: existing.description,
    sortOrder: existing.sort_order,
    songSlugs: slugs,
    createdAt: existing.created_at,
    updatedAt: ts,
  };
}

export async function addSongToPlaylist(
  db: D1Database,
  playlistId: string,
  songSlugInput: unknown,
): Promise<PlaylistDto | { error: string; status: number }> {
  const slug = normalizeSlug(songSlugInput);
  if (!slug) return { error: 'invalid songSlug', status: 400 };

  const existing = await db
    .prepare(
      'select id, name, description, sort_order, created_at, updated_at from playlists where id = ?',
    )
    .bind(playlistId)
    .first<PlaylistRow>();
  if (!existing) return { error: 'not found', status: 404 };

  const already = await db
    .prepare(
      'select song_slug from playlist_songs where playlist_id = ? and song_slug = ?',
    )
    .bind(playlistId, slug)
    .first<{ song_slug: string }>();

  const ts = nowIso();
  if (!already) {
    const maxOrder = await db
      .prepare(
        'select coalesce(max(sort_order), -1) as m from playlist_songs where playlist_id = ?',
      )
      .bind(playlistId)
      .first<{ m: number }>();
    const sortOrder = (maxOrder?.m ?? -1) + 1;
    await db.batch([
      db
        .prepare(
          'insert into playlist_songs (playlist_id, song_slug, sort_order) values (?, ?, ?)',
        )
        .bind(playlistId, slug, sortOrder),
      db
        .prepare('update playlists set updated_at = ? where id = ?')
        .bind(ts, playlistId),
    ]);
  } else {
    await db
      .prepare('update playlists set updated_at = ? where id = ?')
      .bind(ts, playlistId)
      .run();
  }

  const songRows = await db
    .prepare(
      'select song_slug from playlist_songs where playlist_id = ? order by sort_order asc, song_slug asc',
    )
    .bind(playlistId)
    .all<{ song_slug: string }>();

  return {
    id: existing.id,
    name: existing.name,
    description: existing.description,
    sortOrder: existing.sort_order,
    songSlugs: (songRows.results || []).map((r) => r.song_slug),
    createdAt: existing.created_at,
    updatedAt: ts,
  };
}

export async function removeSongFromPlaylist(
  db: D1Database,
  playlistId: string,
  songSlugInput: string,
): Promise<PlaylistDto | { error: string; status: number }> {
  const slug = normalizeSlug(songSlugInput);
  if (!slug) return { error: 'invalid songSlug', status: 400 };

  const existing = await db
    .prepare(
      'select id, name, description, sort_order, created_at, updated_at from playlists where id = ?',
    )
    .bind(playlistId)
    .first<PlaylistRow>();
  if (!existing) return { error: 'not found', status: 404 };

  const ts = nowIso();
  await db.batch([
    db
      .prepare('delete from playlist_songs where playlist_id = ? and song_slug = ?')
      .bind(playlistId, slug),
    db
      .prepare('update playlists set updated_at = ? where id = ?')
      .bind(ts, playlistId),
  ]);

  const songRows = await db
    .prepare(
      'select song_slug from playlist_songs where playlist_id = ? order by sort_order asc, song_slug asc',
    )
    .bind(playlistId)
    .all<{ song_slug: string }>();

  return {
    id: existing.id,
    name: existing.name,
    description: existing.description,
    sortOrder: existing.sort_order,
    songSlugs: (songRows.results || []).map((r) => r.song_slug),
    createdAt: existing.created_at,
    updatedAt: ts,
  };
}

export async function setDontKnowYet(
  db: D1Database,
  songSlugInput: unknown,
  dontKnowYetInput: unknown,
): Promise<{ songSlug: string; dontKnowYet: boolean } | { error: string }> {
  const slug = normalizeSlug(songSlugInput);
  if (!slug) return { error: 'invalid songSlug' };
  if (typeof dontKnowYetInput !== 'boolean') {
    return { error: 'dontKnowYet must be boolean' };
  }

  const flag = dontKnowYetInput ? 1 : 0;
  if (flag === 1) {
    await db
      .prepare(
        'insert into song_status (song_slug, dont_know_yet) values (?, 1) on conflict(song_slug) do update set dont_know_yet = 1',
      )
      .bind(slug)
      .run();
  } else {
    await db
      .prepare(
        'insert into song_status (song_slug, dont_know_yet) values (?, 0) on conflict(song_slug) do update set dont_know_yet = 0',
      )
      .bind(slug)
      .run();
  }

  return { songSlug: slug, dontKnowYet: dontKnowYetInput };
}

export async function reorderPlaylists(
  db: D1Database,
  orderedIdsInput: unknown,
): Promise<PlaylistDto[] | { error: string }> {
  if (!Array.isArray(orderedIdsInput)) {
    return { error: 'playlistIds must be an array' };
  }
  const ids: string[] = [];
  for (const raw of orderedIdsInput) {
    if (typeof raw !== 'string' || !raw.trim()) {
      return { error: 'invalid playlist id' };
    }
    ids.push(raw.trim());
  }

  const existing = await listPlaylists(db);
  const existingIds = new Set(existing.map((p) => p.id));
  if (ids.length !== existingIds.size || ids.some((id) => !existingIds.has(id))) {
    return { error: 'playlistIds must include every playlist exactly once' };
  }

  const ts = nowIso();
  const stmts = ids.map((id, i) =>
    db
      .prepare('update playlists set sort_order = ?, updated_at = ? where id = ?')
      .bind(i, ts, id),
  );
  if (stmts.length) await db.batch(stmts);
  return listPlaylists(db);
}
