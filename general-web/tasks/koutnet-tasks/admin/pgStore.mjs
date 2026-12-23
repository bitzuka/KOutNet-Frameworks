// PostgreSQL-backed store for koutnet-admin.
//
// The admin server was written against synchronous JSON helpers. Rewriting every
// call site to async would be a huge, risky change, so this module keeps the
// same synchronous read/write contract and puts PostgreSQL underneath:
//
// - at boot the store loads each collection from PostgreSQL (table admin_kv);
// - a collection missing in PostgreSQL is seeded from its JSON file;
// - if the JSON file is newer than the PostgreSQL row (crash between the local
//   write and the async flush), JSON wins and is pushed back into PostgreSQL;
// - writes update memory synchronously, refresh the JSON file (rollback/backup
//   safety net) and persist to PostgreSQL asynchronously with retries;
// - if PostgreSQL is unreachable the service still runs on JSON only.
//
// Collections are stored as JSONB documents, one row each. That is a real
// migration to the shared PostgreSQL instance; normalising the schema further
// can happen later without changing call sites again.
import { readFileSync, writeFileSync, renameSync, statSync } from 'node:fs';
import pg from 'pg';

const TABLE = 'admin_kv';
const PG_URL = process.env.KOUTNET_PG_URL || '';
const pool = PG_URL
  ? new pg.Pool({ connectionString: PG_URL, max: 3 })
  : new pg.Pool({
      host: process.env.KOUTNET_PG_HOST || '/var/run/postgresql',
      database: process.env.KOUTNET_PG_DB || 'koutnet',
      user: process.env.KOUTNET_PG_USER || 'root',
      max: 3
    });
pool.on('error', (e) => console.error('[pg-store] idle client error:', e.message));

const collections = new Map(); // key -> { file, fallback }
const cache = new Map(); // key -> value
const dirty = new Map(); // key -> value pending flush
let flushing = false;
let pgReady = false;
let timer = null;

const atomicJson = (file, data) => {
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, file);
};

const fileTime = (file) => {
  try { return statSync(file).mtimeMs; } catch { return 0; }
};

const loadFile = (file, fallback) => {
  try {
    const raw = readFileSync(file, 'utf8');
    return raw.trim() ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

async function ensureTable() {
  const r = await pool.query(`SELECT to_regclass('public.${TABLE}') AS t`);
  if (r.rows[0] && r.rows[0].t) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
}

async function loadKey(key, spec) {
  const fallback = spec.fallback;
  let row = null;
  try {
    const r = await pool.query(`SELECT value, updated_at FROM ${TABLE} WHERE key = $1`, [key]);
    row = r.rows[0] || null;
  } catch (e) {
    console.error('[pg-store] read failed for', key, '-', e.message);
  }
  const fileTimeMs = fileTime(spec.file);
  const pgTimeMs = row ? new Date(row.updated_at).getTime() : 0;
  if (row && pgTimeMs >= fileTimeMs - 1500) {
    cache.set(key, row.value);
    // Keep the JSON file in sync as a local fallback for rollback/export.
    try { atomicJson(spec.file, row.value); } catch (_) { /* read-only fs is fine */ }
    return;
  }
  // No PG row yet, or JSON is newer (crash before flush): JSON wins.
  const value = loadFile(spec.file, fallback);
  cache.set(key, value);
  if (!row || fileTimeMs) {
    try {
      await pool.query(
        `INSERT INTO ${TABLE} (key, value, updated_at) VALUES ($1, $2::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [key, JSON.stringify(value)]
      );
    } catch (e) {
      console.error('[pg-store] seed failed for', key, '-', e.message);
    }
  }
}

async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    while (dirty.size) {
      const batch = [...dirty.entries()];
      dirty.clear();
      for (const [key, value] of batch) {
        try {
          await pool.query(
            `INSERT INTO ${TABLE} (key, value, updated_at) VALUES ($1, $2::jsonb, now())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
            [key, JSON.stringify(value)]
          );
        } catch (e) {
          console.error('[pg-store] flush failed for', key, '-', e.message);
          // Keep the newest value pending and retry on the next tick.
          if (!dirty.has(key)) dirty.set(key, value);
        }
      }
      if (dirty.size) await new Promise((r) => setTimeout(r, 1500));
    }
  } finally {
    flushing = false;
  }
}

function scheduleFlush() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    void flush();
  }, 25);
  if (timer.unref) timer.unref();
}

export async function initPgStore(specs) {
  for (const [key, spec] of Object.entries(specs)) collections.set(key, spec);
  try {
    await ensureTable();
    for (const [key, spec] of Object.entries(specs)) await loadKey(key, spec);
    pgReady = true;
    console.log('[pg-store] ready, collections:', [...cache.keys()].join(','));
  } catch (e) {
    pgReady = false;
    console.error('[pg-store] PostgreSQL unavailable, running on JSON only:', e.message);
    for (const [key, spec] of Object.entries(specs)) {
      if (!cache.has(key)) cache.set(key, loadFile(spec.file, spec.fallback));
    }
  }
  return { pgReady };
}

export function readCollection(key) {
  return cache.get(key);
}

export function writeCollection(key, value) {
  const spec = collections.get(key);
  cache.set(key, value);
  if (spec) {
    try { atomicJson(spec.file, value); } catch (e) {
      console.error('[pg-store] local fallback write failed for', key, '-', e.message);
    }
  }
  if (pgReady) {
    dirty.set(key, value);
    scheduleFlush();
  }
}

export async function storeStats() {
  const out = {};
  for (const [key, spec] of collections) {
    const value = cache.get(key);
    out[key] = Array.isArray(value)
      ? value.length
      : (value && typeof value === 'object' ? Object.keys(value).length : 0);
  }
  return { pgReady, collections: out, pending: dirty.size };
}
