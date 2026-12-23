#!/usr/bin/env node
// KoutNet Tasks API: admin, comments, accounts, forum, task archive
// Listens on 127.0.0.1:3100 only, the web server proxies /api/ here
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { createHash, randomUUID, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { parseTags } from './tagParser.mjs';
import { initPgStore, readCollection, writeCollection, storeStats } from './pgStore.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const PASSWORD_FILE = join(here, 'password.txt');
const MANUAL = join(here, '..', 'aggregator', 'manual.yaml');
const AGGREGATOR_DIR = join(here, '..', 'aggregator');
const CONFIG = join(AGGREGATOR_DIR, 'config.json');
const PORT = 3100;
const SP_BRIDGE_KEY_FILE = process.env.KOUTNET_SP_BRIDGE_KEY || '/var/lib/koutnet-tasks/sp-bridge.key';
const SP_API = process.env.KOUTNET_SP_API || 'http://127.0.0.1:3101';
const spCodes = new Map();

const DATA_DIR = process.env.KOUTNET_DATA_DIR || '/var/lib/koutnet-tasks';
const UPLOAD_DIR = join(DATA_DIR, 'uploads');
const COMMENTS_FILE = join(DATA_DIR, 'comments.json');
const USERS_FILE = join(DATA_DIR, 'users.json');
const FORUM_FILE = join(DATA_DIR, 'forum.json');
const STATE_FILE = join(DATA_DIR, 'tasks-state.json');
const TASKS_JSON = process.env.KOUTNET_TASKS_JSON || '/var/www/koutnet-tasks/data/tasks.json';
mkdirSync(UPLOAD_DIR, { recursive: true });

// limits
const MAX_USERS = 500;
const MAX_THREADS = 2000;
const MAX_POSTS = 1000;
const CAL_FROM = '2026-01-01';
const IMG_LIMITS = {
  avatar: 150 * 1024,
  banner: 400 * 1024,
  pageBackground: 4 * 1024 * 1024
};
const IMG_BODY_LIMIT = 16 * 1024 * 1024;
const SESSION_TTL = 30 * 24 * 3600 * 1000;
const RESERVED = new Set(['admin', 'administrator', 'root', 'koutnet', 'moderator', 'support', 'adm']);
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

const { load, dump } = await import('js-yaml');

const hash = (s) => createHash('sha256').update(s).digest('hex');
const expectedToken = () => hash(readFileSync(PASSWORD_FILE, 'utf8').trim());
const readTasks = () => (existsSync(MANUAL) ? (load(readFileSync(MANUAL, 'utf8')) ?? []) : []);
const writeTasks = (t) => writeFileSync(MANUAL, dump(t, { lineWidth: 120, noRefs: true }));

const atomicWrite = (file, data) => {
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, file);
};
const clean = (s, max) =>
  String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);

// ---------- storage (PostgreSQL admin_kv, JSON fallback) ----------
// See pgStore.mjs: synchronous API kept on purpose, PostgreSQL underneath.
const SP_ACTIVITY = join(DATA_DIR, 'sp-activity.json');
const NOTIF_FILE = join(DATA_DIR, 'notifications.json');
const REPORTS_FILE = join(DATA_DIR, 'reports.json');

const store = await initPgStore({
  db: { file: USERS_FILE, fallback: { users: [], sessions: [], solved: [] } },
  comments: { file: COMMENTS_FILE, fallback: [] },
  forum: { file: FORUM_FILE, fallback: { threads: [], posts: [] } },
  state: { file: STATE_FILE, fallback: { archived: {} } },
  activity: { file: SP_ACTIVITY, fallback: [] },
  notifications: { file: NOTIF_FILE, fallback: [] },
  reports: { file: REPORTS_FILE, fallback: [] }
});
const pgReady = store.pgReady;

const readComments = () => {
  const v = readCollection('comments');
  return Array.isArray(v) ? v : [];
};
const writeComments = (list) => writeCollection('comments', list);

const readForum = () => {
  const d = readCollection('forum') || {};
  return { threads: d.threads ?? [], posts: d.posts ?? [] };
};
const writeForum = (f) => writeCollection('forum', f);

const readState = () => {
  const d = readCollection('state');
  return { archived: (d && d.archived) ?? {} };
};
const writeState = (s) => writeCollection('state', s);

const readDb = () => {
  const d = readCollection('db') || {};
  return { users: d.users ?? [], sessions: d.sessions ?? [], solved: d.solved ?? [] };
};
const writeDb = (db) => writeCollection('db', db);

const readSpActivity = () => {
  const v = readCollection('activity');
  return Array.isArray(v) ? v : [];
};
const writeSpActivity = (list) => writeCollection('activity', list);

const readNotifs = () => {
  const v = readCollection('notifications');
  return Array.isArray(v) ? v : [];
};
const writeNotifs = (list) => writeCollection('notifications', list);
const readReports = () => {
  const v = readCollection('reports');
  return Array.isArray(v) ? v : [];
};
const writeReports = (list) => writeCollection('reports', list);

// SP talks to Tasks over a small authenticated bridge. Tasks owns activity data;
// SP owns its posts/DMs. Neither service reads the other's files directly.
const bridgeKey = () => { try { return readFileSync(SP_BRIDGE_KEY_FILE, 'utf8').trim(); } catch { return ''; } };
const isBridge = (req) => {
  const addr = req.socket.remoteAddress;
  if (addr !== '127.0.0.1' && addr !== '::1') return false;
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
  const key = bridgeKey();
  return !!m && !!key && m[1] === key;
};
const REPORT_REASONS = [
  'спам', 'оскорбления', 'травля', 'ненависть', 'угрозы', 'мошенничество',
  'самоповреждение', 'сексуальный контент', 'насилие', 'личные данные',
  'выдача себя за другого', 'нарушение авторских прав'
];
function createNotification(targetUserId, n) {
  const db = readDb();
  const target = db.users.find((u) => u.id === targetUserId);
  if (!target || target.notifMuted) return null;
  if (n.fromUserId && n.fromUserId === targetUserId) return null;
  const item = {
    id: randomUUID(), userId: targetUserId, type: n.type || 'mention',
    postId: String(n.postId || ''), commentId: String(n.commentId || ''),
    fromUserId: String(n.fromUserId || ''), fromName: String(n.fromName || ''),
    text: String(n.text || '').slice(0, 200),
    createdAt: new Date().toISOString(), read: false
  };
  const list = readNotifs();
  list.push(item);
  if (list.length > 20000) list.splice(0, list.length - 20000);
  writeNotifs(list);
  return item;
}
function notifyMentions(db, text, meta) {
  let parsed;
  try { parsed = parseTags(text); } catch { return; }
  const seen = new Set();
  for (const nick of parsed.mentions) {
    const key = String(nick).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const target = db.users.find(
      (u) => u.username.toLowerCase() === key || String(u.displayName || '').toLowerCase() === key
    );
    if (target) createNotification(target.id, { ...meta, type: 'mention' });
  }
}
async function forgetSpUser(userId) {
  const all = readSpActivity();
  const keep = all.filter((e) => e.userId !== userId);
  if (keep.length !== all.length) writeSpActivity(keep);
  try {
    await fetch(SP_API + '/api/internal/forget', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bridgeKey() },
      body: JSON.stringify({ userId })
    });
  } catch (e) { console.error('SP cleanup failed:', e.message); }
}
const findUser = (db, name) => {
  const n = String(name ?? '').toLowerCase();
  return db.users.find((u) => u.username.toLowerCase() === n) ?? null;
};

// ---------- tasks and archive ----------
const sourceTasks = () => {
  try { return JSON.parse(readFileSync(TASKS_JSON, 'utf8')).tasks ?? []; } catch { return []; }
};
const findTask = (id) => sourceTasks().find((t) => t.id === id) ?? readState().archived[id]?.task ?? null;
const isArchived = (id) => !!readState().archived[id];
function archiveTask(id) {
  const st = readState();
  if (st.archived[id]) return st.archived[id].task;
  const t = sourceTasks().find((x) => x.id === id);
  if (!t) return null;
  const doneAt = new Date().toISOString();
  st.archived[id] = { task: { ...t, status: 'solved', doneAt }, doneAt };
  writeState(st);
  return st.archived[id].task;
}

// tasks that were counted before the archive existed go to the archive on start
(function migrate() {
  const db = readDb();
  const st = readState();
  const src = sourceTasks();
  let dbChanged = false;
  let stChanged = false;
  for (const s of db.solved) {
    const t = src.find((x) => x.id === s.taskId);
    if (t && !st.archived[s.taskId]) {
      const doneAt = s.createdAt || new Date().toISOString();
      st.archived[s.taskId] = { task: { ...t, status: 'solved', doneAt }, doneAt };
      stChanged = true;
    }
    if (!s.taskTitle) {
      const t2 = t ?? st.archived[s.taskId]?.task;
      if (t2) { s.taskTitle = t2.title; dbChanged = true; }
    }
  }
  if (stChanged) writeState(st);
  if (dbChanged) writeDb(db);
})();

// ---------- views ----------
const flagsOf = (db) => {
  const m = new Map();
  for (const u of db.users) m.set(u.id, { adm: !!u.adm, verified: !!u.verified });
  return m;
};
const flagOf = (flags, id) => flags.get(id) ?? { adm: false, verified: false };

const commentView = (c, flags) => {
  const f = flagOf(flags, c.userId);
  return {
    id: c.id, kind: c.kind, author: c.author, username: c.username ?? '',
    adm: f.adm, verified: f.verified, parentId: c.parentId ?? '',
    text: c.text, createdAt: c.createdAt
  };
};

const spLikes = (c) => Array.isArray(c.likes)
  ? c.likes.filter((x) => typeof x === 'string')
  : [];
const spCommentView = (c, flags, viewerId) => ({
  ...commentView(c, flags),
  // SP needs the author id to show the delete button only on your own comments
  userId: c.userId ?? '',
  likeCount: spLikes(c).length,
  likedByMe: !!viewerId && spLikes(c).includes(String(viewerId))
});
// one comment per post: most liked if there are likes, otherwise the newest
const spHighlightOf = (list, flags, viewerId) => {
  if (!list.length) return null;
  const active = list.filter((c) => spLikes(c).length > 0);
  const pick = (active.length ? active : list)
    .slice()
    .sort((a, b) => {
      if (active.length) {
        const d = spLikes(b).length - spLikes(a).length;
        if (d) return d;
      }
      return String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''));
    })[0];
  const f = flagOf(flags, pick.userId);
  return {
    id: pick.id,
    userId: pick.userId || '',
    username: pick.username || '',
    author: pick.author || '',
    verified: !!f.verified,
    adm: !!f.adm,
    text: String(pick.text ?? '').slice(0, 120),
    likeCount: spLikes(pick).length,
    likedByMe: !!viewerId && spLikes(pick).includes(String(viewerId)),
    createdAt: pick.createdAt || ''
  };
};
const spDigest = (viewerId = '') => {
  const flags = flagsOf(readDb());
  const byPost = new Map();
  for (const c of readComments()) {
    const taskId = String(c.taskId ?? '');
    if (!taskId.startsWith('sp:')) continue;
    const postId = taskId.slice(3);
    if (!byPost.has(postId)) byPost.set(postId, []);
    byPost.get(postId).push(c);
  }
  const out = Object.create(null);
  for (const [postId, list] of byPost) {
    out[postId] = { count: list.length, highlight: spHighlightOf(list, flags, viewerId) };
  }
  return out;
};

// SP post comments: one implementation shared by the SP bridge and the
// Tasks-origin endpoints below, always reading/writing the same comments.json.
const spFail = (status, error) => ({ error: { status, body: { error } } });
function spCommentsFor(postId, flags, viewerId) {
  return readComments()
    .filter((c) => c.taskId === 'sp:' + postId)
    .map((c) => spCommentView(c, flags, viewerId));
}
function spAddComment(db, u, b) {
  if (u.banned) return spFail(403, 'Аккаунт заблокирован.');
  if (u.mutedUntil && Date.parse(u.mutedUntil) > Date.now()) {
    return spFail(403, 'Вы временно не можете писать комментарии.');
  }
  if (limited('spc:' + u.id, 5, 60000)) {
    return spFail(429, 'Слишком часто, подождите минуту.');
  }
  const postId = clean(b.postId, 80);
  const text = clean(b.text, 250);
  const parentId = clean(b.parentId, 80);
  if (!postId || !text) return spFail(400, 'Пустой комментарий.');
  const all = readComments();
  if (parentId && !all.some((c) => c.id === parentId && c.taskId === 'sp:' + postId)) {
    return spFail(400, 'Сообщение для ответа не найдено.');
  }
  if (all.filter((c) => c.taskId === 'sp:' + postId).length >= 500) {
    return spFail(400, 'Слишком много сообщений.');
  }
  const item = {
    id: randomUUID(), taskId: 'sp:' + postId, kind: 'comment',
    author: u.displayName || u.username, text, parentId,
    userId: u.id, username: u.username, contact: '', likes: [],
    createdAt: new Date().toISOString()
  };
  all.push(item);
  writeComments(all);
  // Phase 3: notify people mentioned in the comment (global kill-switch respected).
  notifyMentions(db, text, {
    postId, commentId: item.id, fromUserId: u.id,
    fromName: item.author, text: text.slice(0, 200)
  });
  return { view: spCommentView(item, flagsOf(db), u.id) };
}
function spLikeComment(db, u, id) {
  if (limited('spl:' + u.id, 20, 60000)) {
    return spFail(429, 'Слишком часто, подождите минуту.');
  }
  const all = readComments();
  const item = all.find((c) => c.id === id && String(c.taskId ?? '').startsWith('sp:'));
  if (!item) return spFail(404, 'Комментарий не найден.');
  const likes = spLikes(item);
  const at = likes.indexOf(u.id);
  if (at >= 0) likes.splice(at, 1); else likes.push(u.id);
  item.likes = likes;
  writeComments(all);
  const digest = spDigest(u.id);
  const postId = String(item.taskId).slice(3);
  return {
    payload: {
      comment: spCommentView(item, flagsOf(db), u.id),
      highlight: digest[postId]?.highlight ?? null,
      count: digest[postId]?.count ?? 0
    }
  };
}
function spRemoveComment(db, u, id) {
  const all = readComments();
  const item = all.find((c) => c.id === id && String(c.taskId ?? '').startsWith('sp:'));
  if (!item) return spFail(404, 'Комментарий не найден.');
  if (item.userId !== u.id) return spFail(403, 'Можно удалить только свой комментарий.');
  writeComments(all.filter((c) => c.id !== id));
  const digest = spDigest(u.id);
  const postId = String(item.taskId).slice(3);
  return {
    payload: {
      ok: true,
      count: digest[postId]?.count ?? 0,
      highlight: digest[postId]?.highlight ?? null
    }
  };
}

const authorOf = (db, flags, userId) => {
  const u = userId ? db.users.find((x) => x.id === userId) : null;
  if (!u) return { author: '', username: '', adm: false, verified: false };
  const f = flagOf(flags, u.id);
  return { author: u.displayName || u.username, username: u.username, adm: f.adm, verified: f.verified };
};
function threadView(db, flags, t, postCount, full) {
  return {
    id: t.id, title: t.title, taskId: t.taskId || '',
    pinned: !!t.pinned, locked: !!t.locked,
    ...authorOf(db, flags, t.userId),
    createdAt: t.createdAt, updatedAt: t.updatedAt, postCount,
    ...(full ? { body: t.body } : { preview: t.body.slice(0, 160) })
  };
}
const postView = (db, flags, x) => ({
  id: x.id, threadId: x.threadId, parentId: x.parentId || '',
  text: x.text, createdAt: x.createdAt, ...authorOf(db, flags, x.userId)
});
function threadList(db, forum, taskId) {
  const flags = flagsOf(db);
  const counts = new Map();
  for (const x of forum.posts) counts.set(x.threadId, (counts.get(x.threadId) ?? 0) + 1);
  return forum.threads
    .filter((t) => !taskId || t.taskId === taskId)
    .map((t) => threadView(db, flags, t, counts.get(t.id) ?? 0, false))
    .sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 300);
}

// ---------- passwords and sessions ----------
const hashPassword = (pw) => {
  const salt = randomBytes(16);
  return salt.toString('hex') + ':' + scryptSync(pw, salt, 64).toString('hex');
};
const checkPassword = (pw, stored) => {
  const [s, h] = String(stored).split(':');
  const calc = scryptSync(pw, Buffer.from(s, 'hex'), 64);
  const exp = Buffer.from(h, 'hex');
  return calc.length === exp.length && timingSafeEqual(calc, exp);
};
const DUMMY_HASH = hashPassword('dummy-password');

function newSession(db, userId) {
  const now = Date.now();
  db.sessions = db.sessions.filter((s) => s.expires > now);
  const mine = db.sessions.filter((s) => s.userId === userId).sort((a, b) => a.expires - b.expires);
  if (mine.length >= 5) {
    const drop = new Set(mine.slice(0, mine.length - 4).map((s) => s.tokenHash));
    db.sessions = db.sessions.filter((s) => !drop.has(s.tokenHash));
  }
  const token = randomBytes(32).toString('hex');
  db.sessions.push({ tokenHash: hash(token), userId, expires: now + SESSION_TTL });
  return token;
}
function userFromReq(req, db) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
  if (!m) return null;
  const th = hash(m[1]);
  const now = Date.now();
  const s = db.sessions.find((x) => x.tokenHash === th && x.expires > now);
  const u = s ? (db.users.find((x) => x.id === s.userId) ?? null) : null;
  if (!u || u.banned) return null;
  return u;
}
const auth = (req) => { const db = readDb(); return { db, me: userFromReq(req, db) }; };

// ---------- images ----------
function parseImage(dataUrl, kind) {
  const m = /^data:image\/(jpeg|png|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl ?? ''));
  if (!m) return { error: 'Нужна картинка JPEG, PNG, WebP или GIF.' };
  const mime = m[1];
  if (mime === 'gif' && kind !== 'pageBackground') {
    return { error: 'Для аватарки и баннера нужен JPEG, PNG или WebP.' };
  }
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > IMG_LIMITS[kind]) {
    return { error: 'Файл слишком большой, максимум ' + Math.round(IMG_LIMITS[kind] / 1024) + ' КБ.' };
  }
  let ext = '';
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = 'jpg';
  else if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ext = 'png';
  else if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') ext = 'webp';
  else if (buf.length > 6 && ['GIF87a', 'GIF89a'].includes(buf.subarray(0, 6).toString('latin1'))) ext = 'gif';
  if (!ext) return { error: 'Файл не похож на картинку JPEG, PNG, WebP или GIF.' };
  return { buf, ext };
}
function dropImage(u, kind) {
  const ext = u[kind + 'Ext'];
  if (ext) { try { unlinkSync(join(UPLOAD_DIR, u.id + '-' + kind + '.' + ext)); } catch { /* already gone */ } }
  u[kind + 'Ext'] = '';
  u[kind + 'V'] = 0;
}
const imgUrl = (u, kind) =>
  u[kind + 'Ext'] ? 'api/users/' + encodeURIComponent(u.username) + '/' + kind + '?v=' + u[kind + 'V'] : '';

// ---------- profile and activity ----------
const ctx = () => ({ comments: readComments(), forum: readForum() });

function activityFor(db, u, c) {
  const cal = {};
  const bump = (iso) => {
    const d = String(iso).slice(0, 10);
    if (d >= CAL_FROM) cal[d] = (cal[d] ?? 0) + 1;
  };
  let msgs = 0;
  let applies = 0;
  let solved = 0;
  for (const x of c.comments) {
    if (x.userId !== u.id) continue;
    bump(x.createdAt);
    if (x.kind === 'apply') applies++; else msgs++;
  }
  for (const t of c.forum.threads) if (t.userId === u.id) { bump(t.createdAt); msgs++; }
  for (const x of c.forum.posts) if (x.userId === u.id) { bump(x.createdAt); msgs++; }
  for (const e of readSpActivity()) if (e.userId === u.id) { bump(e.at); msgs++; }
  for (const s of db.solved) if (s.userId === u.id) { bump(s.date); solved++; }
  return { cal, msgs, applies, solved };
}

function profileView(db, u, c) {
  const act = activityFor(db, u, c);
  const src = sourceTasks();
  const st = readState();
  const titleOf = (s) =>
    s.taskTitle || src.find((t) => t.id === s.taskId)?.title || st.archived[s.taskId]?.task?.title || '';
  const solved = db.solved
    .filter((s) => s.userId === u.id)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 50)
    .map((s) => ({ taskId: s.taskId, date: s.date, title: titleOf(s) }));
  return {
    username: u.username,
    displayName: u.displayName,
    bio: u.bio,
    adm: !!u.adm,
    verified: !!u.verified,
    avatarUrl: imgUrl(u, 'avatar'),
    bannerUrl: imgUrl(u, 'banner'),
    pageBackgroundUrl: imgUrl(u, 'pageBackground'),
    createdAt: u.createdAt,
    stats: { solved: act.solved, applies: act.applies, comments: act.msgs },
    calendar: act.cal,
    solved
  };
}

function forgetUser(db, u) {
  dropImage(u, 'avatar');
  dropImage(u, 'banner');
  dropImage(u, 'background');
  dropImage(u, 'pageBackground');
  db.users = db.users.filter((x) => x.id !== u.id);
  db.sessions = db.sessions.filter((s) => s.userId !== u.id);
  db.solved = db.solved.filter((s) => s.userId !== u.id);
  writeDb(db);
  writeComments(readComments().map((c) => (c.userId === u.id ? { ...c, userId: '', username: '' } : c)));
  const f = readForum();
  for (const t of f.threads) if (t.userId === u.id) t.userId = '';
  for (const x of f.posts) if (x.userId === u.id) x.userId = '';
  writeForum(f);
}

// ---------- rate limits ----------
const buckets = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { buckets.set(key, arr); return true; }
  arr.push(now);
  buckets.set(key, arr);
  return false;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of buckets) {
    if (!arr.length || now - arr[arr.length - 1] > 3600000) buckets.delete(k);
  }
}, 300000).unref();

function rebuild() {
  spawn('node', ['fetch.mjs', CONFIG], { cwd: AGGREGATOR_DIR, detached: true, stdio: 'ignore' }).unref();
}

const readBody = (req, limit = 16384) => new Promise((resolve) => {
  let d = '';
  let over = false;
  req.setEncoding('utf8');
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

const send = (res, code, obj) => { res.writeHead(code); res.end(JSON.stringify(obj)); };
const today = () => new Date().toISOString().slice(0, 10);

createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress).split(',')[0].trim();

    // archived (solved) tasks, public
    if (p === '/api/tasks/state' && req.method === 'GET') {
      const list = Object.values(readState().archived).map((e) => e.task);
      return res.end(JSON.stringify({ archived: list }));
    }

    // task comments and applications
    const pm = p.match(/^\/api\/tasks\/([^/]+)\/comments$/);
    if (pm) {
      const taskId = decodeURIComponent(pm[1]);
      if (!findTask(taskId)) return send(res, 404, { error: 'Нет такой задачи' });

      if (req.method === 'GET') {
        const flags = flagsOf(readDb());
        const list = readComments().filter((c) => c.taskId === taskId).map((c) => commentView(c, flags));
        return res.end(JSON.stringify(list));
      }
      if (req.method === 'POST') {
        if (isArchived(taskId)) {
          return send(res, 403, { error: 'Задача решена, обсуждение закрыто. Откройте ветку на форуме.' });
        }
        if (limited('c:' + ip, 5, 60000)) return send(res, 429, { error: 'Слишком часто, подождите минуту.' });
        const b = await readBody(req);
        const kind = b.kind === 'apply' ? 'apply' : 'comment';
        const { db, me } = auth(req);
        const author = me ? (me.displayName || me.username) : clean(b.author, 40);
        const text = clean(b.text, 2000);
        const contact = clean(b.contact, 100);
        const parentId = clean(b.parentId, 80);
        if (!author || !text) return send(res, 400, { error: 'Укажите имя и сообщение.' });
        if (kind === 'apply' && !contact) return send(res, 400, { error: 'Для отклика нужен контакт.' });

        const all = readComments();
        if (parentId && !all.some((c) => c.id === parentId && c.taskId === taskId)) {
          return send(res, 400, { error: 'Сообщение для ответа не найдено.' });
        }
        if (all.filter((c) => c.taskId === taskId).length >= 500) {
          return send(res, 400, { error: 'В этой задаче слишком много сообщений.' });
        }
        const item = {
          id: randomUUID(), taskId, kind, author, text, parentId,
          userId: me ? me.id : '', username: me ? me.username : '',
          contact: kind === 'apply' ? contact : '',
          createdAt: new Date().toISOString()
        };
        all.push(item);
        writeComments(all);
        return res.end(JSON.stringify(commentView(item, flagsOf(db))));
      }
    }

    // forum, public
    if (p === '/api/forum/threads' && req.method === 'GET') {
      const taskId = url.searchParams.get('task') ?? '';
      return res.end(JSON.stringify(threadList(readDb(), readForum(), taskId)));
    }
    if (p === '/api/forum/threads' && req.method === 'POST') {
      const { db, me } = auth(req);
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      if (me.mutedUntil && Date.parse(me.mutedUntil) > Date.now()) {
        return send(res, 403, { error: 'Вы временно не можете создавать темы.' });
      }
      if (limited('th:' + me.id, 3, 600000)) return send(res, 429, { error: 'Слишком много новых веток, подождите.' });
      const b = await readBody(req, 20000);
      const title = clean(b.title, 120);
      const body = clean(b.body, 4000);
      const taskId = clean(b.taskId, 200);
      if (title.length < 3 || !body) return send(res, 400, { error: 'Нужен заголовок от 3 символов и текст.' });
      if (taskId && !findTask(taskId)) return send(res, 400, { error: 'Нет такой задачи' });
      const forum = readForum();
      if (forum.threads.length >= MAX_THREADS) return send(res, 400, { error: 'Форум временно закрыт для новых веток.' });
      const now = new Date().toISOString();
      const t = {
        id: randomUUID(), title, body, userId: me.id, taskId,
        pinned: false, locked: false, createdAt: now, updatedAt: now
      };
      forum.threads.push(t);
      writeForum(forum);
      return res.end(JSON.stringify(threadView(db, flagsOf(db), t, 0, true)));
    }
    const fm = p.match(/^\/api\/forum\/threads\/([^/]+)$/);
    if (fm && req.method === 'GET') {
      const tid = decodeURIComponent(fm[1]);
      const forum = readForum();
      const t = forum.threads.find((x) => x.id === tid);
      if (!t) return send(res, 404, { error: 'Нет такой ветки' });
      const db = readDb();
      const flags = flagsOf(db);
      const posts = forum.posts
        .filter((x) => x.threadId === tid)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return res.end(JSON.stringify({
        thread: threadView(db, flags, t, posts.length, true),
        posts: posts.map((x) => postView(db, flags, x))
      }));
    }
    const fpm = p.match(/^\/api\/forum\/threads\/([^/]+)\/posts$/);
    if (fpm && req.method === 'POST') {
      const tid = decodeURIComponent(fpm[1]);
      const { db, me } = auth(req);
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      if (me.mutedUntil && Date.parse(me.mutedUntil) > Date.now()) {
        return send(res, 403, { error: 'Вы временно не можете писать в форум.' });
      }
      if (limited('fp:' + me.id, 8, 60000)) return send(res, 429, { error: 'Слишком часто, подождите минуту.' });
      const b = await readBody(req);
      const forum = readForum();
      const t = forum.threads.find((x) => x.id === tid);
      if (!t) return send(res, 404, { error: 'Нет такой ветки' });
      if (t.locked) return send(res, 403, { error: 'Ветка закрыта.' });
      const text = clean(b.text, 3000);
      const parentId = clean(b.parentId, 80);
      if (!text) return send(res, 400, { error: 'Введите сообщение.' });
      if (parentId && !forum.posts.some((x) => x.id === parentId && x.threadId === tid)) {
        return send(res, 400, { error: 'Сообщение для ответа не найдено.' });
      }
      if (forum.posts.filter((x) => x.threadId === tid).length >= MAX_POSTS) {
        return send(res, 400, { error: 'В ветке слишком много сообщений.' });
      }
      const now = new Date().toISOString();
      const x = { id: randomUUID(), threadId: tid, parentId, userId: me.id, text, createdAt: now };
      forum.posts.push(x);
      t.updatedAt = now;
      writeForum(forum);
      return res.end(JSON.stringify(postView(db, flagsOf(db), x)));
    }

    // Phase 3: per-user notifications + global mute switch.
    if (p === '/api/notifications' && req.method === 'GET') {
      const { db, me } = auth(req);
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      const items = readNotifs()
        .filter((n) => n.userId === me.id)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        .slice(0, 50);
      return res.end(JSON.stringify({
        items, unread: items.filter((n) => !n.read).length,
        muted: !!db.users.find((u) => u.id === me.id)?.notifMuted
      }));
    }
    if (p === '/api/notifications/read' && req.method === 'POST') {
      const { me } = auth(req);
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      const b = await readBody(req);
      const ids = Array.isArray(b.ids) ? new Set(b.ids.map(String)) : null;
      const list = readNotifs();
      let changed = 0;
      for (const n of list) {
        if (n.userId !== me.id || n.read) continue;
        if (ids && !ids.has(n.id)) continue;
        n.read = true;
        changed++;
      }
      if (changed) writeNotifs(list);
      return res.end(JSON.stringify({ ok: true, changed }));
    }
    if (p === '/api/notifications/settings' && req.method === 'PUT') {
      const { db, me } = auth(req);
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      const b = await readBody(req);
      const u = db.users.find((x) => x.id === me.id);
      if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
      u.notifMuted = b.muted === true;
      writeDb(db);
      return res.end(JSON.stringify({ muted: !!u.notifMuted }));
    }

    // Phase 3: reports. Text + an explicit legal/abuse acknowledgement are
    // mandatory every single time; the account-block warning is part of the UI.
    if (p === '/api/reports' && req.method === 'POST') {
      const { db, me } = auth(req);
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      if (limited('rep:' + me.id, 10, 600000)) return send(res, 429, { error: 'Слишком много жалоб, подождите.' });
      const b = await readBody(req);
      const targetType = String(b.targetType || '');
      if (!['post', 'comment', 'user'].includes(targetType)) {
        return send(res, 400, { error: 'Неизвестный тип цели.' });
      }
      const targetId = clean(b.targetId, 80);
      const reason = String(b.reason || '').trim();
      const text = clean(b.text, 2000);
      if (!targetId) return send(res, 400, { error: 'Не указан объект жалобы.' });
      if (!REPORT_REASONS.includes(reason)) return send(res, 400, { error: 'Выберите причину из списка.' });
      if (!text) return send(res, 400, { error: 'Опишите нарушение — текст обязателен.' });
      if (b.confirm !== true) {
        return send(res, 400, { error: 'Нужно подтвердить, что жалоба добросовестная.' });
      }
      const reports = readReports();
      if (reports.some((r) => r.reporterId === me.id && r.targetType === targetType &&
        r.targetId === targetId && r.status === 'open')) {
        return send(res, 409, { error: 'Вы уже пожаловались на это, жалоба на рассмотрении.' });
      }
      const item = {
        id: randomUUID(), targetType, targetId,
        targetUserId: clean(b.targetUserId, 80),
        reporterId: me.id, reporterName: me.displayName || me.username,
        reason, text, status: 'open', action: '', note: '',
        createdAt: new Date().toISOString(), resolvedAt: ''
      };
      reports.push(item);
      if (reports.length > 10000) reports.splice(0, reports.length - 10000);
      writeReports(reports);
      return res.end(JSON.stringify({ ok: true, id: item.id }));
    }

    // bridge: SP posts resolve their @mentions here (SP has no user database).
    if (p === '/api/sp/notify' && req.method === 'POST') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const b = await readBody(req);
      const db = readDb();
      const nicks = Array.isArray(b.nicks) ? b.nicks.map((x) => String(x)).slice(0, 50) : [];
      const seen = new Set();
      for (const nick of nicks) {
        const key = nick.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const target = db.users.find(
          (u) => u.username.toLowerCase() === key || String(u.displayName || '').toLowerCase() === key
        );
        if (target) {
          createNotification(target.id, {
            type: 'mention', postId: clean(b.postId, 80), fromUserId: clean(b.fromUserId, 80),
            fromName: clean(b.fromName, 40), text: clean(b.text, 200)
          });
        }
      }
      return res.end(JSON.stringify({ ok: true }));
    }

    // bridge: store health (PostgreSQL + in-memory collection sizes).
    if (p === '/api/sp/store-stats' && req.method === 'GET') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      return res.end(JSON.stringify(await storeStats()));
    }

    // bridge: SP checks moderation status before accepting a post.
    if (p === '/api/sp/user-status' && req.method === 'GET') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const db = readDb();
      const u = db.users.find((x) => x.id === String(url.searchParams.get('userId') ?? ''));
      if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
      return res.end(JSON.stringify({
        banned: !!u.banned, mutedUntil: u.mutedUntil || '', notifMuted: !!u.notifMuted
      }));
    }

    // bridge: SP has its own sessions, so it forwards the resolved user id here.
    if (p === '/api/sp/notifications' && req.method === 'GET') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const db = readDb();
      const u = db.users.find((x) => x.id === String(url.searchParams.get('userId') ?? ''));
      if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
      const items = readNotifs()
        .filter((n) => n.userId === u.id)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        .slice(0, 50);
      return res.end(JSON.stringify({
        items, unread: items.filter((n) => !n.read).length, muted: !!u.notifMuted
      }));
    }
    if (p === '/api/sp/notifications/read' && req.method === 'POST') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const b = await readBody(req);
      const list = readNotifs();
      let changed = 0;
      for (const n of list) {
        if (n.userId !== String(b.userId ?? '') || n.read) continue;
        n.read = true;
        changed++;
      }
      if (changed) writeNotifs(list);
      return res.end(JSON.stringify({ ok: true, changed }));
    }
    if (p === '/api/sp/notifications/settings' && req.method === 'POST') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const b = await readBody(req);
      const db = readDb();
      const u = db.users.find((x) => x.id === String(b.userId ?? ''));
      if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
      u.notifMuted = b.muted === true;
      writeDb(db);
      return res.end(JSON.stringify({ muted: !!u.notifMuted }));
    }
    if (p === '/api/sp/reports' && req.method === 'POST') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const b = await readBody(req);
      const db = readDb();
      const reporter = db.users.find((x) => x.id === String(b.userId ?? ''));
      if (!reporter) return send(res, 404, { error: 'Нет такого пользователя' });
      const targetType = String(b.targetType || '');
      if (!['post', 'comment', 'user'].includes(targetType)) {
        return send(res, 400, { error: 'Неизвестный тип цели.' });
      }
      const targetId = clean(b.targetId, 80);
      const reason = String(b.reason || '').trim();
      const text = clean(b.text, 2000);
      if (!targetId) return send(res, 400, { error: 'Не указан объект жалобы.' });
      if (!REPORT_REASONS.includes(reason)) return send(res, 400, { error: 'Выберите причину из списка.' });
      if (!text) return send(res, 400, { error: 'Опишите нарушение — текст обязателен.' });
      if (b.confirm !== true) return send(res, 400, { error: 'Нужно подтвердить, что жалоба добросовестная.' });
      const reports = readReports();
      if (reports.some((r) => r.reporterId === reporter.id && r.targetType === targetType &&
        r.targetId === targetId && r.status === 'open')) {
        return send(res, 409, { error: 'Вы уже пожаловались на это, жалоба на рассмотрении.' });
      }
      const item = {
        id: randomUUID(), targetType, targetId,
        targetUserId: clean(b.targetUserId, 80),
        reporterId: reporter.id, reporterName: reporter.displayName || reporter.username,
        reason, text, status: 'open', action: '', note: '',
        createdAt: new Date().toISOString(), resolvedAt: ''
      };
      reports.push(item);
      if (reports.length > 10000) reports.splice(0, reports.length - 10000);
      writeReports(reports);
      return res.end(JSON.stringify({ ok: true, id: item.id }));
    }

    // register, login, logout
    if (p === '/api/auth/register' && req.method === 'POST') {
      if (limited('reg:' + ip, 5, 3600000)) return send(res, 429, { error: 'Слишком много попыток, попробуйте позже.' });
      const b = await readBody(req);
      const username = clean(b.username, 20);
      const password = String(b.password ?? '');
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
        return send(res, 400, { error: 'Ник: 3-20 символов, латинские буквы, цифры и _.' });
      }
      if (password.length < 8 || password.length > 100) {
        return send(res, 400, { error: 'Пароль: от 8 до 100 символов.' });
      }
      const db = readDb();
      if (db.users.length >= MAX_USERS) return send(res, 400, { error: 'Регистрация временно закрыта.' });
      if (findUser(db, username) || RESERVED.has(username.toLowerCase())) {
        return send(res, 409, { error: 'Этот ник занят.' });
      }
      const u = {
        id: randomUUID(), username, displayName: username, bio: '', adm: false, verified: false,
        passHash: hashPassword(password), createdAt: new Date().toISOString(),
        avatarExt: '', avatarV: 0, bannerExt: '', bannerV: 0,
        pageBackgroundExt: '', pageBackgroundV: 0
      };
      db.users.push(u);
      const token = newSession(db, u.id);
      writeDb(db);
      return res.end(JSON.stringify({ token, profile: profileView(db, u, ctx()) }));
    }

    if (p === '/api/auth/login' && req.method === 'POST') {
      if (limited('login:' + ip, 10, 600000)) return send(res, 429, { error: 'Слишком много попыток, подождите 10 минут.' });
      const b = await readBody(req);
      const password = String(b.password ?? '');
      const db = readDb();
      const u = findUser(db, b.username);
      const ok = checkPassword(password, u ? u.passHash : DUMMY_HASH);
      if (!u || !ok) return send(res, 401, { error: 'Неверный ник или пароль.' });
      const token = newSession(db, u.id);
      writeDb(db);
      return res.end(JSON.stringify({ token, profile: profileView(db, u, ctx()) }));
    }

    if (p === '/api/auth/logout' && req.method === 'POST') {
      const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
      if (m) {
        const db = readDb();
        const th = hash(m[1]);
        db.sessions = db.sessions.filter((s) => s.tokenHash !== th);
        writeDb(db);
      }
      return res.end(JSON.stringify({ ok: true }));
    }

    // internal bridge: SP reads Tasks profile and reports activity through the API
    if (p === '/api/sp/profile' && req.method === 'GET') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const db = readDb();
      const id = url.searchParams.get('userId');
      const u = id ? db.users.find((x) => x.id === id) : findUser(db, url.searchParams.get('username'));
      if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
      return res.end(JSON.stringify({ ...profileView(db, u, ctx()), id: u.id }));
    }
    if (p === '/api/sp/activity' && req.method === 'POST') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const b = await readBody(req);
      const userId = String(b.userId ?? '');
      const at = String(b.at ?? '');
      if (!readDb().users.some((x) => x.id === userId) || !/^\d{4}-\d{2}-\d{2}T/.test(at)) {
        return send(res, 400, { error: 'Некорректные данные активности' });
      }
      const list = readSpActivity();
      list.push({ userId, at });
      if (list.length > 50000) list.splice(0, list.length - 50000);
      writeSpActivity(list);
      return res.end(JSON.stringify({ ok: true }));
    }

    // bridge: SP edits the Tasks profile through the same code Tasks itself uses
    if (p === '/api/sp/profile' && req.method === 'POST') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const b = await readBody(req);
      const db = readDb();
      const u = db.users.find((x) => x.id === String(b.userId ?? ''));
      if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
      if (b.displayName !== undefined) u.displayName = clean(b.displayName, 40) || u.username;
      if (b.bio !== undefined) u.bio = clean(b.bio, 200);
      writeDb(db);
      return res.end(JSON.stringify(profileView(db, u, ctx())));
    }
    const spim = p.match(/^\/api\/sp\/image\/(avatar|banner|pageBackground)$/);
    if (spim && (req.method === 'PUT' || req.method === 'DELETE')) {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const kind = spim[1];
      const b = await readBody(req, IMG_BODY_LIMIT);
      if (b._over) return send(res, 413, { error: 'Файл слишком большой.' });
      const db = readDb();
      const u = db.users.find((x) => x.id === String(b.userId ?? ''));
      if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
      if (req.method === 'PUT') {
        const img = parseImage(b.data, kind);
        if (img.error) return send(res, 400, { error: img.error });
        dropImage(u, kind);
        writeFileSync(join(UPLOAD_DIR, u.id + '-' + kind + '.' + img.ext), img.buf);
        u[kind + 'Ext'] = img.ext;
        u[kind + 'V'] = Date.now();
      } else {
        dropImage(u, kind);
      }
      writeDb(db);
      return res.end(JSON.stringify(profileView(db, u, ctx())));
    }
    if (p === '/api/sp/delete' && req.method === 'POST') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const b = await readBody(req);
      const db = readDb();
      const u = db.users.find((x) => x.id === String(b.userId ?? ''));
      if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
      if (!checkPassword(String(b.password ?? ''), u.passHash)) {
        return send(res, 401, { error: 'Неверный пароль.' });
      }
      forgetUser(db, u);
      await forgetSpUser(u.id);
      return res.end(JSON.stringify({ ok: true }));
    }

    // Public SP posts for a Tasks profile. Tasks goes through SP's API, never its files.
    if (p === '/api/sp/posts' && req.method === 'GET') {
      const username = clean(url.searchParams.get('username'), 40);
      if (!username) return send(res, 400, { error: 'Нет username' });
      try {
        const me = userFromReq(req, readDb());
        const q = '/api/posts?limit=100&username=' + encodeURIComponent(username) +
          (me ? '&viewerId=' + encodeURIComponent(me.id) : '');
        const r = await fetch(SP_API + q, { headers: { Authorization: 'Bearer ' + bridgeKey() } });
        const data = await r.json().catch(() => []);
        return send(res, r.ok && Array.isArray(data) ? 200 : 502, Array.isArray(data) ? data : []);
      } catch {
        return send(res, 502, []);
      }
    }

    // Reactions, views and deletion bridge Tasks auth into SP's own post storage.
    const postReactMatch = p.match(/^\/api\/sp\/posts\/([^/]+)\/(like|dislike)$/);
    if (postReactMatch && req.method === 'POST') {
      const me = userFromReq(req, readDb());
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      try {
        const r = await fetch(SP_API + '/api/sp/posts/' + encodeURIComponent(postReactMatch[1]) + '/react', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bridgeKey() },
          body: JSON.stringify({ userId: me.id, kind: postReactMatch[2] })
        });
        const data = await r.json().catch(() => ({}));
        return send(res, r.ok ? 200 : 502, r.ok ? data : { error: data.error || 'Не удалось поставить реакцию.' });
      } catch {
        return send(res, 502, { error: 'SP недоступен.' });
      }
    }

    const postViewMatch = p.match(/^\/api\/sp\/posts\/([^/]+)\/view$/);
    if (postViewMatch && req.method === 'POST') {
      const me = userFromReq(req, readDb());
      const b = await readBody(req);
      const viewer = me ? 'u:' + me.id : 'v:' + clean(b.viewerId, 80);
      if (!/^[a-z]:[A-Za-z0-9_-]{1,80}$/.test(viewer)) return send(res, 400, { error: 'Некорректный зритель.' });
      try {
        const r = await fetch(SP_API + '/api/sp/posts/' + encodeURIComponent(postViewMatch[1]) + '/view-bridge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bridgeKey() },
          body: JSON.stringify({ viewerKey: viewer })
        });
        const data = await r.json().catch(() => ({}));
        return send(res, r.ok ? 200 : 502, r.ok ? data : { error: data.error || 'Не удалось учесть просмотр.' });
      } catch {
        return send(res, 502, { error: 'SP недоступен.' });
      }
    }

    const postEditMatch = p.match(/^\/api\/sp\/posts\/([^/]+)\/edit-bridge$/);
    if (postEditMatch && req.method === 'POST') {
      const me = userFromReq(req, readDb());
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      const b = await readBody(req, 16 * 1024 * 1024);
      if (b._over) return send(res, 413, { error: 'Слишком большой запрос.' });
      try {
        const r = await fetch(SP_API + '/api/sp/posts/' + encodeURIComponent(postEditMatch[1]) + '/edit-bridge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bridgeKey() },
          body: JSON.stringify({
            userId: me.id,
            text: b.text,
            media: Array.isArray(b.media) ? b.media : []
          })
        });
        const data = await r.json().catch(() => ({}));
        return send(res, r.ok ? 200 : 502, r.ok ? data : { error: data.error || 'Не удалось изменить пост.' });
      } catch {
        return send(res, 502, { error: 'SP недоступен.' });
      }
    }

    const postDeleteMatch = p.match(/^\/api\/sp\/posts\/([^/]+)$/);
    if (postDeleteMatch && req.method === 'DELETE') {
      const me = userFromReq(req, readDb());
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      try {
        const r = await fetch(SP_API + '/api/sp/posts/' + encodeURIComponent(postDeleteMatch[1]) + '/delete-bridge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bridgeKey() },
          body: JSON.stringify({ userId: me.id })
        });
        const data = await r.json().catch(() => ({}));
        return send(res, r.ok ? 200 : 502, r.ok ? data : { error: data.error || 'Не удалось удалить пост.' });
      } catch {
        return send(res, 502, { error: 'SP недоступен.' });
      }
    }

    // SP feed needs counts before a discussion is opened; comments stay in Tasks
    if (p === '/api/sp/comment-counts' && req.method === 'GET') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const counts = Object.create(null);
      for (const c of readComments()) {
        const taskId = String(c.taskId ?? '');
        if (!taskId.startsWith('sp:')) continue;
        const postId = taskId.slice(3);
        counts[postId] = (counts[postId] ?? 0) + 1;
      }
      return send(res, 200, counts);
    }

    // SP logout ends the shared Tasks session too
    if (p === '/api/sp/logout' && req.method === 'POST') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const b = await readBody(req);
      const db = readDb();
      const uid = clean(String(b.userId ?? ''), 80);
      const before = db.sessions.length;
      db.sessions = db.sessions.filter((s) => s.userId !== uid);
      if (db.sessions.length !== before) writeDb(db);
      return res.end(JSON.stringify({ ok: true }));
    }

    // counts and one featured comment per post, read from the same SP storage
    if (p === '/api/sp/comment-digest' && req.method === 'GET') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const viewerId = clean(url.searchParams.get('viewerId'), 80);
      return res.end(JSON.stringify(spDigest(viewerId)));
    }

    // likes are only for SP comments; Tasks comments stay unchanged
    const lm = p.match(/^\/api\/sp\/comments\/([^/]+)\/like$/);
    if (lm && req.method === 'POST') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const b = await readBody(req);
      const db = readDb();
      const u = db.users.find((x) => x.id === String(b.userId ?? ''));
      if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
      const r = spLikeComment(db, u, clean(decodeURIComponent(lm[1]), 80));
      if (r.error) return send(res, r.error.status, r.error.body);
      return res.end(JSON.stringify(r.payload));
    }

    // delete own SP comment; an SP post owner can clear comments when removing the post
    const cdel = p.match(/^\/api\/sp\/comments\/([^/]+)$/);
    if (cdel && req.method === 'DELETE') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const b = await readBody(req);
      const db = readDb();
      const u = db.users.find((x) => x.id === String(b.userId ?? ''));
      if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
      const r = spRemoveComment(db, u, clean(decodeURIComponent(cdel[1]), 80));
      if (r.error) return send(res, r.error.status, r.error.body);
      return res.end(JSON.stringify(r.payload));
    }

    const bpdel = p.match(/^\/api\/sp\/comments\/by-post\/([^/]+)$/);
    if (bpdel && req.method === 'DELETE') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      const b = await readBody(req);
      const db = readDb();
      const u = db.users.find((x) => x.id === String(b.userId ?? ''));
      if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
      const postId = clean(decodeURIComponent(bpdel[1]), 80);
      const all = readComments();
      const rest = all.filter((c) => String(c.taskId ?? '') !== 'sp:' + postId);
      if (rest.length !== all.length) writeComments(rest);
      return res.end(JSON.stringify({ ok: true }));
    }

    // SP post comments: same storage, view and activity counting as Tasks comments
    if (p === '/api/sp/comments') {
      if (!isBridge(req)) return send(res, 401, { error: 'Нет доступа' });
      if (req.method === 'GET') {
        const postId = clean(url.searchParams.get('postId'), 80);
        if (!postId) return send(res, 400, { error: 'Нет postId' });
        const list = spCommentsFor(postId, flagsOf(readDb()), clean(url.searchParams.get('viewerId'), 80));
        return res.end(JSON.stringify(list));
      }
      if (req.method === 'POST') {
        const b = await readBody(req);
        const db = readDb();
        const u = db.users.find((x) => x.id === String(b.userId ?? ''));
        if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
        const r = spAddComment(db, u, b);
        if (r.error) return send(res, r.error.status, r.error.body);
        return res.end(JSON.stringify(r.view));
      }
    }

    // Tasks-origin access to the same SP post comments: public read, Bearer writes.
    if (p === '/api/sp/post-comments' && req.method === 'GET') {
      const postId = clean(url.searchParams.get('postId'), 80);
      if (!postId) return send(res, 400, { error: 'Нет postId' });
      const db = readDb();
      const viewerId = userFromReq(req, db)?.id ?? '';
      return res.end(JSON.stringify(spCommentsFor(postId, flagsOf(db), viewerId)));
    }
    if (p === '/api/sp/post-comments' && req.method === 'POST') {
      const { db, me } = auth(req);
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      const b = await readBody(req);
      const r = spAddComment(db, me, b);
      if (r.error) return send(res, r.error.status, r.error.body);
      return res.end(JSON.stringify(r.view));
    }
    const pclm = p.match(/^\/api\/sp\/post-comments\/([^/]+)\/like$/);
    if (pclm && req.method === 'POST') {
      const { db, me } = auth(req);
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      const r = spLikeComment(db, me, clean(decodeURIComponent(pclm[1]), 80));
      if (r.error) return send(res, r.error.status, r.error.body);
      return res.end(JSON.stringify({
        ...r.payload,
        likeCount: r.payload.comment.likeCount
      }));
    }
    const pcdel = p.match(/^\/api\/sp\/post-comments\/([^/]+)$/);
    if (pcdel && req.method === 'DELETE') {
      const { db, me } = auth(req);
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      const r = spRemoveComment(db, me, clean(decodeURIComponent(pcdel[1]), 80));
      if (r.error) return send(res, r.error.status, r.error.body);
      return res.end(JSON.stringify(r.payload));
    }

    // one-time code for the separate sp. site (same account, no token sharing between subdomains)
    if (p === '/api/auth/sp-code' && req.method === 'POST') {
      const { me } = auth(req);
      if (!me) return send(res, 401, { error: 'Нужно войти.' });
      const code = randomBytes(24).toString('hex');
      spCodes.set(code, { userId: me.id, expires: Date.now() + 60000 });
      return res.end(JSON.stringify({ code }));
    }
    if (p === '/api/auth/sp-exchange' && req.method === 'POST') {
      const b = await readBody(req);
      const code = String(b.code ?? '');
      const rec = spCodes.get(code);
      spCodes.delete(code);
      if (!rec || rec.expires < Date.now()) return send(res, 401, { error: 'Код недействителен.' });
      const u = readDb().users.find((x) => x.id === rec.userId);
      if (!u) return send(res, 401, { error: 'Аккаунт не найден.' });
      return res.end(JSON.stringify({ ...profileView(readDb(), u, ctx()), id: u.id }));
    }

    // own account
    if (p === '/api/me' || p.startsWith('/api/me/')) {
      let { db, me } = auth(req);
      if (!me) return send(res, 401, { error: 'Нужно войти.' });

      if (p === '/api/me' && req.method === 'GET') {
        return res.end(JSON.stringify(profileView(db, me, ctx())));
      }
      if (p === '/api/me' && req.method === 'PUT') {
        const b = await readBody(req);
        ({ db, me } = auth(req));
        if (!me) return send(res, 401, { error: 'Нужно войти.' });
        if (b.displayName !== undefined) me.displayName = clean(b.displayName, 40) || me.username;
        if (b.bio !== undefined) me.bio = clean(b.bio, 200);
        writeDb(db);
        return res.end(JSON.stringify(profileView(db, me, ctx())));
      }
      const mm = p.match(/^\/api\/me\/(avatar|banner|pageBackground)$/);
      if (mm && req.method === 'PUT') {
        const kind = mm[1];
        const b = await readBody(req, IMG_BODY_LIMIT);
        if (b._over) return send(res, 413, { error: 'Файл слишком большой.' });
        ({ db, me } = auth(req));
        if (!me) return send(res, 401, { error: 'Нужно войти.' });
        const img = parseImage(b.data, kind);
        if (img.error) return send(res, 400, { error: img.error });
        dropImage(me, kind);
        writeFileSync(join(UPLOAD_DIR, me.id + '-' + kind + '.' + img.ext), img.buf);
        me[kind + 'Ext'] = img.ext;
        me[kind + 'V'] = Date.now();
        writeDb(db);
        return res.end(JSON.stringify(profileView(db, me, ctx())));
      }
      if (mm && req.method === 'DELETE') {
        dropImage(me, mm[1]);
        writeDb(db);
        return res.end(JSON.stringify(profileView(db, me, ctx())));
      }
      if (p === '/api/me/delete' && req.method === 'POST') {
        const b = await readBody(req);
        ({ db, me } = auth(req));
        if (!me) return send(res, 401, { error: 'Нужно войти.' });
        if (!checkPassword(String(b.password ?? ''), me.passHash)) {
          return send(res, 401, { error: 'Неверный пароль.' });
        }
        forgetUser(db, me);
        await forgetSpUser(me.id);
        return res.end(JSON.stringify({ ok: true }));
      }
    }

    // public profiles and images
    const im = p.match(/^\/api\/users\/([^/]+)\/(avatar|banner|pageBackground)$/);
    if (im && req.method === 'GET') {
      const u = findUser(readDb(), decodeURIComponent(im[1]));
      const kind = im[2];
      const ext = u ? u[kind + 'Ext'] : '';
      if (!u || !ext) return send(res, 404, { error: 'Нет картинки' });
      try {
        const buf = readFileSync(join(UPLOAD_DIR, u.id + '-' + kind + '.' + ext));
        res.setHeader('Content-Type', MIME[ext]);
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.writeHead(200);
        return res.end(buf);
      } catch { return send(res, 404, { error: 'Нет картинки' }); }
    }
    const um = p.match(/^\/api\/users\/([^/]+)$/);
    if (um && req.method === 'GET') {
      const db = readDb();
      const u = findUser(db, decodeURIComponent(um[1]));
      if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
      return res.end(JSON.stringify(profileView(db, u, ctx())));
    }

    // admin
    if (p === '/api/admin/login' && req.method === 'POST') {
      if (!existsSync(PASSWORD_FILE)) {
        return send(res, 500, { error: 'password.txt не создан, задай пароль на сервере' });
      }
      if (limited('alogin:' + ip, 10, 600000)) return send(res, 429, { error: 'Слишком много попыток.' });
      const b = await readBody(req);
      if (hash(String(b.password ?? '')) === expectedToken()) {
        return res.end(JSON.stringify({ token: expectedToken() }));
      }
      return send(res, 401, { error: 'Неверный пароль' });
    }

    if (p.startsWith('/api/admin/')) {
      if (req.headers.authorization !== 'Bearer ' + expectedToken()) {
        return send(res, 401, { error: 'Нет доступа' });
      }

      // comments and applications (with contacts)
      const cm = p.match(/^\/api\/admin\/comments(?:\/([^/]+))?$/);
      if (cm) {
        const cid = cm[1] ? decodeURIComponent(cm[1]) : null;
        if (req.method === 'GET' && !cid) {
          const only = url.searchParams.get('kind');
          const list = readComments().filter((c) => !only || c.kind === only);
          return res.end(JSON.stringify(list));
        }
        if (req.method === 'DELETE' && cid) {
          const all = readComments();
          const rest = all.filter((c) => c.id !== cid);
          if (rest.length === all.length) return send(res, 404, { error: 'Нет такого сообщения' });
          writeComments(rest);
          return res.end(JSON.stringify({ ok: true }));
        }
      }

      // forum moderation
      if (p === '/api/admin/forum' && req.method === 'GET') {
        return res.end(JSON.stringify(threadList(readDb(), readForum(), '')));
      }
      const afm = p.match(/^\/api\/admin\/forum\/(threads|posts)\/([^/]+)$/);
      if (afm) {
        const kind = afm[1];
        const fid = decodeURIComponent(afm[2]);
        const forum = readForum();
        if (kind === 'threads' && req.method === 'PUT') {
          const b = await readBody(req);
          const t = forum.threads.find((x) => x.id === fid);
          if (!t) return send(res, 404, { error: 'Нет такой ветки' });
          if (b.pinned !== undefined) t.pinned = !!b.pinned;
          if (b.locked !== undefined) t.locked = !!b.locked;
          writeForum(forum);
          return res.end(JSON.stringify({ ok: true }));
        }
        if (kind === 'threads' && req.method === 'DELETE') {
          const n = forum.threads.length;
          forum.threads = forum.threads.filter((x) => x.id !== fid);
          if (forum.threads.length === n) return send(res, 404, { error: 'Нет такой ветки' });
          forum.posts = forum.posts.filter((x) => x.threadId !== fid);
          writeForum(forum);
          return res.end(JSON.stringify({ ok: true }));
        }
        if (kind === 'posts' && req.method === 'DELETE') {
          const n = forum.posts.length;
          forum.posts = forum.posts.filter((x) => x.id !== fid);
          if (forum.posts.length === n) return send(res, 404, { error: 'Нет такого сообщения' });
          for (const x of forum.posts) if (x.parentId === fid) x.parentId = '';
          writeForum(forum);
          return res.end(JSON.stringify({ ok: true }));
        }
      }

      // archive
      const arm = p.match(/^\/api\/admin\/archive(?:\/([^/]+))?$/);
      if (arm) {
        const aid = arm[1] ? decodeURIComponent(arm[1]) : null;
        if (req.method === 'GET' && !aid) {
          const list = Object.values(readState().archived)
            .map((e) => e.task)
            .sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)));
          return res.end(JSON.stringify(list));
        }
        if (req.method === 'POST' && !aid) {
          const b = await readBody(req);
          const t = archiveTask(clean(b.taskId, 200));
          if (!t) return send(res, 404, { error: 'Нет такой задачи' });
          return res.end(JSON.stringify({ ok: true }));
        }
        if (req.method === 'DELETE' && aid) {
          const st = readState();
          if (!st.archived[aid]) return send(res, 404, { error: 'Этой задачи нет в архиве' });
          delete st.archived[aid];
          writeState(st);
          return res.end(JSON.stringify({ ok: true }));
        }
      }

      // users
      const usm = p.match(/^\/api\/admin\/users(?:\/([^/]+))?$/);
      if (usm) {
        const name = usm[1] ? decodeURIComponent(usm[1]) : null;
        if (req.method === 'GET' && !name) {
          const db = readDb();
          return res.end(JSON.stringify(db.users.map((u) => ({
            username: u.username, displayName: u.displayName, createdAt: u.createdAt,
            adm: !!u.adm, verified: !!u.verified,
            solved: db.solved.filter((s) => s.userId === u.id).length
          }))));
        }
        if (req.method === 'PUT' && name) {
          const b = await readBody(req);
          const db = readDb();
          const u = findUser(db, name);
          if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
          if (b.adm !== undefined) u.adm = !!b.adm;
          if (b.verified !== undefined) u.verified = !!b.verified;
          writeDb(db);
          return res.end(JSON.stringify({ ok: true, adm: !!u.adm, verified: !!u.verified }));
        }
        if (req.method === 'DELETE' && name) {
          const db = readDb();
          const u = findUser(db, name);
          if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
          forgetUser(db, u);
          await forgetSpUser(u.id);
          return res.end(JSON.stringify({ ok: true }));
        }
      }

      // solved tasks
      const sm = p.match(/^\/api\/admin\/solved(?:\/([^/]+))?$/);
      if (sm) {
        const sid = sm[1] ? decodeURIComponent(sm[1]) : null;
        if (req.method === 'GET' && !sid) {
          const db = readDb();
          const uname = url.searchParams.get('username');
          const list = db.solved
            .map((s) => ({ ...s, username: db.users.find((u) => u.id === s.userId)?.username ?? '' }))
            .filter((s) => !uname || s.username.toLowerCase() === uname.toLowerCase());
          return res.end(JSON.stringify(list));
        }
        if (req.method === 'POST' && !sid) {
          const b = await readBody(req);
          const db = readDb();
          const u = findUser(db, b.username);
          if (!u) return send(res, 404, { error: 'Нет такого пользователя' });
          const taskId = clean(b.taskId, 200);
          if (!taskId) return send(res, 400, { error: 'Нужен taskId' });
          const task = findTask(taskId);
          if (!task) return send(res, 404, { error: 'Нет такой задачи' });
          const date = b.date ? String(b.date) : today();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || date > today()) {
            return send(res, 400, { error: 'Дата в формате ГГГГ-ММ-ДД, не из будущего.' });
          }
          if (db.solved.some((s) => s.userId === u.id && s.taskId === taskId)) {
            return send(res, 409, { error: 'Эта задача уже засчитана пользователю.' });
          }
          archiveTask(taskId);
          const item = {
            id: randomUUID(), userId: u.id, taskId, taskTitle: task.title,
            date, createdAt: new Date().toISOString()
          };
          db.solved.push(item);
          writeDb(db);
          return res.end(JSON.stringify(item));
        }
        if (req.method === 'DELETE' && sid) {
          const db = readDb();
          const n = db.solved.length;
          db.solved = db.solved.filter((s) => s.id !== sid);
          if (db.solved.length === n) return send(res, 404, { error: 'Нет такой записи' });
          writeDb(db);
          return res.end(JSON.stringify({ ok: true }));
        }
      }

      // Phase 3: moderation queue.
      if (p === '/api/admin/reports' && req.method === 'GET') {
        const only = url.searchParams.get('status') || '';
        const list = readReports()
          .filter((r) => !only || r.status === only)
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        return res.end(JSON.stringify({ reasons: REPORT_REASONS, reports: list }));
      }
      const rrm = p.match(/^\/api\/admin\/reports\/([^/]+)\/resolve$/);
      if (rrm && req.method === 'POST') {
        const b = await readBody(req);
        const reports = readReports();
        const r = reports.find((x) => x.id === decodeURIComponent(rrm[1]));
        if (!r) return send(res, 404, { error: 'Нет такой жалобы' });
        if (r.status !== 'open') return send(res, 409, { error: 'Жалоба уже рассмотрена' });
        const action = String(b.action || 'dismiss');
        const note = clean(b.note, 1000);
        if (!['dismiss', 'delete-comment', 'delete-post', 'warn', 'mute', 'ban'].includes(action)) {
          return send(res, 400, { error: 'Неизвестное действие' });
        }
        const db = readDb();
        const target = r.targetUserId ? db.users.find((u) => u.id === r.targetUserId) : null;
        if (action === 'delete-comment' || (r.targetType === 'comment' && action !== 'dismiss')) {
          const all = readComments();
          const rest = all.filter((c) => c.id !== r.targetId);
          if (rest.length !== all.length) writeComments(rest);
        }
        if (action === 'delete-post' && r.targetType === 'post') {
          try {
            const dr = await fetch(SP_API + '/api/sp/moderate/delete-post/' + encodeURIComponent(r.targetId), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bridgeKey() },
              body: '{}'
            });
            if (!dr.ok) {
              const d = await dr.json().catch(() => ({}));
              return send(res, 502, { error: d.error || 'SP не удалил пост.' });
            }
          } catch {
            return send(res, 502, { error: 'SP недоступен.' });
          }
        }
        if (action === 'warn' && target) {
          createNotification(target.id, {
            type: 'warn', fromName: 'модерация',
            text: note || 'На вас поступила жалоба. Пожалуйста, соблюдайте правила.'
          });
        }
        if (action === 'mute' && target) {
          target.mutedUntil = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
          writeDb(db);
        }
        if (action === 'ban' && target) {
          target.banned = true;
          writeDb(db);
        }
        r.status = 'resolved';
        r.action = action;
        r.note = note;
        r.resolvedAt = new Date().toISOString();
        r.resolvedBy = 'admin';
        writeReports(reports);
        return res.end(JSON.stringify({ ok: true, report: r }));
      }

      // tasks (manual.yaml)
      const m = p.match(/^\/api\/admin\/tasks(?:\/([^/]+))?$/);
      if (!m) return send(res, 404, { error: 'Не найдено' });
      const id = m[1] ? decodeURIComponent(m[1]) : null;
      let tasks = readTasks();

      if (req.method === 'GET' && !id) {
        return res.end(JSON.stringify(tasks));
      }
      if (req.method === 'POST' && !id) {
        const t = await readBody(req);
        if (!t.id || !t.title) return send(res, 400, { error: 'Нужны id и title' });
        tasks = tasks.filter((x) => x.id !== t.id);
        tasks.push(t);
        writeTasks(tasks); rebuild();
        return res.end(JSON.stringify({ ok: true }));
      }
      if (req.method === 'PUT' && id) {
        const t = await readBody(req);
        const i = tasks.findIndex((x) => x.id === id);
        if (i < 0) return send(res, 404, { error: 'Нет такой задачи' });
        tasks[i] = { ...tasks[i], ...t, id };
        writeTasks(tasks); rebuild();
        return res.end(JSON.stringify({ ok: true }));
      }
      if (req.method === 'DELETE' && id) {
        const n = tasks.length;
        tasks = tasks.filter((x) => x.id !== id);
        if (tasks.length === n) return send(res, 404, { error: 'Нет такой задачи' });
        writeTasks(tasks); rebuild();
        return res.end(JSON.stringify({ ok: true }));
      }
    }

    send(res, 404, { error: 'Не найдено' });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
}).listen(PORT, '127.0.0.1', () => console.log('admin api: http://127.0.0.1:' + PORT));
