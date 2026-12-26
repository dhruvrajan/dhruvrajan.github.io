#!/usr/bin/env node
/**
 * Local mock for /api/library* while `ng serve` runs the Angular app.
 * Does not use Access or D1 — authenticated demo state for UI checks.
 *
 * Usage: node scripts/mock-library-api.mjs
 * Then: ng serve (proxy /api → this server via --proxy-config if configured)
 */
import http from 'node:http';
import { handleFitness, seedFitnessDemo } from './mock-fitness-store.mjs';

const port = Number(process.env.MOCK_LIBRARY_PORT || 8788);

if (process.env.MOCK_FITNESS_SEED !== '0') {
  seedFitnessDemo();
}

let nextSongId = 1;
/** @type {Map<string, { songId: number, slug: string, title?: string, artist?: string, dontKnowYet: boolean }>} */
const songs = new Map();

function ensureSong(slug, extra = {}) {
  const key = String(slug || '').trim().toLowerCase();
  if (!key) return null;
  let row = songs.get(key);
  if (!row) {
    row = {
      songId: nextSongId++,
      slug: key,
      title: extra.title ? String(extra.title) : undefined,
      artist: extra.artist ? String(extra.artist) : undefined,
      dontKnowYet: false,
    };
    songs.set(key, row);
  } else {
    if (!row.title && extra.title) row.title = String(extra.title);
    if (!row.artist && extra.artist) row.artist = String(extra.artist);
  }
  return { songId: row.songId, slug: row.slug };
}

const demoSongs = [
  ensureSong('don-t-be-shy-cat-stevens', { title: "Don't Be Shy", artist: 'Cat Stevens' }),
  ensureSong('moonshadow-cat-stevens', { title: 'Moonshadow', artist: 'Cat Stevens' }),
].filter(Boolean);

/** @type {{ authenticated: boolean, email: string, setlists: any[] }} */
const state = {
  authenticated: process.env.MOCK_AUTH === '0' ? false : true,
  email: 'dhruv@example.com',
  setlists: [
    {
      id: 'sl-demo-1',
      name: 'Gig warmups',
      description: 'Openers',
      sortOrder: 0,
      songs: demoSongs,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ],
};

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, private',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        resolve(null);
      }
    });
  });
}

function dontKnowYetList() {
  return [...songs.values()]
    .filter((s) => s.dontKnowYet)
    .map((s) => ({ songId: s.songId, slug: s.slug }))
    .sort((a, b) => a.slug.localeCompare(b.slug));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
  const path = url.pathname;
  const method = req.method || 'GET';

  if (method === 'OPTIONS') {
    return json(res, 204, {});
  }

  if (method === 'GET' && path === '/api/library') {
    if (!state.authenticated) return json(res, 200, { authenticated: false });
    return json(res, 200, {
      authenticated: true,
      email: state.email,
      setlists: state.setlists,
      dontKnowYet: dontKnowYetList(),
    });
  }

  // Fitness APIs fail closed when signed out (unlike GET /api/library).
  if (path.startsWith('/api/fitness')) {
    return handleFitness(
      req,
      res,
      path,
      method,
      url,
      readBody,
      json,
      state.authenticated,
    );
  }

  if (!state.authenticated) return json(res, 401, { error: 'unauthorized' });

  if (method === 'POST' && path === '/api/setlists') {
    const body = await readBody(req);
    const sl = {
      id: 'sl-' + Date.now(),
      name: String(body?.name || 'Untitled').trim(),
      description: String(body?.description || ''),
      sortOrder: state.setlists.length,
      songs: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    state.setlists.push(sl);
    return json(res, 201, sl);
  }

  const slMatch = path.match(/^\/api\/setlists\/([^/]+)(?:\/songs)?$/);
  if (slMatch) {
    const id = decodeURIComponent(slMatch[1]);
    const sl = state.setlists.find((s) => s.id === id);
    if (!sl) return json(res, 404, { error: 'not found' });

    if (path.endsWith('/songs')) {
      if (method === 'PUT') {
        const body = await readBody(req);
        const slugs = Array.isArray(body?.songs)
          ? body.songs.map((s) => s?.slug)
          : Array.isArray(body?.songSlugs)
            ? body.songSlugs
            : [];
        sl.songs = slugs
          .map((slug, i) => ensureSong(slug, Array.isArray(body?.songs) ? body.songs[i] : {}))
          .filter(Boolean);
        sl.updatedAt = new Date().toISOString();
        return json(res, 200, sl);
      }
      if (method === 'POST') {
        const body = await readBody(req);
        const ref = ensureSong(body?.songSlug, body);
        if (ref && !sl.songs.some((s) => s.slug === ref.slug)) sl.songs.push(ref);
        sl.updatedAt = new Date().toISOString();
        return json(res, 200, sl);
      }
      if (method === 'DELETE') {
        const slug = url.searchParams.get('songSlug') || '';
        sl.songs = sl.songs.filter((s) => s.slug !== slug);
        sl.updatedAt = new Date().toISOString();
        return json(res, 200, sl);
      }
    } else {
      if (method === 'PATCH') {
        const body = await readBody(req);
        if (body?.name) sl.name = String(body.name);
        if (body?.description !== undefined) sl.description = String(body.description);
        sl.updatedAt = new Date().toISOString();
        return json(res, 200, sl);
      }
      if (method === 'DELETE') {
        state.setlists = state.setlists.filter((s) => s.id !== id);
        return json(res, 200, { ok: true });
      }
    }
  }

  if (method === 'PUT' && path === '/api/song-status') {
    const body = await readBody(req);
    const ref = ensureSong(body?.songSlug, body);
    if (!ref) return json(res, 400, { error: 'invalid songSlug' });
    const flag = !!body?.dontKnowYet;
    const row = songs.get(ref.slug);
    if (row) row.dontKnowYet = flag;
    return json(res, 200, { songId: ref.songId, songSlug: ref.slug, dontKnowYet: flag });
  }

  json(res, 404, { error: 'not found' });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`mock library api on http://127.0.0.1:${port} (auth=${state.authenticated})`);
});
