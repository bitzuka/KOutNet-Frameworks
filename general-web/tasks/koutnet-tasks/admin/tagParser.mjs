// KoutNet SP custom tag/mention parser (Phase 3a).
// User-defined syntax (non-standard, implemented as intended):
//   #ОбычныйХэштег                 ordinary hashtag
//   @nick                          mention
//   #!@nick <TextTag>              '!' separates '#' from '@' so a mention can
//                                  live inside a tag; mention is INCLUDED in
//                                  the tag; tag is linked to the TEXT, not the
//                                  mention, at render time.
//   @123 #ОнТупой                  correct without space: mention + tag on text
//   #!@123 <Он тупой>              INVALID (space) -> not one tag
// Boundary: tag runs from the mention (included) to end of ordinary tag, up to
// whitespace. Nothing inside a tag may be a space.
// Tag-allowed chars: A-Za-z 0-9 А-Яа-я  ! @ # $ % ^ & * ( ) _ + = - < >
// (and the '!' '#' '@' we use structurally). Space always terminates.

const CYR = '\\u0400-\\u04FF';                 // Cyrillic (Аа-Яя + etc.)
const TAGCH = `A-Za-z0-9${CYR}!@#$%^&*()_+=\\-<>`; // allowed inside a tag (no space)
const NICK = `A-Za-z0-9_${CYR}.\\-`;            // conservative nick charset

const TAG_RE = new RegExp(`#(!?@?[${TAGCH}]+)`, 'g');           // a #tag token
const MENTION_RE = new RegExp(`@([${NICK}]+)`, 'g');            // @nick token
const NICK_RE = new RegExp(`^[${NICK}]+$`);                     // full-nick validation

// Is a candidate tag body valid per allowed chars (non-empty, no space)?
const VALID_TAG_RE = new RegExp(`^[${TAGCH}]+$`);

export function validTag(text) {
  return typeof text === 'string' && text.length > 0 && VALID_TAG_RE.test(text);
}

export function validNick(nick) {
  return typeof nick === 'string' && nick.length > 0 && NICK_RE.test(nick);
}

// Split a tag body into { mention: nick|null, text: tagText } per syntax.
function splitTag(body) {
  let rest = body;
  let mention = null;
  // '#!@nick' : '!' separator then '@nick'. Also tolerate '#@nick'.
  let m = null;
  if (rest.startsWith('!@')) { m = rest.slice(2); }
  else if (rest.startsWith('@')) { m = rest.slice(1); }
  if (m !== null) {
    // nick = longest leading nick chars; tag text follows after nick
    const mm = new RegExp(`^([${NICK}]+)`).exec(m);
    if (mm) {
      mention = mm[1];
      rest = m.slice(mm[1].length);
    } else {
      rest = m;
    }
  }
  // strip a leading '!' remnant
  if (rest.startsWith('!')) rest = rest.slice(1);
  return { mention, text: rest };
}

// Parse text -> tokens. token = {type:'text',value} | {type:'tag',raw,text,mention}
//                              | {type:'mention',nick}
export function parseTags(input) {
  const s = String(input ?? '');
  const tokens = [];
  const tags = [];
  const mentions = new Set();
  let last = 0;

  // collect tag spans first (tags own their inner @nick; don't double-count it)
  const spans = [];
  TAG_RE.lastIndex = 0;
  let t;
  while ((t = TAG_RE.exec(s)) !== null) {
    const body = t[1];
    if (!validTag(body)) continue;
    const { mention, text } = splitTag(body);
    const tag = { type: 'tag', raw: '#' + body, text, mention: mention && validNick(mention) ? mention : null };
    spans.push({ start: t.index, end: t.index + t[0].length, tag });
    tags.push(tag);
    if (tag.mention) mentions.add(tag.mention);
  }

  // standalone mentions not inside a tag span
  const inside = (pos) => spans.some((sp) => pos >= sp.start && pos < sp.end);
  const mentionTokens = [];
  MENTION_RE.lastIndex = 0;
  let m;
  while ((m = MENTION_RE.exec(s)) !== null) {
    if (inside(m.index)) continue;
    if (!validNick(m[1])) continue;
    mentionTokens.push({ start: m.index, end: m.index + m[0].length, nick: m[1] });
    mentions.add(m[1]);
  }

  // merge spans + mentions in order
  const events = [
    ...spans.map((sp) => ({ ...sp, kind: 'tag' })),
    ...mentionTokens.map((mt) => ({ ...mt, kind: 'mention' }))
  ].sort((a, b) => a.start - b.start);

  for (const ev of events) {
    if (ev.start < last) continue;                 // no overlaps
    if (ev.start > last) tokens.push({ type: 'text', value: s.slice(last, ev.start) });
    if (ev.kind === 'tag') tokens.push(ev.tag);
    else tokens.push({ type: 'mention', nick: ev.nick });
    last = ev.end;
  }
  if (last < s.length) tokens.push({ type: 'text', value: s.slice(last) });

  return { tokens, tags, mentions: [...mentions] };
}

// Render to safe HTML. Caller MUST sanitize result with DOMPurify + escape.
// tag -> link to tag page; mention -> link to profile; tag linked to TEXT.
const esc = (x) => String(x).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function renderTagsHtml(input, { tagBase = '/tag/', profileBase = '/@', renderText = (x) => esc(x) } = {}) {
  const { tokens } = parseTags(input);
  let out = '';
  for (const tok of tokens) {
    if (tok.type === 'text') { out += renderText(tok.value); continue; }
    if (tok.type === 'mention') {
      const n = esc(tok.nick);
      out += `<a class="mention" href="${esc(profileBase)}${n}">@${n}</a>`;
      continue;
    }
    // tag
    let inner = '';
    if (tok.mention) inner += `<a class="tag-mention" href="${esc(profileBase)}${esc(tok.mention)}">@${esc(tok.mention)}</a>`;
    const label = esc(tok.text);
    inner += `<a class="tag-text" href="${esc(tagBase)}${encodeURIComponent(tok.text)}">${label}</a>`;
    out += `<span class="tag">#${tok.mention ? '!' : ''}${inner}</span>`;
  }
  return out;
}

export default { parseTags, renderTagsHtml, validTag, validNick };
