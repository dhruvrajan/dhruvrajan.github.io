#!/usr/bin/env node
/**
 * Local mock for /api/library* while `ng serve` runs the Angular app.
 * Does not use Access or D1 — authenticated demo state for UI checks.
 *
 * Usage: node scripts/mock-library-api.mjs
 * Then: ng serve (proxy /api → this server via --proxy-config if configured)
 */
import http from 'node:http';

const port = Number(process.env.MOCK_LIBRARY_PORT || 8788);

/** @type {{ authenticated: boolean, email: string, playlists: any[], dontKnowYet: string[] }} */
const state = {
  authenticated: process.env.MOCK_AUTH === '0' ? false : true,
  email: 'dhruv@example.com',
  playlists: [
    {
      id: 'pl-demo-1',
      name: 'Gig warmups',
      description: 'Openers',
      sortOrder: 0,
      songSlugs: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ],
  dontKnowYet: [],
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
      playlists: state.playlists,
      dontKnowYet: state.dontKnowYet,
    });
  }

  if (!state.authenticated) return json(res, 401, { error: 'unauthorized' });

  if (method === 'POST' && path === '/api/playlists') {
    const body = await readBody(req);
    const pl = {
      id: 'pl-' + Date.now(),
      name: String(body?.name || 'Untitled').trim(),
      description: String(body?.description || ''),
      sortOrder: state.playlists.length,
      songSlugs: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    state.playlists.push(pl);
    return json(res, 201, pl);
  }

  const plMatch = path.match(/^\/api\/playlists\/([^/]+)(?:\/songs)?$/);
  if (plMatch) {
    const id = decodeURIComponent(plMatch[1]);
    const pl = state.playlists.find((p) => p.id === id);
    if (!pl) return json(res, 404, { error: 'not found' });

    if (path.endsWith('/songs')) {
      if (method === 'PUT') {
        const body = await readBody(req);
        pl.songSlugs = Array.isArray(body?.songSlugs) ? body.songSlugs : [];
        pl.updatedAt = new Date().toISOString();
        return json(res, 200, pl);
      }
      if (method === 'POST') {
        const body = await readBody(req);
        const slug = String(body?.songSlug || '');
        if (slug && !pl.songSlugs.includes(slug)) pl.songSlugs.push(slug);
        pl.updatedAt = new Date().toISOString();
        return json(res, 200, pl);
      }
      if (method === 'DELETE') {
        const slug = url.searchParams.get('songSlug') || '';
        pl.songSlugs = pl.songSlugs.filter((s) => s !== slug);
        pl.updatedAt = new Date().toISOString();
        return json(res, 200, pl);
      }
    } else {
      if (method === 'PATCH') {
        const body = await readBody(req);
        if (body?.name) pl.name = String(body.name);
        if (body?.description !== undefined) pl.description = String(body.description);
        pl.updatedAt = new Date().toISOString();
        return json(res, 200, pl);
      }
      if (method === 'DELETE') {
        state.playlists = state.playlists.filter((p) => p.id !== id);
        return json(res, 200, { ok: true });
      }
    }
  }

  if (method === 'PUT' && path === '/api/song-status') {
    const body = await readBody(req);
    const slug = String(body?.songSlug || '');
    const flag = !!body?.dontKnowYet;
    const set = new Set(state.dontKnowYet);
    if (flag) set.add(slug);
    else set.delete(slug);
    state.dontKnowYet = [...set].sort();
    return json(res, 200, { songSlug: slug, dontKnowYet: flag });
  }

  json(res, 404, { error: 'not found' });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`mock library api on http://127.0.0.1:${port} (auth=${state.authenticated})`);
});
