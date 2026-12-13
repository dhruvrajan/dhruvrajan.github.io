# Dhruv Rajan — static Angular music site

Standalone Angular (no SSR / no `NgModule`) music site for static hosting
(Cloudflare Pages on `dhruvrajan.com`).

**Do not merge this branch into `gh-pages`.** That branch remains a separate
GitHub Pages deployment. This `angular` branch is the Cloudflare Pages app.

## Develop

```bash
npm ci
npm start
```

For local playlist / “don’t know yet” UI against a mock API:

```bash
node scripts/mock-library-api.mjs
npm start -- --proxy-config proxy.conf.json
```

Set `MOCK_AUTH=0` on the mock server to exercise the signed-out chrome.

## Production build

```bash
npm run build
```

Static output: `dist/dhruv-music/browser/`

Includes `public/_redirects` (`/* /index.html 200`) for SPA deep links on Cloudflare Pages.
Deploy workflow: `.github/workflows/deploy-cloudflare-pages.yml`.

## Library (D1 playlists)

Custom playlists and per-song `dont_know_yet` flags live in Cloudflare D1
(`dhruv-music-library`, binding `LIBRARY_DB`). Schema is managed with
[dbmate](https://github.com/amacneil/dbmate) migrations under `db/migrations/`
(all SQL lowercase). The deploy workflow applies pending `-- migrate:up`
sections to remote D1 and records versions in `schema_migrations`.

Local dbmate (requires the `dbmate` binary on your `PATH`):

```bash
npm run db:up      # sqlite file at db/library.sqlite3
npm run db:status
```

`db/schema.sql` is maintained in all-lowercase alongside migrations (`dbmate up` uses `--no-dump-schema` so SQLite’s uppercase dump does not overwrite it).

Pages Function APIs (Access JWT from `Cf-Access-Jwt-Assertion` or
`CF_Authorization` cookie + `LYRICS_ALLOWED_EMAILS` allowlist):

| Method | Path | Notes |
|--------|------|--------|
| `GET` | `/api/library` | `200 { authenticated: false }` when signed out; library snapshot when signed in |
| `POST` | `/api/playlists` | Create playlist |
| `PUT` | `/api/playlists` | Reorder `{ playlistIds }` |
| `PATCH` | `/api/playlists/:id` | Rename / description / sortOrder |
| `DELETE` | `/api/playlists/:id` | Delete playlist |
| `PUT` | `/api/playlists/:id/songs` | Replace ordered `songSlugs` |
| `POST` | `/api/playlists/:id/songs` | Add `{ songSlug }` |
| `DELETE` | `/api/playlists/:id/songs?songSlug=` | Remove song |
| `PUT` | `/api/song-status` | `{ songSlug, dontKnowYet }` |

D1 stores playlist metadata and status flags only — never lyrics or passphrases.

If the Actions token lacks D1 write scope, create database `dhruv-music-library`
in the dashboard and bind it to Pages project `dhruv-music` as `LIBRARY_DB`,
then re-run deploy (or `npm run db:migrate:d1` with Cloudflare credentials).

## Architecture

- `src/app/core/` — models, root services (`CatalogService`, `RepertoireService`, `DocumentMetaService`), pure format helpers
- `src/app/data/` — static catalog constants
- `src/app/pages/` — lazy-loaded route components (OnPush + signals / modern control flow)
- `src/styles/` — design tokens and organized CSS partials (standard CSS, not Tailwind)

## Lyrics

Encrypted lyrics/chords under `public/assets/data/` unlock client-side
(WebCrypto PBKDF2-SHA256 + AES-GCM). Passphrases and API keys are never committed.

`/lyrics` (and `/assets/data/lyrics|chords/**`) are intended to sit behind
Cloudflare Access. Allowlisted users get an automatic unlock from the Pages
Function `GET /lyrics/api/key` (see `functions/lyrics/api/key.ts`). The
passphrase and derived AES key stay in JS memory only for the page lifetime —
never in `localStorage` / `sessionStorage` / Cache Storage.

### Cloudflare Pages env (production)

| Name | Notes |
|------|--------|
| `LYRICS_PASSPHRASE` | Secret — lyrics unlock passphrase |
| `CF_ACCESS_TEAM_DOMAIN` | e.g. `myteam.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | Access application AUD tag |
| `LYRICS_ALLOWED_EMAILS` | Comma-separated allowlist |

Nav links to Lyrics use full page loads (`href="/lyrics"`) so Access can run.

Lyrics browse uses real paths (Back/Forward and deep links):

| Path | View |
|------|------|
| `/lyrics` | All songs (filters as query params: `q`, `sort`, `instrument`, …) |
| `/lyrics/artists` | Artist list |
| `/lyrics/artists/:artist` | Songs for one artist |
| `/lyrics/song/:slug` | Song lyrics/chords |

Legacy `#song=…` hashes redirect to `/lyrics/song/…`.
