/**
 * D1 helpers for custom setlists and per-song status flags.
 * Stores metadata only — never lyrics or passphrases.
 * Songs use a surrogate `id` distinct from slug/title so renames stay stable.
 * All SQL is lowercase.
 */

export interface SongRow {
  id: number;
  slug: string;
  title: string | null;
  artist: string | null;
  dont_know_yet: number;
  created_at: string;
  updated_at: string;
}

export interface SetlistRow {
  id: string;
  name: string;
  description: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface SetlistSongJoinRow {
  setlist_id: string;
  song_id: number;
  sort_order: number;
  slug: string;
}

export interface SongRefDto {
  songId: number;
  slug: string;
}

export interface SetlistDto {
  id: string;
  name: string;
  description: string;
  sortOrder: number;
  songs: SongRefDto[];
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

function normalizeOptionalText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const s = value.trim().replace(/\s+/g, ' ');
  if (!s) return null;
  return s.slice(0, max);
}

function songRef(row: { id: number; slug: string }): SongRefDto {
  return { songId: Number(row.id), slug: row.slug };
}

/**
 * Look up a catalog song by slug, creating a surrogate-id row if needed.
 * Optional title/artist are stored when provided (never lyrics).
 */
export async function ensureSong(
  db: D1Database,
  slugInput: unknown,
  extra?: { title?: unknown; artist?: unknown },
): Promise<SongRow | { error: string }> {
  const slug = normalizeSlug(slugInput);
  if (!slug) return { error: 'invalid songSlug' };

  const title = normalizeOptionalText(extra?.title, 200);
  const artist = normalizeOptionalText(extra?.artist, 200);
  const ts = nowIso();

  const existing = await db
    .prepare(
      'select id, slug, title, artist, dont_know_yet, created_at, updated_at from songs where slug = ?',
    )
    .bind(slug)
    .first<SongRow>();

  if (existing) {
    const nextTitle = existing.title || title;
    const nextArtist = existing.artist || artist;
    if (nextTitle !== existing.title || nextArtist !== existing.artist) {
      await db
        .prepare('update songs set title = ?, artist = ?, updated_at = ? where id = ?')
        .bind(nextTitle, nextArtist, ts, existing.id)
        .run();
      return { ...existing, title: nextTitle, artist: nextArtist, updated_at: ts };
    }
    return existing;
  }

  const inserted = await db
    .prepare(
      'insert into songs (slug, title, artist, dont_know_yet, created_at, updated_at) values (?, ?, ?, 0, ?, ?) returning id, slug, title, artist, dont_know_yet, created_at, updated_at',
    )
    .bind(slug, title, artist, ts, ts)
    .first<SongRow>();

  if (!inserted) return { error: 'could not create song' };
  return inserted;
}

async function songsForSetlist(db: D1Database, setlistId: string): Promise<SongRefDto[]> {
  const rows = await db
    .prepare(
      'select ss.song_id as id, s.slug as slug from setlist_songs ss join songs s on s.id = ss.song_id where ss.setlist_id = ? order by ss.sort_order asc, s.slug asc',
    )
    .bind(setlistId)
    .all<{ id: number; slug: string }>();
  return (rows.results || []).map(songRef);
}

function toSetlistDto(row: SetlistRow, songs: SongRefDto[]): SetlistDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    sortOrder: row.sort_order,
    songs,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listSetlists(db: D1Database): Promise<SetlistDto[]> {
  const setlists = await db
    .prepare(
      'select id, name, description, sort_order, created_at, updated_at from setlists order by sort_order asc, created_at asc',
    )
    .all<SetlistRow>();

  const songs = await db
    .prepare(
      'select ss.setlist_id as setlist_id, ss.song_id as song_id, ss.sort_order as sort_order, s.slug as slug from setlist_songs ss join songs s on s.id = ss.song_id order by ss.sort_order asc, s.slug asc',
    )
    .all<SetlistSongJoinRow>();

  const bySetlist = new Map<string, SongRefDto[]>();
  for (const row of songs.results || []) {
    const list = bySetlist.get(row.setlist_id) || [];
    list.push({ songId: row.song_id, slug: row.slug });
    bySetlist.set(row.setlist_id, list);
  }

  return (setlists.results || []).map((s) => toSetlistDto(s, bySetlist.get(s.id) || []));
}

export async function listDontKnowYet(db: D1Database): Promise<SongRefDto[]> {
  const rows = await db
    .prepare(
      'select id, slug from songs where dont_know_yet = 1 order by slug asc',
    )
    .all<{ id: number; slug: string }>();
  return (rows.results || []).map(songRef);
}

export async function createSetlist(
  db: D1Database,
  input: { name: unknown; description?: unknown },
): Promise<SetlistDto | { error: string }> {
  const name = normalizeName(input.name);
  if (!name) return { error: 'invalid name' };
  const description = normalizeDescription(input.description);
  const id = newId();
  const ts = nowIso();

  const maxOrder = await db
    .prepare('select coalesce(max(sort_order), -1) as m from setlists')
    .first<{ m: number }>();
  const sortOrder = (maxOrder?.m ?? -1) + 1;

  await db
    .prepare(
      'insert into setlists (id, name, description, sort_order, created_at, updated_at) values (?, ?, ?, ?, ?, ?)',
    )
    .bind(id, name, description, sortOrder, ts, ts)
    .run();

  return {
    id,
    name,
    description,
    sortOrder,
    songs: [],
    createdAt: ts,
    updatedAt: ts,
  };
}

export async function updateSetlist(
  db: D1Database,
  id: string,
  input: { name?: unknown; description?: unknown; sortOrder?: unknown },
): Promise<SetlistDto | { error: string; status: number }> {
  const existing = await db
    .prepare(
      'select id, name, description, sort_order, created_at, updated_at from setlists where id = ?',
    )
    .bind(id)
    .first<SetlistRow>();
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
      'update setlists set name = ?, description = ?, sort_order = ?, updated_at = ? where id = ?',
    )
    .bind(name, description, sortOrder, ts, id)
    .run();

  return {
    id,
    name,
    description,
    sortOrder,
    songs: await songsForSetlist(db, id),
    createdAt: existing.created_at,
    updatedAt: ts,
  };
}

export async function deleteSetlist(
  db: D1Database,
  id: string,
): Promise<{ ok: true } | { error: string; status: number }> {
  const existing = await db
    .prepare('select id from setlists where id = ?')
    .bind(id)
    .first<{ id: string }>();
  if (!existing) return { error: 'not found', status: 404 };

  await db.prepare('delete from setlist_songs where setlist_id = ?').bind(id).run();
  await db.prepare('delete from setlists where id = ?').bind(id).run();
  return { ok: true };
}

async function resolveSongInputs(
  db: D1Database,
  slugs: unknown[],
  extraBySlug?: Map<string, { title?: unknown; artist?: unknown }>,
): Promise<SongRow[] | { error: string; status: number }> {
  const songs: SongRow[] = [];
  const seen = new Set<string>();
  for (const raw of slugs) {
    const slug = normalizeSlug(raw);
    if (!slug) return { error: 'invalid songSlug', status: 400 };
    if (seen.has(slug)) continue;
    seen.add(slug);
    const extra = extraBySlug?.get(slug);
    const song = await ensureSong(db, slug, extra);
    if ('error' in song) return { error: song.error, status: 400 };
    songs.push(song);
  }
  return songs;
}

export async function setSetlistSongs(
  db: D1Database,
  setlistId: string,
  songSlugsInput: unknown,
  extras?: { title?: unknown; artist?: unknown }[],
): Promise<SetlistDto | { error: string; status: number }> {
  if (!Array.isArray(songSlugsInput)) {
    return { error: 'songSlugs must be an array', status: 400 };
  }

  const existing = await db
    .prepare(
      'select id, name, description, sort_order, created_at, updated_at from setlists where id = ?',
    )
    .bind(setlistId)
    .first<SetlistRow>();
  if (!existing) return { error: 'not found', status: 404 };

  const extraBySlug = new Map<string, { title?: unknown; artist?: unknown }>();
  if (Array.isArray(extras)) {
    extras.forEach((item, i) => {
      const slug = normalizeSlug(songSlugsInput[i]);
      if (slug && item) extraBySlug.set(slug, item);
    });
  }

  const resolved = await resolveSongInputs(db, songSlugsInput, extraBySlug);
  if ('error' in resolved) return resolved;

  const ts = nowIso();
  const stmts: D1PreparedStatement[] = [
    db.prepare('delete from setlist_songs where setlist_id = ?').bind(setlistId),
  ];
  resolved.forEach((song, i) => {
    stmts.push(
      db
        .prepare(
          'insert into setlist_songs (setlist_id, song_id, sort_order) values (?, ?, ?)',
        )
        .bind(setlistId, song.id, i),
    );
  });
  stmts.push(
    db.prepare('update setlists set updated_at = ? where id = ?').bind(ts, setlistId),
  );
  await db.batch(stmts);

  return {
    id: existing.id,
    name: existing.name,
    description: existing.description,
    sortOrder: existing.sort_order,
    songs: resolved.map(songRef),
    createdAt: existing.created_at,
    updatedAt: ts,
  };
}

export async function addSongToSetlist(
  db: D1Database,
  setlistId: string,
  songSlugInput: unknown,
  extra?: { title?: unknown; artist?: unknown },
): Promise<SetlistDto | { error: string; status: number }> {
  const existing = await db
    .prepare(
      'select id, name, description, sort_order, created_at, updated_at from setlists where id = ?',
    )
    .bind(setlistId)
    .first<SetlistRow>();
  if (!existing) return { error: 'not found', status: 404 };

  const song = await ensureSong(db, songSlugInput, extra);
  if ('error' in song) return { error: song.error, status: 400 };

  const already = await db
    .prepare(
      'select song_id from setlist_songs where setlist_id = ? and song_id = ?',
    )
    .bind(setlistId, song.id)
    .first<{ song_id: number }>();

  const ts = nowIso();
  if (!already) {
    const maxOrder = await db
      .prepare(
        'select coalesce(max(sort_order), -1) as m from setlist_songs where setlist_id = ?',
      )
      .bind(setlistId)
      .first<{ m: number }>();
    const sortOrder = (maxOrder?.m ?? -1) + 1;
    await db.batch([
      db
        .prepare(
          'insert into setlist_songs (setlist_id, song_id, sort_order) values (?, ?, ?)',
        )
        .bind(setlistId, song.id, sortOrder),
      db.prepare('update setlists set updated_at = ? where id = ?').bind(ts, setlistId),
    ]);
  } else {
    await db
      .prepare('update setlists set updated_at = ? where id = ?')
      .bind(ts, setlistId)
      .run();
  }

  return {
    id: existing.id,
    name: existing.name,
    description: existing.description,
    sortOrder: existing.sort_order,
    songs: await songsForSetlist(db, setlistId),
    createdAt: existing.created_at,
    updatedAt: ts,
  };
}

export async function removeSongFromSetlist(
  db: D1Database,
  setlistId: string,
  songSlugInput: string,
): Promise<SetlistDto | { error: string; status: number }> {
  const slug = normalizeSlug(songSlugInput);
  if (!slug) return { error: 'invalid songSlug', status: 400 };

  const existing = await db
    .prepare(
      'select id, name, description, sort_order, created_at, updated_at from setlists where id = ?',
    )
    .bind(setlistId)
    .first<SetlistRow>();
  if (!existing) return { error: 'not found', status: 404 };

  const song = await db
    .prepare('select id from songs where slug = ?')
    .bind(slug)
    .first<{ id: number }>();

  const ts = nowIso();
  if (song) {
    await db.batch([
      db
        .prepare('delete from setlist_songs where setlist_id = ? and song_id = ?')
        .bind(setlistId, song.id),
      db.prepare('update setlists set updated_at = ? where id = ?').bind(ts, setlistId),
    ]);
  } else {
    await db
      .prepare('update setlists set updated_at = ? where id = ?')
      .bind(ts, setlistId)
      .run();
  }

  return {
    id: existing.id,
    name: existing.name,
    description: existing.description,
    sortOrder: existing.sort_order,
    songs: await songsForSetlist(db, setlistId),
    createdAt: existing.created_at,
    updatedAt: ts,
  };
}

export async function setDontKnowYet(
  db: D1Database,
  songSlugInput: unknown,
  dontKnowYetInput: unknown,
  extra?: { title?: unknown; artist?: unknown },
): Promise<
  { songId: number; songSlug: string; dontKnowYet: boolean } | { error: string }
> {
  if (typeof dontKnowYetInput !== 'boolean') {
    return { error: 'dontKnowYet must be boolean' };
  }

  const song = await ensureSong(db, songSlugInput, extra);
  if ('error' in song) return song;

  const flag = dontKnowYetInput ? 1 : 0;
  const ts = nowIso();
  await db
    .prepare('update songs set dont_know_yet = ?, updated_at = ? where id = ?')
    .bind(flag, ts, song.id)
    .run();

  return { songId: song.id, songSlug: song.slug, dontKnowYet: dontKnowYetInput };
}

export async function reorderSetlists(
  db: D1Database,
  orderedIdsInput: unknown,
): Promise<SetlistDto[] | { error: string }> {
  if (!Array.isArray(orderedIdsInput)) {
    return { error: 'setlistIds must be an array' };
  }
  const ids: string[] = [];
  for (const raw of orderedIdsInput) {
    if (typeof raw !== 'string' || !raw.trim()) {
      return { error: 'invalid setlist id' };
    }
    ids.push(raw.trim());
  }

  const existing = await listSetlists(db);
  const existingIds = new Set(existing.map((s) => s.id));
  if (ids.length !== existingIds.size || ids.some((id) => !existingIds.has(id))) {
    return { error: 'setlistIds must include every setlist exactly once' };
  }

  const ts = nowIso();
  const stmts = ids.map((id, i) =>
    db
      .prepare('update setlists set sort_order = ?, updated_at = ? where id = ?')
      .bind(i, ts, id),
  );
  if (stmts.length) await db.batch(stmts);
  return listSetlists(db);
}
