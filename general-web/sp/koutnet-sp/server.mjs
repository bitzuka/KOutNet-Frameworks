#!/usr/bin/env node
// KoutNet SP API: posts live here. Profiles, comments and activity come from the Tasks API.
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import pg from 'pg';
import { parseTags } from './tagParser.mjs';

const PORT = 3101;
const DATA = process.env.KOUTNET_SP_DIR || '/var/lib/koutnet-sp';
const UPLOADS = join(DATA, 'uploads');
const POSTS = join(DATA, 'posts.json');
const SESSIONS = join(DATA, 'sessions.json');
const TASKS_API = 'http://127.0.0.1:3100';
const TASKS_WEB = 'https://tasks.koutnet.pw';
const BRIDGE_KEY_FILE = process.env.KOUTNET_SP_BRIDGE_KEY || '/var/lib/koutnet-tasks/sp-bridge.key';
const SESSION_TTL = 30 * 24 * 3600 * 1000;
const MAX_POST = 9000;
const MAX_IMAGE = 300 * 1024;
const MAX_GIF = 4 * 1024 * 1024;
const MAX_VIDEO = 10 * 1024 * 1024;
const MAX_POST_IMAGES = 6;
const MAX_VIDEOS_PER_POST = 1;
const POST_BODY_LIMIT = 16 * 1024 * 1024;
const BG_PROXY_MAX = 5 * 1024 * 1024;
const VIEW_TTL = 24 * 3600 * 1000;
const VIEW_LIMIT = 5000;
mkdirSync(UPLOADS, { recursive: true });

// Phase 2: shared PostgreSQL. Peer auth on local socket by default (no secret);
// KOUTNET_PG_URL overrides. Never log connection secrets.
const PG_URL = process.env.KOUTNET_PG_URL || '';
const pool = PG_URL
  ? new pg.Pool({ connectionString: PG_URL, max: 5 })
  : new pg.Pool({
      host: process.env.KOUTNET_PG_HOST || '/var/run/postgresql',
      database: process.env.KOUTNET_PG_DB || 'koutnet',
      user: process.env.KOUTNET_PG_USER || 'koutnet-sp',
      max: 5
    });

// User color scheme. App has exactly 7 CSS vars; sync all 7.
// Wallpaper/obyi stay local and are never stored in PostgreSQL.
const PALETTE_KEYS = ['bg', 'fg', 'card', 'border', 'muted', 'accent', 'accent-fg'];
// app.js has exactly 7 color keys; sync all 7. Wallpaper/obyi stay local, never in PG.
const SYNC_KEYS = PALETTE_KEYS.slice();
const COLOR_RE = /^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(0|1|0?\.\d+)\s*\))$/;
function sanitizeScheme(input) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const k of SYNC_KEYS) {
    if (typeof src[k] === 'string' && COLOR_RE.test(src[k].trim())) out[k] = src[k].trim();
  }
  return out;
}

// Phase 4: feed width. 7 ordered sizes; stored as an enum, never as raw CSS.
const POST_WIDTHS = ['micro', 'small', 'medium', 'normal', 'large', 'huge', 'titanic'];
function sanitizePostWidth(v) {
  return POST_WIDTHS.includes(v) ? v : 'normal';
}

const hash = (s) => createHash('sha256').update(s).digest('hex');
// Fix #3: never silently treat a missing/corrupt store as empty and then overwrite it.
// - missing file -> fallback (nothing to lose)
// - read error (e.g. EACCES) -> throw, do not write
// - corrupt JSON -> throw, leave the file untouched, never wipe it
const readJson = (file, fallback, label = 'store') => {
  let raw;
  try { raw = readFileSync(file, 'utf8'); }
  catch (e) { if (e && e.code === 'ENOENT') return fallback; throw e; }
  try { return JSON.parse(raw); }
  catch (e) { throw new Error(label + ' is corrupt; refusing to read or overwrite it. ' + e.message); }
};
const atomicWrite = (file, data) => {
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, file);
};
const clean = (s, max) =>
  String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
const readSessions = () => readJson(SESSIONS, { sessions: [] }, 'sessions').sessions ?? [];
const writeSessions = (s) => atomicWrite(SESSIONS, { sessions: s });
const readPosts = () => readJson(POSTS, [], 'posts');
const writePosts = (p) => atomicWrite(POSTS, p);
const reactions = (post, userId) => {
  const likes = Array.isArray(post.likes) ? post.likes : [];
  const dislikes = Array.isArray(post.dislikes) ? post.dislikes : [];
  return {
    likeCount: likes.length,
    dislikeCount: dislikes.length,
    likedByMe: !!userId && likes.includes(userId),
    dislikedByMe: !!userId && dislikes.includes(userId)
  };
};
const applyReaction = (post, kind, userId) => {
  const likes = Array.isArray(post.likes) ? post.likes.slice() : [];
  const dislikes = Array.isArray(post.dislikes) ? post.dislikes.slice() : [];
  const li = likes.indexOf(userId);
  const di = dislikes.indexOf(userId);
  if (kind === 'like') {
    if (li >= 0) likes.splice(li, 1);
    else {
      likes.push(userId);
      if (di >= 0) dislikes.splice(di, 1);
    }
  } else {
    if (di >= 0) dislikes.splice(di, 1);
    else {
      dislikes.push(userId);
      if (li >= 0) likes.splice(li, 1);
    }
  }
  post.likes = likes;
  post.dislikes = dislikes;
  return reactions(post, userId);
};

const countView = (post, key) => {
  const viewers = post.viewers && typeof post.viewers === 'object' && !Array.isArray(post.viewers)
    ? { ...post.viewers } : {};
  const now = Date.now();
  for (const [k, t] of Object.entries(viewers)) {
    if (!Number.isFinite(Number(t)) || now - Number(t) > VIEW_TTL) delete viewers[k];
  }
  const counted = !Object.prototype.hasOwnProperty.call(viewers, key);
  if (counted) {
    viewers[key] = now;
    const keys = Object.keys(viewers);
    if (keys.length > VIEW_LIMIT) {
      keys.sort((a, b) => Number(viewers[a]) - Number(viewers[b]))
        .slice(0, keys.length - VIEW_LIMIT).forEach((k) => { delete viewers[k]; });
    }
    post.views = (Number(post.views) || 0) + 1;
  }
  post.viewers = viewers;
  return { id: post.id, views: Number(post.views) || 0, counted };
};

// Behind Caddy on 127.0.0.1, req.socket.remoteAddress is always localhost.
// Use the real client IP Caddy forwards for per-IP keys/limits (fix #2/#8).
const clientIp = (req) => {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  const xri = req.headers['x-real-ip'];
  if (xri) return String(xri).trim();
  return String(req.socket.remoteAddress ?? '');
};
const viewerKey = (req, me) => {
  if (me) return 'u:' + me.userId;
  const h = String(req.headers['x-sp-viewer'] ?? '');
  if (/^[A-Za-z0-9_-]{16,80}$/.test(h)) return 'v:' + h;
  return 'ip:' + hash(clientIp(req) + '|' + String(req.headers['user-agent'] ?? ''));
};
const send = (res, code, obj) => {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(obj));
};
const sendImage = (res, buf, ext) => {
  // Fix #1: GIF + video attachments are accepted on upload; serve them with correct types.
  const types = {
    webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png',
    gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm'
  };
  res.writeHead(200, {
    'Content-Type': types[ext] ?? 'application/octet-stream',
    'Cache-Control': 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(buf);
};
const readBody = (req, limit = 900000) => new Promise((resolve) => {
  let d = '';
  let over = false;
  req.on('data', (c) => {
    if (over) return;
    d += c;
    if (d.length > limit) { over = true; d = ''; }
  });
  req.on('end', () => {
    if (over) return resolve({ _over: true });
    try { resolve(JSON.parse(d || '{}')); } catch { resolve({}); }
  });
});

const buckets = new Map();
const limited = (key, max, windowMs) => {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { buckets.set(key, arr); return true; }
  arr.push(now);
  buckets.set(key, arr);
  return false;
};
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of buckets) {
    const next = arr.filter((t) => now - t < 3600000);
    if (!next.length) buckets.delete(k); else buckets.set(k, next);
  }
}, 600000).unref();

// ---------- bridge to Tasks: the only source of profiles, comments and activity ----------
const bridgeKey = () => { try { return readFileSync(BRIDGE_KEY_FILE, 'utf8').trim(); } catch { return ''; } };
const bridgeHeaders = () => ({
  'Content-Type': 'application/json',
  Authorization: 'Bearer ' + bridgeKey()
});
const isBridge = (req) => {
  const addr = req.socket.remoteAddress;
  if (addr !== '127.0.0.1' && addr !== '::1') return false;
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
  const key = bridgeKey();
  return !!m && !!key && m[1] === key;
};

const profileCache = new Map();
async function tasksProfile(query) {
  // Profiles include live activity. Do not cache here: Tasks is local and the
  // numbers must update immediately after comments and SP posts.
  try {
    const q = query.userId
      ? 'userId=' + encodeURIComponent(query.userId)
      : 'username=' + encodeURIComponent(query.username ?? '');
    const r = await fetch(TASKS_API + '/api/sp/profile?' + q, { headers: bridgeHeaders() });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
const abs = (u) => u ? (u.startsWith('http') ? u : TASKS_WEB + '/' + String(u).replace(/^\//, '')) : '';
// Tasks profile view, only URLs made absolute and id kept for SP's own data
const spProfileView = (p) => p ? {
  id: p.id,
  username: p.username,
  displayName: p.displayName || p.username,
  verified: !!p.verified,
  adm: !!p.adm,
  bio: p.bio || '',
  avatarUrl: abs(p.avatarUrl),
  bannerUrl: abs(p.bannerUrl),
  pageBackgroundUrl: abs(p.pageBackgroundUrl),
  createdAt: p.createdAt || '',
  stats: p.stats || { solved: 0, applies: 0, comments: 0 },
  calendar: p.calendar || {},
  solved: p.solved || []
} : null;
const authorOf = async (userId) => spProfileView(await tasksProfile({ userId }));
// a highlighted comment is rendered like a normal post author: avatar, nick, flags
async function enrichHighlight(h, cache = null) {
  if (!h) return null;
  if (!h.userId) return h;
  let a;
  if (cache && cache.has(h.userId)) a = cache.get(h.userId);
  else {
    a = await authorOf(h.userId);
    if (cache) cache.set(h.userId, a);
  }
  return {
    ...h,
    username: a?.username || h.username || '',
    author: a?.displayName || h.author || '',
    verified: a ? a.verified : !!h.verified,
    adm: a ? a.adm : !!h.adm,
    avatarUrl: a?.avatarUrl || ''
  };
}
async function bridgeRequest(path, method, body) {
  try {
    const options = { method, headers: bridgeHeaders() };
    if (method !== 'GET') options.body = JSON.stringify(body ?? {});
    const r = await fetch(TASKS_API + path, options);
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, data };
  } catch { return { ok: false, data: { error: 'Tasks API недоступен.' } }; }
}
async function spCommentCounts() {
  const r = await bridgeRequest('/api/sp/comment-counts', 'GET');
  return r.ok && r.data && typeof r.data === 'object' ? r.data : {};
}
async function spCommentDigest(viewerId) {
  const q = '/api/sp/comment-digest' + (viewerId ? '?viewerId=' + encodeURIComponent(viewerId) : '');
  const r = await bridgeRequest(q, 'GET');
  return r.ok && r.data && typeof r.data === 'object' ? r.data : {};
}

async function notifyActivity(userId, at) {
  try {
    await fetch(TASKS_API + '/api/sp/activity', {
      method: 'POST',
      headers: bridgeHeaders(),
      body: JSON.stringify({ userId, at })
    });
  } catch (e) { console.error('Tasks activity sync failed:', e.message); }
}

const ipv4Parts = (ip) => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const p = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  return p.every((n) => n >= 0 && n <= 255) ? p : null;
};
const isPrivateIpv4 = (p) => {
  const a = p[0]; const b = p[1];
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
};
const v4FromLow32 = (x) => [Number((x >> 24n) & 255n), Number((x >> 16n) & 255n), Number((x >> 8n) & 255n), Number(x & 255n)];
const ipv6ToBigInt = (input) => {
  let s = input.toLowerCase().trim();
  const pct = s.indexOf('%'); if (pct !== -1) s = s.slice(0, pct);
  if (!s) return null;
  const lastColon = s.lastIndexOf(':');
  const tail = lastColon >= 0 ? s.slice(lastColon + 1) : s;
  if (tail.includes('.')) {
    const parts = ipv4Parts(tail);
    if (!parts) return null;
    const hi = ((parts[0] << 8) | parts[1]).toString(16);
    const lo = ((parts[2] << 8) | parts[3]).toString(16);
    s = s.slice(0, lastColon + 1) + hi + ':' + lo;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 ? (halves[1] ? halves[1].split(':') : []) : null;
  let groups;
  if (right === null) {
    groups = left;
  } else {
    const missing = 8 - left.length - right.length;
    if (missing < 0) return null;
    groups = [...left, ...new Array(missing).fill('0'), ...right];
  }
  if (groups.length !== 8) return null;
  let n = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    n = (n << 16n) | BigInt(parseInt(g, 16));
  }
  return n;
};
const isPrivateIp = (value) => {
  let ip = String(value).toLowerCase().trim().replace(/^\[|\]$/g, '');
  const pct = ip.indexOf('%'); if (pct !== -1) ip = ip.slice(0, pct);
  if (!ip) return true;
  const v4 = ipv4Parts(ip);
  if (v4) return isPrivateIpv4(v4);
  const n = ipv6ToBigInt(ip);
  if (n === null) return true; // can't parse -> refuse (fail closed)
  if (n === 0n || n === 1n) return true; // ::  /  ::1
  const B32 = 0xffffffffn;
  const high96 = n >> 32n;
  const low32 = n & B32;
  // IPv4-compatible ::a.b.c.d, IPv4-mapped ::ffff:a.b.c.d, IPv4-translated ::ffff:0:a.b.c.d
  if (high96 === 0n || high96 === 0xffffn || high96 === 0xffff0000n) return true;
  // embedded private IPv4 in any tail form -> blocked
  if (isPrivateIpv4(v4FromLow32(low32))) return true;
  // 6to4 2002::/16 embedded IPv4 (bits 16..48)
  if (n >> 48n === 0x2002n && isPrivateIpv4(v4FromLow32((n >> 16n) & B32))) return true;
  // IPv6 unique-local fc00::/7, link-local fe80::/10, site-local fec0::/10, multicast ff00::/8
  if (n >> 121n === 0x7en) return true;
  if (n >> 118n === 0x3fan || n >> 118n === 0x3fbn) return true;
  if (n >> 120n === 0xffn) return true;
  return false;
};
const validateProxyUrl = async (raw) => {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  let addresses;
  try { addresses = await lookup(host, { all: true }); } catch { return null; }
  if (!addresses.length || addresses.some((a) => isPrivateIp(a.address))) return null;
  return u;
};

// Fix #6: close DNS-rebinding/TOCTOU. Resolve once, validate the exact address we
// will use, then connect to that pinned IP via a custom `lookup`. Original
// Host header + TLS SNI are preserved; no second DNS resolution happens.
async function pinnedFetch(u, { headers = {}, signal, maxBytes } = {}) {
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addresses = await lookup(host, { all: true });
  if (!addresses.length) throw new Error('dns');
  const safe = addresses.filter((a) => !isPrivateIp(a.address));
  if (!safe.length) throw new Error('private');
  const pinned = safe[0];
  const family = (pinned.family === 6 || pinned.address.includes(':')) ? 6 : 4;
  const isHttps = u.protocol === 'https:';
  const lib = isHttps ? httpsRequest : httpRequest;
  const port = u.port ? Number(u.port) : (isHttps ? 443 : 80);
  return await new Promise((resolve, reject) => {
    const req = lib({
      protocol: u.protocol,
      hostname: host,
      port,
      path: (u.pathname || '/') + (u.search || ''),
      method: 'GET',
      headers: { ...headers, Host: u.host },
      servername: host,
      lookup: (_h, _o, cb) => cb(null, pinned.address, family),
      signal
    }, (res) => {
      const chunks = [];
      let size = 0;
      let tooBig = false;
      res.on('data', (c) => {
        if (tooBig) return;
        size += c.length;
        if (size > maxBytes) { tooBig = true; res.destroy(); req.destroy(); reject(new Error('too big')); return; }
        chunks.push(c);
      });
      res.on('end', () => { if (!tooBig) resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }); });
      res.on('error', (e) => { if (!tooBig) reject(e); });
      res.on('aborted', () => { if (!tooBig) reject(new Error('aborted')); });
    });
    req.on('error', (e) => reject(e));
    req.end();
  });
}

const sessionUser = (req) => {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
  if (!m) return null;
  const th = hash(m[1]);
  const s = readSessions().find((x) => x.tokenHash === th && x.expires > Date.now());
  return s ? { userId: s.userId } : null;
};

function parseAttachment(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp|gif)|video\/(?:mp4|webm));base64,([A-Za-z0-9+/=]+)$/i.exec(String(dataUrl ?? ''));
  if (!m) return { error: 'Нужна картинка JPEG, PNG, WebP, GIF или видео MP4/WebM.' };
  const kind = m[1].toLowerCase();
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch { return { error: 'Битый файл.' }; }
  let ext = '';
  let type = 'image';
  let limit = MAX_IMAGE;
  if (kind === 'image/jpeg') {
    if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = 'jpg';
  } else if (kind === 'image/png') {
    if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ext = 'png';
  } else if (kind === 'image/webp') {
    if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' &&
        buf.subarray(8, 12).toString('latin1') === 'WEBP') ext = 'webp';
  } else if (kind === 'image/gif') {
    const head = buf.subarray(0, 6).toString('latin1');
    if (head === 'GIF87a' || head === 'GIF89a') { ext = 'gif'; type = 'gif'; limit = MAX_GIF; }
  } else if (kind === 'video/mp4') {
    if (buf.length > 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') { ext = 'mp4'; type = 'video'; limit = MAX_VIDEO; }
  } else if (kind === 'video/webm') {
    if (buf.length > 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
      ext = 'webm'; type = 'video'; limit = MAX_VIDEO;
    }
  }
  if (!ext) return { error: 'Файл не похож на заявленный формат.' };
  if (!buf.length || buf.length > limit) {
    return { error: type === 'video' ? 'Видео слишком большое, максимум 10 МБ.'
      : type === 'gif' ? 'GIF слишком большой, максимум 4 МБ.'
      : 'Картинка слишком большая, максимум 300 КБ после сжатия.' };
  }
  return { buf, ext, type };
}

// old posts have a single `image`; new ones keep `media` plus the old fields for compatibility
const postImageNames = (post) => {
  if (Array.isArray(post.media) && post.media.length) {
    return post.media.map((x) => x && x.name).filter((x) => typeof x === 'string' && x);
  }
  if (Array.isArray(post.images) && post.images.length) {
    return post.images.filter((x) => typeof x === 'string' && x);
  }
  return post.image ? [post.image] : [];
};
const removePostImages = (post) => {
  for (const name of postImageNames(post)) {
    try { unlinkSync(join(UPLOADS, name)); } catch (_) { /* already gone */ }
  }
};

function resolveAttachments(raw, existing = []) {
  const items = Array.isArray(raw) ? raw : [];
  if (items.length > MAX_POST_IMAGES) return { error: 'Можно прикрепить не больше 6 файлов.' };
  const known = new Map(existing.map((x) => [x.name, x]));
  const out = [];
  for (const item of items) {
    const value = typeof item === 'string' ? item : (item && item.data) || '';
    if (/^data:/i.test(value)) {
      const parsed = parseAttachment(value);
      if (parsed.error) return { error: parsed.error };
      out.push({ buf: parsed.buf, ext: parsed.ext, type: parsed.type, name: '' });
    } else {
      const name = typeof item === 'string' ? item : String((item && item.name) || '');
      const found = known.get(name);
      if (!found) return { error: 'Файл не найден.' };
      out.push({ ...found, buf: null });
    }
  }
  if (out.filter((x) => x.type === 'video').length > MAX_VIDEOS_PER_POST) {
    return { error: 'Можно прикрепить не больше одного видео.' };
  }
  return { items: out };
}

function writeAttachments(id, items) {
  return items.map((item, i) => {
    if (!item.buf) return { name: item.name, type: item.type || 'image' };
    const name = id + '-' + i + '.' + item.ext;
    writeFileSync(join(UPLOADS, name), item.buf);
    return { name, type: item.type };
  });
}

const rawAttachments = (b) => Array.isArray(b.media) && b.media.length
  ? b.media
  : (Array.isArray(b.images) && b.images.length ? b.images : (b.image ? [b.image] : []));

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    if (p === '/api/health' && req.method === 'GET') return send(res, 200, { ok: true });

    // Same-origin proxy for user wallpapers: the browser can sample colors
    // without CORS, while private addresses and non-images are refused.
    if (p === '/api/bg-proxy' && req.method === 'GET') {
      if (limited('bg:' + clientIp(req), 30, 60000)) {
        return send(res, 429, { error: 'Слишком много запросов к фонам.' });
      }
      let current = await validateProxyUrl(url.searchParams.get('url') || '');
      if (!current) return send(res, 400, { error: 'Некорректная ссылка на фон.' });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        for (let hops = 0; hops < 4; hops++) {
          let r;
          try {
            r = await pinnedFetch(current, {
              signal: controller.signal,
              headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif', 'User-Agent': 'KoutNet-SP/1.0' },
              maxBytes: BG_PROXY_MAX
            });
          } catch (e) {
            if (e && e.message === 'too big') return send(res, 413, { error: 'Картинка слишком большая.' });
            throw e;
          }
          if (r.status >= 300 && r.status < 400) {
            const loc = r.headers['location'];
            if (!loc) break;
            const next = await validateProxyUrl(new URL(loc, current).toString());
            if (!next) return send(res, 403, { error: 'Фон ведёт на недоступный адрес.' });
            current = next;
            continue;
          }
          const type = String(r.headers['content-type'] || '').split(';')[0].toLowerCase();
          if (!(r.status >= 200 && r.status < 300) || !['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'].includes(type)) {
            return send(res, 415, { error: 'По ссылке должна быть картинка.' });
          }
          if (Number(r.headers['content-length'] || 0) > BG_PROXY_MAX || r.body.length > BG_PROXY_MAX) {
            return send(res, 413, { error: 'Картинка слишком большая.' });
          }
          res.writeHead(200, {
            'Content-Type': type,
            'Cache-Control': 'public, max-age=3600',
            'X-Content-Type-Options': 'nosniff'
          });
          return res.end(r.body);
        }
        return send(res, 502, { error: 'Слишком много перенаправлений.' });
      } catch (e) {
        return send(res, 502, {
          error: 'Не удалось загрузить фон: ' + (e.name === 'AbortError' ? 'таймаут' : 'ошибка сети')
        });
      } finally {
        clearTimeout(timeout);
      }
    }


    // Tasks asks SP to clean up its own data when an account is deleted
    if (p === '/api/internal/forget' && req.method === 'POST') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const b = await readBody(req);
      const userId = String(b.userId ?? '');
      if (!userId) return send(res, 400, { error: 'Нет userId' });
      const posts = readPosts();
      const doomed = posts.filter((x) => x.userId === userId);
      const keptPosts = posts.filter((x) => x.userId !== userId);
      if (keptPosts.length !== posts.length) writePosts(keptPosts);
      for (const post of doomed) removePostImages(post);
      const sessions = readSessions();
      const keptSessions = sessions.filter((x) => x.userId !== userId);
      if (keptSessions.length !== sessions.length) writeSessions(keptSessions);
      profileCache.delete('id:' + userId);
      return send(res, 200, { ok: true });
    }

    if (p === '/api/auth/exchange' && req.method === 'POST') {
      const b = await readBody(req);
      const code = String(b.code ?? '');
      if (!/^[a-f0-9]{48}$/.test(code)) return send(res, 400, { error: 'Некорректный код.' });
      let r;
      let data = {};
      try {
        r = await fetch(TASKS_API + '/api/auth/sp-exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code })
        });
        data = await r.json();
      } catch { return send(res, 503, { error: 'Tasks API недоступен.' }); }
      if (!r.ok || !data.id) return send(res, 401, { error: data.error || 'Код не подошёл.' });
      const token = randomBytes(32).toString('hex');
      const sessions = readSessions().filter((s) => s.expires > Date.now() && s.userId !== data.id);
      sessions.push({ tokenHash: hash(token), userId: data.id, expires: Date.now() + SESSION_TTL });
      writeSessions(sessions);
      profileCache.set('id:' + data.id, { value: data, expires: Date.now() + 30000 });
      return send(res, 200, { token, profile: spProfileView(data) });
    }

    const me = sessionUser(req);

    if (p === '/api/auth/logout' && req.method === 'POST') {
      const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
      if (m) {
        const th = hash(m[1]);
        const session = readSessions().find((s) => s.tokenHash === th && s.expires > Date.now());
        writeSessions(readSessions().filter((s) => s.tokenHash !== th));
        // Accounts are shared with Tasks: end that session too, so logging in
        // again actually asks for the password instead of silently re-entering.
        if (session) await bridgeRequest('/api/sp/logout', 'POST', { userId: session.userId });
      }
      return send(res, 200, { ok: true });
    }

    if (p === '/api/me' && req.method === 'GET') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      const profile = await authorOf(me.userId);
      if (!profile) return send(res, 401, { error: 'Аккаунт Tasks не найден.' });
      return send(res, 200, {
        profile,
        posts: readPosts().filter((x) => x.userId === me.userId).length
      });
    }

    // Phase 2: per-user color scheme persisted in shared PostgreSQL.
    // Client wins; server returns exactly what was saved, never forces; last-write-wins.
    if (p === '/api/prefs/color-scheme' && req.method === 'GET') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      const r = await pool.query(
        'SELECT color_scheme, auto, source, version, updated_at FROM sp_user_prefs WHERE user_id = $1', [me.userId]);
      if (!r.rows.length) return send(res, 200, { scheme: null, auto: true, source: 'default', version: 0 });
      const row = r.rows[0];
      return send(res, 200, {
        scheme: row.color_scheme, auto: row.auto, source: row.source,
        version: Number(row.version), updatedAt: row.updated_at
      });
    }

    if (p === '/api/prefs/color-scheme' && req.method === 'PUT') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      if (limited('prefs:' + me.userId, 30, 60000)) return send(res, 429, { error: 'Слишком много изменений.' });
      const b = await readBody(req);
      const scheme = sanitizeScheme(b.scheme ?? b.colors ?? b.colorScheme);
      const auto = b.auto !== undefined ? b.auto === true : true;
      const source = b.source === 'auto' ? 'auto' : 'manual';
      const r = await pool.query(
        `INSERT INTO sp_user_prefs (user_id, color_scheme, auto, source, version, updated_at)
         VALUES ($1, $2::jsonb, $3, $4, 1, now())
         ON CONFLICT (user_id) DO UPDATE SET
           color_scheme = EXCLUDED.color_scheme, auto = EXCLUDED.auto, source = EXCLUDED.source,
           version = sp_user_prefs.version + 1, updated_at = now()
         RETURNING color_scheme, auto, source, version, updated_at`,
        [me.userId, JSON.stringify(scheme), auto, source]);
      const row = r.rows[0];
      return send(res, 200, {
        scheme: row.color_scheme, auto: row.auto, source: row.source,
        version: Number(row.version), updatedAt: row.updated_at
      });
    }

    // Phase 4: per-user feed/post width in shared PostgreSQL. Same semantics as palette:
    // client wins, server never forces, defaults not stored, last-write-wins.
    if (p === '/api/prefs/post-width' && req.method === 'GET') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      const r = await pool.query('SELECT post_width FROM sp_user_prefs WHERE user_id = $1', [me.userId]);
      if (!r.rows.length || !r.rows[0].post_width) {
        return send(res, 200, { width: 'normal', source: 'default', options: POST_WIDTHS });
      }
      return send(res, 200, { width: r.rows[0].post_width, source: 'server', options: POST_WIDTHS });
    }

    if (p === '/api/prefs/post-width' && req.method === 'PUT') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      if (limited('prefs:' + me.userId, 30, 60000)) return send(res, 429, { error: 'Слишком много изменений.' });
      const b = await readBody(req);
      const width = sanitizePostWidth(String(b.width ?? b.postWidth ?? ''));
      const r = await pool.query(
        `INSERT INTO sp_user_prefs (user_id, post_width, updated_at)
         VALUES ($1, $2, now())
         ON CONFLICT (user_id) DO UPDATE SET
           post_width = EXCLUDED.post_width, version = sp_user_prefs.version + 1, updated_at = now()
         RETURNING post_width`,
        [me.userId, width]);
      return send(res, 200, { width: r.rows[0].post_width, source: 'server', options: POST_WIDTHS });
    }

    // public profile from Tasks (same data the Tasks profile page uses)
    if (p === '/api/profile' && req.method === 'GET') {
      const name = clean(url.searchParams.get('username'), 40);
      if (!name) return send(res, 400, { error: 'Укажите ник.' });
      const profile = spProfileView(await tasksProfile({ username: name }));
      if (!profile) return send(res, 404, { error: 'Нет такого пользователя.' });
      return send(res, 200, profile);
    }

    // edit profile and images: SP only forwards to Tasks, which owns the data
    if (p === '/api/profile' && req.method === 'PUT') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      const b = await readBody(req);
      const r = await bridgeRequest('/api/sp/profile', 'POST', {
        userId: me.userId, displayName: b.displayName, bio: b.bio
      });
      if (!r.ok) return send(res, 400, { error: r.data.error || 'Не удалось сохранить.' });
      profileCache.clear();
      return send(res, 200, spProfileView(r.data));
    }

    const pim = p.match(/^\/api\/profile\/image\/(avatar|banner|pageBackground)$/);
    if (pim && (req.method === 'PUT' || req.method === 'DELETE')) {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      const b = await readBody(req, POST_BODY_LIMIT);
      if (b._over) return send(res, 413, { error: 'Файл слишком большой.' });
      const r = await bridgeRequest('/api/sp/image/' + pim[1], req.method, {
        userId: me.userId, data: b.data
      });
      if (!r.ok) return send(res, 400, { error: r.data.error || 'Не удалось сохранить картинку.' });
      profileCache.clear();
      return send(res, 200, spProfileView(r.data));
    }

    if (p === '/api/profile/delete' && req.method === 'POST') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      const b = await readBody(req);
      const r = await bridgeRequest('/api/sp/delete', 'POST', {
        userId: me.userId, password: String(b.password ?? '')
      });
      if (!r.ok) return send(res, 401, { error: r.data.error || 'Не удалось удалить аккаунт.' });
      writeSessions(readSessions().filter((x) => x.userId !== me.userId));
      profileCache.clear();
      return send(res, 200, { ok: true });
    }

    const postView = async (x, commentCount = 0, author = null, commentHighlight = null, viewer = me) => ({
      id: x.id, text: x.text,
      image: x.image ? '/api/images/' + x.image : '',
      images: postImageNames(x).map((name) => '/api/images/' + name),
      media: (Array.isArray(x.media) && x.media.length
        ? x.media
        : postImageNames(x).map((name) => ({ name, type: 'image' }))
      ).map((m) => ({ name: m.name, type: m.type || 'image', url: '/api/images/' + m.name })),
      editCount: Number(x.editCount) || 0,
      updatedAt: x.updatedAt || '',
      createdAt: x.createdAt, author: author ?? await authorOf(x.userId),
      commentCount, commentHighlight,
      views: Number(x.views) || 0,
      ...reactions(x, viewer?.userId),
      ownedByMe: !!viewer && x.userId === viewer.userId
    });

    if (p === '/api/posts' && req.method === 'GET') {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
      const before = url.searchParams.get('before') ?? '';
      const username = (url.searchParams.get('username') ?? '').trim().toLowerCase();
      let list = readPosts().slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (before) list = list.filter((x) => x.createdAt < before);
      const authors = new Map();
      if (username) {
        const pairs = await Promise.all(list.map(async (x) => [x, await authorOf(x.userId)]));
        list = pairs.filter(([, a]) => a?.username?.toLowerCase() === username).map(([x, a]) => {
          authors.set(x.id, a);
          return x;
        });
      }
      // Phase 3: search by free text and/or hashtag (custom tag syntax).
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const tag = (url.searchParams.get('tag') ?? '').trim().toLowerCase();
      if (q) list = list.filter((x) => String(x.text ?? '').toLowerCase().includes(q));
      if (tag) {
        list = list.filter((x) => {
          try {
            return parseTags(x.text ?? '').tags.some((t) => t.text.toLowerCase() === tag);
          } catch { return false; }
        });
      }
      const rawViewer = String(url.searchParams.get('viewerId') ?? '');
      const bridgeViewer = isBridge(req) && /^[A-Za-z0-9_-]{1,80}$/.test(rawViewer) ? rawViewer : '';
      const viewAs = me || (bridgeViewer ? { userId: bridgeViewer } : null);
      const digest = await spCommentDigest(viewAs?.userId);
      const highlightAuthors = new Map();
      return send(res, 200, await Promise.all(
        list.slice(0, limit).map(async (x) => postView(
          x, digest[x.id]?.count ?? 0, authors.get(x.id),
          await enrichHighlight(digest[x.id]?.highlight, highlightAuthors),
          viewAs
        ))
      ));
    }

    if (p === '/api/posts' && req.method === 'POST') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      // Phase 3: honour bans/mutes issued by moderation in Tasks.
      try {
        const st = await bridgeRequest('/api/sp/user-status?userId=' + encodeURIComponent(me.userId), 'GET');
        if (st.ok && st.data) {
          if (st.data.banned) return send(res, 403, { error: 'Аккаунт заблокирован.' });
          if (st.data.mutedUntil && Date.parse(st.data.mutedUntil) > Date.now()) {
            return send(res, 403, { error: 'Вы временно не можете писать посты.' });
          }
        }
      } catch (_) { /* Tasks down: do not block posting */ }
      if (limited('post:' + me.userId, 1, 4000)) {
        return send(res, 429, { error: 'Не так быстро, подождите пару секунд.' });
      }
      const b = await readBody(req, POST_BODY_LIMIT);
      if (b._over) return send(res, 413, { error: 'Слишком большой запрос.' });
      const text = clean(b.text, MAX_POST);
      const raw = rawAttachments(b);
      if (raw.length > MAX_POST_IMAGES) {
        return send(res, 400, { error: 'Можно прикрепить не больше 6 файлов.' });
      }
      if (!text && !raw.length) {
        return send(res, 400, { error: 'Напишите что-нибудь или прикрепите файл, до 9000 символов.' });
      }
      const resolved = resolveAttachments(raw);
      if (resolved.error) return send(res, 400, { error: resolved.error });
      const id = randomUUID();
      const media = writeAttachments(id, resolved.items);
      const images = media.map((x) => x.name);
      const image = images[0] || '';
      const post = {
        id, userId: me.userId, text, image, images, media,
        editCount: 0, updatedAt: '', createdAt: new Date().toISOString()
      };
      const list = readPosts();
      list.push(post);
      writePosts(list);
      await notifyActivity(me.userId, post.createdAt);
      // Phase 3: resolve @mentions in Tasks (which owns the user database).
      try {
        const nicks = parseTags(text).mentions.slice(0, 50);
        if (nicks.length) {
          const author = (await authorOf(me.userId)) || {};
          await bridgeRequest('/api/sp/notify', 'POST', {
            nicks, postId: id, fromUserId: me.userId,
            fromName: author.displayName || author.username || '', text: text.slice(0, 200)
          });
        }
      } catch (_) { /* notifications must never block a post */ }
      return send(res, 200, await postView(post));
    }

    // reactions on posts: likes and dislikes are mutually exclusive, stored with the post
    const rr = p.match(/^\/api\/posts\/([^/]+)\/(like|dislike)$/);
    if (rr && req.method === 'POST') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      if (limited('react:' + me.userId, 30, 60000)) {
        return send(res, 429, { error: 'Не так быстро, подождите минуту.' });
      }
      const postId = decodeURIComponent(rr[1]);
      const kind = rr[2];
      const list = readPosts();
      const post = list.find((x) => x.id === postId);
      if (!post) return send(res, 404, { error: 'Пост не найден.' });
      const out = applyReaction(post, kind, me.userId);
      writePosts(list);
      return send(res, 200, { id: postId, ...out });
    }

    // views are counted once per viewer per day, and only when the client actually sees the post
    const vr = p.match(/^\/api\/posts\/([^/]+)\/view$/);
    if (vr && req.method === 'POST') {
      const postId = decodeURIComponent(vr[1]);
      const list = readPosts();
      const post = list.find((x) => x.id === postId);
      if (!post) return send(res, 404, { error: 'Пост не найден.' });
      // Fix #2: rate-limit view inflation. Once-per-day still applies, but no
      // unbounded hammering; per-key + per-IP. (Anonymous keys remain
      // client-influenced; views are a UX metric, not a trusted metric.)
      const key = viewerKey(req, me);
      if (limited('view:' + key, 30, 60000) || limited('viewip:' + clientIp(req), 120, 60000)) {
        return send(res, 429, { error: 'Слишком много просмотров.' });
      }
      const out = countView(post, key);
      writePosts(list);
      return send(res, 200, out);
    }

    // Tasks bridge: react, count a view, edit or delete a post on behalf of a Tasks user.
    const bp = p.match(/^\/api\/sp\/posts\/([^/]+)\/(react|view-bridge|edit-bridge|delete-bridge)$/);
    if (bp && req.method === 'POST' && isBridge(req)) {
      const postId = decodeURIComponent(bp[1]);
      const action = bp[2];
      const b = await readBody(req, action === 'edit-bridge' ? POST_BODY_LIMIT : 900000);
      if (b._over) return send(res, 413, { error: 'Слишком большой запрос.' });
      const list = readPosts();
      const post = list.find((x) => x.id === postId);
      if (!post) return send(res, 404, { error: 'Пост не найден.' });
      if (action === 'react') {
        const userId = String(b.userId ?? '');
        const kind = b.kind === 'like' || b.kind === 'dislike' ? b.kind : '';
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(userId) || !kind) return send(res, 400, { error: 'Некорректные данные.' });
        const out = applyReaction(post, kind, userId);
        writePosts(list);
        return send(res, 200, { id: postId, ...out });
      }
      if (action === 'view-bridge') {
        const key = String(b.viewerKey ?? '');
        if (!/^[a-z]:[A-Za-z0-9_-]{1,80}$/.test(key)) return send(res, 400, { error: 'Некорректный зритель.' });
        const out = countView(post, key);
        writePosts(list);
        return send(res, 200, out);
      }
      const userId = String(b.userId ?? '');
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(userId)) return send(res, 400, { error: 'Некорректные данные.' });
      if (post.userId !== userId) return send(res, 403, { error: 'Можно изменить только свой пост.' });
      if (action === 'edit-bridge') {
        const text = clean(b.text, MAX_POST);
        const raw = rawAttachments(b);
        if (!text && !raw.length) {
          return send(res, 400, { error: 'Напишите что-нибудь или прикрепите файл, до 9000 символов.' });
        }
        const existing = Array.isArray(post.media) && post.media.length
          ? post.media
          : postImageNames(post).map((name) => ({ name, type: 'image' }));
        const resolved = resolveAttachments(raw, existing);
        if (resolved.error) return send(res, 400, { error: resolved.error });
        const media = writeAttachments(post.id, resolved.items);
        const images = media.map((x) => x.name);
        const updated = {
          ...post, text, image: images[0] || '', images, media,
          editCount: (Number(post.editCount) || 0) + 1,
          updatedAt: new Date().toISOString()
        };
        const i = list.findIndex((x) => x.id === postId);
        list[i] = updated;
        writePosts(list);
        const kept = new Set(images);
        for (const name of postImageNames(post)) {
          if (!kept.has(name)) {
            try { unlinkSync(join(UPLOADS, name)); } catch (_) { /* already gone */ }
          }
        }
        await notifyActivity(userId, updated.updatedAt);
        return send(res, 200, await postView(updated, 0, null, null, { userId }));
      }
      writePosts(list.filter((x) => x.id !== postId));
      removePostImages(post);
      await bridgeRequest('/api/sp/comments/by-post/' + encodeURIComponent(postId), 'DELETE', { userId });
      return send(res, 200, { ok: true });
    }

    // Phase 3: moderator bridge deletion. Unlike delete-bridge this ignores
    // authorship; only the local bridge key can call it.
    const mdp = p.match(/^\/api\/sp\/moderate\/delete-post\/([^/]+)$/);
    if (mdp && req.method === 'POST') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const postId = decodeURIComponent(mdp[1]);
      const list = readPosts();
      const post = list.find((x) => x.id === postId);
      if (!post) return send(res, 404, { error: 'Пост не найден.' });
      writePosts(list.filter((x) => x.id !== postId));
      removePostImages(post);
      await bridgeRequest('/api/sp/comments/by-post/' + encodeURIComponent(postId), 'DELETE', { userId: post.userId });
      return send(res, 200, { ok: true });
    }

    // authors can edit their own post text and attachments; every edit is counted
    const er = p.match(/^\/api\/posts\/([^/]+)\/edit$/);
    if (er && (req.method === 'POST' || req.method === 'PUT')) {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      if (limited('edit:' + me.userId, 20, 60000)) {
        return send(res, 429, { error: 'Не так быстро, подождите минуту.' });
      }
      const b = await readBody(req, POST_BODY_LIMIT);
      if (b._over) return send(res, 413, { error: 'Слишком большой запрос.' });
      const postId = decodeURIComponent(er[1]);
      const list = readPosts();
      const idx = list.findIndex((x) => x.id === postId);
      if (idx < 0) return send(res, 404, { error: 'Пост не найден.' });
      const post = list[idx];
      if (post.userId !== me.userId) return send(res, 403, { error: 'Можно изменить только свой пост.' });
      const text = clean(b.text, MAX_POST);
      const raw = rawAttachments(b);
      if (!text && !raw.length) {
        return send(res, 400, { error: 'Напишите что-нибудь или прикрепите файл, до 9000 символов.' });
      }
      const existing = Array.isArray(post.media) && post.media.length
        ? post.media
        : postImageNames(post).map((name) => ({ name, type: 'image' }));
      const resolved = resolveAttachments(raw, existing);
      if (resolved.error) return send(res, 400, { error: resolved.error });
      const media = writeAttachments(post.id, resolved.items);
      const images = media.map((x) => x.name);
      const updated = {
        ...post, text, image: images[0] || '', images, media,
        editCount: (Number(post.editCount) || 0) + 1,
        updatedAt: new Date().toISOString()
      };
      list[idx] = updated;
      writePosts(list);
      const kept = new Set(images);
      for (const name of postImageNames(post)) {
        if (!kept.has(name)) {
          try { unlinkSync(join(UPLOADS, name)); } catch (_) { /* already gone */ }
        }
      }
      await notifyActivity(me.userId, updated.updatedAt);
      return send(res, 200, await postView(updated));
    }

    // own posts can be removed from the profile; comments on them go away with the post
    const dr = p.match(/^\/api\/posts\/([^/]+)$/);
    if (dr && req.method === 'DELETE') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      const postId = decodeURIComponent(dr[1]);
      const list = readPosts();
      const post = list.find((x) => x.id === postId);
      if (!post) return send(res, 404, { error: 'Пост не найден.' });
      if (post.userId !== me.userId) return send(res, 403, { error: 'Можно удалить только свой пост.' });
      writePosts(list.filter((x) => x.id !== postId));
      removePostImages(post);
      await bridgeRequest('/api/sp/comments/by-post/' + encodeURIComponent(postId), 'DELETE', {
        userId: me.userId
      });
      return send(res, 200, { ok: true });
    }

    // likes on SP comments: Tasks owns the votes, SP only forwards the session user
    const lm = p.match(/^\/api\/posts\/([^/]+)\/comments\/([^/]+)\/like$/);
    if (lm && req.method === 'POST') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      const postId = decodeURIComponent(lm[1]);
      if (!readPosts().some((x) => x.id === postId)) return send(res, 404, { error: 'Пост не найден.' });
      const r = await bridgeRequest(
        '/api/sp/comments/' + encodeURIComponent(lm[2]) + '/like', 'POST', { userId: me.userId }
      );
      if (!r.ok) return send(res, 400, { error: r.data.error || 'Не удалось поставить лайк.' });
      return send(res, 200, { ...r.data, highlight: await enrichHighlight(r.data.highlight) });
    }

    // own comments on posts: Tasks owns storage and checks authorship
    const cdm = p.match(/^\/api\/posts\/([^/]+)\/comments\/([^/]+)$/);
    if (cdm && req.method === 'DELETE') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      const postId = decodeURIComponent(cdm[1]);
      if (!readPosts().some((x) => x.id === postId)) return send(res, 404, { error: 'Пост не найден.' });
      const r = await bridgeRequest(
        '/api/sp/comments/' + encodeURIComponent(cdm[2]), 'DELETE', { userId: me.userId }
      );
      if (!r.ok) return send(res, 400, { error: r.data.error || 'Не удалось удалить комментарий.' });
      const digest = await spCommentDigest(me.userId);
      return send(res, 200, {
        ...r.data,
        highlight: await enrichHighlight(digest[postId]?.highlight),
        count: digest[postId]?.count ?? 0
      });
    }

    // comments on posts: stored and rendered by Tasks, SP is just a client
    const cm = p.match(/^\/api\/posts\/([^/]+)\/comments$/);
    if (cm) {
      const postId = decodeURIComponent(cm[1]);
      if (!readPosts().some((x) => x.id === postId)) return send(res, 404, { error: 'Пост не найден.' });
      if (req.method === 'GET') {
        const q = '/api/sp/comments?postId=' + encodeURIComponent(postId) +
          (me ? '&viewerId=' + encodeURIComponent(me.userId) : '');
        const r = await bridgeRequest(q, 'GET');
        if (!r.ok) return send(res, 502, { error: r.data.error || 'Не удалось загрузить комментарии.' });
        return send(res, 200, r.data);
      }
      if (req.method === 'POST') {
        if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
        const b = await readBody(req);
        if (String(b.text ?? '').trim().length > 250) {
          return send(res, 400, { error: 'Комментарий не длиннее 250 символов.' });
        }
        const r = await bridgeRequest('/api/sp/comments', 'POST', {
          userId: me.userId,
          postId,
          text: b.text,
          parentId: b.parentId ?? ''
        });
        if (!r.ok) return send(res, 400, { error: r.data.error || 'Не удалось отправить комментарий.' });
        return send(res, 200, r.data);
      }
    }

    // Phase 3: notifications and reports are stored in Tasks; SP is the client.
    if (p === '/api/notifications' && req.method === 'GET') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      const r = await bridgeRequest('/api/sp/notifications?userId=' + encodeURIComponent(me.userId), 'GET');
      if (!r.ok) return send(res, 502, { error: r.data.error || 'Не удалось загрузить уведомления.' });
      return send(res, 200, r.data);
    }
    if (p === '/api/notifications/read' && req.method === 'POST') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      const r = await bridgeRequest('/api/sp/notifications/read', 'POST', { userId: me.userId });
      if (!r.ok) return send(res, 502, { error: r.data.error || 'Не удалось отметить уведомления.' });
      return send(res, 200, r.data);
    }
    if (p === '/api/notifications/settings' && req.method === 'PUT') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      const b = await readBody(req);
      const r = await bridgeRequest('/api/sp/notifications/settings', 'POST', {
        userId: me.userId, muted: b.muted === true
      });
      if (!r.ok) return send(res, 502, { error: r.data.error || 'Не удалось сохранить настройку.' });
      return send(res, 200, r.data);
    }
    if (p === '/api/reports' && req.method === 'POST') {
      if (!me) return send(res, 401, { error: 'Нужно войти через Tasks.' });
      if (limited('report:' + me.userId, 10, 600000)) {
        return send(res, 429, { error: 'Слишком много жалоб, подождите.' });
      }
      const b = await readBody(req);
      const r = await bridgeRequest('/api/sp/reports', 'POST', {
        userId: me.userId,
        targetType: b.targetType, targetId: b.targetId, targetUserId: b.targetUserId,
        reason: b.reason, text: b.text, confirm: b.confirm === true
      });
      if (!r.ok) return send(res, r.data.error ? 400 : 502, { error: r.data.error || 'Не удалось отправить жалобу.' });
      return send(res, 200, r.data);
    }

    // Fix #1: serve GIF + video attachments, not only webp/jpg/png.
    const im = p.match(/^\/api\/images\/([A-Za-z0-9_-]+\.(?:webp|jpg|png|gif|mp4|webm))$/);
    if (im && req.method === 'GET') {
      try {
        return sendImage(res, readFileSync(join(UPLOADS, im[1])), im[1].split('.').pop());
      } catch { return send(res, 404, { error: 'Картинка не найдена.' }); }
    }

    return send(res, 404, { error: 'Не найдено.' });
  } catch {
    return send(res, 500, { error: 'Ошибка сервера.' });
  }
}).listen(PORT, '127.0.0.1', () => console.log('KoutNet SP API on 127.0.0.1:' + PORT));
