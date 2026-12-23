const TASKS = 'https://tasks.koutnet.pw';
// This copy of the app is served from /v1/: keep its routes and assets there.
const BASE = location.pathname === '/v1' || location.pathname.startsWith('/v1/') ? '/v1' : '';
const KEY = 'koutnet_sp_token';
let token = localStorage.getItem(KEY) || '';
let me = null;
let pendingMedia = [];
let composerPreviewOn = false;
const MAX_POST = 9000;
const MAX_POST_IMAGES = 6;
const MAX_GIF = 4 * 1024 * 1024;
const MAX_VIDEO = 10 * 1024 * 1024;
// Links inside these surfaces stay direct; everything else goes through the interstitial.
const SAFE_LINKS = [
  'https://koutnet.pw',
  'https://sp.koutnet.pw',
  'https://app.koutnet.pw',
  'https://tasks.koutnet.pw',
  'https://invent.kde.org/bitzuka/koutnet/',
  'https://github.com/bitzuka/KOutNet-Frameworks'
];
let profileYear = new Date().getFullYear();
let profileYearAuto = true;
let currentProfile = null;
let profilePostsSeq = 0;
let profileEditing = false;
let md = null;
const profileCardCache = new Map();
const hoverCardsEnabled = !window.matchMedia('(hover: none), (pointer: coarse)').matches;
let activeHoverCard = null;
const LOOK_KEY = 'koutnet_sp_look';
const LOOK_COOKIE = 'koutnet_look';
const COOKIE_CHUNK = 700;
const COOKIE_MAX = 3;

function cookieRaw(name) {
  const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? m[1] : '';
}
function cookieWriteRaw(name, value, maxAge = 31536000) {
  document.cookie = name + '=' + value + '; Max-Age=' + maxAge + '; Path=/; Domain=.koutnet.pw; SameSite=Lax';
}
function readSharedLook() {
  const n = parseInt(cookieRaw(LOOK_COOKIE + '_n'), 10) || 0;
  if (n > COOKIE_MAX) {
    for (let i = 0; i < 40; i++) cookieWriteRaw(LOOK_COOKIE + '_' + i, '', 0);
    cookieWriteRaw(LOOK_COOKIE + '_n', '', 0);
    return null;
  }
  if (!n) return null;
  let enc = '';
  for (let i = 0; i < n; i++) enc += cookieRaw(LOOK_COOKIE + '_' + i);
  if (!enc) return null;
  try { return JSON.parse(decodeURIComponent(enc)); } catch (_) { return null; }
}
function writeSharedLook(state) {
  let payload = state;
  let enc = encodeURIComponent(JSON.stringify(payload));
  // A compressed file wallpaper can be ~350KB and will not fit into cookies.
  // Keep the rest of the look (theme, colors, URL) synchronized instead.
  if (payload.look && payload.look.wallpaper) {
    const liteLook = { ...payload.look };
    delete liteLook.wallpaper;
    payload = { ...payload, look: liteLook };
    enc = encodeURIComponent(JSON.stringify(payload));
  }
  const n = Math.max(1, Math.ceil(enc.length / COOKIE_CHUNK));
  if (n > COOKIE_MAX) return false;
  for (let i = 0; i < n; i++) cookieWriteRaw(LOOK_COOKIE + '_' + i, enc.slice(i * COOKIE_CHUNK, (i + 1) * COOKIE_CHUNK));
  for (let i = n; i < 40; i++) cookieWriteRaw(LOOK_COOKIE + '_' + i, '', 0);
  cookieWriteRaw(LOOK_COOKIE + '_n', String(n));
  return true;
}

// Phase 4: feed/post width. Seven ordered sizes; a single pixel value drives
// the feed, composer and preview so what you pick is what you get.
const POST_WIDTHS = [
  { id: 'micro',   label: 'микро',             px: 360 },
  { id: 'small',   label: 'маленький',         px: 460 },
  { id: 'medium',  label: 'средний',           px: 560 },
  { id: 'normal',  label: 'обычный',           px: 720 },
  { id: 'large',   label: 'большой',           px: 860 },
  { id: 'huge',    label: 'ГИГАНТСКИЙ',        px: 1020 },
  { id: 'titanic', label: 'БОЛЬШЕ ТИТАНИКА',   px: 1240 }
];
function normalizePostWidth(id) {
  return POST_WIDTHS.some((w) => w.id === id) ? id : 'normal';
}
function postWidthPx(id) {
  const w = POST_WIDTHS.find((x) => x.id === normalizePostWidth(id));
  return w ? w.px : 720;
}

let look = loadLook();

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

function toast(message) {
  const t = $('#toast');
  t.textContent = message;
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), 3500);
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = 'Bearer ' + token;
  headers['X-SP-Viewer'] = viewerId();
  let body;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const response = await fetch(path, { ...options, headers, body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || ('HTTP ' + response.status));
  return data;
}

function themeFromBg(value) {
  if (typeof value !== 'string') return '';
  const s = value.trim();
  if (!/^#?([a-f\d]{3}|[a-f\d]{6})$/i.test(s) && !/^rgba?\(([^)]+)\)$/i.test(s)) return '';
  return luminance(colorToRgb(s)) < 0.45 ? 'dark' : 'light';
}

function initTheme() {
  const shared = readSharedLook() || {};
  const fromBg = themeFromBg((loadLook().colors || {}).bg);
  const saved = shared.theme || localStorage.getItem('koutnet_sp_theme');
  const lookTheme = shared.derivedTheme || localStorage.getItem('koutnet_sp_look_theme');
  // A manually saved theme may be stale after palette changes: the real background wins.
  if (fromBg) document.documentElement.dataset.theme = fromBg;
  else if (saved === 'dark' || saved === 'light') document.documentElement.dataset.theme = saved;
  else if (lookTheme === 'dark' || lookTheme === 'light') document.documentElement.dataset.theme = lookTheme;
  else if (window.matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.dataset.theme = 'dark';
}

function loadLook() {
  let local = {};
  try { local = JSON.parse(localStorage.getItem(LOOK_KEY) || '{}'); } catch (_) {}
  const d = { ...local };
  const shared = readSharedLook();
  if (shared && shared.look && typeof shared.look === 'object') {
    for (const k of ['wallpaperUrl', 'colors', 'auto', 'hideProfileBackgrounds']) {
      if (Object.prototype.hasOwnProperty.call(shared.look, k)) d[k] = shared.look[k];
    }
    if (shared.look.wallpaper) d.wallpaper = shared.look.wallpaper;
  }
  return {
    wallpaper: typeof d.wallpaper === 'string' ? d.wallpaper : '',
    wallpaperUrl: typeof d.wallpaperUrl === 'string' ? d.wallpaperUrl : '',
    colors: d.colors && typeof d.colors === 'object' ? d.colors : {},
    auto: d.auto !== false,
    hideProfileBackgrounds: d.hideProfileBackgrounds === true,
    postWidth: normalizePostWidth(typeof d.postWidth === 'string' ? d.postWidth : 'normal')
  };
}

function saveLook() {
  try { localStorage.setItem(LOOK_KEY, JSON.stringify(look)); }
  catch (_) { toast('браузер не дал сохранить настройки.'); }
  const shared = readSharedLook() || {};
  shared.look = look;
  if (!shared.theme) shared.theme = localStorage.getItem('koutnet_sp_theme') || '';
  if (!shared.derivedTheme) shared.derivedTheme = localStorage.getItem('koutnet_sp_look_theme') || '';
  writeSharedLook(shared);
  void pushColorScheme(); // Phase 2: persist palette server-side, client wins
}

function bgProxy(url) {
  return '/api/bg-proxy?url=' + encodeURIComponent(url);
}

function wallpaperSource() {
  return look.wallpaper || (look.wallpaperUrl ? bgProxy(look.wallpaperUrl) : '');
}

function hexToRgb(value) {
  const m = /^#?([a-f\d]{3}|[a-f\d]{6})$/i.exec(String(value).trim());
  if (!m) return { r: 31, g: 35, b: 40 };
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16)
  };
}

function rgbToHex(c) {
  const n = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return '#' + n(c.r) + n(c.g) + n(c.b);
}

function colorToRgb(value) {
  const s = String(value).trim();
  if (/^#?([a-f\d]{3}|[a-f\d]{6})$/i.test(s)) return hexToRgb(s);
  const m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0] || 0, g: p[1] || 0, b: p[2] || 0 };
  }
  return hexToRgb('#1f2328');
}

function mixColor(a, b, t) {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t
  };
}

const luminance = (c) => (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;

function accentFrom(c, dark) {
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = 0.65;
  const l = dark ? 0.62 : 0.42;
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return rgbToHex({ r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 });
}

function paletteFrom(rgb) {
  const dark = luminance(rgb) < 0.45;
  const black = { r: 0, g: 0, b: 0 };
  const white = { r: 255, g: 255, b: 255 };
  const bg = dark ? mixColor(rgb, black, 0.45) : mixColor(rgb, white, 0.78);
  const card = dark ? mixColor(rgb, black, 0.58) : mixColor(rgb, white, 0.90);
  const border = dark ? mixColor(rgb, white, 0.18) : mixColor(rgb, black, 0.20);
  const fg = dark ? { r: 230, g: 237, b: 243 } : { r: 31, g: 35, b: 40 };
  return {
    bg: rgbToHex(bg),
    fg: rgbToHex(fg),
    card: rgbToHex(card),
    border: rgbToHex(border),
    muted: rgbToHex(mixColor(fg, bg, 0.42)),
    accent: accentFrom(rgb, dark),
    'accent-fg': dark ? '#0d1117' : '#ffffff',
    _dark: dark
  };
}

function sampleImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const size = 32;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no canvas');
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        let r = 0;
        let g = 0;
        let b = 0;
        let n = 0;
        for (let i = 0; i < data.length; i += 16) {
          if (data[i + 3] < 10) continue;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          n++;
        }
        if (!n) throw new Error('empty');
        resolve({ r: r / n, g: g / n, b: b / n });
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => reject(new Error('image load'));
    img.src = src;
  });
}

async function applyLook() {
  const html = document.documentElement;
  const src = wallpaperSource();
  // Phase 4: one CSS var controls feed/composer width everywhere.
  html.style.setProperty('--post-width', postWidthPx(look.postWidth) + 'px');
  html.dataset.postWidth = normalizePostWidth(look.postWidth);
  const colorKeys = ['bg', 'fg', 'card', 'border', 'muted', 'accent', 'accent-fg'];
  const clearColors = () => {
    for (const k of colorKeys) html.style.removeProperty('--' + k);
  };
  html.classList.toggle('has-wallpaper', !!src);
  html.style.setProperty('--sp-bg-image', src ? 'url("' + src.replace(/"/g, '%22') + '")' : 'none');

  const manual = new Set(Object.keys(look.colors || {}));
  let finalBg = '';
  if (src && look.auto !== false) {
    try {
      const palette = paletteFrom(await sampleImage(src));
      // Replace the early colours only once the new palette is ready, otherwise the page flashes white.
      clearColors();
      finalBg = palette.bg;
      for (const [k, v] of Object.entries(palette)) {
        // A colour picked by hand must survive an automatic palette refresh.
        if (!k.startsWith('_') && !manual.has(k)) html.style.setProperty('--' + k, v);
      }
    } catch (_) {
      /* keep the colours already applied by the inline head script */
    }
  } else {
    clearColors();
  }

  for (const [k, v] of Object.entries(look.colors || {})) {
    if (!/^(bg|fg|card|border|muted|accent|accent-fg)$/.test(k)) continue;
    html.style.setProperty('--' + k, v);
    if (k === 'bg') finalBg = v;
  }

  if (finalBg) {
    const next = luminance(colorToRgb(finalBg)) < 0.45 ? 'dark' : 'light';
    html.dataset.theme = next;
    try {
      localStorage.setItem('koutnet_sp_look_theme', next);
      // An older manual theme must not override the palette on the next visit.
      localStorage.removeItem('koutnet_sp_theme');
    } catch (_) { /* ignore */ }
    const shared = readSharedLook() || {};
    shared.derivedTheme = next;
    shared.theme = '';
    shared.look = look;
    writeSharedLook(shared);
  }

  normalizeColors(manual);
}

// Saved palettes can end up half light and half dark. Bring every surface back
// to one tone and force readable text instead of dark-on-dark. Colours the user
// picked by hand are excluded: otherwise unusual hues get silently replaced.
function normalizeColors(manual = new Set()) {
  const html = document.documentElement;
  const cs = getComputedStyle(html);
  const lum = (key, fallback) => luminance(colorToRgb(cs.getPropertyValue('--' + key) || fallback));
  const bgLum = lum('bg', '#ffffff');
  let cardLum = lum('card', bgLum < 0.45 ? '#161b22' : '#f6f8fa');
  if (!manual.has('card') && Math.abs(bgLum - cardLum) > 0.3) {
    html.style.setProperty('--card', bgLum < 0.45 ? '#161b22' : '#f6f8fa');
    cardLum = bgLum;
  }
  const surface = (bgLum + cardLum) / 2;
  const lightText = surface < 0.45;
  if (!manual.has('fg') && (lightText ? lum('fg', '#1f2328') < 0.65 : lum('fg', '#1f2328') > 0.35)) {
    html.style.setProperty('--fg', lightText ? '#e6edf3' : '#1f2328');
  }
  if (!manual.has('muted') && Math.abs(lum('muted', '#656d76') - surface) < 0.2) {
    html.style.setProperty('--muted', lightText ? '#8d96a0' : '#656d76');
  }
  if (!manual.has('border') && Math.abs(lum('border', '#d0d7de') - surface) < 0.06) {
    html.style.setProperty('--border', lightText ? '#30363d' : '#d0d7de');
  }
  if (!manual.has('accent') && Math.abs(lum('accent', '#0969da') - surface) < 0.12) {
    html.style.setProperty('--accent', lightText ? '#4493f8' : '#0969da');
    if (!manual.has('accent-fg')) html.style.setProperty('--accent-fg', lightText ? '#0d1117' : '#ffffff');
  }
}

function renderWallpaperPreview() {
  const host = $('#wallpaperPreview');
  if (!host) return;
  host.replaceChildren();
  const src = wallpaperSource();
  if (!src) {
    host.append(el('span', 'muted small', 'обоев нет'));
    return;
  }
  const img = el('img', '', '');
  img.src = src;
  img.alt = '';
  host.append(img);
}

function fillAppearance() {
  const widthSel = $('#appearanceWidth');
  if (widthSel) widthSel.value = normalizePostWidth(look.postWidth);
  const url = $('#wallpaperUrl');
  if (url) url.value = look.wallpaperUrl || '';
  const auto = $('#autoColors');
  if (auto) auto.checked = look.auto !== false;
  const hideProfileBg = $('#hideProfileBackgrounds');
  if (hideProfileBg) hideProfileBg.checked = look.hideProfileBackgrounds === true;
  document.querySelectorAll('#appearance input[data-color]').forEach((input) => {
    const key = input.dataset.color;
    const raw = (look.colors && look.colors[key]) ||
      getComputedStyle(document.documentElement).getPropertyValue('--' + key).trim();
    input.value = /^#[0-9a-f]{6}$/i.test(raw) ? raw : rgbToHex(colorToRgb(raw));
  });
  const hint = $('#appearanceHint');
  if (hint) {
    hint.textContent = look.wallpaper
      ? 'обои загружены локально и хранятся в этом браузере'
      : (look.wallpaperUrl
        ? 'фон по ссылке загружается через sp.koutnet.pw'
        : 'всё хранится только в этом браузере');
  }
  renderWallpaperPreview();
  renderWidthPreview();
}

// Real-render preview: an actual .feed/.post subtree at the chosen pixel width,
// scaled down to fit the panel so you see the true composition, not a fake bar.
// The card itself is the latest real SP post (read-only render).
let previewLatestPost = null;
let previewLatestLoading = false;

async function loadLatestPostForPreview() {
  if (previewLatestLoading) return;
  previewLatestLoading = true;
  try {
    const list = await api('/api/posts?limit=1');
    previewLatestPost = Array.isArray(list) && list.length ? list[0] : null;
  } catch (_) {
    previewLatestPost = null;
  } finally {
    previewLatestLoading = false;
    const panel = $('#appearance');
    if (panel && !panel.classList.contains('hidden')) renderWidthPreview();
  }
}

function previewPostNode(p) {
  const post = el('article', 'post');
  const head = el('div', 'post-head');
  if (p.author && p.author.username) {
    head.append(avatar(p.author, p.author.avatarUrl ? 'avatar-sm' : 'avatar-fallback'));
    head.append(el('span', 'post-author', p.author.displayName || p.author.username));
    head.append(el('span', 'muted small', '@' + p.author.username));
  } else {
    head.append(el('span', 'post-author', 'удалённый аккаунт'));
  }
  const time = el('time', '', formatTime(p.createdAt));
  time.dateTime = p.createdAt;
  head.append(time);
  post.append(head);
  const body = el('div', 'post-text markdown-body');
  body.append(renderMarkdown(p.text || ''));
  post.append(body);
  const postImages = Array.isArray(p.images) && p.images.length
    ? p.images : (p.image ? [p.image] : []);
  const postMedia = Array.isArray(p.media) && p.media.length
    ? p.media.map((m) => ({
        name: m.name,
        type: m.type || 'image',
        url: m.url || '/api/images/' + m.name
      }))
    : postImages.map((name) => ({ name, type: 'image', url: name }));
  if (postMedia.length) post.append(buildMediaGrid(postMedia, false));
  const foot = el('div', 'width-sample-actions');
  const like = el('span', 'muted small');
  like.append(likeIcon(), document.createTextNode(' ' + (p.likeCount ?? 0)));
  foot.append(like);
  foot.append(el('span', 'muted small', 'комментарии ' + (p.commentCount ?? 0)));
  post.append(foot);
  return post;
}

function renderWidthPreview() {
  const host = $('#widthPreview');
  if (!host) return;
  host.replaceChildren();
  const widthPx = postWidthPx(look.postWidth);
  const paneW = host.clientWidth || 320;
  const scale = Math.max(0.15, Math.min(1, (paneW - 16) / widthPx));

  const scaler = el('div', 'width-scaler');
  scaler.style.width = widthPx + 'px';
  scaler.style.transform = 'scale(' + scale + ')';

  const feed = el('div', 'feed');
  feed.style.maxWidth = widthPx + 'px';
  if (previewLatestPost) {
    feed.append(previewPostNode(previewLatestPost));
  } else {
    const note = el('p', 'muted small', previewLatestLoading ? 'загружаю последний пост…' : 'постов пока нет');
    feed.append(note);
    if (!previewLatestLoading) void loadLatestPostForPreview();
  }
  scaler.append(feed);
  host.append(scaler);

  const h = scaler.scrollHeight || 0;
  if (h) host.style.height = Math.ceil(h * scale + 16) + 'px';
}

function openAppearance() {
  // Always pull the newest post when the panel opens.
  previewLatestPost = null;
  $('#appearance').classList.remove('hidden');
  fillAppearance();
}

function closeAppearance() {
  $('#appearance').classList.add('hidden');
}

function initAppearance() {
  const panel = $('#appearance');
  if (!panel) return;

  $('#appearanceClose').onclick = closeAppearance;
  panel.addEventListener('click', (e) => { if (e.target === panel) closeAppearance(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAppearance(); });

  $('#wallpaperFile').onchange = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = await compressImage(file);
      look.wallpaper = data;
      look.wallpaperUrl = '';
      saveLook();
      await applyLook();
      fillAppearance();
      toast('обои применены локально.');
    } catch (_) {
      toast('не удалось прочитать картинку.');
    }
  };

  $('#wallpaperRemove').onclick = async () => {
    look.wallpaper = '';
    look.wallpaperUrl = '';
    saveLook();
    await applyLook();
    fillAppearance();
    toast('обои убраны.');
  };

  $('#wallpaperUrlApply').onclick = async () => {
    const value = $('#wallpaperUrl').value.trim();
    if (!value) { toast('введите ссылку на картинку.'); return; }
    let u;
    try { u = new URL(value); } catch (_) { toast('некорректная ссылка.'); return; }
    if (!['http:', 'https:'].includes(u.protocol)) { toast('нужна ссылка http или https.'); return; }
    try { await sampleImage(bgProxy(value)); }
    catch (_) { toast('не удалось загрузить фон по ссылке.'); return; }
    look.wallpaperUrl = value;
    look.wallpaper = '';
    saveLook();
    await applyLook();
    fillAppearance();
    toast('фон применён.');
  };

  document.querySelectorAll('#appearance input[data-color]').forEach((input) => {
    input.oninput = () => {
      look.colors = look.colors || {};
      look.colors[input.dataset.color] = input.value;
      saveLook();
      applyLook();
    };
  });

  $('#autoColors').onchange = async () => {
    look.auto = $('#autoColors').checked;
    saveLook();
    await applyLook();
    fillAppearance();
  };

  const hideProfileBg = $('#hideProfileBackgrounds');
  if (hideProfileBg) hideProfileBg.onchange = async () => {
    look.hideProfileBackgrounds = hideProfileBg.checked;
    saveLook();
    if (currentProfile) await applyProfileWallpaper(currentProfile);
  };

  const widthSel = $('#appearanceWidth');
  if (widthSel) widthSel.onchange = async () => {
    look.postWidth = normalizePostWidth(widthSel.value);
    saveLook();
    await applyLook();
    fillAppearance();
    void pushPostWidth(); // Phase 4: persist + sync across devices
  };
  window.addEventListener('resize', () => {
    if (!$('#appearance').classList.contains('hidden')) renderWidthPreview();
  });

  $('#appearanceReset').onclick = async () => {
    look = { wallpaper: '', wallpaperUrl: '', colors: {}, auto: true, hideProfileBackgrounds: false, postWidth: 'normal' };
    localStorage.removeItem(LOOK_KEY);
    localStorage.removeItem('koutnet_sp_theme');
    localStorage.removeItem('koutnet_sp_look_theme');
    writeSharedLook({});
    await applyLook();
    fillAppearance();
    toast('настройки сброшены.');
  };
}


// the same checkmark component as Tasks
function verifiedIcon() {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', '16');
  s.setAttribute('height', '16');
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', 'Проверенный');
  s.classList.add('verified');
  s.innerHTML = '<title>Проверенный</title>' +
    '<circle cx="12" cy="12" r="11" fill="currentColor"/>' +
    '<path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>';
  return s;
}
function nameNode(p, cls) {
  const n = el('strong', cls || '', p.displayName || p.username);
  if (p.verified) n.append(verifiedIcon());
  return n;
}
function avatar(p, cls) {
  if (p.avatarUrl) {
    const img = el('img', cls, '');
    img.src = p.avatarUrl;
    img.alt = '';
    return img;
  }
  return el('span', cls, (p.displayName || p.username || '?').charAt(0).toUpperCase());
}

function closeHoverCard() {
  if (!activeHoverCard) return;
  activeHoverCard.remove();
  activeHoverCard = null;
}

// The card lives directly under body, so no post/comment stacking context or
// overflow can hide it behind the next post in the feed.
function placeHoverCard(card, anchor) {
  const rect = anchor.getBoundingClientRect();
  const width = card.offsetWidth;
  const height = card.offsetHeight;
  let left = rect.left;
  if (left + width > window.innerWidth - 12) left = rect.right - width;
  left = Math.max(12, Math.min(left, window.innerWidth - width - 12));
  let top = rect.bottom + 6;
  if (top + height > window.innerHeight - 12) {
    const above = rect.top - height - 6;
    top = above >= 12 ? above : Math.max(12, window.innerHeight - height - 12);
  }
  card.style.left = left + 'px';
  card.style.top = top + 'px';
}

window.addEventListener('scroll', closeHoverCard, true);
window.addEventListener('resize', closeHoverCard);
document.addEventListener('touchstart', closeHoverCard, { passive: true });

function cachedProfileCard(username) {
  const key = String(username).toLowerCase();
  if (!profileCardCache.has(key)) {
    profileCardCache.set(
      key,
      api('/api/profile?username=' + encodeURIComponent(username)).catch(() => null)
    );
  }
  return profileCardCache.get(key);
}

function makeHoverCard(p) {
  const card = el('div', 'hovercard hidden');
  const box = el('div', 'hc-box');

  const banner = el('div', 'hc-banner');
  if (p.bannerUrl) {
    const img = el('img', 'hc-banner-img', '');
    img.src = p.bannerUrl;
    img.alt = '';
    banner.append(img);
  }
  banner.append(el('div', 'banner-shade'));

  const nameBox = el('div', 'hc-name');
  const strong = el('strong', '', p.displayName || p.username);
  strong.title = '@' + p.username;
  if (p.verified) strong.append(verifiedIcon());
  nameBox.append(strong);
  banner.append(nameBox);

  const avatarPos = el('div', 'hc-avatar-pos');
  avatarPos.append(avatar(p, 'hc-avatar'));
  banner.append(avatarPos);
  box.append(banner);

  const stats = el('div', 'hc-stats');
  for (const [k, label] of [['solved', 'Решено'], ['applies', 'Отклики'], ['comments', 'Сообщения']]) {
    const s = el('div', 'stat');
    s.append(el('b', '', String(p.stats?.[k] ?? 0)));
    s.append(el('span', '', label));
    stats.append(s);
  }
  box.append(stats);
  card.append(box);
  return card;
}

// same trigger and 250ms delay as the Tasks user-link component
function userLink(username, label, flags = {}) {
  const wrap = el('span', 'ul');
  if (!username) {
    wrap.append(el('strong', '', label || 'удалённый аккаунт'));
    return wrap;
  }

  const name = el('a', 'ul-name', '');
  name.href = BASE + '/u/' + encodeURIComponent(username);
  name.append(el('strong', '', label || username));
  name.onclick = (e) => { e.preventDefault(); showProfile(username); };
  wrap.append(name);
  if (flags.verified) wrap.append(verifiedIcon());
  if (flags.adm) wrap.append(el('span', 'adm-tag', 'adm'));

  if (!hoverCardsEnabled) return wrap;

  let timer = null;
  let card = null;
  let wanted = false;

  wrap.addEventListener('mouseenter', () => {
    clearTimeout(timer);
    wanted = true;
    timer = setTimeout(async () => {
      if (!wanted) return;
      if (!card || !card.isConnected) {
        const p = await cachedProfileCard(username);
        if (!wanted || !p) return;
        closeHoverCard();
        card = makeHoverCard(p);
        activeHoverCard = card;
        document.body.append(card);
        card.classList.remove('hidden');
        placeHoverCard(card, wrap);
      } else {
        card.classList.remove('hidden');
        placeHoverCard(card, wrap);
      }
    }, 250);
  });

  wrap.addEventListener('mouseleave', () => {
    clearTimeout(timer);
    wanted = false;
    if (card && activeHoverCard === card) closeHoverCard();
    card = null;
  });

  return wrap;
}

async function logout() {
  try { await api('/api/auth/logout', { method: 'POST' }); }
  catch (e) { toast('Не удалось завершить сессию на сервере: ' + e.message); }
  token = '';
  me = null;
  currentProfile = null;
  profileEditing = false;
  localStorage.removeItem(KEY);
  $('#loginBox').classList.remove('hidden');
  $('#layout').classList.add('hidden');
  $('#loginLink').href = TASKS + '/sp-login.html?back=' + encodeURIComponent(location.origin + BASE + '/');
  renderUser();
  history.replaceState({}, '', BASE + '/');
}

function renderUser() {
  const box = $('#userBox');
  box.replaceChildren();

  const lookBtn = el('button', '', 'оформление');
  lookBtn.title = 'Обои и цвета';
  lookBtn.onclick = openAppearance;
  box.append(lookBtn);

  const theme = el('button', '', document.documentElement.dataset.theme === 'dark' ? '☀' : '☾');
  theme.title = 'Сменить тему';
  theme.onclick = async () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('koutnet_sp_theme', next);
    look.auto = false;
    look.colors = {};
    saveLook();
    await applyLook();
    document.documentElement.dataset.theme = next;
    renderUser();
  };
  box.append(theme);

  if (me) {
    const meBtn = el('button', 'linklike', '');
    meBtn.append(avatar(me, me.avatarUrl ? 'avatar-sm' : 'avatar-fallback'));
    meBtn.append(document.createTextNode(' ' + (me.displayName || me.username)));
    if (me.verified) meBtn.append(verifiedIcon());
    meBtn.onclick = () => showProfile(me.username);
    box.append(meBtn);
    const out = el('button', '', 'Выйти');
    out.onclick = logout;
    box.append(out);
  } else {
    const link = el('a', 'button-link', 'Войти через Tasks');
    link.href = TASKS + '/login?back=' + encodeURIComponent(location.origin + location.pathname);
    box.append(link);
    const reg = el('a', 'button-link', 'Регистрация');
    reg.href = 'https://koutnet.pw/koutnet-registration.html';
    box.append(reg);
  }
}

function cssUrl(url) {
  return 'url("' + String(url).replace(/"/g, '%22') + '")';
}

const profilePaletteCache = new Map();
let profilePaletteSeq = 0;

// Only the viewed profile is themed. The user's global theme and saved colors stay untouched.
async function applyProfileWallpaper(p) {
  const host = $('#profile');
  const seq = ++profilePaletteSeq;
  if (!host) return;
  host.classList.remove('profile-themed');
  for (const key of ['--profile-image', '--profile-tint', '--profile-photo-accent',
    '--profile-accent', '--profile-accent-fg', '--profile-bg', '--profile-card', '--profile-border']) {
    host.style.removeProperty(key);
  }
  const url = p && p.pageBackgroundUrl;
  const isOwn = !!(me && p && me.username && p.username && me.username === p.username);
  if (!url || (look.hideProfileBackgrounds && !isOwn)) return;
  host.classList.add('profile-themed');
  host.style.setProperty('--profile-image', cssUrl(url));
  let rgb = profilePaletteCache.get(url);
  if (!rgb) {
    try {
      rgb = await sampleImage(/^https?:\/\//.test(url) ? bgProxy(url) : url);
      if (profilePaletteCache.size >= 32) profilePaletteCache.delete(profilePaletteCache.keys().next().value);
      profilePaletteCache.set(url, rgb);
    } catch (_) {
      return;
    }
  }
  if (seq !== profilePaletteSeq) return;
  const palette = paletteFrom(rgb);
  const tint = rgbToHex(rgb);
  host.style.setProperty('--profile-tint', tint);
  host.style.setProperty('--profile-photo-accent', palette.accent);
  host.style.setProperty('--profile-accent', `color-mix(in srgb, var(--accent) 62%, ${palette.accent} 38%)`);
  host.style.setProperty('--profile-accent-fg', 'var(--accent-fg)');
  host.style.setProperty('--profile-bg', `color-mix(in srgb, var(--bg) 86%, ${tint} 14%)`);
  host.style.setProperty('--profile-card', `color-mix(in srgb, var(--card) 82%, ${tint} 18%)`);
  host.style.setProperty('--profile-border', `color-mix(in srgb, var(--border) 70%, ${palette.accent} 30%)`);
}

function clearProfileWallpaper() {
  applyProfileWallpaper(null);
}

function setTab(name, username) {
  closeHoverCard();
  const profile = name === 'profile';
  $('#feedPane').classList.toggle('hidden', profile);
  $('#profilePane').classList.toggle('hidden', !profile);
  document.querySelectorAll('nav a[data-tab]').forEach((a) => a.classList.toggle('active', a.dataset.tab === name));
  const path = profile ? (username ? '/u/' + encodeURIComponent(username) : '/profile') : '/';
  if (location.pathname !== BASE + path) history.pushState({ tab: name, username: username || '' }, '', BASE + path);
  if (profile) loadProfile(username);
  else { clearProfileWallpaper(); loadPosts(); }
}

function showProfile(username) {
  profileEditing = false;
  setTab('profile', username);
}

function formatTime(iso, full) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ru-RU', full
    ? { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// ---- markdown: GitHub-flavored, rendered locally and sanitized ----
function slugifyHeading(s) {
  return String(s).toLowerCase().trim()
    .replace(/[`*_~[\]()#+.!?]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function preprocessAlerts(src) {
  let fence = '';
  return String(src).split('\n').map((line) => {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (m) {
      const mark = m[1];
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = '';
      return line;
    }
    if (!fence) {
      return line.replace(/^ {0,3}> \[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/, '::: $1');
    }
    return line;
  }).join('\n');
}

function initMarkdown() {
  const MarkdownIt = window.markdownit;
  if (!MarkdownIt || !window.DOMPurify) return;

  const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const highlight = (code, lang) => {
    const hljs = window.hljs;
    if (!hljs) return escapeHtml(code);
    if (lang && hljs.getLanguage(lang)) {
      try { return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value; } catch (_) { /* fall through */ }
    }
    try { return hljs.highlightAuto(code).value; } catch (_) { return escapeHtml(code); }
  };

  const engine = new MarkdownIt({
    html: true,
    linkify: true,
    breaks: true,
    typographer: false,
    highlight
  });

  if (window.markdownitTaskLists) {
    engine.use(window.markdownitTaskLists, { enabled: false, label: true, labelAfter: true });
  }
  if (window.markdownitFootnote) engine.use(window.markdownitFootnote);
  if (window.markdownitEmoji) engine.use(window.markdownitEmoji);

  if (window.markdownItAnchor) {
    const opts = { slugify: slugifyHeading, tabIndex: false };
    try {
      const permalink = window.markdownItAnchor.permalink;
      if (permalink && permalink.ariaHidden) {
        opts.permalink = permalink.ariaHidden({ symbol: '#', placement: 'before' });
      }
    } catch (_) { /* headings still get ids */ }
    try { engine.use(window.markdownItAnchor, opts); }
    catch (_) { engine.use(window.markdownItAnchor, { slugify: slugifyHeading, tabIndex: false }); }
  }

  if (window.markdownitContainer) {
    const icons = { NOTE: 'ℹ️', TIP: '💡', IMPORTANT: '❗', WARNING: '⚠️', CAUTION: '🚨' };
    Object.keys(icons).forEach((name) => {
      engine.use(window.markdownitContainer, name, {
        validate: (params) => params.trim().toUpperCase() === name,
        render: (tokens, idx) => tokens[idx].nesting === 1
          ? '<div class="markdown-alert markdown-alert-' + name.toLowerCase() + '"><p class="markdown-alert-title">' + icons[name] + ' ' + name + '</p>\n'
          : '</div>\n'
      });
    });
  }

  md = engine;
}

function imageFileName(src) {
  try {
    const u = new URL(src, location.origin);
    return decodeURIComponent(u.pathname.split('/').pop() || '') || 'изображение';
  } catch (_) {
    return 'изображение';
  }
}

async function downloadViaProxy(href, name, e) {
  e.preventDefault();
  try {
    const r = await fetch('/api/bg-proxy?url=' + encodeURIComponent(href));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = el('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (_) {
    window.open(href, '_blank', 'noopener');
  }
}

function addImageDownload(img, wrapClass) {
  if (!img || img.closest('a') || img.parentElement?.classList.contains('image-downloaded')) return;
  const wrap = el('span', (wrapClass || 'image-wrap') + ' image-downloaded');
  if (img.parentNode) {
    img.parentNode.insertBefore(wrap, img);
    wrap.append(img);
  } else {
    wrap.append(img);
  }
  const src = img.getAttribute('src') || img.src;
  const btn = el('a', 'image-download', 'скачать');
  btn.href = src;
  btn.download = imageFileName(src);
  btn.title = 'Скачать изображение';
  let sameOrigin = false;
  try { sameOrigin = new URL(src, location.origin).origin === location.origin; } catch (_) {}
  if (!sameOrigin) btn.onclick = (e) => downloadViaProxy(src, btn.download, e);
  wrap.append(btn);
  return wrap;
}

function isSafeLink(href) {
  let u;
  try { u = new URL(href, location.origin); } catch (_) { return true; }
  if (u.origin === location.origin) return true;
  if (!/^https?:$/.test(u.protocol)) return false;
  return SAFE_LINKS.some((base) => {
    let b;
    try { b = new URL(base); } catch (_) { return false; }
    if (u.origin !== b.origin) return false;
    const prefix = b.pathname.replace(/\/+$/, '');
    return !prefix || u.pathname === prefix || u.pathname.startsWith(prefix + '/');
  });
}

function externalInterstitial(href) {
  if (!/^https?:\/\//i.test(href) && !href.startsWith('//')) return '';
  let u;
  try { u = new URL(href, location.origin); } catch (_) { return ''; }
  if (isSafeLink(u.href)) return '';
  return BASE + '/go.html?url=' + encodeURIComponent(u.href);
}

// Phase 3: custom tag/mention syntax, rendered client-side AFTER sanitize so
// markdown can never turn our links into markup. Boundary is whitespace; a tag
// owns an inner `@nick` via the `!` separator (`#!@nick<Text>`), and the link
// points at the tag text, not the mention.
const TAG_BODY_RE = /^[A-Za-z0-9\u0400-\u04FF!@#$%^&*()_+=\-<>]+$/;
const NICK_HEAD_RE = /^[A-Za-z0-9_\u0400-\u04FF.\-]+/;
function tagTokenize(s) {
  const tags = [];
  const tagRe = /#(\S+)/g;
  let m;
  while ((m = tagRe.exec(s)) !== null) {
    if (!TAG_BODY_RE.test(m[1])) continue;
    tags.push({ start: m.index, end: m.index + m[0].length, body: m[1] });
  }
  const inside = (pos) => tags.some((t) => pos >= t.start && pos < t.end);
  const men = [];
  const menRe = /@([A-Za-z0-9_\u0400-\u04FF.\-]+)/g;
  while ((m = menRe.exec(s)) !== null) {
    if (!inside(m.index)) men.push({ start: m.index, end: m.index + m[0].length, nick: m[1] });
  }
  const events = [
    ...tags.map((t) => ({ ...t, kind: 'tag' })),
    ...men.map((x) => ({ ...x, kind: 'mention' }))
  ].sort((a, b) => a.start - b.start);
  const out = [];
  let last = 0;
  for (const ev of events) {
    if (ev.start < last) continue;
    if (ev.start > last) out.push({ type: 'text', value: s.slice(last, ev.start) });
    if (ev.kind === 'mention') {
      out.push({ type: 'mention', nick: ev.nick });
    } else {
      let rest = ev.body;
      let mention = null;
      if (rest.startsWith('!@') || rest.startsWith('@')) {
        const after = rest.startsWith('!@') ? rest.slice(2) : rest.slice(1);
        const mm = NICK_HEAD_RE.exec(after);
        if (mm) { mention = mm[1]; rest = after.slice(mm[1].length); }
      }
      if (rest.startsWith('!')) rest = rest.slice(1);
      out.push({ type: 'tag', mention, text: rest || ev.body });
    }
    last = ev.end;
  }
  if (last < s.length) out.push({ type: 'text', value: s.slice(last) });
  return out;
}
function linkifyTags(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const p = node.parentElement;
      if (!p || p.closest('a, code, pre, script, style')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const parts = tagTokenize(node.nodeValue || '');
    if (!parts.some((t) => t.type !== 'text')) continue;
    const frag = document.createDocumentFragment();
    for (const tok of parts) {
      if (tok.type === 'text') { frag.append(document.createTextNode(tok.value)); continue; }
      if (tok.type === 'mention') {
        const a = el('a', 'mention', '@' + tok.nick);
        a.href = BASE + '/u/' + encodeURIComponent(tok.nick);
        a.onclick = (e) => { e.preventDefault(); showProfile(tok.nick); };
        frag.append(a);
        continue;
      }
      const span = el('span', 'tag');
      span.append(document.createTextNode('#'));
      if (tok.mention) {
        const ma = el('a', 'tag-mention', '@' + tok.mention);
        ma.href = BASE + '/u/' + encodeURIComponent(tok.mention);
        ma.onclick = (e) => { e.preventDefault(); showProfile(tok.mention); };
        span.append(ma);
      }
      const ta = el('a', 'tag-text', tok.text);
      ta.href = BASE + '/?tag=' + encodeURIComponent(tok.text);
      ta.onclick = (e) => { e.preventDefault(); applyFeedSearch('', tok.text); };
      span.append(ta);
      frag.append(span);
    }
    node.parentNode.replaceChild(frag, node);
  }
}

function renderMarkdown(text) {
  if (!md || !window.DOMPurify) {
    const plain = el('div', 'post-text');
    plain.textContent = text;
    linkifyTags(plain);
    return plain;
  }

  const safe = window.DOMPurify.sanitize(md.render(preprocessAlerts(text)), {
    USE_PROFILES: { html: true },
    ADD_TAGS: ['input'],
    ADD_ATTR: ['target', 'rel', 'id', 'class', 'type', 'checked', 'disabled', 'start', 'aria-label', 'aria-hidden'],
    FORBID_ATTR: ['style'],
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form']
  });

  const tpl = document.createElement('template');
  tpl.innerHTML = safe;

  tpl.content.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href') || '';
    if (!/^https?:\/\//i.test(href) && !href.startsWith('//')) return;
    const go = externalInterstitial(href);
    a.rel = 'noopener noreferrer';
    if (go) {
      // The interstitial must open in the same tab, not in a new one.
      a.removeAttribute('target');
      a.href = go;
      const mark = el('span', 'i-mark', ' [i]');
      a.after(mark);
    } else {
      a.target = '_blank';
    }
  });

  tpl.content.querySelectorAll('img').forEach((img) => addImageDownload(img));

  tpl.content.querySelectorAll('pre').forEach((pre) => {
    const btn = el('button', 'copy-code', 'Копировать');
    btn.type = 'button';
    btn.onclick = async () => {
      const code = pre.querySelector('code')?.textContent ?? '';
      try { await navigator.clipboard.writeText(code); btn.textContent = 'Скопировано'; }
      catch (_) { btn.textContent = 'Не вышло'; }
      setTimeout(() => { btn.textContent = 'Копировать'; }, 1500);
    };
    pre.append(btn);
  });

  linkifyTags(tpl.content);
  return tpl.content;
}

function viewerImagesFor(img) {
  const scope = img.closest('.post, .sp-post');
  if (!scope) return [];
  return Array.from(scope.querySelectorAll('img')).filter((node) => {
    if (node.closest('.image-download, .preview-thumb, .edit-icon, .sp-like-icon, .sp-delete-icon, .brand')) return false;
    return !!node.closest('.post-text, .post-media, .post-preview-card, .sp-post-text, .sp-post-media');
  });
}

function initImageViewer() {
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0) return;
    const img = e.target.closest && e.target.closest('img');
    if (!img || img.closest('a')) return;
    if (!img.closest('.post-text, .post-media, .post-preview-card, .sp-post-text, .sp-post-media')) return;
    const images = viewerImagesFor(img);
    const index = images.indexOf(img);
    if (index < 0 || !window.KonViewer) return;
    e.preventDefault();
    window.KonViewer.open(images, index);
  });
}

// ---- comments: Tasks components, Tasks data ----
function short(s) {
  return s.length > 140 ? s.slice(0, 140) + '...' : s;
}

const LIKE_ICON = BASE + '/like.png?v=likes1';
const DISLIKE_ICON = BASE + '/dislike.png?v=reactions1';
const TRASH_ICON = BASE + '/trash.png?v=reactions1';
const VIEWER_KEY = 'koutnet_sp_viewer';
function icon(url, cls) {
  const img = el('img', cls, '');
  img.src = url;
  img.alt = '';
  return img;
}
function likeIcon() { return icon(LIKE_ICON, 'like-icon'); }
function dislikeIcon() { return icon(DISLIKE_ICON, 'like-icon'); }
function trashIcon() { return icon(TRASH_ICON, 'delete-icon'); }
function eyeIcon() {
  const s = el('span', 'eye-icon');
  s.innerHTML = typeof EYE_SVG === 'string' ? EYE_SVG : '';
  return s;
}
function viewerId() {
  let v = localStorage.getItem(VIEWER_KEY);
  if (!v || !/^[A-Za-z0-9_-]{16,80}$/.test(v)) {
    v = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2))
      .replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
    localStorage.setItem(VIEWER_KEY, v);
  }
  return v;
}
function likeContent(btn, c) {
  btn.replaceChildren(likeIcon(), document.createTextNode(' ' + (c.likeCount ?? 0)));
}
function dislikeContent(btn, c) {
  btn.replaceChildren(dislikeIcon(), document.createTextNode(' ' + (c.dislikeCount ?? 0)));
}
function trashButton(title, onclick) {
  const b = el('button', 'link-btn delete-btn', '');
  b.append(trashIcon(), document.createTextNode(' удалить'));
  b.title = title;
  b.onclick = onclick;
  return b;
}

const countedViews = new Set();
const viewObserver = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting || entry.intersectionRatio < 0.6) continue;
    if (document.visibilityState !== 'visible') continue;
    const node = entry.target;
    viewObserver.unobserve(node);
    const id = node.dataset.viewPost;
    if (!id || countedViews.has(id)) continue;
    countedViews.add(id);
    api('/api/posts/' + encodeURIComponent(id) + '/view', { method: 'POST' })
      .then((r) => {
        const num = node.querySelector('[data-view-count]');
        if (num) num.textContent = String(r.views);
      })
      .catch(() => { countedViews.delete(id); });
  }
}, { threshold: [0.6] }) : null;
function registerPostView(node, id) {
  node.dataset.viewPost = id;
  if (viewObserver) viewObserver.observe(node);
  else setTimeout(() => {
    if (countedViews.has(id)) return;
    countedViews.add(id);
    api('/api/posts/' + encodeURIComponent(id) + '/view', { method: 'POST' })
      .then((r) => {
        const num = node.querySelector('[data-view-count]');
        if (num) num.textContent = String(r.views);
      })
      .catch(() => { countedViews.delete(id); });
  }, 900);
}

function makeComment(c, all, onReply, onLike, onDelete) {
  const box = el('div', 'comment' + (c.kind === 'apply' ? ' apply' : ''));
  const head = el('div', 'comment-head');
  if (c.username) {
    head.append(userLink(c.username, c.author || c.username, { verified: c.verified, adm: c.adm }));
    head.append(el('span', 'muted small', '@' + c.username));
  } else {
    head.append(el('span', 'user-link', c.author || 'удалённый аккаунт'));
  }
  if (c.kind === 'apply') head.append(el('span', 'badge apply-badge', 'Отклик'));
  const time = el('span', 'muted small', formatTime(c.createdAt, true));
  time.dateTime = c.createdAt;
  head.append(time);
  const av = avatar({ avatarUrl: '', displayName: c.author || c.username || '?', username: c.username || '' }, 'avatar-fallback');
  head.prepend(av);
  // Comments from Tasks carry no avatar, so take it from the cached profile.
  if (c.username) {
    cachedProfileCard(c.username).then((p) => {
      if (!box.isConnected || !p) return;
      av.replaceWith(avatar(p, p.avatarUrl ? 'avatar-sm' : 'avatar-fallback'));
    });
  }
  box.append(head);

  if (c.parentId) {
    const parent = all.find((x) => x.id === c.parentId);
    if (parent) {
      const quote = el('div', 'quote');
      quote.append(el('span', 'small', 'Ответ для ' + (parent.author || 'удалённый аккаунт') + ': '));
      quote.append(document.createTextNode(short(parent.text)));
      box.append(quote);
    }
  }
  box.append(el('div', 'comment-body', c.text));
  const foot = el('div', 'comment-foot');
  const reply = el('button', 'link-btn', 'Ответить');
  reply.onclick = () => onReply(c);
  const like = el('button', 'link-btn like-btn' + (c.likedByMe ? ' liked' : ''), '');
  likeContent(like, c);
  like.title = c.likedByMe ? 'Убрать лайк' : 'Поставить лайк';
  like.onclick = () => onLike(c, like);
  foot.append(reply, like);
  if (me && c.userId && c.userId !== me.id) {
    foot.append(reportLink('comment', c.id, c.userId));
  }
  if (onDelete && me && c.userId && c.userId === me.id) {
    foot.append(trashButton('Удалить свой комментарий', () => onDelete(c)));
  }
  box.append(foot);
  return box;
}

async function loadComments(postId, box, btn, onLikeChanged) {
  try {
    const all = await api('/api/posts/' + encodeURIComponent(postId) + '/comments');
    box.replaceChildren();
    btn.textContent = 'Комментарии (' + all.length + ')';
    box.append(el('h2', 'thread-title', 'Обсуждение (' + all.length + ')'));

    let replyTo = null;
    let inputEl = null;
    const thread = el('div', 'thread');
    if (!all.length) {
      thread.append(el('p', 'muted', 'Пока никто не написал. Можно начать обсуждение.'));
    } else {
      for (const c of all) {
        thread.append(makeComment(c, all, (target) => {
          replyTo = target;
          renderForm();
          if (inputEl) inputEl.focus();
        }, (target, likeBtn) => {
          if (!me) return toast('Сначала войдите через Tasks.');
          likeBtn.disabled = true;
          api('/api/posts/' + encodeURIComponent(postId) + '/comments/' +
              encodeURIComponent(target.id) + '/like', { method: 'POST' })
            .then((r) => {
              target.likeCount = r.comment.likeCount;
              target.likedByMe = r.comment.likedByMe;
              likeContent(likeBtn, target);
              likeBtn.classList.toggle('liked', target.likedByMe);
              likeBtn.title = target.likedByMe ? 'Убрать лайк' : 'Поставить лайк';
              if (onLikeChanged) onLikeChanged(r.highlight, r.count);
            })
            .catch((e) => toast(e.message))
            .finally(() => { likeBtn.disabled = false; });
        }, (target) => {
          if (!confirm('Удалить ваш комментарий?')) return;
          api('/api/posts/' + encodeURIComponent(postId) + '/comments/' +
              encodeURIComponent(target.id), { method: 'DELETE' })
            .then((r) => {
              if (onLikeChanged) onLikeChanged(r.highlight, r.count);
              return loadComments(postId, box, btn, onLikeChanged);
            })
            .catch((e) => toast(e.message));
        }));
      }
    }
    box.append(thread);

    const form = el('section', 'panel');
    const renderForm = () => {
      form.replaceChildren();
      if (replyTo) {
        const bar = el('p', 'reply-bar');
        bar.append(document.createTextNode('Ответ для ' + (replyTo.author || 'удалённый аккаунт') + ' '));
        const cancel = el('button', 'link-btn', 'Отменить ответ');
        cancel.onclick = () => { replyTo = null; renderForm(); };
        bar.append(cancel);
        form.append(bar);
      }
      form.append(el('p', 'muted', 'Вы пишете как ' + (me?.displayName || me?.username || '')));
      const input = el('textarea', '');
      inputEl = input;
      input.rows = 3;
      input.maxLength = 250;
      input.placeholder = 'Ваш комментарий';
      form.append(input);
      const err = el('p', 'form-error', '');
      form.append(err);
      const submit = el('button', 'btn-primary', 'Отправить');
      submit.onclick = async () => {
        const text = input.value.trim();
        if (!text) { err.textContent = 'Напишите комментарий.'; return; }
        err.textContent = '';
        submit.disabled = true;
        try {
          await api('/api/posts/' + encodeURIComponent(postId) + '/comments', {
            method: 'POST',
            body: { text, parentId: replyTo?.id ?? '' }
          });
          replyTo = null;
          await loadComments(postId, box, btn);
        } catch (e) {
          err.textContent = e.message;
          submit.disabled = false;
        }
      };
      form.append(submit);
    };
    renderForm();
    box.append(form);
  } catch (e) {
    box.replaceChildren(el('p', 'muted small', e.message));
  }
}

function buildMediaGrid(media, downloadable = true) {
  const gallery = el('div', 'post-media media-' + Math.min(6, media.length));
  for (const m of media) {
    const item = el('div', 'media-item' + (m.type === 'video' ? ' video' : ''));
    let node;
    if (m.type === 'video') {
      node = document.createElement('video');
      node.controls = true;
      node.preload = 'metadata';
    } else {
      node = el('img');
      node.alt = 'Вложение к посту';
    }
    node.src = m.url;
    node.loading = 'lazy';
    item.append(node);
    if (downloadable && m.type !== 'video') {
      const dl = el('a', 'image-download', 'скачать');
      dl.href = m.url;
      dl.download = imageFileName(m.url);
      item.append(dl);
    }
    gallery.append(item);
  }
  return gallery;
}

function makePost(p) {
  const box = el('article', 'post');
  const head = el('div', 'post-head');
  if (p.author && p.author.username) {
    const a = avatar(p.author, p.author.avatarUrl ? 'avatar-sm' : 'avatar-fallback');
    a.style.cursor = 'pointer';
    a.onclick = () => showProfile(p.author.username);
    head.append(a);
    head.append(userLink(p.author.username, p.author.displayName || p.author.username, {
      verified: p.author.verified
    }));
    head.append(el('span', 'muted small', '@' + p.author.username));
  } else {
    head.append(el('span', 'post-author', 'удалённый аккаунт'));
  }
  const time = el('time', '', formatTime(p.createdAt));
  time.dateTime = p.createdAt;
  head.append(time);
  if (Number(p.editCount) > 0) {
    const edited = el('span', 'post-edited', '[отредактировано!(' + Number(p.editCount) + ' раз)]');
    if (p.updatedAt) edited.title = 'Изменено ' + formatTime(p.updatedAt);
    head.append(edited);
  }
  box.append(head);
  const body = el('div', 'post-text markdown-body');
  body.append(renderMarkdown(p.text));
  box.append(body);
  const postImages = Array.isArray(p.images) && p.images.length
    ? p.images : (p.image ? [p.image] : []);
  const postMedia = Array.isArray(p.media) && p.media.length
    ? p.media.map((m) => ({
        name: m.name,
        type: m.type || 'image',
        url: m.url || '/api/images/' + m.name
      }))
    : postImages.map((name) => ({ name, type: 'image', url: name }));
  if (postMedia.length) box.append(buildMediaGrid(postMedia));

  const foot = el('div', 'post-foot');
  const toggle = el('button', 'link-btn', 'Комментарии (' + (p.commentCount ?? 0) + ')');

  const like = el('button', 'link-btn reaction-btn like-btn' + (p.likedByMe ? ' liked' : ''), '');
  likeContent(like, p);
  like.title = p.likedByMe ? 'Убрать лайк' : 'Поставить лайк';
  like.onclick = () => {
    if (!me) return toast('Сначала войдите через Tasks.');
    like.disabled = true;
    api('/api/posts/' + encodeURIComponent(p.id) + '/like', { method: 'POST' })
      .then((r) => { Object.assign(p, r); applyReactions(); })
      .catch((e) => toast(e.message))
      .finally(() => { like.disabled = false; });
  };
  const dislike = el('button', 'link-btn reaction-btn dislike-btn' + (p.dislikedByMe ? ' disliked' : ''), '');
  dislikeContent(dislike, p);
  dislike.title = p.dislikedByMe ? 'Убрать дизлайк' : 'Поставить дизлайк';
  dislike.onclick = () => {
    if (!me) return toast('Сначала войдите через Tasks.');
    dislike.disabled = true;
    api('/api/posts/' + encodeURIComponent(p.id) + '/dislike', { method: 'POST' })
      .then((r) => { Object.assign(p, r); applyReactions(); })
      .catch((e) => toast(e.message))
      .finally(() => { dislike.disabled = false; });
  };
  const applyReactions = () => {
    likeContent(like, p);
    dislikeContent(dislike, p);
    like.classList.toggle('liked', !!p.likedByMe);
    dislike.classList.toggle('disliked', !!p.dislikedByMe);
    like.title = p.likedByMe ? 'Убрать лайк' : 'Поставить лайк';
    dislike.title = p.dislikedByMe ? 'Убрать дизлайк' : 'Поставить дизлайк';
  };
  const views = el('span', 'views-count');
  const viewsNum = el('span', 'views-num', String(p.views ?? 0));
  viewsNum.dataset.viewCount = p.id;
  views.append(eyeIcon(), viewsNum);
  views.title = 'Просмотры';
  const actions = el('div', 'post-actions');
  actions.append(like, dislike, views);

  let editBox = null;
  const toggleEdit = () => {
    if (editBox) { editBox.remove(); editBox = null; return; }
    editBox = el('div', 'edit-box');
    const ta = el('textarea');
    ta.maxLength = MAX_POST;
    ta.value = p.text || '';
    const counter = el('span', 'counter muted small');
    const preview = el('div', 'preview-row');
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.multiple = true;
    fileInput.hidden = true;
    fileInput.accept = 'image/*,video/mp4,video/webm,.gif';
    const fileLabel = el('label', 'button-link file-label');
    fileLabel.append(document.createTextNode('добавить файлы'));
    fileLabel.append(fileInput);
    const clearBtn = el('button', '', 'убрать все файлы');
    clearBtn.type = 'button';
    const previewToggle = el('button', '', 'предпросмотр');
    previewToggle.type = 'button';
    const save = el('button', 'btn-primary', 'сохранить');
    save.type = 'button';
    const cancel = el('button', '', 'отмена');
    cancel.type = 'button';
    const list = postMedia.map((m) => ({ name: m.name, type: m.type, url: m.url }));
    const rendered = el('div', 'post-preview-card hidden');
    let editPreviewOn = false;
    const renderEditPreview = () => {
      const body = el('div', 'post-text markdown-body');
      const text = ta.value.trim();
      if (text) body.append(renderMarkdown(text));
      else body.append(el('p', 'muted small', 'Здесь появится предпросмотр поста.'));
      rendered.replaceChildren(body);
      const media = list
        .filter((m) => m.data || m.url)
        .map((m) => ({ url: m.data || m.url, type: m.type || 'image' }));
      if (media.length) rendered.append(buildMediaGrid(media, false));
    };
    const setEditPreview = (on) => {
      editPreviewOn = !!on;
      previewToggle.textContent = editPreviewOn ? 'редактировать' : 'предпросмотр';
      ta.classList.toggle('hidden', editPreviewOn);
      preview.classList.toggle('hidden', editPreviewOn);
      rendered.classList.toggle('hidden', !editPreviewOn);
      if (editPreviewOn) renderEditPreview();
      else ta.focus();
    };
    const refresh = () => {
      counter.textContent = ta.value.length + ' / ' + MAX_POST;
      save.disabled = !ta.value.trim() && !list.length;
      fileLabel.textContent = list.length
        ? 'добавить файлы (' + list.length + '/' + MAX_POST_IMAGES + ')'
        : 'добавить файлы (до 6)';
      renderMediaPreview(preview, list, refresh);
      if (editPreviewOn) renderEditPreview();
    };
    previewToggle.onclick = () => setEditPreview(!editPreviewOn);
    fileInput.onchange = async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      if (await addAttachments(files, list)) refresh();
    };
    clearBtn.onclick = () => { list.length = 0; fileInput.value = ''; refresh(); };
    cancel.onclick = () => { editBox.remove(); editBox = null; };
    save.onclick = async () => {
      save.disabled = true;
      try {
        const updated = await api('/api/posts/' + encodeURIComponent(p.id) + '/edit', {
          method: 'POST',
          body: { text: ta.value, media: mediaPayload(list) }
        });
        box.replaceWith(makePost(updated));
        toast('Пост изменён.');
      } catch (e) {
        toast(e.message);
        save.disabled = false;
      }
    };
    const row = el('div', 'edit-row');
    row.append(fileLabel, clearBtn, previewToggle, counter, save, cancel);
    editBox.append(ta, preview, row, rendered);
    box.insertBefore(editBox, foot);
    refresh();
    ta.focus();
  };

  const comments = el('div', 'comments-box hidden');
  const highlight = el('div', 'post-highlight hidden');
  let highlightData = p.commentHighlight || null;
  let loaded = false;

  const renderHighlight = () => {
    if (!highlightData || !comments.classList.contains('hidden')) {
      highlight.classList.add('hidden');
      highlight.replaceChildren();
      return;
    }
    highlight.classList.remove('hidden');
    highlight.title = highlightData.likeCount
      ? 'Самый залайкнутый комментарий' : 'Самый свежий комментарий';
    const who = el('span', 'post-highlight-who');
    who.append(avatar({
      avatarUrl: highlightData.avatarUrl,
      displayName: highlightData.author,
      username: highlightData.username
    }, highlightData.avatarUrl ? 'avatar-sm' : 'avatar-fallback'));
    who.append(userLink(highlightData.username, highlightData.author || highlightData.username, {
      verified: !!highlightData.verified,
      adm: !!highlightData.adm
    }));
    const text = el('span', 'post-highlight-text', highlightData.text);
    const likes = el('button', 'link-btn like-btn post-highlight-likes' +
      (highlightData.likedByMe ? ' liked' : ''), '');
    likeContent(likes, highlightData);
    likes.title = highlightData.likedByMe ? 'Убрать лайк' : 'Поставить лайк';
    likes.onclick = (e) => {
      e.stopPropagation();
      if (!me) return toast('Сначала войдите через Tasks.');
      likes.disabled = true;
      api('/api/posts/' + encodeURIComponent(p.id) + '/comments/' +
          encodeURIComponent(highlightData.id) + '/like', { method: 'POST' })
        .then((r) => {
          setHighlight(r.highlight);
          toggle.textContent = 'Комментарии (' + r.count + ')';
        })
        .catch((e) => toast(e.message))
        .finally(() => { likes.disabled = false; });
    };
    highlight.replaceChildren(who, text, likes);
  };
  const setHighlight = (h) => {
    highlightData = h || null;
    renderHighlight();
  };
  renderHighlight();

  toggle.onclick = () => {
    const opening = comments.classList.contains('hidden');
    comments.classList.toggle('hidden', !opening);
    renderHighlight();
    if (opening && !loaded) {
      loaded = true;
      loadComments(p.id, comments, toggle, (h, count) => {
        setHighlight(h);
        toggle.textContent = 'Комментарии (' + count + ')';
      });
    }
  };
  highlight.onclick = (e) => {
    if (e.target.closest && e.target.closest('a, button')) return;
    if (comments.classList.contains('hidden')) toggle.click();
  };
  foot.append(toggle, actions);
  if (p.ownedByMe) {
    const editBtn = el('button', 'link-btn edit-btn');
    const editImg = el('img', 'edit-icon');
    editImg.src = BASE + '/edit-icon.png';
    editImg.alt = '';
    editBtn.append(editImg, document.createTextNode(' изменить'));
    editBtn.title = 'Редактировать свой пост';
    editBtn.onclick = toggleEdit;
    actions.append(editBtn);
    actions.append(trashButton('Удалить свой пост', () => {
      if (!confirm('Удалить ваш пост?')) return;
      const btn = actions.querySelector('.delete-btn');
      if (btn) btn.disabled = true;
      api('/api/posts/' + encodeURIComponent(p.id), { method: 'DELETE' })
        .then(() => { box.remove(); toast('Пост удалён.'); })
        .catch((e) => { toast(e.message); if (btn) btn.disabled = false; });
    }));
  } else if (me) {
    actions.append(reportLink('post', p.id, p.author?.id || ''));
  }
  box.append(foot, highlight, comments);
  registerPostView(box, p.id);
  return box;
}

// Phase 3: feed search. `feedQuery` is free text, `feedTag` is a hashtag
// filter set by clicking a rendered tag. Both are reflected in the URL.
let feedQuery = '';
let feedTag = '';
async function loadPosts() {
  closeHoverCard();
  const host = $('#posts');
  try {
    let qs = '/api/posts?limit=50';
    if (feedQuery) qs += '&q=' + encodeURIComponent(feedQuery);
    if (feedTag) qs += '&tag=' + encodeURIComponent(feedTag);
    const list = await api(qs);
    host.replaceChildren();
    if (feedQuery || feedTag) {
      const what = feedTag ? ('#' + feedTag) : ('«' + feedQuery + '»');
      const bar = el('div', 'feed-search-status');
      bar.append(el('span', 'muted small', 'поиск: ' + what + ' · найдено ' + list.length));
      const clear = el('button', 'link-btn', 'сбросить');
      clear.onclick = () => applyFeedSearch('', '');
      bar.append(clear);
      host.append(bar);
    }
    if (!list.length) host.append(el('p', 'empty', 'Ничего не найдено.'));
    else list.forEach((p) => host.append(makePost(p)));
  } catch (e) {
    host.replaceChildren(el('p', 'empty', e.message));
  }
}
function applyFeedSearch(q, tag) {
  feedQuery = String(q || '').trim();
  feedTag = String(tag || '').trim();
  const input = $('#feedSearchInput');
  if (input) input.value = feedQuery;
  const params = new URLSearchParams();
  if (feedQuery) params.set('q', feedQuery);
  if (feedTag) params.set('tag', feedTag);
  const next = '/' + (params.toString() ? '?' + params.toString() : '');
  try { history.replaceState({ tab: 'feed' }, '', BASE + next); } catch (_) {}
  setTab('feed', '');
}

// ---- profile and activity: tasks markup, tasks data ----
function localDateKey(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function calendarCells(p, y) {
  const cal = p.calendar || {};
  const DAY = 86400000;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const ru = (document.documentElement.lang || navigator.language || 'ru').toLowerCase().startsWith('ru');
  const fmt = new Intl.DateTimeFormat(ru ? 'ru-RU' : 'en-US', { month: 'short' });
  const colors = ['#e57373','#f06292','#ba68c8','#9575cd','#7986cb','#64b5f6','#4dd0e1','#4db6ac','#81c784','#aed581','#ffd54f','#ffb74d'];
  const out = [];
  const labels = [];
  let columns = 0;
  for (let m = 0; m < 12; m++) {
    const first = new Date(y, m, 1);
    if (m > 0) {
      for (let i = 0; i < 7; i++) out.push({ gap: true });
      columns++;
    }
    const days = Math.round((new Date(y, m + 1, 1).getTime() - first.getTime()) / DAY);
    const offset = (first.getDay() + 6) % 7;
    for (let i = 0; i < offset; i++) out.push(null);
    for (let d = 1; d <= days; d++) {
      const dt = new Date(y, m, d);
      if (dt.getTime() > today) { out.push(null); continue; }
      const key = localDateKey(dt);
      const n = cal[key] ?? 0;
      const lvl = n === 0 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 19 ? 3 : 4;
      out.push({ key, n, lvl, month: m, start: d === 1, color: colors[m] });
    }
    while (out.length % 7) out.push(null);
    columns = Math.ceil(out.length / 7);
    if (first.getTime() <= today) {
      const name = fmt.format(first);
      labels.push({ name: name.charAt(0).toUpperCase() + name.slice(1), col: columns - Math.ceil((offset + days) / 7), color: colors[m] });
    }
  }
  return { cells: out, labels };
}

function isOwn(p) {
  return !!me && !!p.username && me.username.toLowerCase() === p.username.toLowerCase();
}

function renderProfile(p) {
  closeHoverCard();
  const host = $('#profile');
  currentProfile = p;
  host.replaceChildren();
  applyProfileWallpaper(p);
  const own = isOwn(p);

  const section = el('section', 'profile');
  const banner = el('div', 'banner');
  if (p.bannerUrl) {
    const img = el('img', 'banner-img', '');
    img.src = p.bannerUrl;
    img.alt = '';
    banner.append(img);
  }
  banner.append(el('div', 'banner-shade'));
  if (own) {
    const editBtn = el('button', 'banner-edit', profileEditing ? 'Закрыть' : 'Изменить профиль');
    editBtn.onclick = () => { profileEditing = !profileEditing; renderProfile(p); };
    banner.append(editBtn);
    const outBtn = el('button', 'banner-edit banner-logout', 'выйти');
    outBtn.title = 'Выйти из аккаунта';
    outBtn.onclick = logout;
    banner.append(outBtn);
  }
  const bannerName = el('div', 'banner-name');
  bannerName.append(nameNode(p));
  bannerName.append(el('span', '', '@' + p.username));
  banner.append(bannerName);
  const avatarPos = el('div', 'avatar-pos');
  avatarPos.append(avatar(p, 'avatar'));
  banner.append(avatarPos);
  section.append(banner);

  const body = el('div', 'profile-body');
  const stats = el('div', 'stats');
  for (const [k, label] of [['solved', 'Решено'], ['applies', 'Отклики'], ['comments', 'Сообщения']]) {
    const s = el('div', 'stat');
    s.append(el('b', '', String(p.stats?.[k] ?? 0)));
    s.append(el('span', '', label));
    stats.append(s);
  }
  body.append(stats);
  if (p.bio) body.append(el('p', 'bio', p.bio));
  if (p.createdAt) {
    body.append(el('p', 'muted small', 'На сайте с ' + p.createdAt.slice(0, 10).split('-').reverse().join('.')));
  }
  if (!own && me && p.id) {
    const row = el('div', 'profile-report');
    row.append(reportLink('user', p.id, p.id));
    body.append(row);
  }
  section.append(body);
  host.append(section);

  if (own && profileEditing) host.append(renderEdit(p));

  const panel = el('section', 'panel');
  const nowYear = Math.max(new Date().getFullYear(), 2026);
  const years = [];
  for (let y = 2026; y <= nowYear; y++) years.push(y);
  if (profileYearAuto) profileYear = nowYear;
  if (!years.includes(profileYear)) profileYear = years[years.length - 1];
  const tabs = el('div', 'tabs');
  for (const y of years) {
    const b = el('button', y === profileYear ? 'active' : '', String(y));
    b.onclick = () => { profileYear = y; profileYearAuto = y === Math.max(new Date().getFullYear(), 2026); renderProfile(p); };
    tabs.append(b);
  }
  panel.append(tabs);
  const calData = calendarCells(p, profileYear);
  const cells = calData.cells;
  const total = cells.reduce((s, c) => s + (c?.n ?? 0), 0);
  panel.append(el('h2', 'thread-title', 'Активность за ' + profileYear + ' год: ' + total));
  const wrap = el('div', 'cal-wrap');
  const strip = el('div', 'cal-strip');
  const labels = el('div', 'cal-labels');
  for (const l of calData.labels) {
    const lab = el('span', 'cal-label', l.name);
    lab.style.left = (l.col * 15) + 'px';
    lab.style.setProperty('--month-color', l.color);
    labels.append(lab);
  }
  strip.append(labels);
  const grid = el('div', 'cal');
  for (const c of cells) {
    let cell;
    if (c && c.gap) cell = el('div', 'cell gap-cell');
    else if (c) {
      cell = el('div', 'cell l' + c.lvl + (c.start ? ' month-start' : ''));
      cell.title = c.key + ': ' + c.n;
      if (c.start) cell.style.setProperty('--month-color', c.color);
    } else cell = el('div', 'cell empty-cell');
    grid.append(cell);
  }
  strip.append(grid);
  wrap.append(strip);
  panel.append(wrap);
  const todayKey = localDateKey(new Date());
  const currentCell = grid.querySelector('.cell[title^="' + todayKey + '"]');
  if (currentCell) requestAnimationFrame(function () {
    wrap.scrollLeft = Math.max(0, currentCell.offsetLeft - wrap.clientWidth / 2);
  });
  const legend = el('div', 'cal-legend muted small');
  legend.append(document.createTextNode('Меньше '));
  for (let i = 0; i <= 4; i++) legend.append(el('span', 'cell l' + i));
  legend.append(document.createTextNode(' Больше'));
  panel.append(legend);
  panel.append(el('p', 'muted small', 'В активность входят сообщения, отклики, ветки и ответы на форуме, решённые задачи и посты в SP.'));

  if (p.solved?.length) {
    const list = el('div', 'solved-list');
    for (const s of p.solved) {
      const row = el('div', 'solved-row');
      const a = el('a', '', s.title || s.taskId);
      a.href = TASKS + '/task/' + encodeURIComponent(s.taskId);
      row.append(a);
      row.append(el('span', 'muted small', s.date));
      list.append(row);
    }
    panel.append(list);
  } else {
    panel.append(el('p', 'muted', 'Пока нет засчитанных задач. Решённые задачи отмечает администратор.'));
  }
  host.append(panel);
  // Posts are public in the feed, so they must be visible on any profile,
  // not only on your own (a user may have zero solved tasks).
  renderProfilePosts(p);
}

function renderProfilePosts(p) {
  const seq = ++profilePostsSeq;
  const panel = el('section', 'panel profile-posts-panel');
  const title = el('h2', 'thread-title', 'Посты');
  const feed = el('div', 'feed profile-feed');
  feed.append(el('p', 'muted small', 'Загрузка постов…'));
  panel.append(title, feed);
  $('#profile').append(panel);

  api('/api/posts?limit=100&username=' + encodeURIComponent(p.username))
    .then((list) => {
      if (seq !== profilePostsSeq) return;
      title.textContent = 'Посты: ' + list.length;
      feed.replaceChildren();
      if (!list.length) feed.append(el('p', 'muted', 'Постов пока нет.'));
      else list.forEach((x) => feed.append(makePost(x)));
    })
    .catch((e) => {
      if (seq !== profilePostsSeq) return;
      feed.replaceChildren(el('p', 'muted small', e.message));
    });
}

function renderEdit(p) {
  const section = el('section', 'panel');
  section.append(el('h2', 'thread-title', 'Редактирование профиля'));
  const err = el('p', 'form-error', '');

  const nameField = el('label', 'field');
  nameField.append(el('span', '', 'Отображаемое имя'));
  const nameInput = el('input', '');
  nameInput.type = 'text';
  nameInput.maxLength = 40;
  nameInput.value = p.displayName || '';
  nameField.append(nameInput);
  section.append(nameField);

  const bioField = el('label', 'field');
  bioField.append(el('span', '', 'О себе'));
  const bioInput = el('textarea', '');
  bioInput.rows = 3;
  bioInput.maxLength = 200;
  bioInput.value = p.bio || '';
  bioField.append(bioInput);
  section.append(bioField);

  const save = el('button', 'btn-primary', 'Сохранить');
  save.onclick = async () => {
    err.textContent = '';
    try {
      const next = await api('/api/profile', { method: 'PUT', body: { displayName: nameInput.value, bio: bioInput.value } });
      if (isOwn(next)) me = next;
      profileCardCache.clear();
      toast('Сохранено.');
      renderProfile(next);
    } catch (e) { err.textContent = e.message; }
  };
  section.append(save);

  const applyImage = async (kind, data) => {
    const next = await api('/api/profile/image/' + kind, { method: 'PUT', body: { data } });
    if (isOwn(next)) me = next;
    profileCardCache.clear();
    renderProfile(next);
  };
  const deleteImage = async (kind) => {
    err.textContent = '';
    try {
      const next = await api('/api/profile/image/' + kind, { method: 'DELETE', body: {} });
      if (isOwn(next)) me = next;
      profileCardCache.clear();
      renderProfile(next);
    } catch (e) { err.textContent = e.message; }
  };

  const row = el('div', 'img-row');
  const kinds = {
    avatar: {
      label: 'Аватарка', width: 256, height: 256, limit: 140 * 1024,
      accept: 'image/jpeg,image/png,image/webp',
      cropTitle: 'Выберите круг для аватарки'
    },
    banner: {
      label: 'Баннер', width: 1200, height: 400, limit: 380 * 1024,
      accept: 'image/jpeg,image/png,image/webp',
      cropTitle: 'Выберите область для баннера'
    },
    pageBackground: {
      label: 'Основной фон профиля', accept: 'image/jpeg,image/png,image/webp,image/gif'
    }
  };
  for (const kind of ['avatar', 'banner', 'pageBackground']) {
    const cfg = kinds[kind];
    const box = el('div', '');
    const title = el('p', '');
    title.append(el('strong', '', cfg.label));
    box.append(title);
    const input = el('input', '');
    input.type = 'file';
    input.accept = cfg.accept;
    input.onchange = async () => {
      const file = input.files && input.files[0];
      input.value = '';
      if (!file) return;
      err.textContent = '';
      try {
        if (!cfg.width) {
          await applyImage(kind, await window.KonCropper.readFile(file, 4 * 1024 * 1024));
        } else if (!window.KonCropper) {
          throw new Error('Cropper.js не загружен.');
        } else {
          window.KonCropper.open({
            file,
            shape: kind,
            title: cfg.cropTitle,
            width: cfg.width,
            height: cfg.height,
            limit: cfg.limit,
            onSave: (data) => applyImage(kind, data).catch((e) => { err.textContent = e.message || 'Не удалось сохранить картинку.'; }),
            onError: (e) => { err.textContent = e.message || 'Не удалось прочитать картинку.'; }
          });
        }
      } catch (e) { err.textContent = e.message || 'Не удалось прочитать картинку.'; }
    };
    box.append(input);
    const currentUrl = kind === 'avatar' ? p.avatarUrl
      : kind === 'banner' ? p.bannerUrl
      : p.pageBackgroundUrl;
    if (currentUrl) {
      const remove = el('button', '', 'Удалить');
      remove.onclick = () => deleteImage(kind);
      box.append(remove);
    }
    row.append(box);
  }
  section.append(row);
  section.append(el('p', 'muted small', 'Аватарка и баннер обрезаются в удобной рамке. Основной фон профиля может быть фото или GIF до 4 МБ и применяется ко всей странице просматриваемого профиля.'));
  section.append(err);

  section.append(el('h2', 'thread-title', 'Удаление аккаунта'));
  const pwField = el('label', 'field');
  pwField.append(el('span', '', 'Пароль для подтверждения'));
  const pw = el('input', '');
  pw.type = 'password';
  pw.maxLength = 100;
  pw.autocomplete = 'current-password';
  pwField.append(pw);
  section.append(pwField);
  const del = el('button', '', 'Удалить аккаунт');
  del.onclick = async () => {
    if (!pw.value) { err.textContent = 'Введите пароль.'; return; }
    if (!confirm('Удалить аккаунт и все его картинки? Это необратимо.')) return;
    try {
      await api('/api/profile/delete', { method: 'POST', body: { password: pw.value } });
      token = '';
      me = null;
      localStorage.removeItem(KEY);
      renderUser();
      setTab('feed');
      toast('Аккаунт удалён.');
    } catch (e) { err.textContent = e.message; }
  };
  section.append(del);
  return section;
}

async function loadProfile(username) {
  const host = $('#profile');
  host.replaceChildren(el('p', 'empty', 'Загрузка профиля…'));
  try {
    const p = username
      ? await api('/api/profile?username=' + encodeURIComponent(username))
      : (me ? me : (await api('/api/me')).profile);
    renderProfile(p);
  } catch (e) {
    clearProfileWallpaper();
    host.replaceChildren(el('p', 'empty', e.message));
  }
}

function encodeCanvas(canvas, quality) {
  let out = canvas.toDataURL('image/webp', quality);
  if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', quality);
  return out;
}

// base64 is ~4/3 of the binary size, so this is the real byte count we store
function dataUrlBytes(s) {
  const i = s.indexOf(',');
  return i < 0 ? s.length : Math.max(0, Math.floor((s.length - i - 1) * 0.75));
}

async function compressImage(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    const maxSide = 1280;
    const target = 240 * 1024;
    const fit = Math.min(1, maxSide / Math.max(img.width, img.height));
    let w = Math.max(1, Math.round(img.width * fit));
    let h = Math.max(1, Math.round(img.height * fit));
    let out = '';
    for (let pass = 0; pass < 6; pass++) {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      let quality = 0.82;
      out = encodeCanvas(canvas, quality);
      while (dataUrlBytes(out) > target && quality > 0.5) {
        quality -= 0.08;
        out = encodeCanvas(canvas, quality);
      }
      if (dataUrlBytes(out) <= target) break;
      // noisy photos and the JPEG fallback may still be too heavy: shrink and retry
      if (Math.max(w, h) <= 300) break;
      w = Math.max(1, Math.round(w * 0.75));
      h = Math.max(1, Math.round(h * 0.75));
    }
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
    reader.readAsDataURL(file);
  });
}

const isGifFile = (file) => (file.type || '').toLowerCase() === 'image/gif' || /\.gif$/i.test(file.name || '');
const isVideoFile = (file) => (file.type || '').toLowerCase().startsWith('video/') || /\.(mp4|webm)$/i.test(file.name || '');

async function attachmentFromFile(file) {
  const mime = (file.type || '').toLowerCase();
  if (isGifFile(file)) {
    if (file.size > MAX_GIF) throw new Error('GIF слишком большой, максимум 4 МБ.');
    return { type: 'gif', name: file.name || '', data: await readDataUrl(file) };
  }
  if (isVideoFile(file)) {
    if (!['video/mp4', 'video/webm'].includes(mime)) throw new Error('Поддерживаются видео MP4 и WebM.');
    if (file.size > MAX_VIDEO) throw new Error('Видео слишком большое, максимум 10 МБ.');
    return { type: 'video', name: file.name || '', data: await readDataUrl(file) };
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
    throw new Error('Нужна картинка JPEG, PNG, WebP, GIF или видео MP4/WebM.');
  }
  return { type: 'image', name: file.name || '', data: await compressImage(file) };
}

function mediaPayload(list) {
  return list.map((m) => (m.data ? { data: m.data } : { name: m.name }));
}

function renderMediaPreview(box, list, onChange) {
  box.replaceChildren();
  list.forEach((item, i) => {
    const thumb = el('span', 'preview-thumb' + (item.type === 'video' ? ' video' : ''));
    let node;
    if (item.type === 'video') {
      node = document.createElement('video');
      node.muted = true;
      node.preload = 'metadata';
    } else {
      node = el('img');
      node.alt = 'Предпросмотр ' + (i + 1);
    }
    node.src = item.data || item.url || '';
    node.loading = 'lazy';
    thumb.append(node);
    const remove = el('button', 'preview-remove', '×');
    remove.type = 'button';
    remove.title = 'Убрать файл ' + (i + 1);
    remove.setAttribute('aria-label', remove.title);
    remove.onclick = () => { list.splice(i, 1); onChange(); };
    thumb.append(remove);
    box.append(thumb);
  });
}

async function addAttachments(files, list) {
  let added = 0;
  for (const file of files) {
    if (list.length >= MAX_POST_IMAGES) {
      toast('Можно прикрепить не больше 6 файлов.');
      break;
    }
    if (isVideoFile(file) && list.some((x) => x.type === 'video')) {
      toast('Можно прикрепить не больше одного видео.');
      continue;
    }
    try {
      list.push(await attachmentFromFile(file));
      added++;
    } catch (e) {
      toast(e.message);
    }
  }
  return added;
}

function renderPostPreview() {
  const box = $('#postPreview');
  if (!composerPreviewOn || !box) return;
  const card = el('div', 'post post-preview-card');
  const text = $('#postText').value.trim();
  if (text) {
    const body = el('div', 'post-text markdown-body');
    body.append(renderMarkdown(text));
    card.append(body);
  }
  const media = pendingMedia
    .filter((m) => m.data || m.url)
    .map((m) => ({ url: m.data || m.url, type: m.type || 'image' }));
  if (media.length) card.append(buildMediaGrid(media, false));
  if (!text && !media.length) card.append(el('p', 'muted small', 'Здесь появится предпросмотр поста.'));
  box.replaceChildren(card);
}

function setComposerPreview(on) {
  composerPreviewOn = !!on;
  const toggle = $('#postPreviewToggle');
  toggle.textContent = composerPreviewOn ? 'редактировать' : 'предпросмотр';
  toggle.setAttribute('aria-pressed', String(composerPreviewOn));
  $('#postText').classList.toggle('hidden', composerPreviewOn);
  $('#composer .md-toolbar').classList.toggle('hidden', composerPreviewOn);
  $('#imagePreview').classList.toggle('hidden', composerPreviewOn);
  $('#postPreview').classList.toggle('hidden', !composerPreviewOn);
  renderPostPreview();
}

function updateComposer() {
  const text = $('#postText').value;
  $('#counter').textContent = text.length + ' / ' + MAX_POST;
  $('#postSubmit').disabled = !me || (!text.trim() && !pendingMedia.length);
  if (composerPreviewOn) renderPostPreview();
}

function renderPendingImages() {
  renderMediaPreview($('#imagePreview'), pendingMedia, () => {
    renderPendingImages();
    updateComposer();
  });
  $('#clearImage').classList.toggle('hidden', !pendingMedia.length);
  $('#fileLabel').textContent = pendingMedia.length
    ? pendingMedia.length + ' / ' + MAX_POST_IMAGES + ' файлов'
    : 'Прикрепить файлы (до 6)';
  if (composerPreviewOn) renderPostPreview();
}

function clearImage() {
  pendingMedia = [];
  $('#postImage').value = '';
  renderPendingImages();
  updateComposer();
}

function routeFromLocation() {
  const pathname = BASE && (location.pathname === BASE || location.pathname.startsWith(BASE + '/'))
    ? (location.pathname.slice(BASE.length) || '/') : location.pathname;
  const m = pathname.match(/^\/u\/([^/]+)$/);
  if (m) return { tab: 'profile', username: decodeURIComponent(m[1]) };
  if (pathname === '/profile') return { tab: 'profile', username: '' };
  return { tab: 'feed', username: '' };
}

function wrapPostSelection(before, after, placeholder) {
  const ta = $('#postText');
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const selected = ta.value.slice(start, end) || placeholder;
  ta.setRangeText(before + selected + after, start, end, 'select');
  ta.focus();
  updateComposer();
}

function prefixPostLines(prefix, placeholder) {
  const ta = $('#postText');
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const block = ta.value.slice(start, end) || placeholder;
  const next = block.split('\n').map((line) => prefix + line).join('\n');
  ta.setRangeText(next, start, end, 'select');
  ta.focus();
  updateComposer();
}

function insertPostLink() {
  const ta = $('#postText');
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const label = ta.value.slice(start, end) || 'текст';
  const url = 'https://';
  ta.setRangeText('[' + label + '](' + url + ')', start, end, 'end');
  const urlStart = start + label.length + 3;
  ta.setSelectionRange(urlStart, urlStart + url.length);
  ta.focus();
  updateComposer();
}

function initComposerToolbar() {
  document.querySelectorAll('.md-toolbar button[data-md]').forEach((btn) => {
    btn.onclick = () => {
      const mode = btn.dataset.md;
      if (mode === 'bold') wrapPostSelection('**', '**', 'жирный');
      else if (mode === 'italic') wrapPostSelection('*', '*', 'курсив');
      else if (mode === 'link') insertPostLink();
      else if (mode === 'quote') prefixPostLines('> ', 'цитата');
      else if (mode === 'list') prefixPostLines('- ', 'пункт');
      else if (mode === 'code') {
        const ta = $('#postText');
        const selected = ta.value.slice(ta.selectionStart, ta.selectionEnd) || 'код';
        if (selected.includes('\n')) wrapPostSelection('```\n', '\n```', selected);
        else wrapPostSelection('`', '`', 'код');
      }
    };
  });
}

function syncWallpaper() {
  const layer = $('.wallpaper');
  if (!layer) return;
  const vv = window.visualViewport;
  const width = vv ? vv.width : window.innerWidth;
  const height = vv ? vv.height : window.innerHeight;
  const left = vv ? vv.offsetLeft : 0;
  const top = vv ? vv.offsetTop : 0;
  layer.style.width = width + 'px';
  layer.style.height = height + 'px';
  layer.style.left = left + 'px';
  layer.style.top = top + 'px';
}

function watchWallpaper() {
  syncWallpaper();
  window.addEventListener('resize', syncWallpaper);
  if (window.visualViewport) {
    visualViewport.addEventListener('resize', syncWallpaper);
    visualViewport.addEventListener('scroll', syncWallpaper);
  }
}

let lastSharedLook = JSON.stringify(readSharedLook() || {});
function watchSharedLook() {
  setInterval(() => {
    const shared = readSharedLook() || {};
    const cur = JSON.stringify(shared);
    if (cur === lastSharedLook) return;
    lastSharedLook = cur;
    look = loadLook();
    initTheme();
    applyLook().then(() => {
      const panel = $('#appearance');
      if (panel && !panel.classList.contains('hidden')) fillAppearance();
    });
  }, 1500);
}

// Phase 2: palette persistence in shared PostgreSQL. Client wins; server never
// forces. 7 color keys synced; wallpaper/obyi stay local, not in PG.
const SYNC_KEYS = ['bg', 'fg', 'card', 'border', 'muted', 'accent', 'accent-fg'];
function currentScheme() {
  const cs = getComputedStyle(document.documentElement);
  const out = {};
  for (const k of SYNC_KEYS) {
    const v = ((look.colors && look.colors[k]) || cs.getPropertyValue('--' + k).trim() || '').trim();
    if (v) out[k] = v;
  }
  return out;
}
async function pushColorScheme() {
  if (!token) return;
  try {
    const scheme = currentScheme();
    const hasManual = Object.keys(look.colors || {}).some((k) => SYNC_KEYS.includes(k));
    await api('/api/prefs/color-scheme', {
      method: 'PUT',
      body: { scheme, auto: look.auto !== false, source: hasManual ? 'manual' : 'auto' }
    });
  } catch (_) { /* offline / not ready; local still wins */ }
}
async function syncColorSchemeFromServer() {
  if (!token) return;
  try {
    const data = await api('/api/prefs/color-scheme');
    const local = (look.colors && typeof look.colors === 'object') ? look.colors : {};
    const server = (data && data.scheme && typeof data.scheme === 'object') ? data.scheme : {};
    const serverHas = Object.keys(server).some((k) => SYNC_KEYS.includes(k));
    const localHas = Object.keys(local).some((k) => SYNC_KEYS.includes(k));
    // client wins: local explicitly-set keys override server; fill missing from server
    look.colors = { ...server, ...local };
    if (data && typeof data.auto === 'boolean') look.auto = data.auto;
    saveLook();
    await applyLook();
    // one-time migration: server empty + we have local palette -> push it up
    if (!serverHas && localHas) await pushColorScheme();
  } catch (_) { /* keep local; offline */ }
}

// Phase 4: feed width persistence/sync. Client wins: a width explicitly set in
// this browser overrides the server; otherwise the server value is adopted.
async function pushPostWidth() {
  if (!token) return;
  try {
    await api('/api/prefs/post-width', { method: 'PUT', body: { width: normalizePostWidth(look.postWidth) } });
  } catch (_) { /* offline / not ready; local still wins */ }
}
async function syncPostWidthFromServer() {
  if (!token) return;
  try {
    const data = await api('/api/prefs/post-width');
    let raw = {};
    try { raw = JSON.parse(localStorage.getItem(LOOK_KEY) || '{}'); } catch (_) {}
    const localSet = typeof raw.postWidth === 'string';
    const serverSet = data && data.source === 'server' && typeof data.width === 'string';
    if (localSet) {
      look.postWidth = normalizePostWidth(raw.postWidth);
      if (serverSet && data.width !== look.postWidth) void pushPostWidth(); // local wins, migrate up
    } else if (serverSet) {
      look.postWidth = normalizePostWidth(data.width);
    }
    try { localStorage.setItem(LOOK_KEY, JSON.stringify(look)); } catch (_) {}
    await applyLook();
  } catch (_) { /* keep local; offline */ }
}

// Phase 3: notifications (bell + panel + global mute switch).
let notifData = { items: [], unread: 0, muted: false };
function renderNotifList() {
  const host = $('#notifList');
  if (!host) return;
  host.replaceChildren();
  if (!notifData.items.length) {
    host.append(el('p', 'muted small', 'пока нет уведомлений'));
    return;
  }
  for (const n of notifData.items) {
    const it = el('div', 'notif-item' + (n.read ? '' : ' unread'));
    const what = n.type === 'warn' ? 'предупреждение' : (n.type === 'mention' ? 'упоминание' : n.type);
    it.append(el('div', '', what + (n.fromName ? ' - ' + n.fromName : '')));
    if (n.text) it.append(el('div', 'muted small', n.text));
    const meta = el('div', 'notif-meta', formatTime(n.createdAt));
    it.append(meta);
    host.append(it);
  }
}
async function loadNotifications() {
  if (!me) return;
  try {
    notifData = await api('/api/notifications');
    const btn = $('#notifBtn');
    if (btn) btn.classList.remove('hidden');
    const count = $('#notifCount');
    if (count) {
      count.textContent = String(notifData.unread || 0);
      count.classList.toggle('hidden', !notifData.unread);
    }
    const muted = $('#notifMuted');
    if (muted) muted.checked = !!notifData.muted;
    renderNotifList();
  } catch (_) { /* offline */ }
}
async function markNotificationsRead() {
  if (!notifData.unread) return;
  try {
    await api('/api/notifications/read', { method: 'POST', body: {} });
    notifData.items.forEach((n) => { n.read = true; });
    notifData.unread = 0;
    const count = $('#notifCount');
    if (count) count.classList.add('hidden');
    renderNotifList();
  } catch (_) { /* ignore */ }
}
function initNotifications() {
  const btn = $('#notifBtn');
  const panel = $('#notifPanel');
  if (!btn || !panel) return;
  btn.onclick = () => {
    panel.classList.toggle('hidden');
    if (!panel.classList.contains('hidden')) {
      renderNotifList();
      void markNotificationsRead();
    }
  };
  const close = $('#notifClose');
  if (close) close.onclick = () => panel.classList.add('hidden');
  const muted = $('#notifMuted');
  if (muted) muted.onchange = async () => {
    try {
      await api('/api/notifications/settings', { method: 'PUT', body: { muted: muted.checked } });
      toast(muted.checked ? 'уведомления отключены' : 'уведомления включены');
    } catch (e) { toast(e.message); }
  };
  if (me) loadNotifications();
}

// Phase 3: report dialog. Text + acknowledgement are required and re-checked
// server-side every time; the block warning is always visible.
let reportTarget = null;
function openReport(targetType, targetId, targetUserId) {
  if (!me) return toast('Сначала войдите через Tasks.');
  reportTarget = { targetType, targetId, targetUserId: targetUserId || '' };
  const reason = $('#reportReason');
  const text = $('#reportText');
  const confirm = $('#reportConfirm');
  if (reason) reason.value = '';
  if (text) text.value = '';
  if (confirm) confirm.checked = false;
  $('#reportModal').classList.remove('hidden');
}
function closeReport() {
  $('#reportModal').classList.add('hidden');
  reportTarget = null;
}
function reportLink(targetType, targetId, targetUserId) {
  const b = el('button', 'link-btn report-btn', 'пожаловаться');
  b.onclick = () => openReport(targetType, targetId, targetUserId);
  return b;
}
function initReports() {
  const modal = $('#reportModal');
  if (!modal) return;
  const close = () => closeReport();
  $('#reportClose').onclick = close;
  $('#reportCancel').onclick = close;
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  $('#reportSend').onclick = async () => {
    if (!reportTarget) return;
    const reason = $('#reportReason').value;
    const text = $('#reportText').value.trim();
    const confirm = $('#reportConfirm').checked;
    if (!reason) return toast('Выберите причину.');
    if (!text) return toast('Опишите нарушение.');
    if (!confirm) return toast('Подтвердите добросовестность жалобы.');
    const btn = $('#reportSend');
    btn.disabled = true;
    try {
      await api('/api/reports', {
        method: 'POST',
        body: { ...reportTarget, reason, text, confirm: true }
      });
      toast('Жалоба отправлена модерации.');
      close();
    } catch (e) {
      toast(e.message);
    } finally { btn.disabled = false; }
  };
}

async function init() {
  initTheme();
  watchWallpaper();
  await applyLook();
  watchSharedLook();
  initAppearance();
  initMarkdown();
  initComposerToolbar();
  initImageViewer();

  const code = new URLSearchParams(location.search).get('code');
  if (code) {
    try {
      const r = await api('/api/auth/exchange', { method: 'POST', body: { code } });
      token = r.token;
      localStorage.setItem(KEY, token);
      history.replaceState({}, '', location.pathname);
    } catch (e) {
      toast(e.message);
    }
  }

  if (token) {
    try {
      const r = await api('/api/me');
      me = r.profile;
    } catch (_) {
      token = '';
      me = null;
      localStorage.removeItem(KEY);
    }
  }

  if (token) await syncColorSchemeFromServer(); // Phase 2: pull server palette + one-time migration
  if (token) await syncPostWidthFromServer(); // Phase 4: pull/seed feed width

  $('#loginBox').classList.toggle('hidden', !!me);
  $('#layout').classList.toggle('hidden', !me);
  $('#loginLink').href = TASKS + '/sp-login.html?back=' + encodeURIComponent(location.origin + BASE + '/');
  renderUser();

  // Phase 3: seed search from URL (?q= / ?tag=) and wire the header form.
  const initialParams = new URLSearchParams(location.search);
  feedQuery = (initialParams.get('q') || '').trim();
  feedTag = (initialParams.get('tag') || '').trim();
  const searchInput = $('#feedSearchInput');
  if (searchInput) searchInput.value = feedQuery;
  const searchForm = $('#feedSearch');
  if (searchForm) searchForm.onsubmit = (e) => {
    e.preventDefault();
    applyFeedSearch(searchInput ? searchInput.value : '', '');
  };
  initNotifications();
  initReports();

  $('#brandLink').onclick = (e) => {
    e.preventDefault();
    profileEditing = false;
    setTab('feed', '');
  };
  document.querySelectorAll('nav a[data-tab]').forEach((a) => {
    a.onclick = (e) => {
      e.preventDefault();
      profileEditing = false;
      setTab(a.dataset.tab, '');
    };
  });
  window.addEventListener('popstate', () => {
    const r = routeFromLocation();
    setTab(r.tab, r.username);
  });

  $('#postText').addEventListener('input', updateComposer);
  $('#postImage').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    if (await addAttachments(files, pendingMedia)) {
      renderPendingImages();
      updateComposer();
    }
  });
  $('#clearImage').onclick = clearImage;
  $('#postPreviewToggle').onclick = () => setComposerPreview(!composerPreviewOn);

  const composer = $('#composer');
  composer.addEventListener('dragover', (e) => {
    if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    e.preventDefault();
    composer.classList.add('dragging');
  });
  composer.addEventListener('dragleave', () => composer.classList.remove('dragging'));
  composer.addEventListener('drop', async (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    composer.classList.remove('dragging');
    if (await addAttachments(Array.from(e.dataTransfer.files), pendingMedia)) {
      renderPendingImages();
      updateComposer();
    }
  });
  $('#postText').addEventListener('paste', async (e) => {
    const files = Array.from(e.clipboardData?.items || [])
      .filter((x) => x.kind === 'file')
      .map((x) => x.getAsFile())
      .filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    if (await addAttachments(files, pendingMedia)) {
      renderPendingImages();
      updateComposer();
    }
  });

  composer.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!me) return toast('Сначала войдите через Tasks.');
    const text = $('#postText').value.trim();
    if (!text && !pendingMedia.length) return;
    try {
      await api('/api/posts', { method: 'POST', body: {
        text,
        media: mediaPayload(pendingMedia)
      } });
      $('#postText').value = '';
      clearImage();
      setComposerPreview(false);
      loadPosts();
    } catch (err) {
      toast(err.message);
    }
  });

  const route = routeFromLocation();
  setTab(route.tab, route.username);
}

init();
setInterval(function () {
  const y = Math.max(new Date().getFullYear(), 2026);
  if (profileYearAuto && y !== profileYear && currentProfile) {
    profileYear = y;
    renderProfile(currentProfile);
  }
}, 60000);
