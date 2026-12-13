#!/usr/bin/env node
/**
 * Apply pending dbmate-format migrations to Cloudflare D1.
 * Tracks versions in schema_migrations (version varchar(128) primary key),
 * matching dbmate. All SQL in migrations must be lowercase.
 *
 * Usage:
 *   node scripts/d1-migrate.mjs --database dhruv-music-library
 *
 * Env: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
 * Optional: WRANGLER_BIN (default: npx wrangler)
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const migrationsDir = path.join(root, 'db', 'migrations');

function parseArgs(argv) {
  const out = { database: 'dhruv-music-library', dryRun: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--database' && argv[i + 1]) {
      out.database = argv[++i];
    } else if (a === '--dry-run') {
      out.dryRun = true;
    }
  }
  return out;
}

function extractUpSql(contents) {
  const lines = contents.split(/\r?\n/);
  let mode = null;
  const up = [];
  for (const line of lines) {
    if (/^\s*--\s*migrate:up\s*$/i.test(line)) {
      mode = 'up';
      continue;
    }
    if (/^\s*--\s*migrate:down\s*$/i.test(line)) {
      mode = 'down';
      continue;
    }
    if (mode === 'up') up.push(line);
  }
  return up.join('\n').trim();
}

function listMigrations() {
  if (!fs.existsSync(migrationsDir)) return [];
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d+_.+\.sql$/i.test(f))
    .sort()
    .map((file) => {
      const version = file.split('_')[0];
      const full = path.join(migrationsDir, file);
      const sql = extractUpSql(fs.readFileSync(full, 'utf8'));
      return { file, version, sql };
    });
}

function wrangler(args, { input } = {}) {
  const bin = process.env.WRANGLER_BIN || 'npx';
  const fullArgs = process.env.WRANGLER_BIN ? args : ['wrangler', ...args];
  const result = spawnSync(bin, fullArgs, {
    cwd: root,
    encoding: 'utf8',
    input,
    env: process.env,
  });
  return result;
}

function ensureSchemaMigrations(database) {
  const sql =
    'create table if not exists schema_migrations (version varchar(128) primary key);';
  const result = wrangler([
    'd1',
    'execute',
    database,
    '--remote',
    '--command',
    sql,
  ]);
  if (result.status !== 0) {
    throw new Error(
      `failed to ensure schema_migrations: ${result.stderr || result.stdout}`,
    );
  }
}

function appliedVersions(database) {
  const result = wrangler([
    'd1',
    'execute',
    database,
    '--remote',
    '--command',
    'select version from schema_migrations order by version;',
    '--json',
  ]);
  if (result.status !== 0) {
    throw new Error(`failed to read schema_migrations: ${result.stderr || result.stdout}`);
  }
  const parsed = JSON.parse(result.stdout || '[]');
  const rows = [];
  for (const block of Array.isArray(parsed) ? parsed : [parsed]) {
    const results = block?.results || block?.result || [];
    if (Array.isArray(results)) {
      for (const row of results) {
        if (row && row.version) rows.push(String(row.version));
      }
    }
  }
  return new Set(rows);
}

function applyMigration(database, migration, dryRun) {
  if (!migration.sql) {
    console.log(`skip empty up section: ${migration.file}`);
    return;
  }
  // Run migration SQL then record version in one execute batch via temp file.
  const combined =
    migration.sql.replace(/\s+$/, '') +
    (migration.sql.trim().endsWith(';') ? '\n' : ';\n') +
    `insert into schema_migrations (version) values ('${migration.version}');\n`;

  if (dryRun) {
    console.log(`[dry-run] would apply ${migration.file}`);
    console.log(combined);
    return;
  }

  const tmp = path.join(root, `.d1-migrate-${migration.version}.sql`);
  fs.writeFileSync(tmp, combined, 'utf8');
  try {
    const result = wrangler([
      'd1',
      'execute',
      database,
      '--remote',
      '--file',
      tmp,
    ]);
    if (result.status !== 0) {
      throw new Error(
        `migration ${migration.file} failed: ${result.stderr || result.stdout}`,
      );
    }
    console.log(`applied ${migration.file}`);
  } finally {
    fs.unlinkSync(tmp);
  }
}

function main() {
  const { database, dryRun } = parseArgs(process.argv);
  if (!process.env.CLOUDFLARE_API_TOKEN && !process.env.CF_API_TOKEN) {
    console.warn('warning: no CLOUDFLARE_API_TOKEN in env (wrangler may fail)');
  }

  const migrations = listMigrations();
  if (!migrations.length) {
    console.log('no migrations found');
    return;
  }

  ensureSchemaMigrations(database);
  const applied = appliedVersions(database);
  let pending = 0;
  for (const m of migrations) {
    if (applied.has(m.version)) {
      console.log(`already applied ${m.file}`);
      continue;
    }
    applyMigration(database, m, dryRun);
    pending++;
  }
  console.log(pending ? `applied ${pending} migration(s)` : 'database is up to date');
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
