/**
 * Scoop212 — Cloudflare Worker
 *  - sert les fichiers statiques du site (assets)
 *  - cron (scheduled) : flux RSS -> Gemini FR/EN/AR -> commit GitHub (data/posts/*.json)
 *
 * Secrets à définir dans Cloudflare → Worker lefil-site → Settings → Variables and Secrets :
 *   GEMINI_API_KEY   (obligatoire) clé Google AI Studio — seul fournisseur IA (modèles de secours inclus)
 *   GITHUB_TOKEN     (obligatoire) fine-grained PAT sur aimanelahroussi-wq/lefil-site, Contents: Read and write
 *   CRON_KEY         (optionnel) mot de passe pour déclencher à la main : /__cron?key=CRON_KEY
 *   ADMIN_PASSWORD   (obligatoire pour admin.html) mot de passe de connexion à l'admin (cookie de session signé 12 h)
 *   TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID (optionnel) alertes + approbation des articles (boutons Publier / Rejeter)
 *   TELEGRAM_WEBHOOK_SECRET (optionnel) secret du webhook Telegram (défaut : dérivé de CRON_KEY)
 *   FIRECRAWL_API_KEY   (optionnel) clé firecrawl.dev — scrape complet de la page source avant Gemini (meilleur texte d'entrée)
 *   Publication manuelle uniquement : aucun article n'est publié sans validation explicite (Publier / Rejeter) — l'auto-publication a été retirée
 *   Le webhook Telegram est enregistré automatiquement par le cron ; manuel : GET /__telegram?key=CRON_KEY&set=1
 *   X_ACCESS_TOKEN   (optionnel) token OAuth2 user (write) pour poster sur X
 *   FB_PAGE_TOKEN + FB_PAGE_ID (optionnel) Page Facebook (feed)
 *   IG_BUSINESS_ID   (optionnel) compte Instagram Business lié à la Page (réutilise FB_PAGE_TOKEN)
 * Contrôle manuel : data/control.json { "paused": false, "runRequest": "<ISO>" } (géré par admin.html)
 * État social : data/social.json (max 1 post/heure/plateforme, alternance FR/AR)
 * Variables optionnelles :
 *   GITHUB_REPO      défaut : aimanelahroussi-wq/lefil-site
 *   GEMINI_MODEL     défaut : gemini-3.5-flash-lite
 *   GEMINI_VISION_MODEL défaut : gemini-2.5-flash-lite (filtre anti-logo/texte des images de secours)
 */

import { TEAM_NAMES_AR } from './team-names-ar.js';

const DEFAULT_REPO = 'aimanelahroussi-wq/lefil-site';
const GITHUB_BRANCH = 'main';
const UA = 'Mozilla/5.0 (compatible; Scoop212Bot/1.0; +https://github.com/aimanelahroussi-wq/lefil-site)';
const LANGS = ['fr', 'en', 'ar'];
const CATEGORIES = ['CULTURE', 'SPORT', 'ÉCONOMIE'];

const MAX_AGE_HOURS = 24;          // âge max d'un article source
const FRESH_SLOT_MIN = 15;         // liste fraîche envoyée toutes les 15 min (sélection manuelle uniquement)
const FRESH_TOP_N = 15;            // nombre d'articles proposés dans la liste fraîche
const IMAGE_CANDIDATES_MAX = 12;   // max d'images candidates téléchargées/vérifiées par article
const IMAGE_VISION_MAX = 6;        // max de candidats notés par la vision (on garde le meilleur)
const IMG_MIN_W = 800;             // largeur min de l'image (px)
const IMG_MIN_H = 400;             // hauteur min de l'image (px)
const IMG_MIN_RATIO = 1.25;        // ratio largeur/hauteur min (paysage)
const IMG_MAX_RATIO = 2.1;         // ratio largeur/hauteur max
const IMG_MIN_BYTES = 15000;       // taille min du fichier
const IMG_MAX_BYTES = 1250000;     // taille max du fichier (stocké dans le repo)
const IMG_GRADE_MIN = 75;          // note de pertinence vision minimale
const IMG_GRADE_FAST = 90;         // au-dessus, on s'arrête au premier candidat
const SITE_URL = 'https://lefil-site.aimanelahroussi.workers.dev';
const IMG_CARDS_BASE = SITE_URL + '/assets/img/cards/';
const PILLAR_CARD = { maroc: 'card-maroc.jpg', football: 'card-football.jpg', economie: 'card-economie.jpg', afrique: 'card-afrique.jpg', intl: 'card-intl.jpg' };
const DEFAULT_IMAGE = IMG_CARDS_BASE + 'card-maroc.jpg'; // visuel de marque Scoop212 (remplace l'ancien placeholder)
const ALERT_AFTER = 3;             // échecs consécutifs avant alerte Telegram
const SOCIAL_MAX_PER_HOUR = 1;     // max 1 post / heure / plateforme
const SOCIAL_PLATFORMS = ['x', 'facebook', 'instagram'];

/* ================= texte ================= */
function stripAccents(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function normTitle(s) {
  return stripAccents(s).toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ').trim();
}
function slugify(s) {
  return stripAccents(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56)
    .replace(/-+$/g, '');
}
async function sha1Hex(s) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(String(s)));
  let out = '';
  for (const b of new Uint8Array(buf)) out += b.toString(16).padStart(2, '0');
  return out;
}
function toBase64(str) {
  const bytes = new TextEncoder().encode(String(str));
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
function fromBase64(b64) {
  const bin = atob(String(b64 || '').replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(parseInt(n, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}
function stripHtml(html) {
  return decodeEntities(String(html || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<(script|style|iframe)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}
function cleanTitle(s) {
  return stripHtml(s).replace(/\s+/g, ' ').trim();
}
function extractArticleText(html) {
  const clean = String(html || '')
    .replace(/<(script|style|noscript|svg|header|footer|nav|aside|form|figure)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const seen = new Set();
  const paras = [];
  for (const m of clean.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) {
    const t = stripHtml(m[1]);
    if (t.length < 60) continue;
    if (/[{}]|font-|function\s*\(|window\.|@media|cookie|newsletter|abonnez-vous|déjà abonné|deja abonne|lisez aussi|sur le même sujet|partager|share on|sign up|sauvegarder un article|consulter sur tous vos appareils|connectez-vous pour/i.test(t)) continue;
    const k = t.slice(0, 80).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    paras.push(t);
  }
  return paras.join('\n\n').slice(0, 9000);
}
function extractPageImage(html) {
  const clean = String(html || '');
  const tags = clean.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const k = /(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag);
    const v = /content\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (k && v && /^(og:image(?::url)?|twitter:image(?::src)?|image)$/i.test(k[1].trim())) {
      return decodeEntities(v[1]).trim();
    }
  }
  // JSON-LD (schema.org NewsArticle/Article) : "image": "..." | ["..."] | { "@type":"ImageObject", "url":"..." }
  for (const m of clean.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const block = m[1];
    const jm = /"image"\s*:\s*(?:\{|\[)?\s*(?:[^,}\]]*?"(?:url|contentUrl|thumbnailUrl)"\s*:\s*)?"(https?:\\?\/\\?\/[^"]+?\.(?:jpe?g|png|webp)(?:\?[^"]*)?)"/i.exec(block);
    if (jm) return decodeEntities(jm[1].replace(/\\\//g, '/')).trim();
  }
  const im = clean.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (im) return decodeEntities(im[1]);
  return '';
}
function isValidImage(u) {
  if (!/^https?:\/\//i.test(u)) return false;
  if (/\.(?:svg|gif|ico)(\?|$)/i.test(u)) return false;
  if (/1x1|pixel|tracker|favicon|sprite|placeholder|doubleclick|adserver/i.test(u)) return false;
  if (/(?:^|[\/_.-])(?:logo|default[_-]?img|default[_-]?image|no[_-]?image|blank)(?:[\/_.-]|$)/i.test(u)) return false;
  return true;
}
function resolveImageUrl(rel, base) {
  try {
    const x = new URL(decodeEntities(String(rel || '')).trim(), base || undefined);
    if (x.protocol !== 'http:' && x.protocol !== 'https:') return '';
    return x.href;
  } catch (e) { return ''; }
}

/* ================= image engine v2 : pré-filtres, dimensions, vision notée ================= */
const IMG_BLOCK_HOST_RE = /(?:gettyimages|shutterstock|alamy|dreamstime|123rf|istockphoto|depositphotos|vecteezy|freepik|pinterest|pinimg|facebook\.com|fbcdn\.net|instagram\.com|cdninstagram\.com|twimg\.com|ytimg\.com|lookaside\.fbsbx\.com|tiktokcdn|snapchat|gstatic\.com|encrypted-tbn|placehold\.co|placeimg|via\.placeholder)/i;
const IMG_BLOCK_PATH_RE = /(?:ai[-_]?generated|placeholder|placehold|no[-_]?image|default[-_]?(?:img|image)|sprite|favicon|watermark|shutterstock|gettyimages|alamy|dreamstime|123rf)/i;
const IMG_BLOCK_EXT_RE = /\.(?:svg|gif|ico)(?:\?|#|$)/i;
const PILLAR_LABEL = { maroc: 'Maroc', football: 'Football', economie: 'Économie', afrique: 'Afrique', intl: 'International' };
function pillarOf(it) { return (it && (it.pillar || feedPillar(it.feed))) || 'maroc'; }
function cardImageFor(it) { return IMG_CARDS_BASE + (PILLAR_CARD[pillarOf(it)] || PILLAR_CARD.maroc); }
function isCardImage(u) { return /\/assets\/img\/cards\/card-[a-z]+\.jpg(?:\?|$)/.test(String(u || '')); }
async function downloadImage(url) {
  if (!isValidImage(url)) return null;
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
      headers: { 'User-Agent': UA, 'Accept': 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.5' }
    });
    if (!res.ok) return null;
    let mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (mime === 'image/jpg') mime = 'image/jpeg';
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) return null;
    const len = parseInt(res.headers.get('content-length') || '0', 10);
    if (len > IMG_MAX_BYTES) return null;
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength < IMG_MIN_BYTES || bytes.byteLength > IMG_MAX_BYTES) return null;
    const dims = imageDims(bytes);
    if (!dims) return null;
    if (dims.mime && dims.mime !== mime) mime = dims.mime;
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) return null;
    return { mime, bytes, width: dims.width, height: dims.height };
  } catch (e) { return null; }
}
/* Lit largeur/hauteur depuis l'en-tête du fichier (JPEG SOF, PNG IHDR, WebP VP8/VP8L/VP8X). */
function imageDims(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const len = b.length;
  if (len >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) {
    const dv = new DataView(b.buffer, b.byteOffset, 24);
    return { mime: 'image/png', width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  if (len >= 4 && b[0] === 0xFF && b[1] === 0xD8) {
    let i = 2;
    while (i + 9 < len) {
      if (b[i] !== 0xFF) { i++; continue; }
      let m = b[i + 1];
      while (m === 0xFF && i + 2 < len) { i++; m = b[i + 1]; }
      if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
      if (m === 0xD9 || m === 0xDA) break;
      const segLen = (b[i + 2] << 8) | b[i + 3];
      if (segLen < 2) break;
      if ((m >= 0xC0 && m <= 0xC3) || (m >= 0xC5 && m <= 0xC7) || (m >= 0xC9 && m <= 0xCB) || (m >= 0xCD && m <= 0xCF)) {
        if (i + 9 <= len) {
          const h = (b[i + 5] << 8) | b[i + 6];
          const w = (b[i + 7] << 8) | b[i + 8];
          return { mime: 'image/jpeg', width: w, height: h };
        }
        break;
      }
      i += 2 + segLen;
    }
    return null;
  }
  if (len >= 30 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (chunk === 'VP8X') {
      const w = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
      const h = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
      return { mime: 'image/webp', width: w, height: h };
    }
    if (chunk === 'VP8 ') {
      const w = (b[26] | (b[27] << 8)) & 0x3FFF;
      const h = (b[28] | (b[29] << 8)) & 0x3FFF;
      return { mime: 'image/webp', width: w, height: h };
    }
    if (chunk === 'VP8L') {
      const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
      const w = (bits & 0x3FFF) + 1;
      const h = ((bits >> 14) & 0x3FFF) + 1;
      return { mime: 'image/webp', width: w, height: h };
    }
  }
  return null;
}
function imageTechOk(info) {
  if (!info) return false;
  if (!(info.width >= IMG_MIN_W && info.height >= IMG_MIN_H)) return false;
  const ratio = info.width / info.height;
  return ratio >= IMG_MIN_RATIO && ratio <= IMG_MAX_RATIO;
}
async function sha256Hex(buf) {
  const sig = await crypto.subtle.digest('SHA-256', buf);
  let out = '';
  for (const b of new Uint8Array(sig)) out += b.toString(16).padStart(2, '0');
  return out;
}
function imageKey(u) {
  try {
    const x = new URL(String(u || '').trim());
    return (x.hostname.replace(/^www\./, '') + x.pathname).toLowerCase();
  } catch (e) { return String(u || '').toLowerCase(); }
}
/* Pré-filtre d'URL : stock/watermark, réseaux sociaux, logos, tailles trop petites, déjà utilisée. */
function imagePrecheck(u, used) {
  const s = String(u || '').trim();
  if (!/^https?:\/\//i.test(s)) return { ok: false, reason: 'url invalide' };
  if (IMG_BLOCK_EXT_RE.test(s)) return { ok: false, reason: 'format refusé' };
  if (!isValidImage(s)) return { ok: false, reason: 'url générique' };
  let host = '';
  try { host = new URL(s).hostname.toLowerCase(); } catch (e) { return { ok: false, reason: 'hôte illisible' }; }
  if (IMG_BLOCK_HOST_RE.test(host)) return { ok: false, reason: 'stock/réseau social (' + host + ')' };
  if (IMG_BLOCK_PATH_RE.test(s)) return { ok: false, reason: 'logo/placeholder/IA' };
  let hintW = 0, hintH = 0;
  try {
    const sp = new URL(s).searchParams;
    for (const k of ['w', 'width', 'wid']) { const v = parseInt(sp.get(k) || '', 10); if (v > 0) hintW = Math.max(hintW, v); }
    for (const k of ['h', 'height', 'hei']) { const v = parseInt(sp.get(k) || '', 10); if (v > 0) hintH = Math.max(hintH, v); }
  } catch (e) {}
  if (hintW && hintW < 600) return { ok: false, reason: 'petite (' + hintW + 'px)' };
  if (hintH && hintH < 320) return { ok: false, reason: 'petite (' + hintH + 'px)' };
  const key = imageKey(s);
  if (used && used[key]) return { ok: false, reason: 'déjà utilisée' };
  return { ok: true, reason: '' };
}
function bytesToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
function visionModels(env) {
  const list = [];
  const pref = env.GEMINI_VISION_MODEL || 'gemini-3.5-flash-lite';
  list.push(pref);
  for (const m of ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.5-flash-lite']) {
    if (!list.includes(m)) list.push(m);
  }
  return list.slice(0, 3);
}
/* Sujet de l'article transmis au contrôle vision (titres FR + EN + AR). */
function imageTopic(it, stories) {
  const titles = [];
  for (const lang of ['fr', 'en', 'ar']) {
    const st = (stories || []).find((s) => s.lang === lang);
    if (st && st.title) titles.push(String(st.title));
  }
  if (!titles.length && stories && stories[0] && stories[0].title) titles.push(String(stories[0].title));
  if (it && it.title) {
    const n = stripAccents(it.title).toLowerCase();
    if (!titles.some((t) => stripAccents(t).toLowerCase() === n)) titles.push(String(it.title));
  }
  return [...new Set(titles)].join(' | ').slice(0, 320);
}
/* Notation vision : pertinence 0-100 + texte/logo + capture + collage (JSON strict). */
async function gradeImageVision(env, img, topic) {
  const prompt = 'You moderate images for a news website.\n'
    + 'Headline(s): ' + (topic ? '"' + topic + '"' : '(unknown)') + '\n'
    + 'Look at the image carefully and reply with ONLY a JSON object, no markdown, no extra text:\n'
    + '{"subject": <integer 0-100>, "text": <boolean>, "screenshot": <boolean>, "collage": <boolean>}\n'
    + 'subject = how clearly the image shows the specific person, team, club, place, event, organisation, flag, trophy, stadium or thing the headline is about. 100 = directly shows the subject; 60 = loosely related; 0 = unrelated (random animal, landscape, generic stock photo, wrong person).\n'
    + 'text = true if ANY visible lettering, logo, watermark, corner bug, caption bar, title card, graphic overlay, banner or social-media handle is present.\n'
    + 'screenshot = true if the image is a screenshot of a website, app, article, social post or video with UI/bars.\n'
    + 'collage = true if several different pictures are combined in one image.\n'
    + 'Reply with the JSON object only.';
  const bad = { ok: false, subject: 0, text: true, screenshot: true, collage: true, error: 'vision indisponible' };
  try {
    const body = {
      contents: [{ role: 'user', parts: [
        { inlineData: { mimeType: img.mime, data: bytesToBase64(img.bytes) } },
        { text: prompt }
      ] }],
      generationConfig: { temperature: 0, maxOutputTokens: 96, responseMimeType: 'application/json' }
    };
    const models = await modelCandidates(env);
    const tried = new Set();
    for (const m of [...models, ...visionModels(env)]) {
      if (!m || tried.has(m)) continue;
      tried.add(m);
      let res;
      try {
        res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(m) + ':generateContent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(45000)
        });
      } catch (e) { continue; }
      if (!res.ok) continue;
      let j;
      try { j = await res.json(); } catch (e) { continue; }
      const cand = j && j.candidates && j.candidates[0];
      const text = cand && cand.content && Array.isArray(cand.content.parts)
        ? cand.content.parts.filter((p) => p && !p.thought).map((p) => p.text || '').join('')
        : '';
      const a = text.indexOf('{');
      const b = text.lastIndexOf('}');
      if (a < 0 || b <= a) continue;
      let g;
      try { g = JSON.parse(text.slice(a, b + 1)); } catch (e) { continue; }
      if (!g || typeof g !== 'object') continue;
      let subject = Number(g.subject);
      if (!isFinite(subject)) subject = 0;
      subject = Math.max(0, Math.min(100, Math.round(subject)));
      const textFlag = g.text === true || g.text === 'true';
      const screenshot = g.screenshot === true || g.screenshot === 'true';
      const collage = g.collage === true || g.collage === 'true';
      const ok = subject >= IMG_GRADE_MIN && !textFlag && !screenshot && !collage;
      return { ok, subject, text: textFlag, screenshot, collage, model: m };
    }
  } catch (e) { /* vision indisponible */ }
  return bad;
}
/* Nom d'entité probable (pour n'interroger Wikipédia que sur des sujets nommés). */
function hasNamedEntity(title) {
  const t = String(title || '').trim();
  if (!t) return false;
  if (/[\u0600-\u06ff]/.test(t)) return t.split(/\s+/).length >= 3;
  const words = t.split(/\s+/);
  for (let i = 1; i < words.length; i++) {
    if (/^[A-ZÀ-Ý][\p{L}'’-]+$/u.test(words[i]) && words[i].length >= 3) return true;
  }
  return false;
}
function decodeBingLink(raw) {
  const s = decodeEntities(String(raw || '')).trim();
  try {
    const u = new URL(s);
    if (/(^|\.)bing\.com$/i.test(u.hostname)) {
      const real = u.searchParams.get('url');
      if (real) return real;
    }
  } catch (e) {}
  return s;
}
async function bingNewsCandidates(title) {
  const out = { pages: [], images: [] };
  try {
    const res = await fetch('https://www.bing.com/news/search?q=' + encodeURIComponent(String(title || '').slice(0, 140)) + '&format=RSS&setmkt=en-US&setlang=en', {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.8' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) return out;
    const xml = await res.text();
    for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
      const block = m[1];
      const link = decodeBingLink(getTag(block, ['link']));
      if (/^https?:\/\//i.test(link) && !out.pages.includes(link)) out.pages.push(link);
      const bi = decodeEntities(getTag(block, ['News:Image', 'image'])).trim();
      const abs = bi ? resolveImageUrl(bi.replace(/^http:\/\//i, 'https://'), 'https://www.bing.com/') : '';
      if (abs && !out.images.includes(abs)) out.images.push(abs);
      if (out.pages.length >= 3 && out.images.length >= 2) break;
    }
  } catch (e) { /* pas de résultats */ }
  return { pages: out.pages.slice(0, 3), images: out.images.slice(0, 2) };
}
async function wikipediaImage(title) {
  const q = String(title || '').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!q) return '';
  try {
    const params = new URLSearchParams({
      action: 'query', generator: 'search', gsrsearch: q, gsrlimit: '2',
      prop: 'pageimages', piprop: 'thumbnail|original', pithumbsize: '1200',
      format: 'json', origin: '*'
    });
    const res = await fetch('https://en.wikipedia.org/w/api.php?' + params.toString(), {
      headers: { 'User-Agent': UA, 'Accept': 'application/json' },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) return '';
    const j = await res.json();
    const pages = j && j.query && j.query.pages ? Object.values(j.query.pages) : [];
    pages.sort((a, b) => (a.index || 99) - (b.index || 99));
    for (const p of pages) {
      const u = (p.thumbnail && p.thumbnail.source) || (p.original && p.original.source) || '';
      if (u && isValidImage(u) && !/\.svg(\?|$)/i.test(u)) return u;
    }
  } catch (e) { /* rien */ }
  return '';
}

/* DuckDuckGo Images — renvoie des URL d'images directement (JSON). */
async function duckduckgoImages(title) {
  const q = String(title || '').slice(0, 120);
  if (!q) return [];
  const out = [];
  try {
    const res = await fetch('https://duckduckgo.com/i.js?q=' + encodeURIComponent(q) + '&o=json', {
      headers: { 'User-Agent': UA, 'Accept': 'application/json' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) return out;
    const j = await res.json();
    const results = Array.isArray(j.results) ? j.results : [];
    for (const r of results) {
      const u = r && (r.image || r.url || r.thumbnail);
      if (u) {
        const abs = resolveImageUrl(String(u), 'https://duckduckgo.com/');
        if (abs && isValidImage(abs) && !out.includes(abs)) out.push(abs);
      }
      if (out.length >= 3) break;
    }
  } catch (e) { /* rien */ }
  return out;
}

/* Bing Images — recherche d'images classique (HTML). */
async function bingImages(title) {
  const q = String(title || '').slice(0, 120);
  if (!q) return [];
  const out = [];
  try {
    const res = await fetch('https://www.bing.com/images/search?q=' + encodeURIComponent(q) + '&form=HDRSC2&first=1&count=20', {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.8' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) return out;
    const html = await res.text();
    // m&url=... dans les métadonnées des tuiles d'images Bing
    const re = /"m"\s*:\s*\{[\s\S]*?"mediaurl"\s*:\s*"([^"]+)"[\s\S]*?\}/gi;
    let m;
    while ((m = re.exec(html)) && out.length < 4) {
      try {
        const u = decodeURIComponent(m[1].replace(/\\/g, ''));
        const abs = resolveImageUrl(u, 'https://www.bing.com/');
        if (abs && isValidImage(abs) && !out.includes(abs)) out.push(abs);
      } catch (e) {}
    }
    // fallback : src URLs directes dans  des tuiles
    if (!out.length) {
      for (const im of html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) {
        const abs = resolveImageUrl(im[1], 'https://www.bing.com/');
        if (abs && isValidImage(abs) && !out.includes(abs)) out.push(abs);
        if (out.length >= 4) break;
      }
    }
  } catch (e) { /* rien */ }
  return out;
}

/* Google Images — recherche d'images classique (HTML). */
async function googleImages(title) {
  const q = String(title || '').slice(0, 120);
  if (!q) return [];
  const out = [];
  try {
    const res = await fetch('https://www.google.com/search?q=' + encodeURIComponent(q) + '&tbm=isch&safe=off', {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.8' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) return out;
    const html = await res.text();
    // Google encode les URLs d'images dans des JSON imbriqués ou des 
    const re = /https?:\/\/[^"\\&]+\.(?:jpg|jpeg|png|webp)[^"\\&]*/gi;
    let m;
    while ((m = re.exec(html)) && out.length < 3) {
      try {
        const u = decodeEntities(m[0]).replace(/\\u0026/g, '&').replace(/\\/g, '');
        const abs = resolveImageUrl(u, 'https://www.google.com/');
        if (abs && isValidImage(abs) && !out.includes(abs)) out.push(abs);
      } catch (e) {}
    }
  } catch (e) { /* rien */ }
  return out;
}
/* Collection des candidats : page source (og:image) → couverture du même sujet (Bing News → og:image des autres médias)
   → Wikipédia (entités nommées seulement) → moteurs d'images (DDG, Bing, Google) comme simple vivier. */
async function collectImageCandidates(env, it, stories, log) {
  const urls = [];
  const seen = new Set();
  const add = (u) => {
    const abs = resolveImageUrl(u, it.link || '');
    if (!abs) return;
    const k = imageKey(abs);
    if (seen.has(k) || urls.includes(abs)) return;
    seen.add(k);
    urls.push(abs);
  };
  // 1) page source
  add(it.pageImage || '');
  if (it.image && it.image !== it.pageImage) add(it.image);
  const en = (stories || []).find((s) => s.lang === 'en');
  const fr = (stories || []).find((s) => s.lang === 'fr');
  const title = (fr && fr.title) || (en && en.title) || it.title || '';
  // 2) même sujet couvert par d'autres sites
  try {
    const b = await bingNewsCandidates(title || it.title);
    for (const u of b.images) add(u);
    const pages = (b.pages || []).slice(0, 3);
    const found = await Promise.all(pages.map(async (pageUrl) => {
      try {
        const res = await fetch(pageUrl, {
          redirect: 'follow', signal: AbortSignal.timeout(10000),
          headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.8,fr;q=0.7' }
        });
        if (!res.ok) return '';
        const html = (await res.text()).slice(0, 250000);
        return resolveImageUrl(extractPageImage(html), pageUrl);
      } catch (e) { return ''; }
    }));
    for (const u of found) if (u) add(u);
  } catch (e) {}
  // 3) Wikipédia : entités nommées uniquement
  if (hasNamedEntity(it.title || title)) {
    try { add(await wikipediaImage(title || it.title)); } catch (e) {}
  }
  // 4) moteurs d'images (vivier)
  for (const fn of [duckduckgoImages, bingImages, googleImages]) {
    try {
      const list = await fn(title || it.title);
      for (const u of list) add(u);
    } catch (e) {}
  }
  return urls.slice(0, 28);
}
/* Choisit la meilleure image : pré-filtre → téléchargement → contrôle dimensions → doublon SHA-256 → vision notée.
   Retourne { best, candidates, topic } (best = null si rien ne passe). */
async function pickBestImage(env, it, stories, used, log) {
  const topic = imageTopic(it, stories);
  const urls = await collectImageCandidates(env, it, stories, log);
  const passed = [];
  let tested = 0;
  for (const url of urls) {
    if (tested >= IMAGE_CANDIDATES_MAX) break;
    const pre = imagePrecheck(url, used);
    if (!pre.ok) {
      if (log) log('Scoop212 image ✗ ' + pre.reason + ' — ' + url.slice(0, 110));
      continue;
    }
    tested++;
    const info = await downloadImage(url);
    if (!info) { if (log) log('Scoop212 image ✗ téléchargement/taille — ' + url.slice(0, 110)); continue; }
    if (!imageTechOk(info)) { if (log) log('Scoop212 image ✗ ' + info.width + '×' + info.height + ' — ' + url.slice(0, 110)); continue; }
    const sha = await sha256Hex(info.bytes);
    if (used && (used[imageKey(url)] || used['sha:' + sha])) {
      if (log) log('Scoop212 image ✗ doublon exact — ' + url.slice(0, 110));
      continue;
    }
    const grade = await gradeImageVision(env, info, topic);
    if (log) log('Scoop212 image ' + (grade.ok ? '✓' : '✗') + ' ' + info.width + '×' + info.height + ' sujet=' + grade.subject + (grade.text ? ' texte' : '') + (grade.screenshot ? ' capture' : '') + (grade.collage ? ' collage' : '') + ' — ' + url.slice(0, 110));
    if (!grade.ok) continue;
    passed.push({ url, key: imageKey(url), sha, width: info.width, height: info.height, subject: grade.subject, verified: true, mime: info.mime, bytes: info.bytes });
    if (grade.subject >= IMG_GRADE_FAST) break;
    if (passed.length >= IMAGE_VISION_MAX) break;
  }
  passed.sort((a, b) => b.subject - a.subject);
  return { best: passed[0] || null, candidates: passed, topic };
}
/* Journal des images utilisées (data/image-log.json) : { entries: { <storyHash>: { url, key, sha, width, height, source, credit, at } } } */
async function loadImageLog(env) {
  const raw = await readRepoJson(env, 'data/image-log.json');
  if (raw && typeof raw === 'object' && raw.entries && typeof raw.entries === 'object') return raw;
  return { entries: {} };
}
function usedImagesFromLog(log, storyHash) {
  const used = {};
  const entries = (log && log.entries) || {};
  for (const [h, e] of Object.entries(entries)) {
    if (!e || h === storyHash) continue;
    if (e.key) used[e.key] = true;
    if (e.sha) used['sha:' + e.sha] = true;
  }
  return used;
}
function addImageLogEntry(log, storyHash, meta) {
  if (!log.entries) log.entries = {};
  log.entries[storyHash] = Object.assign({ at: new Date().toISOString() }, meta);
  const keys = Object.keys(log.entries);
  if (keys.length > 600) {
    keys.sort((a, b) => String(log.entries[a].at || '').localeCompare(String(log.entries[b].at || '')));
    for (const k of keys.slice(0, keys.length - 600)) delete log.entries[k];
  }
  return log;
}

function sanitizeHtml(html) {
  let out = String(html || '').trim();
  out = out.replace(/```(?:html)?/gi, '').trim();
  out = out.replace(/<(script|style|iframe|object|embed|form|input)[\s\S]*?<\/\1>/gi, '');
  out = out.replace(/<\/?(script|style|iframe|object|embed|form|input)[^>]*>/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  out = out.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  const allowed = /^(p|h2|h3|blockquote|ul|ol|li|strong|em|b|i|a|br)$/i;
  out = out.replace(/<\/?([a-z0-9]+)([^>]*)>/gi, (m, tag, attrs) => {
    if (!allowed.test(tag)) return '';
    if (/^a$/i.test(tag) && !/^<\//.test(m)) {
      const href = /href\s*=\s*["'](https?:\/\/[^"']+)["']/i.exec(attrs);
      return href ? `<a href="${href[1]}" target="_blank" rel="noopener">` : '<a>';
    }
    return /^<\//.test(m) ? `</${tag.toLowerCase()}>` : `<${tag.toLowerCase()}>`;
  });
  return out.trim();
}
function wordCount(html) {
  return stripHtml(html).split(/\s+/).filter(Boolean).length;
}

/* ================= RSS (parseur léger) ================= */
function getTag(block, names) {
  for (const name of names) {
    const re = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + name + '>', 'i');
    const m = re.exec(block);
    if (m) return m[1];
  }
  return '';
}
function parseRssItem(block) {
  const title = cleanTitle(getTag(block, ['title', 'media:title']));
  let link = getTag(block, ['link']).trim();
  if (!link || /</.test(link)) {
    const lm = /<link\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*\/?>/i.exec(block);
    link = lm ? decodeEntities(lm[1]) : '';
  }
  if (!link) link = decodeEntities(getTag(block, ['guid', 'id'])).trim();
  const dateRaw = decodeEntities(getTag(block, ['pubDate', 'published', 'updated', 'dc:date'])).trim();
  const descRaw = getTag(block, ['description', 'summary']);
  const contentRaw = getTag(block, ['content:encoded', 'content']);
  const bodyText = stripHtml(descRaw) || stripHtml(contentRaw);
  const creator = stripHtml(getTag(block, ['dc:creator', 'creator', 'author']));
  const categories = [];
  for (const m of block.matchAll(/<category(?:\s[^>]*)?>([\s\S]*?)<\/category>/gi)) {
    const c = stripHtml(m[1]);
    if (c) categories.push(c);
  }
  const imageCands = [];
  for (const m of block.matchAll(/<enclosure\b[^>]*url\s*=\s*["']([^"']+)["'][^>]*>/gi)) imageCands.push(decodeEntities(m[1]));
  for (const m of block.matchAll(/<(?:media:content|media:thumbnail|itunes:image)\b[^>]*url\s*=\s*["']([^"']+)["'][^>]*>/gi)) imageCands.push(decodeEntities(m[1]));
  const im = String(contentRaw + ' ' + descRaw).match(/<img[^>]+src=["']([^"']+)["']/i);
  if (im) imageCands.push(decodeEntities(im[1]));
  const image = imageCands.find((u) => isValidImage(u)) || '';
  return { title, link, dateRaw, bodyText, contentHtml: contentRaw || descRaw, creator, categories, image };
}
function parseRssItems(xml) {
  const src = String(xml || '').slice(0, 180000);
  const items = [];
  const re = /<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(src)) && items.length < 12) {
    const it = parseRssItem(m[2]);
    if (it.title) items.push(it);
  }
  return items;
}
async function fetchFeed(feed) {
  // elbotola.com n'a pas de flux RSS standard : on scrape sa page d'actualités
  if (/elbotola\.com/i.test(feed.url || '')) {
    return scrapeElBotola(feed);
  }
  const res = await fetch(feed.url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
    headers: {
      'User-Agent': UA,
      'Accept': 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5'
    }
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const xml = await res.text();
  return parseRssItems(xml);
}

/* ================= El Botola scraper (pas de flux RSS) ================= */
async function scrapeElBotola(feed) {
  const lang = String(feed.lang || 'ar');
  const url = lang === 'fr' ? 'https://www.elbotola.com/fr/news' : 'https://www.elbotola.com/news';
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': lang === 'fr' ? 'fr-FR,fr;q=0.9' : 'ar-AE,ar;q=0.9'
    }
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const html = await res.text();
  return parseElBotolaNews(html, feed);
}

/* Extrait la liste d'articles depuis le JSON-LD ItemList de la page /news d'El Botola. */
function parseElBotolaNews(html, feed) {
  const items = [];
  const seen = new Set();
  const ldMatches = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ldMatches) {
    let j;
    try { j = JSON.parse(m[1]); } catch (e) { continue; }
    const graphs = Array.isArray(j) ? j : (j && j['@graph'] ? j['@graph'] : []);
    for (const g of graphs) {
      if (!g || !Array.isArray(g.itemListElement)) continue;
      for (const li of g.itemListElement) {
        const it = li && li.item ? li.item : li;
        if (!it || it['@type'] !== 'NewsArticle') continue;
        const title = cleanTitle(it.headline || it.name || '');
        let link = it.url || '';
        if (!title || !link) continue;
        if (!/^https?:\/\//i.test(link)) link = 'https://www.elbotola.com' + link;
        if (seen.has(link)) continue;
        seen.add(link);
        const image = Array.isArray(it.image) ? String(it.image[0] || '') : String(it.image || '');
        items.push({
          title,
          link,
          dateRaw: it.datePublished || '',
          bodyText: '',
          contentHtml: '',
          creator: 'Elbotola',
          categories: [],
          image: isValidImage(image) ? image : ''
        });
      }
    }
  }
  return items.slice(0, 12);
}

/* ================= Gemini ================= */
const SYSTEM_PROMPT = `Tu es rédacteur pour Scoop212, un média d'actualité brut, direct et sans filtre.
À partir de l'article source fourni (flux RSS), tu rédiges une fiche pour le site dans TROIS langues : français (fr), anglais (en) et arabe (ar).

RÈGLES STRICTES
1. Fidélité absolue à la source : n'invente aucun fait, chiffre, nom, date, lieu ou citation. Développe uniquement ce qui est présent dans le contenu fourni (reformule, structure, explique ce qui y est dit), n'ajoute aucune information extérieure. Si le contenu fourni est vraiment trop court, fais plus court plutôt que d'inventer.
2. Ton neutre, factuel, journalistique, phrases courtes et directes. Pas de sensationnalisme, pas d'éditorial, pas d'opinion.
3. Pour chaque langue :
   - title : 12 mots maximum, sans point final, sans guillemets autour.
   - excerpt : chapeau de 1 à 2 phrases.
   - contentHtml : développe au maximum ce que dit la source, sans rien inventer. Si la source fait au moins 1 500 caractères : rédige 450 à 600 mots, 8 à 12 paragraphes <p>…</p> et 2 sous-titres <h2>…</h2>. Si la source est plus courte : 250 à 350 mots et 1 ou 2 sous-titres. Cite ou reformule chaque information de la source, explique son contexte et ses implications telles qu'elles figurent dans la source ; ne t'arrête pas avant la longueur demandée. Éventuellement une citation <blockquote>…</blockquote>. HTML simple uniquement : <p>, <h2>, <h3>, <blockquote>, <ul>, <li>, <strong>, <a>. Aucun attribut, aucun style, aucun Markdown, aucun lien externe.
   - category : EXACTEMENT une valeur parmi CULTURE, SPORT, ÉCONOMIE. La catégorie indicative du flux est un indice, pas une obligation si le sujet appartient clairement à une autre.
   - readingTime : estimation en minutes, format "3 MIN" (nombre entier de 1 à 9).
4. Les trois versions (fr, en, ar) disent la même chose. L'arabe est en arabe standard moderne. L'anglais et le français sont naturels, pas une traduction mot à mot.
5. Réponds UNIQUEMENT avec ce format texte, sans Markdown, sans balises de code, sans phrase avant ou après, en commençant par ===fr=== et en terminant par le contenu arabe :
===fr===
TITLE: titre en français
EXCERPT: chapeau en français
CATEGORY: CULTURE
READING: 3 MIN
CONTENT:
<p>…</p><h2>…</h2><p>…</p>
===en===
TITLE: titre en anglais
EXCERPT: chapeau en anglais
CATEGORY: CULTURE
READING: 3 MIN
CONTENT:
<p>…</p><h2>…</h2><p>…</p>
===ar===
TITLE: titre en arabe
EXCERPT: chapeau en arabe
CATEGORY: CULTURE
READING: 3 MIN
CONTENT:
<p>…</p><h2>…</h2><p>…</p>`;

function buildUserPrompt(it, extra) {
  const text = String(it.bodyText || '').slice(0, 9000) || '(aucun contenu détaillé fourni — appuie-toi uniquement sur le titre, la description et les catégories du flux)';
  const target = String(it.bodyText || '').length >= 1500 ? '450 à 600 mots par langue (8 à 12 paragraphes, 2 sous-titres)' : '250 à 350 mots par langue';
  return 'Source : ' + it.feed.name + '\n'
    + 'Catégorie indicative du flux : ' + (it.feed.category || 'aucune (déduis-la)') + '\n'
    + 'Langue de la source : ' + (it.feed.lang || 'inconnue') + '\n'
    + 'Date de publication : ' + it.date.toISOString() + '\n'
    + 'Titre source : ' + it.title + '\n'
    + 'Lien source : ' + (it.link || '') + '\n'
    + 'Catégories du flux : ' + (it.categories || []).join(', ') + '\n'
    + 'Longueur cible : ' + target + '\n'
    + (extra ? extra + '\n' : '')
    + '\nContenu source :\n' + text;
}

let geminiModelsCache = null;
async function listGeminiModels(env) {
  if (geminiModelsCache && Date.now() - geminiModelsCache.at < 30 * 60 * 1000) return geminiModelsCache.names;
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
      headers: { 'x-goog-api-key': env.GEMINI_API_KEY },
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) return null;
    const j = await res.json();
    const names = (j.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((n) => /^gemini/.test(n) && !/embedding|tts|image|audio|live|realtime|veo|robotics|computer-use|deep-research/i.test(n));
    if (!names.length) return null;
    geminiModelsCache = { at: Date.now(), names };
    return names;
  } catch (e) { return null; }
}
async function modelCandidates(env) {
  const list = [];
  const pref = env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const want = [pref, 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.5-flash', 'gemini-2.5-flash-lite'];
  const available = await listGeminiModels(env);
  if (available && available.length) {
    // n'utilise que des modèles réellement disponibles pour cette clé (évite les 404 « no longer available »)
    for (const m of want) if (available.includes(m) && !list.includes(m)) list.push(m);
    for (const m of available) {
      if (list.length >= 4) break;
      if (list.includes(m) || !/flash/i.test(m)) continue;
      if (/preview|exp|thinking|vision/i.test(m)) continue;
      list.push(m);
    }
    if (!list.length) for (const m of want) if (available.includes(m)) list.push(m);
  } else {
    for (const m of want) if (!list.includes(m)) list.push(m);
  }
  return list.slice(0, 4);
}

async function callGemini(env, it, extra) {
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: buildUserPrompt(it, extra) }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: 16384 }
  };
  let lastErr = null;
  for (const model of await modelCandidates(env)) {
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120000)
      });
    } catch (e) {
      lastErr = e;
      continue;
    }
    if (res.ok) {
      const j = await res.json();
      const cand = j && j.candidates && j.candidates[0];
      const text = cand && cand.content && Array.isArray(cand.content.parts)
        ? cand.content.parts.filter((p) => p && !p.thought).map((p) => p.text || '').join('')
        : '';
      if (!text.trim()) {
        throw new Error('réponse Gemini vide (' + (j && j.promptFeedback ? JSON.stringify(j.promptFeedback).slice(0, 120) : 'finishReason=' + (cand && cand.finishReason)) + ')');
      }
      if (cand && cand.finishReason === 'MAX_TOKENS') {
        throw new Error('réponse Gemini tronquée (MAX_TOKENS)');
      }
      return { text, model };
    }
    const errText = (await res.text()).slice(0, 300);
    lastErr = new Error('Gemini HTTP ' + res.status + ' [' + model + '] : ' + errText);
    if (res.status === 404 || res.status === 429 || res.status === 503 || res.status >= 500) continue;
    throw lastErr;
  }
  throw lastErr || new Error('Gemini indisponible');
}

/* Fournisseur IA unique : Gemini (callGemini essaie déjà jusqu'à 4 modèles disponibles). */
function callAI(env, it, extra) {
  return callGemini(env, it, extra);
}

/* ================= parsing des réponses ================= */
function repairJson(s) {
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!inStr) {
      if (c === '"') { inStr = true; }
      out += c;
      continue;
    }
    if (esc) { out += c; esc = false; continue; }
    if (c === '\\') { out += c; esc = true; continue; }
    if (c === '\n') { out += '\\n'; continue; }
    if (c === '\r') { continue; }
    if (c === '\t') { out += '\\t'; continue; }
    if (c === '"') {
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j])) j++;
      const nx = s[j];
      if (nx === undefined || nx === ',' || nx === ':' || nx === '}' || nx === ']') { out += '"'; inStr = false; }
      else { out += '\\"'; }
      continue;
    }
    out += c;
  }
  return out;
}

function parseStories(text) {
  const raw = String(text || '').trim();
  const blocks = {};
  const matches = [...raw.matchAll(/^===\s*(fr|en|ar)\s*===\s*$/gmi)];
  if (matches.length) {
    for (let i = 0; i < matches.length; i++) {
      const lang = matches[i][1].toLowerCase();
      const start = matches[i].index + matches[i][0].length;
      const end = i + 1 < matches.length ? matches[i + 1].index : raw.length;
      const chunk = raw.slice(start, end).trim();
      const cm = /^CONTENT\s*:\s*/mi.exec(chunk);
      if (!cm) continue;
      const head = chunk.slice(0, cm.index);
      const bodyStart = cm.index + cm[0].length;
      let contentHtml = chunk.slice(bodyStart).trim();
      contentHtml = contentHtml.replace(/^```(?:html)?\s*/i, '').replace(/```\s*$/i, '').trim().replace(/^===\s*(fr|en|ar)\s*===\s*$/gmi, '').trim();
      const get = (k) => {
        const m = new RegExp('^' + k + '\\s*:\\s*(.*)$', 'mi').exec(head);
        return m ? m[1].trim() : '';
      };
      blocks[lang] = { lang, title: get('TITLE'), excerpt: get('EXCERPT'), category: get('CATEGORY'), readingTime: get('READING'), contentHtml };
    }
    const list = LANGS.map((l) => blocks[l]).filter(Boolean);
    if (list.length) return list;
  }
  let t = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  let data;
  try {
    data = JSON.parse(t);
  } catch (e) {
    data = JSON.parse(repairJson(t));
  }
  const stories = Array.isArray(data.stories) ? data.stories : [];
  if (!stories.length) throw new Error('réponse Gemini illisible (format attendu ===fr=== / ===en=== / ===ar===)');
  return stories;
}

function normalizeFeedCategory(raw) {
  const s = stripAccents(String(raw || '')).toUpperCase().trim();
  if (!s) return '';
  if (/\bSPORT\b/.test(s)) return 'SPORT';
  if (/^(ÉCONOMIE|ECONOMIE|ECO)/.test(s)) return 'ÉCONOMIE';
  if (/^CULT/.test(s)) return 'CULTURE';
  return '';
}
function classifyCategory(it, story) {
  const feedCat = normalizeFeedCategory(it.feed.category);
  if (feedCat) return feedCat;
  const text = stripAccents([story.title, story.excerpt, stripHtml(story.content), it.feed.name, (it.categories || []).join(' ')].join(' ')).toLowerCase();
  const count = (re) => (text.match(re) || []).length;
  const sport = count(/\b(sport|sports|match|matches|football|rugby|tennis|basket|handball|volley|cyclisme|athletisme|marathon|boxe|ufc|mma|formule 1|f1|grand prix|ligue|championnat|coupe|mercato|transfert|joueur|joueuse|entraineur|club|psg|olympique|equipe de france|premier league|liga|serie a|bundesliga|nba|roland-garros|wimbledon|tour de france|blessure|selectionneur|goal|buts?|finale|demi-finale|quart de finale|medaille|olympique|olympiques|champions league|europa league|boxeur|titre mondial)\b/g);
  const culture = count(/\b(culture|culturel|film|films|cinema|serie|series|musique|album|chanson|concert|festival|livre|livres|roman|ecrivain|auteur|exposition|musee|theatre|art|arts|peintre|acteur|actrice|realisateur|realisatrice|people|celebrite|celebrites|jeu video|jeux video|manga|anime|bande dessinee|bd|netflix|oscar|oscars|cesar|cesars|grammy|mode|defile|photographe|photographie|opera|danse|ballet|prix goncourt|prix litteraire|serie tv|tele|television|emission|podcast|influenceur|youtubeur|tiktok|marvel|disney|hollywood|chanteur|chanteuse|rappeur|rappeuse|dj|festival|biennale|galerie|sculpteur|architecte|architecture|patrimoine|heritage|louvre|orsay|versailles|beaux-arts)\b/g);
  const eco = count(/\b(economie|economique|economiques|marche|marches|bourse|actions?|inflation|banque|banques|taux|pib|croissance|chomage|emploi|budget|dette|impot|impots|taxe|taxes|entreprise|entreprises|industrie|industriel|commerce|exportations?|importations?|investissement|investissements|finance|financier|financiere|credit|salaire|salaires|prix|petrole|gaz|energie|energetique|euro|dollar|yuan|crypto|cryptomonnaie|bitcoin|start-up|startup|business|benefice|benefices|chiffre d'affaires|fusion|acquisition|licenciement|licenciements|greve|syndicat|consommation|consommateur|consommateurs|immobilier|logement|loyer|loyers|retraite|retraites|pouvoir d'achat|tva|fisc|fiscal|fiscalite|douane|douanes|contrat|commande|production|usine|usines|ventes|vente|resultats|bilan|tourisme|transport|transport maritime|aerien|aviation|petrolier|gazier|electricite|nucleaire|eolien|solaire|matieres premieres|or|argent|cours|indice|cac 40|nasdaq|dow jones|wall street|fmi|bce|fed|ocde|omc|opep)\b/g);
  const scores = { SPORT: sport, CULTURE: culture, 'ÉCONOMIE': eco };
  const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  if (best[1] > 0) return best[0];
  const raw = normalizeFeedCategory(story.category);
  if (raw) return raw;
  return 'CULTURE';
}

function classifySection(it, story, category) {
  const cat = String(category || '').toUpperCase();
  if (cat === 'SPORT') return 'sport';
  if (cat === 'CULTURE') return 'culture';
  const text = stripAccents([story.title, story.excerpt, stripHtml(story.content), it.feed.name, it.feed.url, it.link].join(' ')).toLowerCase();
  const latin = /\b(maroc|morocco|moroccan|marocain|marocaine|marocains|marocaines|rabat|casablanca|marrakech|agadir|tanger|tangier|tetouan|fes|meknes|oujda|kenitra|laayoune|dakhla|sahara|hespress|aujourdhui|lavieeco|oujdacity|agadir24|marrakech7|tanjanews|zagorapress|medias24|telquel|yabiladi|bladi|h24info|le360|mapexpress|barlamane)\b/;
  const arabic = /(المغرب|المغربية|المغربي|المغاربة|الرباط|الدار البيضاء|مراكش|أكادير|طنجة|فاس|وجدة|تطوان|القنيطرة|العيون|الداخلة|الصحراء)/;
  return (latin.test(text) || arabic.test(text)) ? 'maroc' : 'economic';
}

function cleanStory(s) {
  if (!s || typeof s !== 'object') return null;
  const lang = String(s.lang || '').toLowerCase().slice(0, 2);
  if (!LANGS.includes(lang)) return null;
  const title = stripHtml(s.title).replace(/\s+/g, ' ').trim().slice(0, 160);
  const excerpt = stripHtml(s.excerpt).replace(/\s+/g, ' ').trim().slice(0, 400);
  const content = sanitizeHtml(s.contentHtml);
  if (!title || !excerpt || wordCount(content) < 25) return null;
  let rt = String(s.readingTime || '').trim().toUpperCase();
  if (!/^[1-9]\d? MIN$/.test(rt)) rt = Math.max(1, Math.min(15, Math.ceil(wordCount(content) / 200))) + ' MIN';
  return { lang, title, excerpt, content, category: String(s.category || '').trim(), readingTime: rt };
}

/* ================= Firecrawl (scrape complet de la page source) ================= */
async function firecrawlScrape(env, url) {
  const key = String(env.FIRECRAWL_API_KEY || '').trim();
  if (!key || !/^https?:\/\//i.test(url || '')) return '';
  try {
    const res = await fetch('https://api.firecrawl.dev/v1/scrape', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + key
      },
      body: JSON.stringify({
        url,
        formats: ['markdown'],
        onlyMainContent: true,
        skipHtml: true
      }),
      signal: AbortSignal.timeout(30000)
    });
    if (!res.ok) return '';
    const j = await res.json();
    return String(j.data && j.data.markdown ? j.data.markdown : '').replace(/\s+/g, ' ').trim();
  } catch (e) { return ''; }
}

/* ================= enrichissement ================= */
async function enrichItem(it, env) {
  it.pageImage = '';
  const rssText = String(it.bodyText || '');
  let firecrawlText = '';
  if (/^https?:\/\//i.test(it.link || '') && env && env.FIRECRAWL_API_KEY) {
    firecrawlText = await firecrawlScrape(env, it.link);
    if (firecrawlText && firecrawlText.length > rssText.length) it.bodyText = firecrawlText;
  }
  if (/^https?:\/\//i.test(it.link || '')) {
    try {
      const res = await fetch(it.link, {
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
          'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8,ar;q=0.7'
        }
      });
      if (res.ok) {
        const pageHtml = (await res.text()).slice(0, 600000);
        // 1) og:image / twitter:image / image meta — priorité absolue, jamais écrasée par une <img> du gabarit
        const meta = extractPageImage(pageHtml);
        if (meta && isValidImage(meta) && !it.pageImage) it.pageImage = meta;
        // 2) sinon seulement : balises <img> de la page (la plus grande / la plus probable)
        if (!it.pageImage) {
          const imgs = allPageImages(pageHtml, it.link || '');
          for (const u of imgs) {
            if (isValidImage(u)) { it.pageImage = u; break; }
          }
        }
        // ne remplace pas le texte Firecrawl (plus propre) par l'extraction brute HTML
        if (!firecrawlText) {
          const pageText = extractArticleText(pageHtml);
          if (pageText.length > rssText.length) it.bodyText = pageText;
        }
      }
    } catch (e) { /* garde le texte RSS / Firecrawl */ }
  }
  return it;
}

/* Liste toutes les images d'une page HTML, triées par vraisemblance (og:image d'abord, puis img avec width/height). */
function allPageImages(html, base) {
  const clean = String(html || '');
  const found = [];
  const add = (u, w, h) => {
    const abs = resolveImageUrl(u, base);
    if (!abs || !isValidImage(abs) || found.includes(abs)) return;
    const area = (parseInt(w, 10) || 0) * (parseInt(h, 10) || 0);
    found.push({ url: abs, area });
  };
  // meta og:image / twitter:image / image
  const tags = clean.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const k = /(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag);
    const v = /content\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (k && v && /^(og:image(?::url)?|twitter:image(?::src)?|image)$/i.test(k[1].trim())) {
      const wm = /width\s*=\s*["'](\d+)["']/i.exec(tag);
      const hm = /height\s*=\s*["'](\d+)["']/i.exec(tag);
      add(v[1], wm ? wm[1] : '', hm ? hm[1] : '');
    }
  }
  // toutes les balises <img>
  const imgs = clean.match(/<img\b[^>]*>/gi) || [];
  for (const tag of imgs) {
    const src = /src\s*=\s*["']([^"']+)["']/i.exec(tag);
    const wm = /width\s*=\s*["'](\d+)["']/i.exec(tag);
    const hm = /height\s*=\s*["'](\d+)["']/i.exec(tag);
    if (src) add(src[1], wm ? wm[1] : '', hm ? hm[1] : '');
  }
  // trie par surface décroissante (plus grande image en premier)
  found.sort((a, b) => b.area - a.area);
  return found.map((f) => f.url);
}

function buildPost(it, story, hash) {
  const base = slugify(story.title) || 'article';
  const slug = base + '-' + hash + '-' + story.lang;
  const category = classifyCategory(it, story);
  return {
    slug,
    title: story.title,
    excerpt: story.excerpt,
    content: story.content,
    category,
    section: classifySection(it, story, category),
    lang: story.lang,
    author: 'Rédaction',
    date: it.date.toISOString(),
    readingTime: story.readingTime,
    image: it.pageImage || it.image || '',
    imageCaption: '',
    imageCredit: it.imageCredit || '',
    imageSourceUrl: it.imageSourceUrl || '',
    imageSource: it.imageSource || '',
    pillar: pillarOf(it),
    sourceUrl: it.link || '',
    sourceTitle: it.raw.creator || it.feed.name || ''
  };
}

/* ================= GitHub ================= */
function repoOf(env) {
  return env.GITHUB_REPO || DEFAULT_REPO;
}
async function gh(env, method, path, body) {
  const res = await fetch('https://api.github.com/repos/' + repoOf(env) + path, {
    method,
    headers: {
      'Authorization': 'Bearer ' + env.GITHUB_TOKEN,
      'Accept': 'application/vnd.github+json',
      'User-Agent': UA,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000)
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error('GitHub ' + method + ' ' + path + ' → HTTP ' + res.status + ' : ' + text.slice(0, 300));
    err.status = res.status;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}
async function getTreePaths(env) {
  const j = await gh(env, 'GET', '/git/trees/' + encodeURIComponent(GITHUB_BRANCH) + '?recursive=1');
  return new Set((j.tree || []).map((x) => x.path));
}
async function commitFiles(env, message, files) {
  let lastErr = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const ref = await gh(env, 'GET', '/git/ref/heads/' + GITHUB_BRANCH);
      const parentSha = ref.object.sha;
      const parent = await gh(env, 'GET', '/git/commits/' + parentSha);
      const entries = [];
      for (const [path, content] of Object.entries(files)) {
        if (content === null) {
          // sha: null supprime le fichier dans l'arbre (GitHub git trees API)
          entries.push({ path, mode: '100644', type: 'blob', sha: null });
          continue;
        }
        // contenu texte (chaîne) ou binaire déjà encodé { b64: '...' } (image stockée dans le repo)
        const b64 = (content && typeof content === 'object' && typeof content.b64 === 'string') ? content.b64 : toBase64(content);
        const blob = await gh(env, 'POST', '/git/blobs', { content: b64, encoding: 'base64' });
        entries.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
      }
      const tree = await gh(env, 'POST', '/git/trees', { base_tree: parent.tree.sha, tree: entries });
      const commit = await gh(env, 'POST', '/git/commits', { message, tree: tree.sha, parents: [parentSha] });
      await gh(env, 'PATCH', '/git/refs/heads/' + GITHUB_BRANCH, { sha: commit.sha, force: false });
      return commit.sha;
    } catch (e) {
      lastErr = e;
      if (attempt < 5 && (e.status === 422 || e.status === 409)) {
        await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
        continue;
      }
      throw e;
    }
  }
  throw lastErr;
}

/* ================= sources : piliers, règles, gate ================= */
const PILLARS = ['maroc', 'football', 'economie', 'afrique', 'intl'];
const PILLAR_EMOJI = { maroc: '🇲🇦', football: '⚽', economie: '💰', afrique: '🌍', intl: '🌐' };
const DEFAULT_RULES = {
  version: 1,
  blockKeywords: [],
  intlAllow: [
    'maroc', 'morocco', 'moroccan', 'marocain', 'marocaine', 'marocains', 'marocaines',
    'rabat', 'casablanca', 'marrakech', 'agadir', 'tanger', 'tangier', 'tetouan', 'fes', 'meknes', 'oujda', 'kenitra', 'laayoune', 'dakhla', 'sahara',
    'atlas lions', "lions de l'atlas", 'botola',
    'المغرب', 'الرباط', 'الدار البيضاء', 'مراكش', 'أكادير', 'طنجة', 'فاس', 'وجدة', 'تطوان', 'القنيطرة', 'العيون', 'الداخلة', 'الصحراء', 'البطولة', 'المنتخب الوطني', 'أسود الأطلس',
    'afrique', 'africa', 'african', 'africain', 'africaine', 'أفريقيا', 'إفريقيا'
  ]
};
const MOROCCO_FEED_RE = /elbotola|hespress|le360|yabiladi|aujourd|morocco times|oujdacity|lnt\.ma|akhbarona|lavieeco|agadir24|al maghrib|marrakech 7|zagora|tanja news|le matin|snrt|medias24|telquel|assabah|almassae|mapnews|ledesk/;
function normGateText(s) {
  return stripAccents(String(s || '')).toLowerCase().replace(/[\u2018\u2019`]/g, "'").replace(/\s+/g, ' ');
}
function normalizeRules(r) {
  const out = { version: 1, blockKeywords: [], intlAllow: [] };
  const clean = (arr, fallback) => {
    if (!Array.isArray(arr)) return fallback.slice();
    const seen = new Set();
    const list = [];
    for (const x of arr) {
      const k = normGateText(x).trim();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      list.push(k);
      if (list.length >= 200) break;
    }
    return list;
  };
  if (r && typeof r === 'object') {
    out.blockKeywords = clean(r.blockKeywords, DEFAULT_RULES.blockKeywords);
    out.intlAllow = clean(r.intlAllow, DEFAULT_RULES.intlAllow);
  } else {
    out.blockKeywords = DEFAULT_RULES.blockKeywords.slice();
    out.intlAllow = DEFAULT_RULES.intlAllow.slice();
  }
  return out;
}
async function loadRules(env) {
  try {
    const raw = await readRepoJson(env, 'data/rules.json');
    if (raw && typeof raw === 'object') return normalizeRules(raw);
  } catch (e) { /* règles par défaut */ }
  return normalizeRules(null);
}
function feedPillar(feed) {
  const p = String((feed && feed.pillar) || '').toLowerCase();
  if (PILLARS.includes(p)) return p;
  // repli pour un flux sans pilier : source marocaine reconnue → son pilier, sinon intl (soumis au filtre Maroc/Afrique)
  const name = String((feed && feed.name) || '').toLowerCase();
  if (MOROCCO_FEED_RE.test(name)) {
    if (feed && feed.category === 'SPORT') return 'football';
    if (feed && normalizeFeedCategory(feed.category) === 'ÉCONOMIE') return 'economie';
    return 'maroc';
  }
  return 'intl';
}
function isIntlAllowed(normText, rules) {
  const list = (rules && rules.intlAllow && rules.intlAllow.length) ? rules.intlAllow : DEFAULT_RULES.intlAllow;
  for (const k of list) {
    if (!k) continue;
    if (/[\u0600-\u06ff]/.test(k)) { if (normText.includes(k)) return k; }
    else if (new RegExp('(?:^|[^a-z0-9])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-z0-9])').test(normText)) return k;
  }
  return '';
}
function gateTextOf(it) {
  return normGateText([it.title || '', String(it.bodyText || '').slice(0, 600), (it.categories || []).join(' ')].join(' '));
}
/* Gate unique : liste fraîche, clic ✅ et génération passent tous par ici. */
function evaluateItem(it, rules, nowMs) {
  const feed = (it && it.feed) || {};
  const pillar = feedPillar(feed);
  const text = gateTextOf(it);
  const r = (rules && Array.isArray(rules.blockKeywords)) ? rules : DEFAULT_RULES;
  const hit = (r.blockKeywords || []).find((k) => k && text.includes(k)) || '';
  if (hit) return { accept: false, pillar, score: 0, reason: 'blocage: ' + hit };
  if (pillar === 'intl') {
    const ok = isIntlAllowed(text, r);
    if (!ok) return { accept: false, pillar, score: 0, reason: 'hors périmètre (pas de lien Maroc/Afrique)' };
  }
  const full = normGateText([it.title || '', it.bodyText || ''].join(' '));
  const marocContent = /\b(maroc|morocco|rabat|casablanca|marrakech|agadir|tanger|tetouan|fes|meknes|oujda|kenitra|laayoune|dakhla|sahara|hespress|aujourdhui|lavieeco|oujdacity|agadir24|marrakech7|tanjanews|zagorapress|medias24|telquel|yabiladi|bladi|h24info|le360|mapexpress|barlamane|botola|atlas lions|lions de l.atlas|equipe nationale|selection nationale)\b/.test(full) ||
    /(المغرب|الرباط|الدار البيضاء|مراكش|أكادير|طنجة|فاس|وجدة|تطوان|القنيطرة|العيون|الداخلة|الصحراء|البطولة|المنتخب الوطني|أسود الأطلس)/.test(String(it.bodyText || '') + ' ' + String(it.title || ''));
  let score = 0;
  if (pillar === 'maroc') score += 40;
  else if (pillar === 'football') score += 35;
  else if (pillar === 'economie') score += 35;
  else if (pillar === 'afrique') score += 25;
  else score += 10;
  if (marocContent) score += 30;
  if (feed.category === 'SPORT') score += 20;
  score += (Number(it.priority || feed.priority) || 5) * 3;
  const t = it.date ? new Date(it.date).getTime() : nowMs;
  const ageH = nowMs && isFinite(t) ? Math.max(0, (nowMs - t) / 36e5) : 0;
  score += Math.max(0, 24 - ageH);
  return { accept: true, pillar, score: Math.round(score), reason: 'ok' };
}
/* Similarité de titres pour regrouper les dépêches sur le même événement. */
const DUP_STOP_WORDS = new Set(['le','la','les','un','une','des','de','du','et','en','a','au','aux','ce','ces','cette','dans','sur','pour','par','avec','apres','avant','est','sont','ont','plus','son','sa','ses','qui','que','quoi','dont','the','an','of','in','on','for','to','and','with','after','as','at','by','from','is','are','be','will','its','his','her','their','new','say','says','said','about','over','into','than','that','this','top','من','في','على','إلى','عن','مع','هذا','هذه','التي','الذي','أن','إن','بعد','قبل','كان','قد','ما','لا']);
function titleTokens(title) {
  const n = normGateText(title).replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ');
  return new Set(n.split(' ').filter((w) => w.length >= 3 && !DUP_STOP_WORDS.has(w)));
}
function titleSimilarity(a, b) {
  const A = titleTokens(a);
  const B = titleTokens(b);
  if (A.size < 3 || B.size < 3) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  const union = A.size + B.size - inter;
  const jaccard = union ? inter / union : 0;
  const contain = inter / Math.min(A.size, B.size);
  if (inter >= 3 && contain >= 0.72) return Math.max(jaccard, contain);
  return jaccard;
}
function isSameStory(a, b) { return titleSimilarity(a, b) >= 0.55; }

/* ================= automatisation ================= */
async function fetchFeeds(env) {
  for (const url of [
    'https://raw.githubusercontent.com/' + repoOf(env) + '/' + GITHUB_BRANCH + '/feeds.json',
    'https://cdn.jsdelivr.net/gh/' + repoOf(env) + '@' + GITHUB_BRANCH + '/feeds.json'
  ]) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': UA } });
      if (!res.ok) continue;
      const j = await res.json();
      if (j && Array.isArray(j.feeds) && j.feeds.length) return j.feeds;
    } catch (e) { /* essaie l'URL suivante */ }
  }
  return [];
}

async function generateStories(env, it) {
  const sourceLen = String(it.bodyText || '').length;
  const cleanAll = (text) => parseStories(text).map(cleanStory).filter(Boolean);
  const first = await callAI(env, it);
  let model = first.model;
  let stories = cleanAll(first.text);
  const frSt = stories.find((s) => s.lang === 'fr') || stories[0];
  if (sourceLen >= 1500 && frSt && wordCount(frSt.content) < 320) {
    const retry = await callAI(env, it, 'IMPORTANT : ta réponse précédente était trop courte. Développe beaucoup plus à partir du contenu source, sans rien inventer. Respecte la longueur cible (450 à 600 mots par langue).');
    const retryStories = cleanAll(retry.text);
    if (retryStories.length) { stories = retryStories; model = retry.model; }
  }
  if (!stories.length) throw new Error('aucune story valide dans la réponse Gemini');
  const byLang = new Map();
  for (const s of stories) if (!byLang.has(s.lang)) byLang.set(s.lang, s);
  return { byLang, model, stories };
}

/* ================= admin : session par mot de passe ================= */
const ADMIN_COOKIE = 'scoop_admin';
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
function timingSafeEqual(a, b) {
  a = String(a || ''); b = String(b || '');
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
async function adminHmac(env, msg) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode('scoop212-admin-v1:' + String((env && env.ADMIN_PASSWORD) || '')),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(msg)));
  let hex = '';
  for (const b of new Uint8Array(sig)) hex += b.toString(16).padStart(2, '0');
  return hex;
}
function adminCookieValue(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch (e) { return ''; }
    }
  }
  return '';
}
async function adminIsAuthed(request, env) {
  if (!env || !env.ADMIN_PASSWORD) return false;
  const val = adminCookieValue(request, ADMIN_COOKIE);
  const m = /^(\d{13})\.([a-f0-9]{64})$/.exec(val || '');
  if (!m) return false;
  if (Number(m[1]) < Date.now()) return false;
  const expected = await adminHmac(env, 'session:' + m[1]);
  return timingSafeEqual(m[2], expected);
}
function adminCookieHeader(request, value, maxAgeSec) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return ADMIN_COOKIE + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAgeSec + secure;
}
function adminJson(data, status, extraHeaders) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, extraHeaders || {})
  });
}
function adminAllowedPath(p) {
  return p === 'data/posts.json' || p === 'data/control.json' || /^data\/posts\/[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(p);
}

/* ================= état / contrôle / alertes ================= */
async function readRepoJson(env, path) {
  // Lecture fraîche via l'API GitHub (raw.githubusercontent.com est mis en cache CDN :
  // un read-modify-write sur une valeur périmée écrasait les sélections/entrées récentes).
  try {
    const j = await gh(env, 'GET', '/contents/' + path + '?ref=' + encodeURIComponent(GITHUB_BRANCH));
    if (j && typeof j.content === 'string' && j.encoding === 'base64') {
      return JSON.parse(fromBase64(j.content));
    }
  } catch (e) { /* repli ci-dessous */ }
  try {
    const res = await fetch('https://raw.githubusercontent.com/' + repoOf(env) + '/' + GITHUB_BRANCH + '/' + path + '?t=' + Date.now(), {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}
async function getControl(env) {
  const c = await readRepoJson(env, 'data/control.json');
  return {
    paused: !!(c && c.paused),
    runRequest: (c && c.runRequest) || '',
    pausedAt: (c && c.pausedAt) || '',
    // pipeline manuel uniquement : rien n'est publié sans validation explicite (Publier)
    requireApproval: true,
    autoPublish: false
  };
}
async function tgApi(env, method, payload) {
  if (!env || !env.TELEGRAM_BOT_TOKEN) return { ok: false, description: 'TELEGRAM_BOT_TOKEN manquant' };
  try {
    const res = await fetch('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/' + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
      signal: AbortSignal.timeout(15000)
    });
    const j = await res.json().catch(() => ({}));
    return j && typeof j === 'object' ? { ok: !!j.ok, ...j } : { ok: res.ok };
  } catch (e) { return { ok: false, description: String(e && e.message ? e.message : e) }; }
}
async function sendTelegram(env, text) {
  if (!env || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return false;
  const r = await tgApi(env, 'sendMessage', { chat_id: env.TELEGRAM_CHAT_ID, text: String(text).slice(0, 4000), disable_web_page_preview: true });
  return !!r.ok;
}

/* ================= approbation via Telegram ================= */
async function tgWebhookSecret(env) {
  if (!env) return '';
  const explicit = String(env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (/^[A-Za-z0-9_-]{1,256}$/.test(explicit)) return explicit;
  const cron = String(env.CRON_KEY || '').trim();
  if (/^[A-Za-z0-9_-]{1,256}$/.test(cron)) return cron;
  const basis = cron || String(env.TELEGRAM_BOT_TOKEN || '').trim();
  if (basis) {
    // dérive un secret valide pour Telegram (A-Za-z0-9) depuis CRON_KEY ou le token du bot
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('scoop212-tg:' + basis));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return '';
}
/* Liste les chats qui ont écrit au bot (getUpdates) pour retrouver TELEGRAM_CHAT_ID. */
async function telegramChats(env) {
  if (!env || !env.TELEGRAM_BOT_TOKEN) return { ok: false, error: 'TELEGRAM_BOT_TOKEN manquant dans les secrets du Worker' };
  const r = await tgApi(env, 'getUpdates', { allowed_updates: ['message', 'channel_post', 'edited_message', 'my_chat_member'], timeout: 0 });
  if (!r.ok) {
    const d = String(r.description || 'getUpdates refusé');
    return { ok: false, error: d, hint: /webhook/i.test(d) ? 'Un webhook Telegram est déjà actif pour ce bot : impossible de lire getUpdates.' : '' };
  }
  const chats = new Map();
  for (const u of (r.result || [])) {
    const msg = u.message || u.channel_post || u.edited_message || u.my_chat_member;
    const chat = msg && msg.chat;
    if (!chat || chat.id == null) continue;
    chats.set(String(chat.id), {
      id: chat.id,
      type: chat.type || '',
      title: chat.title || '',
      username: chat.username || '',
      name: [chat.first_name, chat.last_name].filter(Boolean).join(' ')
    });
  }
  const list = [...chats.values()];
  return { ok: true, chats: list, hint: list.length ? '' : 'Envoie un message au bot depuis Telegram (ou ajoute-le à un groupe et écris dedans), puis relance.' };
}
/* Enregistre (ou met à jour) automatiquement le webhook Telegram au démarrage du cron. */
let tgWebhookCache = { at: 0, url: '' };
function botCommands() {
  return [
    { command: 'cancel', description: 'Annuler la modification en cours' }
  ];
}
async function ensureTelegramWebhook(env) {
  if (!env || !env.TELEGRAM_BOT_TOKEN) return { ok: false, skipped: 'TELEGRAM_BOT_TOKEN manquant' };
  const secret = await tgWebhookSecret(env);
  if (!secret) return { ok: false, skipped: 'ni TELEGRAM_WEBHOOK_SECRET ni CRON_KEY' };
  const webhookUrl = SITE_URL + '/api/telegram/webhook';
  if (tgWebhookCache.url === webhookUrl && Date.now() - tgWebhookCache.at < 6 * 3600 * 1000) {
    return { ok: true, url: webhookUrl, already: true };
  }
  // menu « / » du bot (mis à jour à chaque redémarrage d'isolate)
  await tgApi(env, 'setMyCommands', { commands: botCommands() });
  const info = await tgApi(env, 'getWebhookInfo', {});
  const au = info && info.result && Array.isArray(info.result.allowed_updates) ? info.result.allowed_updates : [];
  if (info && info.ok && info.result && info.result.url === webhookUrl && au.includes('message') && au.includes('callback_query')) {
    tgWebhookCache = { at: Date.now(), url: webhookUrl };
    return { ok: true, url: webhookUrl, already: true };
  }
  const r = await tgApi(env, 'setWebhook', { url: webhookUrl, secret_token: secret, allowed_updates: ['callback_query', 'message'] });
  if (r.ok) {
    tgWebhookCache = { at: Date.now(), url: webhookUrl };
    // menu « / » du bot
    await tgApi(env, 'setMyCommands', { commands: botCommands() });
  }
  return { ok: !!r.ok, url: webhookUrl, result: r };
}
function pendingHash(bundle, fallback) {
  if (bundle && bundle.hash) return String(bundle.hash);
  const m = /-([a-f0-9]{6})(?:\.json)?$/i.exec(String((bundle && (bundle.id || bundle.path)) || fallback || ''));
  if (m) return m[1].toLowerCase();
  return String((bundle && bundle.id) || fallback || '').slice(-6).toLowerCase();
}
function approvalPost(bundle) {
  const posts = bundle.posts || [];
  return posts.find((p) => p.lang === 'ar') || posts.find((p) => p.lang === 'fr') || posts[0] || {};
}
function approvalMessage(bundle, maxLen) {
  const ar = approvalPost(bundle);
  const text = stripHtml(ar.content || '').replace(/\s+/g, ' ').trim();
  const excerpt = String(ar.excerpt || '').trim();
  const isAr = ar.lang === 'ar';
  const parts = [
    isAr ? '📥 للموافقة — سكوب 212' : '📥 À approuver — Scoop212',
    '',
    ar.title || '',
    excerpt ? '\n' + excerpt : '',
    text ? '\n' + text.slice(0, Math.max(120, (maxLen || 3900) - 700)) + (text.length > Math.max(120, (maxLen || 3900) - 700) ? '…' : '') : '',
    '',
    (isAr ? 'المصدر : ' : 'Source : ') + (bundle.sourceTitle || bundle.feed || '—')
  ];
  return parts.join('\n').trim().slice(0, maxLen || 3900);
}
const TG_ALLOWED_UPDATES = ['callback_query', 'message'];
function approvalKeyboard(hash) {
  return {
    inline_keyboard: [
      [
        { text: '✅ Publier', callback_data: 'ap:' + hash },
        { text: '❌ Rejeter', callback_data: 'rj:' + hash }
      ],
      [
        { text: '✏️ Corriger le texte', callback_data: 'et:' + hash },
        { text: '🖼️ Changer l’image', callback_data: 'im:' + hash }
      ]
    ]
  };
}
async function sendApprovalPrompt(env, bundle, log) {
  if (!env || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    if (log) log('Scoop212 approbation: Telegram non configuré (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID) — l’article reste en attente dans data/pending/');
    return false;
  }
  const hash = pendingHash(bundle);
  const reply_markup = approvalKeyboard(hash);
  const ar = approvalPost(bundle);
  let image = String(ar.image || '').trim();
  if (image && !/^https?:\/\//i.test(image)) image = SITE_URL + '/' + image.replace(/^\/+/, '');
  let r = null;
  if (image) {
    // carte avec photo + texte arabe (légende limitée à 1024 caractères par Telegram)
    r = await tgApi(env, 'sendPhoto', {
      chat_id: env.TELEGRAM_CHAT_ID,
      photo: image,
      caption: approvalMessage(bundle, 1024),
      reply_markup
    });
    if (!r.ok && log) log('Scoop212 approbation: sendPhoto refusé (' + String(r.description || '').slice(0, 160) + ') — repli sur message texte');
  }
  if (!r || !r.ok) {
    r = await tgApi(env, 'sendMessage', {
      chat_id: env.TELEGRAM_CHAT_ID,
      text: approvalMessage(bundle, 3900),
      disable_web_page_preview: true,
      reply_markup
    });
  }
  if (!r.ok) {
    if (log) log('Scoop212 approbation: Telegram a refusé l’envoi (' + String(r.description || '').slice(0, 200) + ')');
    return false;
  }
  if (log) log('Scoop212 approbation: envoyé sur Telegram (' + hash + ')' + (image ? ' avec photo' : ' sans photo'));
  return true;
}
async function findPendingPath(env, hash) {
  const paths = await getTreePaths(env);
  const suffix = '-' + String(hash).toLowerCase() + '.json';
  for (const p of paths) {
    if (p.indexOf('data/pending/') === 0 && p.endsWith(suffix)) return p;
  }
  return '';
}
async function listPendingPaths(env) {
  const paths = await getTreePaths(env);
  return [...paths].filter((p) => p.indexOf('data/pending/') === 0 && p.endsWith('.json'));
}
/* Convertit un texte simple (envoyé depuis Telegram) en HTML sûr pour l’article. */
function plainToHtml(text) {
  const esc = (x) => String(x || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return String(text || '').replace(/\r\n/g, '\n').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)
    .map((b) => '<p>' + esc(b).replace(/\n/g, '<br>') + '</p>').join('\n');
}
function bundleTitle(bundle) {
  const ar = approvalPost(bundle);
  return String(ar.title || bundle.id || '').slice(0, 80);
}
function extFromMime(mime) {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}
function sanitizeCredit(s) {
  return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}
/* Au moment de publier : télécharge l'image choisie et la copie dans le repo (assets/img/articles/<hash>.<ext>)
   pour ne jamais dépendre d'un hotlink ; si le téléchargement échoue → visuel de marque Scoop212. */
async function localizeBundleImages(env, bundle, hash, files) {
  const posts = bundle.posts || [];
  const meta = bundle.image || {};
  const fallback = IMG_CARDS_BASE + (PILLAR_CARD[bundle.pillar || pillarOf(posts[0])] || PILLAR_CARD.maroc);
  const current = String((posts[0] && posts[0].image) || meta.url || '');
  let localUrl = '';
  let localMeta = null;
  if (isCardImage(current)) {
    localUrl = current;
    localMeta = { url: current, source: 'card' };
  } else if (current && /\/assets\/img\/articles\//.test(current)) {
    localUrl = current;
    localMeta = Object.assign({}, meta, { url: current, source: meta.source || 'web' });
  } else if (/^https?:\/\//i.test(current)) {
    const info = await downloadImage(current);
    if (info) {
      const ext = extFromMime(info.mime);
      const path = 'assets/img/articles/' + hash + '.' + ext;
      files[path] = { b64: bytesToBase64(info.bytes) };
      localUrl = SITE_URL + '/' + path;
      const sha = await sha256Hex(info.bytes);
      localMeta = { url: current, key: imageKey(current), sha, width: info.width, height: info.height, source: meta.source || 'web', credit: meta.credit || '', sourceUrl: meta.sourceUrl || '', local: localUrl };
    } else {
      localUrl = fallback;
      localMeta = { url: fallback, source: 'card' };
    }
  } else {
    localUrl = fallback;
    localMeta = { url: fallback, source: 'card' };
  }
  for (const post of posts) {
    if (!post) continue;
    post.image = localUrl;
    if (localMeta && localMeta.source !== 'card') {
      post.imageCredit = localMeta.credit || post.imageCredit || '';
      post.imageSourceUrl = localMeta.sourceUrl || post.sourceUrl || '';
      post.imageSource = localMeta.source || 'web';
    } else {
      post.imageCredit = '';
      post.imageSourceUrl = '';
      post.imageSource = 'card';
    }
  }
  return localMeta;
}
async function savePendingBundle(env, path, bundle, message) {
  await commitFiles(env, message, { [path]: JSON.stringify(bundle, null, 2) + '\n' });
}
async function findEditingBundle(env) {
  const paths = await listPendingPaths(env);
  let best = null;
  for (const path of paths) {
    const bundle = await readRepoJson(env, path);
    if (!bundle || !bundle.editing || !bundle.editing.at) continue;
    const at = Date.parse(bundle.editing.at);
    if (!at || Date.now() - at > 30 * 60 * 1000) continue;
    if (!best || at > best.at) best = { path, bundle, at };
  }
  return best;
}
/* Message texte envoyé par l’utilisateur sur Telegram (réponse à une demande de correction). */
async function handleTelegramMessage(env, msg) {
  const chatId = msg && msg.chat ? String(msg.chat.id) : '';
  const allowedChat = String(env.TELEGRAM_CHAT_ID || '');
  if (allowedChat && chatId !== allowedChat) return new Response('forbidden', { status: 403 });
  const text = String((msg && msg.text) || '').trim();
  // commande /autoapprove on|off — on = publication directe (auto-approuvé) ; off = validation Telegram obligatoire
  const cmdNorm = text.replace(/^\//, '').replace(/@[A-Za-z0-9_]+/g, '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/[ -]/g, '_');
  const am = /^(?:auto_?approv(?:al|e)?|approval|approbation)(?:_?(on|off|true|false|1|0))?$/.exec(cmdNorm);
  if (am) {
    // pipeline manuel uniquement : l'auto-publication a été retirée
    await sendTelegram(env, '🔒 Publication manuelle uniquement — chaque article attend ta validation (Publier / Rejeter) sur sa carte Telegram. L’auto-publication a été retirée.');
    return new Response('ok', { status: 200 });
  }
  if (!text || text.startsWith('/')) return new Response('ok', { status: 200 });
  if (/^\/?(cancel|annuler|إلغاء)$/i.test(text)) {
    const found = await findEditingBundle(env);
    if (found) {
      delete found.bundle.editing;
      await savePendingBundle(env, found.path, found.bundle, 'edit: annulé — ' + pendingHash(found.bundle));
    }
    await sendTelegram(env, '✖️ Modification annulée.');
    return new Response('ok', { status: 200 });
  }
  const found = await findEditingBundle(env);
  if (!found) {
    await sendTelegram(env, 'Aucune modification en attente. Utilise les boutons de la carte d’un article.');
    return new Response('ok', { status: 200 });
  }
  const { path, bundle } = found;
  const hash = pendingHash(bundle);
  const editing = bundle.editing;
  if (editing.kind === 'text') {
    const lang = editing.lang;
    const post = (bundle.posts || []).find((p) => p.lang === lang);
    if (!post) {
      delete bundle.editing;
      await savePendingBundle(env, path, bundle, 'edit: langue introuvable — ' + hash);
      await sendTelegram(env, '❌ Version ' + String(lang || '').toUpperCase() + ' introuvable.');
      return new Response('ok', { status: 200 });
    }
    post.content = plainToHtml(text);
    post.readingTime = Math.max(1, Math.ceil(wordCount(post.content) / 200)) + ' MIN';
    delete bundle.editing;
    await savePendingBundle(env, path, bundle, 'edit: texte ' + lang + ' corrigé — ' + hash);
    await sendTelegram(env, '✏️ Texte ' + String(lang).toUpperCase() + ' corrigé pour « ' + bundleTitle(bundle) + ' ».');
    await sendApprovalPrompt(env, bundle, () => {});
    return new Response('ok', { status: 200 });
  }
  if (editing.kind === 'image-url') {
    const url = text.trim();
    if (!/^https?:\/\/[^\s]+$/i.test(url)) {
      await sendTelegram(env, '❌ URL invalide. Envoie une URL d’image http(s) valide, ou écris cancel.');
      return new Response('ok', { status: 200 });
    }
    for (const post of (bundle.posts || [])) post.image = url;
    bundle.image = { url, source: 'manual', credit: '' };
    delete bundle.editing;
    await savePendingBundle(env, path, bundle, 'edit: image changée — ' + hash);
    await sendTelegram(env, '🖼️ Image mise à jour pour « ' + bundleTitle(bundle) + ' ».');
    await sendApprovalPrompt(env, bundle, () => {});
    return new Response('ok', { status: 200 });
  }
  await sendTelegram(env, 'Aucune modification en attente.');
  return new Response('ok', { status: 200 });
}
async function handleTelegramUpdate(env, update) {
  if (update && update.message) return handleTelegramMessage(env, update.message);
  const cq = update && update.callback_query;
  if (!cq) return new Response('ok', { status: 200 });
  const chatId = cq && cq.message && cq.message.chat ? String(cq.message.chat.id) : '';
  const allowedChat = String(env.TELEGRAM_CHAT_ID || '');
  const cbId = cq.id;
  const data = String(cq.data || '');
  const answer = async (text) => { await tgApi(env, 'answerCallbackQuery', { callback_query_id: cbId, text: text.slice(0, 190) }); };
  if (allowedChat && chatId !== allowedChat) {
    await answer('Non autorisé');
    return new Response('forbidden', { status: 403 });
  }
  const m = /^(ap|rj|et|im|is|iu|cx|pub|skip):([a-zA-Z0-9_-]{1,40})$/.exec(data) || null;
  const lm = /^el:([a-zA-Z0-9_-]{1,40}):(ar|fr|en)$/.exec(data);
  if (!m && !lm) { await answer('Action inconnue'); return new Response('bad data', { status: 400 }); }
  const action = lm ? 'el' : m[1];
  const hash = (lm ? lm[1] : m[2]).toLowerCase();
  // --- sélection depuis la liste fraîche (pas encore dans data/pending/) ---
  if (action === 'pub') {
    return handleFreshlistPublish(env, chatId, hash, answer, cq);
  }
  if (action === 'skip') {
    return handleFreshlistSkip(env, chatId, hash, answer, cq);
  }
  const path = await findPendingPath(env, hash);
  if (!path) {
    await answer('Article introuvable (déjà traité ?)');
    if (cq.message && cq.message.message_id) await tgApi(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });
    return new Response('not found', { status: 404 });
  }
  const bundle = await readRepoJson(env, path);
  if (!bundle || !Array.isArray(bundle.posts) || !bundle.posts.length) {
    await answer('Fichier en attente illisible');
    return new Response('bad bundle', { status: 500 });
  }
  // --- menus d’édition ---
  if (action === 'et') {
    await tgApi(env, 'sendMessage', {
      chat_id: chatId,
      text: '✏️ Quelle langue veux-tu corriger ?\n« ' + bundleTitle(bundle) + ' »',
      reply_markup: { inline_keyboard: [[
        { text: '🇲🇦 العربية', callback_data: 'el:' + hash + ':ar' },
        { text: '🇫🇷 Français', callback_data: 'el:' + hash + ':fr' },
        { text: '🇬🇧 English', callback_data: 'el:' + hash + ':en' }
      ]] }
    });
    await answer('Choisis la langue');
    return new Response('ok', { status: 200 });
  }
  if (action === 'im') {
    await tgApi(env, 'sendMessage', {
      chat_id: chatId,
      text: '🖼️ Changer l’image — « ' + bundleTitle(bundle) + ' »',
      reply_markup: { inline_keyboard: [
        [{ text: '🔍 Chercher une image', callback_data: 'is:' + hash }],
        [{ text: '🔗 Coller une URL d’image', callback_data: 'iu:' + hash }]
      ] }
    });
    await answer('Choisis une option');
    return new Response('ok', { status: 200 });
  }
  if (action === 'el') {
    const lang = lm[2];
    bundle.editing = { kind: 'text', lang, at: new Date().toISOString() };
    await savePendingBundle(env, path, bundle, 'edit: attente texte ' + lang + ' — ' + hash);
    await tgApi(env, 'sendMessage', {
      chat_id: chatId,
      text: '✏️ Envoie le nouveau texte ' + lang.toUpperCase() + ' pour « ' + bundleTitle(bundle) + ' » en répondant à ce message.\n(écris cancel pour annuler)',
      reply_markup: { force_reply: true, selective: true, input_field_placeholder: 'Nouveau texte ' + lang.toUpperCase() + '…' }
    });
    await answer('Envoie le nouveau texte ' + lang.toUpperCase());
    return new Response('ok', { status: 200 });
  }
  if (action === 'iu') {
    bundle.editing = { kind: 'image-url', at: new Date().toISOString() };
    await savePendingBundle(env, path, bundle, 'edit: attente URL image — ' + hash);
    await tgApi(env, 'sendMessage', {
      chat_id: chatId,
      text: '🔗 Envoie l’URL de la nouvelle image (http/https) pour « ' + bundleTitle(bundle) + ' » en répondant à ce message.\n(écris cancel pour annuler)',
      reply_markup: { force_reply: true, selective: true, input_field_placeholder: 'https://…' }
    });
    await answer('Envoie l’URL de l’image');
    return new Response('ok', { status: 200 });
  }
  if (action === 'cx') {
    if (bundle.editing) {
      delete bundle.editing;
      await savePendingBundle(env, path, bundle, 'edit: annulé — ' + hash);
    }
    await answer('Annulé');
    return new Response('ok', { status: 200 });
  }
  if (action === 'is') {
    await answer('Recherche d’une image…');
    const ar = approvalPost(bundle);
    const fr = (bundle.posts || []).find((p) => p.lang === 'fr') || ar;
    const it = { link: bundle.sourceUrl || '', title: ar.title || fr.title || '', image: '', pageImage: '', raw: { creator: '' }, feed: { name: bundle.feed || '' }, pillar: bundle.pillar || '' };
    let pick = null;
    try {
      if (/^https?:\/\//i.test(it.link)) await enrichItem(it, env);
      const used = usedImagesFromLog(await loadImageLog(env), hash);
      const current = String(ar.image || '');
      if (current) used[imageKey(current)] = true; // force une autre image que l'actuelle
      pick = await pickBestImage(env, it, bundle.posts || [], used, () => {});
    } catch (e) { pick = null; }
    if (!pick || !pick.best) {
      await sendTelegram(env, '😕 Aucune image pertinente et propre trouvée pour « ' + bundleTitle(bundle) + ' ». Essaie « Coller une URL d’image ».');
      return new Response('ok', { status: 200 });
    }
    const found = pick.best.url;
    for (const post of (bundle.posts || [])) post.image = found;
    bundle.image = { url: found, key: pick.best.key, sha: pick.best.sha, width: pick.best.width, height: pick.best.height, source: 'web', credit: sanitizeCredit(bundle.feed || ''), sourceUrl: bundle.sourceUrl || '' };
    delete bundle.editing;
    await savePendingBundle(env, path, bundle, 'edit: image recherchée — ' + hash);
    await sendTelegram(env, '🖼️ Nouvelle image trouvée pour « ' + bundleTitle(bundle) + ' » (pertinence ' + pick.best.subject + '/100).');
    await sendApprovalPrompt(env, bundle, () => {});
    return new Response('ok', { status: 200 });
  }
  // --- publier / rejeter ---
  let resultText = '';
  if (action === 'ap') {
    const files = {};
    // image localisée dans le repo (assets/img/articles/<hash>.<ext>) ou visuel de marque Scoop212
    let imgMeta = null;
    try {
      imgMeta = await localizeBundleImages(env, bundle, hash, files);
      const imgLog = await loadImageLog(env);
      if (imgMeta && imgMeta.source !== 'card' && imgMeta.sha) addImageLogEntry(imgLog, hash, { url: imgMeta.url, key: imgMeta.key, sha: imgMeta.sha, width: imgMeta.width, height: imgMeta.height, source: imgMeta.source || 'web', credit: imgMeta.credit || '' });
      else addImageLogEntry(imgLog, hash, { url: imgMeta ? imgMeta.url : '', key: '', sha: '', source: 'card', credit: '' });
      files['data/image-log.json'] = JSON.stringify(imgLog, null, 1) + '\n';
    } catch (e) { /* image non bloquante */ }
    for (const post of bundle.posts) {
      if (!post || !post.slug) continue;
      files['data/posts/' + post.slug + '.json'] = JSON.stringify(post, null, 2) + '\n';
    }
    if (!Object.values(files).some((v) => v !== null && v && typeof v === 'object' && v.b64 === undefined)) { await answer('Aucun article à publier'); return new Response('empty', { status: 400 }); }
    files[path] = null; // supprime le fichier en attente dans le même commit
    try {
      await commitFiles(env, 'approve: publication (' + new Date().toISOString().slice(0, 16) + 'Z) — ' + hash, files);
    } catch (e) {
      await answer('Échec GitHub : ' + (e && e.message ? e.message : e));
      return new Response('commit failed', { status: 500 });
    }
    resultText = '✅ Publié';
    try { await runSocial(env, bundle.posts, () => {}); } catch (e) { /* social optionnel */ }
    const fr = bundle.posts.find((p) => p.lang === 'fr') || bundle.posts[0];
    await sendTelegram(env, '✅ Scoop212 — publié : ' + (fr.title || hash));
  } else {
    try {
      await commitFiles(env, 'reject: article rejeté (' + new Date().toISOString().slice(0, 16) + 'Z) — ' + hash, { [path]: null });
    } catch (e) {
      await answer('Échec GitHub : ' + (e && e.message ? e.message : e));
      return new Response('commit failed', { status: 500 });
    }
    resultText = '❌ Rejeté';
    const fr = (bundle.posts || []).find((p) => p.lang === 'fr') || (bundle.posts || [])[0] || {};
    await sendTelegram(env, '❌ Scoop212 — rejeté : ' + (fr.title || hash));
  }
  await answer(resultText);
  if (cq.message && cq.message.message_id) {
    await tgApi(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });
  }
  return new Response('ok', { status: 200 });
}

async function runAutomation(env, opts = {}) {
  const logs = [];
  const log = (m) => { logs.push(m); console.log(m); };
  const done = (summary) => ({ summary: summary || '', logs });
  const hasAI = !!env.GEMINI_API_KEY;
  if (!hasAI || !env.GITHUB_TOKEN) {
    log('Scoop212 cron: clé IA (GEMINI_API_KEY) ou GITHUB_TOKEN manquante dans les secrets du Worker');
    return done('secrets manquants');
  }
  const [control, prevLast] = await Promise.all([getControl(env), readRepoJson(env, 'data/last-run.json')]);
  if (control.paused && !opts.force) {
    log('Scoop212 cron: automatisation en pause (data/control.json)');
    return done('en pause');
  }
  const manualReq = control.runRequest && (!prevLast || prevLast.requestHandled !== control.runRequest) ? control.runRequest : '';
  const forced = !!opts.force || !!manualReq;
  if (manualReq) log('Scoop212 cron: déclenchement manuel demandé (' + manualReq + ')');
  log('Scoop212 cron: pipeline manuel — rien n’est publié sans validation (Publier / Rejeter)');

  const markRequestHandled = async (extra) => {
    if (!manualReq) return;
    const report = Object.assign({}, prevLast || {}, {
      at: new Date().toISOString(),
      requestHandled: manualReq
    }, extra || {});
    try {
      await commitFiles(env, 'cron: demande manuelle traitée', { 'data/last-run.json': JSON.stringify(report, null, 2) + '\n' });
    } catch (e) { log('Scoop212 cron: demande manuelle non marquée — ' + (e && e.message ? e.message : e)); }
  };

  // 1) article choisi dans la liste fraîche (✅ sur Telegram) → brouillon + image + carte d'approbation
  const queued = await processFreshQueue(env, log, control);
  if (queued) return done(queued.summary);

  // 2) réparation d'image demandée depuis l'admin (Review) → un job par minute
  const job = await processImageJob(env, log);
  if (job) return done(job.summary);

  // 3) toutes les 15 min (ou demande manuelle) : liste fraîche sur Telegram — sélection manuelle uniquement
  const now = new Date();
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    log('Scoop212 cron: Telegram non configuré — la liste fraîche ne peut pas être envoyée (pipeline manuel)');
    if (forced) await markRequestHandled({ freshList: { count: 0, at: now.toISOString(), note: 'Telegram non configuré' } });
    return done('Telegram non configuré');
  }
  if (forced || now.getUTCMinutes() % FRESH_SLOT_MIN === 0) {
    const r = await sendFreshArticleList(env, log);
    if (forced) await markRequestHandled({ freshList: { count: (r && r.count) || 0, at: new Date().toISOString(), forced: true } });
    return done('liste fraîche : ' + ((r && r.count) || 0) + ' article(s)');
  }
  return done('sélection manuelle uniquement — rien à faire');
}

async function sendFreshArticleList(env, log) {
  if (!env || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    if (log) log('Scoop212 freshlist: Telegram non configuré');
    return { ok: false, skipped: 'Telegram non configuré', count: 0 };
  }
  const now = new Date();
  const nowMs = now.getTime();
  const allFeeds = await fetchFeeds(env);
  if (!allFeeds.length) { if (log) log('Scoop212 freshlist: feeds.json illisible'); return { ok: false, skipped: 'feeds illisible', count: 0 }; }
  const enabledFeeds = allFeeds.filter((f) => f.enabled !== false);
  enabledFeeds.sort((a, b) => (b.priority || 5) - (a.priority || 5));

  // Cloudflare plafonne les sous-requêtes par invocation : un quart des flux par créneau de 15 min
  // (round-robin sur la liste triée par priorité → chaque flux couvert 1×/heure).
  const groups = [[], [], [], []];
  enabledFeeds.forEach((f, i) => groups[i % groups.length].push(f));
  const slot = Math.floor(nowMs / (FRESH_SLOT_MIN * 60 * 1000));
  const partIdx = slot % groups.length;
  const sliceFeeds = groups[partIdx];
  if (log) log('Scoop212 freshlist: volet ' + (partIdx + 1) + '/' + groups.length + ' — ' + sliceFeeds.length + ' flux');

  // états exclus : déjà publié / en attente / en file / ignoré
  const [rules, paths, dismissed, prevFresh] = await Promise.all([
    loadRules(env),
    getTreePaths(env),
    readRepoJson(env, 'data/dismissed.json').catch(() => ({})),
    readRepoJson(env, 'data/freshlist.json').catch(() => ({}))
  ]);
  const takenHashes = new Set();
  for (const p of paths) {
    let m = /-([a-f0-9]{6})-(?:fr|en|ar)\.json$/.exec(p);
    if (m && p.indexOf('data/posts/') === 0) takenHashes.add(m[1]);
    m = /-([a-f0-9]{6})\.json$/.exec(p);
    if (m && p.indexOf('data/pending/') === 0) takenHashes.add(m[1]);
    m = /^data\/queue\/([a-f0-9]{6})\.json$/.exec(p);
    if (m) takenHashes.add(m[1]);
  }
  const dismissedMap = (dismissed && typeof dismissed === 'object') ? dismissed : {};

  const results = await Promise.all(sliceFeeds.map(async (feed) => {
    try { return { feed, items: await fetchFeed(feed) }; }
    catch (e) { return null; }
  }));

  const items = [];
  const seenKeys = new Set();
  let gateRejected = 0;
  for (const r of results) {
    if (!r) continue;
    for (const raw of r.items) {
      const d = new Date(raw.dateRaw);
      if (isNaN(d.getTime())) continue;
      const title = cleanTitle(raw.title);
      if (!title) continue;
      const nt = normTitle(title);
      const key = 't:' + (nt ? nt.slice(0, 90) : raw.link || title);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const ageH = (nowMs - d.getTime()) / 36e5;
      if (ageH > MAX_AGE_HOURS || ageH < -6) continue;
      const it = {
        feed: r.feed, raw, title, link: raw.link || '', key, date: d,
        fresh: true, bodyText: raw.bodyText || '', categories: raw.categories || [], image: raw.image || '',
        priority: r.feed.priority || 5,
        pillar: feedPillar(r.feed)
      };
      const hash = (await sha1Hex(it.link || it.title)).slice(0, 6);
      if (takenHashes.has(hash) || dismissedMap[hash]) continue;
      const g = evaluateItem(it, rules, nowMs);
      if (!g.accept) { gateRejected++; continue; }
      it.gate = g;
      it.score = g.score;
      it.hash = hash;
      items.push(it);
    }
  }
  items.sort((a, b) => b.score - a.score || b.date.getTime() - a.date.getTime());

  // regroupe les dépêches sur le même événement : on ne garde que la meilleure
  const kept = [];
  for (const it of items) {
    if (kept.some((k) => isSameStory(k.title, it.title))) continue;
    kept.push(it);
  }
  const top = kept.slice(0, FRESH_TOP_N);
  if (log) log('Scoop212 freshlist: ' + items.length + ' retenus par le gate (' + gateRejected + ' écartés), ' + kept.length + ' après regroupement, ' + top.length + ' envoyés');
  if (!top.length) return { ok: true, count: 0, sent: false };

  // fusionne avec la liste précédente (2 h max, 30 entrées max) pour que les boutons restent cliquables
  const freshlist = {};
  const keptPrev = Object.entries(prevFresh || {})
    .filter(([, v]) => v && v.at && nowMs - Date.parse(v.at) < 2 * 3600 * 1000)
    .sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at))
    .slice(0, 30);
  for (const [k, v] of keptPrev) freshlist[k] = v;
  for (const s of top) {
    freshlist[s.hash] = {
      feed: s.feed ? s.feed.name : '',
      feedUrl: s.feed ? s.feed.url : '',
      lang: s.feed ? s.feed.lang : '',
      category: s.feed ? (s.feed.category || '') : '',
      pillar: s.pillar,
      title: s.title,
      link: s.link,
      date: s.date.toISOString(),
      bodyText: s.bodyText || '',
      categories: s.categories || [],
      image: s.image || '',
      score: s.score,
      at: now.toISOString()
    };
  }
  await commitFiles(env, 'freshlist: mise à jour (' + now.toISOString().slice(0, 16) + 'Z)', { 'data/freshlist.json': JSON.stringify(freshlist, null, 2) + '\n' });

  // message Telegram (articles numérotés → boutons ✅ 1 … ✅ 15)
  const lines = ['📰 Scoop212 — articles frais (volet ' + (partIdx + 1) + '/' + groups.length + ')', '', 'Choisis avec ✅ N ci-dessous :', ''];
  const buttons = [];
  let n = 0;
  for (const s of top) {
    n++;
    const title = String(s.title || '').slice(0, 60);
    const feedName = String((s.feed && s.feed.name) || '').slice(0, 24);
    const ageH = Math.round(((nowMs - s.date.getTime()) / 36e5) * 10) / 10;
    lines.push(n + '. ' + (PILLAR_EMOJI[s.pillar] || '•') + ' ' + title + ' — ' + feedName + ' (' + ageH + 'h)');
    buttons.push({ text: '✅ ' + n, callback_data: 'pub:' + s.hash });
  }
  const keyboard = [];
  for (let i = 0; i < buttons.length; i += 3) keyboard.push(buttons.slice(i, i + 3));
  keyboard.push([{ text: '❌ Tout ignorer', callback_data: 'skip:all' }]);

  await tgApi(env, 'sendMessage', {
    chat_id: env.TELEGRAM_CHAT_ID,
    text: lines.join('\n').slice(0, 4000),
    reply_markup: { inline_keyboard: keyboard }
  });
  if (log) log('Scoop212 freshlist: ' + top.length + ' articles envoyés sur Telegram');
  return { ok: true, count: top.length, sent: true };
}

function scoreEmoji(score) {
  if (score >= 60) return '🔥';
  if (score >= 40) return '⭐';
  if (score >= 20) return '📰';
  return '•';
}

/* Sélectionne un article depuis la liste fraîche : dépose un fichier de file dédié
   (data/queue/<hash>.json) — pas de read-modify-write partagé, donc plusieurs clics
   simultanés ne s'écrasent plus. Le cron suivant rédige FR/EN/AR, choisit l'image et
   envoie la carte d'approbation. */
async function handleFreshlistPublish(env, chatId, hash, answer, cq) {
  const freshlist = await readRepoJson(env, 'data/freshlist.json') || {};
  const item = freshlist[hash];
  if (!item) {
    await answer('Article introuvable dans la liste fraîche (déjà traité ?)');
    if (cq.message && cq.message.message_id) await tgApi(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });
    return new Response('not found', { status: 404 });
  }
  // revérifie le gate éditorial au clic
  const rules = await loadRules(env);
  const gateFeed = { name: item.feed || 'Source', url: item.feedUrl || '', lang: item.lang || '', category: item.category || '', pillar: item.pillar || '', priority: 5 };
  const g = evaluateItem({ title: item.title || '', bodyText: item.bodyText || '', categories: item.categories || [], feed: gateFeed, date: item.date, priority: 5 }, rules, Date.now());
  if (!g.accept) {
    delete freshlist[hash];
    try {
      await commitFiles(env, 'freshlist: écarté par le filtre (' + hash + ')', { 'data/freshlist.json': JSON.stringify(freshlist, null, 2) + '\n' });
    } catch (e) { /* non bloquant */ }
    await answer('Écarté par le filtre éditorial : ' + g.reason);
    if (cq.message && cq.message.message_id) await tgApi(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });
    return new Response('rejected', { status: 200 });
  }
  const entry = {
    hash: hash,
    feed: item.feed || '',
    feedUrl: item.feedUrl || '',
    lang: item.lang || '',
    category: item.category || '',
    pillar: item.pillar || g.pillar,
    score: g.score,
    title: item.title || '',
    link: item.link || '',
    date: item.date || '',
    bodyText: item.bodyText || '',
    categories: item.categories || [],
    image: item.image || '',
    requestedAt: new Date().toISOString(),
    attempts: 0
  };
  try {
    await commitFiles(env, 'freshlist: sélection → file de génération (' + hash + ')', { ['data/queue/' + hash + '.json']: JSON.stringify(entry, null, 2) + '\n' });
  } catch (e) {
    await answer('Échec GitHub : ' + (e && e.message ? e.message : e));
    return new Response('commit failed', { status: 500 });
  }
  await answer('✅ En file — brouillon FR/EN/AR + image puis carte d’approbation (~1 min)');
  return new Response('ok', { status: 200 });
}

const FRESH_QUEUE_MAX_ATTEMPTS = 3;
async function processFreshQueue(env, log, control) {
  const paths = await getTreePaths(env);
  const queuePaths = [...paths].filter((p) => p.indexOf('data/queue/') === 0 && p.endsWith('.json')).sort();
  if (!queuePaths.length) return null;
  const queuePath = queuePaths[0];
  const hash = queuePath.slice('data/queue/'.length, -'.json'.length);
  const item = await readRepoJson(env, queuePath);
  if (!item) return null;
  // Retire le fichier de file + l'entrée de la liste fraîche (lecture fraîche via API GitHub).
  const removeQueueAndFresh = async (extra) => {
    const files = Object.assign({}, extra || {});
    files[queuePath] = null;
    const freshlist = await readRepoJson(env, 'data/freshlist.json');
    if (freshlist && freshlist[hash]) {
      delete freshlist[hash];
      files['data/freshlist.json'] = JSON.stringify(freshlist, null, 2) + '\n';
    }
    return files;
  };

  const date = new Date(item.date || '');
  if (isNaN(date.getTime())) date.setTime(Date.now());
  const feed = { name: item.feed || 'Source', url: item.feedUrl || '', lang: item.lang || '', category: item.category || '', pillar: item.pillar || '', priority: 5 };
  const it = {
    feed,
    raw: { creator: '', categories: item.categories || [] },
    title: item.title || '',
    link: item.link || '',
    key: 't:' + (normTitle(item.title) || item.link || hash),
    date,
    fresh: true,
    bodyText: item.bodyText || '',
    categories: item.categories || [],
    image: item.image || '',
    priority: 5,
    hash,
    pillar: item.pillar || ''
  };
  it.pillar = feedPillar(feed);

  // Déjà publié ou déjà en attente d'approbation ? → retire simplement de la file
  const alreadyPost = [...paths].some((p) => p.indexOf('data/posts/') === 0 && p.indexOf('-' + hash + '-') !== -1);
  const alreadyPending = [...paths].some((p) => p.indexOf('data/pending/') === 0 && p.endsWith('-' + hash + '.json'));
  if (alreadyPost || alreadyPending) {
    const files = await removeQueueAndFresh();
    await commitFiles(env, 'freshlist: déjà traité (' + hash + ')', files);
    if (log) log('Scoop212 freshlist: article déjà publié ou en attente (' + hash + ')');
    return { processed: true, summary: 'liste fraîche : déjà traité (' + hash + ')' };
  }

  try {
    if (!env.GEMINI_API_KEY || !env.GITHUB_TOKEN) throw new Error('GEMINI_API_KEY ou GITHUB_TOKEN manquant');
    await enrichItem(it, env);
    const { byLang, model, stories } = await generateStories(env, it);
    // Image engine v2 : meilleure image notée (pertinente, propre, taille OK, jamais réutilisée)
    // → sinon visuel de marque Scoop212 (jamais de placeholder gris).
    let imgMeta;
    let pick = null;
    try {
      const imgLog = await loadImageLog(env);
      const used = usedImagesFromLog(imgLog, hash);
      pick = await pickBestImage(env, it, stories, used, log);
    } catch (e) {
      if (log) log('Scoop212 image: erreur — ' + (e && e.message ? e.message : e));
    }
    if (pick && pick.best) {
      it.pageImage = pick.best.url;
      it.imageSource = 'web';
      it.imageCredit = sanitizeCredit((it.feed && it.feed.name) || '');
      it.imageSourceUrl = it.link || '';
      imgMeta = { url: pick.best.url, key: pick.best.key, sha: pick.best.sha, width: pick.best.width, height: pick.best.height, subject: pick.best.subject, source: 'web', credit: it.imageCredit, sourceUrl: it.imageSourceUrl };
    } else {
      it.pageImage = cardImageFor(it);
      it.imageSource = 'card';
      it.imageCredit = '';
      it.imageSourceUrl = '';
      imgMeta = { url: it.pageImage, source: 'card' };
      if (log) log('Scoop212 image: aucune image valable → visuel de marque ' + it.pageImage);
    }
    const builtPosts = [];
    for (const lang of LANGS) {
      const st = byLang.get(lang);
      if (!st) continue;
      builtPosts.push(buildPost(it, st, hash));
    }
    if (!builtPosts.length) throw new Error('aucun article généré');
    const files = await removeQueueAndFresh();
    // Toujours en attente d'approbation : le pipeline est manuel uniquement (Publier / Rejeter).
    const pendingId = String(builtPosts[0].slug || '').replace(/-[a-z]{2}$/, '') || hash;
    const bundle = {
      id: pendingId,
      hash: hash,
      createdAt: new Date().toISOString(),
      model,
      pillar: it.pillar,
      sourceUrl: it.link || '',
      sourceTitle: it.raw.creator || it.feed.name || '',
      feed: it.feed.name || '',
      image: imgMeta,
      posts: builtPosts
    };
    files['data/pending/' + pendingId + '.json'] = JSON.stringify(bundle, null, 2) + '\n';
    const sha = await commitFiles(env, 'freshlist: brouillon → en attente d’approbation (' + hash + ')', files);
    if (log) log('Scoop212 freshlist: en attente d’approbation ' + pendingId + ' (' + builtPosts.map((p) => p.lang).join(' · ') + ') @ ' + sha);
    await sendApprovalPrompt(env, bundle, log);
    return { processed: true, summary: 'liste fraîche : en attente d’approbation ' + pendingId };
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    const attempts = (Number(item.attempts) || 0) + 1;
    if (log) log('Scoop212 freshlist: échec génération ' + hash + ' (' + attempts + '/' + FRESH_QUEUE_MAX_ATTEMPTS + ') — ' + msg);
    try {
      if (attempts < FRESH_QUEUE_MAX_ATTEMPTS) {
        const retry = Object.assign({}, item, { attempts, lastError: msg.slice(0, 300) });
        await commitFiles(env, 'freshlist: échec génération, nouvel essai (' + hash + ') ' + attempts + '/' + FRESH_QUEUE_MAX_ATTEMPTS, { [queuePath]: JSON.stringify(retry, null, 2) + '\n' });
      } else {
        const files = await removeQueueAndFresh();
        await commitFiles(env, 'freshlist: échec définitif (' + hash + ')', files);
        await sendTelegram(env, '❌ Scoop212 — échec de génération pour « ' + String(it.title || hash).slice(0, 80) + ' » (' + FRESH_QUEUE_MAX_ATTEMPTS + ' essais) : ' + msg.slice(0, 200));
      }
    } catch (e2) {
      if (log) log('Scoop212 freshlist: file non mise à jour — ' + (e2 && e2.message ? e2.message : e2));
    }
    return { processed: true, summary: 'liste fraîche : échec génération (' + attempts + '/' + FRESH_QUEUE_MAX_ATTEMPTS + ')' };
  }
}

async function handleFreshlistSkip(env, chatId, hash, answer, cq) {
  const freshlist = await readRepoJson(env, 'data/freshlist.json') || {};
  const dismissed = (await readRepoJson(env, 'data/dismissed.json')) || {};
  const nowIso = new Date().toISOString();
  const files = {};
  if (hash === 'all') {
    const entries = Object.entries(freshlist);
    for (const [h, v] of entries) dismissed[h] = { at: nowIso, title: String((v && v.title) || '').slice(0, 120) };
    for (const h of Object.keys(freshlist)) delete freshlist[h];
    await answer(entries.length ? (entries.length + ' article(s) ignoré(s)') : 'Liste déjà vide');
  } else {
    const title = String((freshlist[hash] && freshlist[hash].title) || '').slice(0, 120);
    delete freshlist[hash];
    dismissed[hash] = { at: nowIso, title };
    await answer('Article ignoré');
  }
  // purge > 14 jours
  const cutoff = Date.now() - 14 * 24 * 3600 * 1000;
  for (const [h, v] of Object.entries(dismissed)) {
    if (!v || !v.at || Date.parse(v.at) < cutoff) delete dismissed[h];
  }
  files['data/freshlist.json'] = JSON.stringify(freshlist, null, 2) + '\n';
  files['data/dismissed.json'] = JSON.stringify(dismissed, null, 2) + '\n';
  await commitFiles(env, 'freshlist: ignoré (' + (hash === 'all' ? 'tout' : hash) + ')', files);
  if (cq.message && cq.message.message_id) await tgApi(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });
  return new Response('ok', { status: 200 });
}

/* Enregistre l'erreur dans data/last-run.json, compte les échecs consécutifs et alerte sur Telegram. */
/* ================= admin Review : histoires, badges image, réparation ================= */
function storyKeyOfPost(p) {
  const m = /-([a-f0-9]{6})-(fr|en|ar)$/.exec(String((p && p.slug) || ''));
  if (m) return m[1];
  return String((p && p.slug) || '').replace(/-(fr|en|ar)$/, '');
}
function postHashOfSlug(slug) {
  const m = /-([a-f0-9]{6})-(fr|en|ar)$/.exec(String(slug || ''));
  return m ? m[1] : '';
}
function sourceDomainOf(u) {
  try { return new URL(String(u || '')).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
}
function imageHostOf(u) {
  try { return new URL(String(u || '')).hostname.toLowerCase(); } catch (e) { return ''; }
}
const REVIEW_SEARCH_THUMB_RE = /(^|\.)bing\.com$|th\.bing\.com|gstatic\.com|encrypted-tbn|duckduckgo|yimg\.com|googleusercontent/i;
function reviewBadges(images, dupKeys, hash, imageLog) {
  const badges = [];
  const list = images || [];
  const nonEmpty = list.filter(Boolean);
  if (nonEmpty.length < list.length) badges.push('manquante');
  if (nonEmpty.some((u) => /placehold\.co|text=SCOOP212/i.test(u))) badges.push('placeholder');
  const web = nonEmpty.filter((u) => !isCardImage(u));
  if (web.some((u) => REVIEW_SEARCH_THUMB_RE.test(imageHostOf(u)))) badges.push('miniature-recherche');
  if (web.some((u) => (dupKeys[imageKey(u)] || 0) > 1)) badges.push('doublon');
  if (web.some((u) => !imagePrecheck(u, null).ok)) badges.push('peu-probable');
  const entry = imageLog && imageLog.entries ? imageLog.entries[hash] : null;
  if (web.length && !entry) badges.push('non-verifiee');
  return badges;
}
/* Construit la liste des histoires (1 entrée = 1 histoire, toutes langues groupées) + badges image. */
async function reviewStoriesFromIndex(env) {
  const [idx, imageLog] = await Promise.all([readRepoJson(env, 'data/posts.json'), loadImageLog(env)]);
  const posts = Array.isArray(idx) ? idx : ((idx && idx.posts) || []);
  const groups = new Map();
  for (const p of posts) {
    if (!p || !p.slug) continue;
    const key = storyKeyOfPost(p);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const dupKeys = {};
  for (const p of posts) {
    if (p && p.image && !isCardImage(p.image)) {
      const k = imageKey(p.image);
      dupKeys[k] = (dupKeys[k] || 0) + 1;
    }
  }
  const stories = [];
  for (const [key, list] of groups) {
    const byLang = {};
    for (const p of list) byLang[p.lang || 'fr'] = p;
    const main = byLang.fr || byLang.en || byLang.ar || list[0];
    const images = [];
    for (const l of LANGS) if (byLang[l]) images.push(byLang[l].image || '');
    const badges = reviewBadges(images, dupKeys, key, imageLog);
    const titles = {};
    const slugs = {};
    for (const l of LANGS) {
      if (byLang[l]) {
        titles[l] = byLang[l].title || '';
        slugs[l] = byLang[l].slug;
      }
    }
    stories.push({
      key,
      hash: postHashOfSlug(main.slug),
      title: main.title || '',
      titles,
      slugs,
      langs: list.map((p) => p.lang).filter(Boolean),
      date: main.date || '',
      category: main.category || '',
      section: main.section || '',
      pillar: main.pillar || '',
      source: sourceDomainOf(main.sourceUrl),
      sourceUrl: main.sourceUrl || '',
      sourceTitle: main.sourceTitle || '',
      image: images.find(Boolean) || '',
      images,
      verified: !!(imageLog && imageLog.entries && imageLog.entries[key]),
      badges
    });
  }
  stories.sort((a, b) => (b.badges.length ? 1 : 0) - (a.badges.length ? 1 : 0) || String(b.date).localeCompare(String(a.date)));
  return { stories, imageLog, posts };
}
function reviewItemFromStory(story, pillar) {
  const feed = { name: story.sourceTitle || story.source || 'Source', url: story.sourceUrl || '', lang: 'fr', pillar: pillar || 'maroc', priority: 5 };
  return {
    feed,
    raw: { creator: story.sourceTitle || '' },
    title: story.titles.fr || story.titles.en || story.titles.ar || story.title || '',
    link: story.sourceUrl || '',
    date: new Date(story.date || Date.now()),
    bodyText: '',
    categories: [],
    image: '',
    pageImage: '',
    pillar: feed.pillar
  };
}
async function adminDeleteStory(env, key) {
  const paths = await getTreePaths(env);
  const files = {};
  for (const p of paths) {
    if (p.indexOf('data/posts/') === 0 && p.endsWith('.json')) {
      const slug = p.slice('data/posts/'.length, -'.json'.length);
      if (storyKeyOfPost({ slug }) === key) files[p] = null;
    }
  }
  if (/^[a-f0-9]{6}$/.test(key)) {
    for (const p of paths) {
      if (p.indexOf('data/pending/') === 0 && p.endsWith('-' + key + '.json')) files[p] = null;
      if (p === 'data/queue/' + key + '.json') files[p] = null;
    }
  }
  const n = Object.values(files).filter((v) => v === null).length;
  if (!n) throw new Error('aucun fichier trouvé pour ' + key);
  const sha = await commitFiles(env, 'admin: suppression de l’histoire (' + key + ') — ' + n + ' fichier(s)', files);
  return { deleted: n, commit: sha };
}
async function adminCreateJobs(env, keys) {
  const files = {};
  const nowIso = new Date().toISOString();
  const clean = [];
  for (const k of keys || []) {
    const key = String(k || '').trim();
    if (!/^[A-Za-z0-9._-]{1,90}$/.test(key)) continue;
    if (clean.includes(key)) continue;
    clean.push(key);
    files['data/jobs/' + key + '.json'] = JSON.stringify({ key, requestedAt: nowIso, attempts: 0 }, null, 2) + '\n';
    if (clean.length >= 200) break;
  }
  if (!clean.length) throw new Error('aucune histoire valide');
  const sha = await commitFiles(env, 'admin: réparation images demandée (' + clean.length + ' histoire(s))', files);
  return { queued: clean.length, commit: sha };
}
/* Cherche des images candidates (moteur v2) pour une histoire publiée — la meilleure est en tête. */
async function adminImageCandidates(env, key) {
  const data = await reviewStoriesFromIndex(env);
  const story = data.stories.find((s) => s.key === key);
  if (!story) throw new Error('histoire introuvable');
  const it = reviewItemFromStory(story, story.pillar || 'maroc');
  if (/^https?:\/\//i.test(it.link)) await enrichItem(it, env);
  const used = usedImagesFromLog(data.imageLog, story.hash || key);
  if (story.image) used[imageKey(story.image)] = true; // on cherche autre chose que l'image actuelle
  const storyTitles = LANGS.map((l) => ({ lang: l, title: story.titles[l] })).filter((x) => x.title);
  const pick = await pickBestImage(env, it, storyTitles, used, () => {});
  return {
    key,
    candidates: (pick.candidates || []).slice(0, 4).map((c) => ({ url: c.url, width: c.width, height: c.height, subject: c.subject })),
    card: IMG_CARDS_BASE + (PILLAR_CARD[story.pillar || 'maroc'] || PILLAR_CARD.maroc)
  };
}
/* Applique une image (ou le visuel de marque) à toutes les langues d'une histoire, copie l'image dans le repo. */
async function adminApplyStoryImage(env, key, url, credit) {
  const data = await reviewStoriesFromIndex(env);
  const story = data.stories.find((s) => s.key === key);
  if (!story) throw new Error('histoire introuvable');
  const storyPosts = data.posts.filter((p) => p && p.slug && storyKeyOfPost(p) === key);
  if (!storyPosts.length) throw new Error('articles introuvables');
  const files = {};
  const hash = story.hash || key;
  let finalUrl = url;
  let logMeta = null;
  if (!isCardImage(url)) {
    const info = await downloadImage(url);
    if (!info || !imageTechOk(info)) throw new Error('image refusée (téléchargement/dimensions)');
    const ext = extFromMime(info.mime);
    const path = 'assets/img/articles/' + hash + '.' + ext;
    files[path] = { b64: bytesToBase64(info.bytes) };
    finalUrl = SITE_URL + '/' + path;
    logMeta = { url, key: imageKey(url), sha: await sha256Hex(info.bytes), width: info.width, height: info.height, source: 'review', credit: sanitizeCredit(credit || story.sourceTitle || story.source || '') };
  }
  for (const p of storyPosts) {
    const full = Object.assign({}, p);
    full.image = finalUrl;
    if (logMeta) {
      full.imageCredit = logMeta.credit;
      full.imageSourceUrl = full.sourceUrl || '';
      full.imageSource = 'review';
    } else {
      full.imageCredit = '';
      full.imageSourceUrl = '';
      full.imageSource = 'card';
    }
    files['data/posts/' + full.slug + '.json'] = JSON.stringify(full, null, 2) + '\n';
  }
  addImageLogEntry(data.imageLog, hash, logMeta || { url: finalUrl, key: '', sha: '', source: 'card', credit: '' });
  files['data/image-log.json'] = JSON.stringify(data.imageLog, null, 1) + '\n';
  const sha = await commitFiles(env, 'admin: image réparée (' + key + ')', files);
  return { key, image: finalUrl, posts: storyPosts.length, commit: sha };
}
/* Job de réparation d'image (data/jobs/<key>.json) : traité un par minute par le cron. */
async function processImageJob(env, log) {
  const paths = await getTreePaths(env);
  const jobs = [...paths].filter((p) => p.indexOf('data/jobs/') === 0 && p.endsWith('.json')).sort();
  if (!jobs.length) return null;
  const jobPath = jobs[0];
  const job = await readRepoJson(env, jobPath);
  if (!job || !job.key) {
    try { await commitFiles(env, 'jobs: entrée invalide retirée', { [jobPath]: null }); } catch (e) {}
    return { processed: true, summary: 'job image invalide' };
  }
  const key = String(job.key);
  try {
    const data = await reviewStoriesFromIndex(env);
    const story = data.stories.find((s) => s.key === key);
    if (!story) throw new Error('histoire introuvable');
    const storyPosts = data.posts.filter((p) => p && p.slug && storyKeyOfPost(p) === key);
    if (!storyPosts.length) throw new Error('articles introuvables');
    const hash = story.hash || key;
    const it = reviewItemFromStory(story, story.pillar || 'maroc');
    if (/^https?:\/\//i.test(it.link)) await enrichItem(it, env);
    const used = usedImagesFromLog(data.imageLog, hash);
    if (story.image) used[imageKey(story.image)] = true;
    const storyTitles = LANGS.map((l) => ({ lang: l, title: story.titles[l] })).filter((x) => x.title);
    let pick = null;
    try { pick = await pickBestImage(env, it, storyTitles, used, log); } catch (e) { if (log) log('Scoop212 job image: ' + (e && e.message ? e.message : e)); }
    const files = {};
    let finalUrl = '';
    let logEntry = null;
    if (pick && pick.best) {
      const ext = extFromMime(pick.best.mime || 'image/jpeg');
      const path = 'assets/img/articles/' + hash + '.' + ext;
      files[path] = { b64: bytesToBase64(pick.best.bytes) };
      finalUrl = SITE_URL + '/' + path;
      logEntry = { url: pick.best.url, key: pick.best.key, sha: pick.best.sha, width: pick.best.width, height: pick.best.height, source: 'job', credit: sanitizeCredit(story.sourceTitle || story.source || '') };
    } else {
      finalUrl = IMG_CARDS_BASE + (PILLAR_CARD[story.pillar || 'maroc'] || PILLAR_CARD.maroc);
      logEntry = { url: finalUrl, key: '', sha: '', source: 'card', credit: '' };
    }
    for (const p of storyPosts) {
      const full = Object.assign({}, p);
      full.image = finalUrl;
      if (pick && pick.best) {
        full.imageCredit = logEntry.credit;
        full.imageSourceUrl = full.sourceUrl || '';
        full.imageSource = 'job';
      } else {
        full.imageCredit = '';
        full.imageSourceUrl = '';
        full.imageSource = 'card';
      }
      files['data/posts/' + full.slug + '.json'] = JSON.stringify(full, null, 2) + '\n';
    }
    addImageLogEntry(data.imageLog, hash, logEntry);
    files['data/image-log.json'] = JSON.stringify(data.imageLog, null, 1) + '\n';
    files[jobPath] = null;
    const sha = await commitFiles(env, 'jobs: image réparée (' + key + ') ' + (pick && pick.best ? 'photo' : 'visuel Scoop212'), files);
    if (log) log('Scoop212 job image: ' + key + ' → ' + (pick && pick.best ? 'photo ' + pick.best.width + '×' + pick.best.height + ' sujet=' + pick.best.subject : 'visuel de marque') + ' @ ' + sha);
    return { processed: true, summary: 'job image réparé (' + key + ')' };
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    const attempts = (Number(job.attempts) || 0) + 1;
    if (log) log('Scoop212 job image ' + key + ' échec (' + attempts + '/2) — ' + msg);
    try {
      if (attempts < 2) {
        await commitFiles(env, 'jobs: nouvel essai image (' + key + ') ' + attempts + '/2', { [jobPath]: JSON.stringify(Object.assign({}, job, { attempts, lastError: msg.slice(0, 300) }), null, 2) + '\n' });
      } else {
        await commitFiles(env, 'jobs: échec définitif image (' + key + ')', { [jobPath]: null });
      }
    } catch (e2) { /* rien */ }
    return { processed: true, summary: 'job image: échec (' + attempts + '/2)' };
  }
}

async function recordFailure(env, label, e, prevReport) {
  const prev = prevReport !== undefined ? prevReport : await readRepoJson(env, 'data/last-run.json');
  const streak = (Number(prev && prev.consecutiveFailures) || 0) + 1;
  const nowIso = new Date().toISOString();
  const errorText = (label ? label + ' — ' : '') + (e && e.message ? e.message : e);
  const recent = Array.isArray(prev && prev.recentFailures) ? prev.recentFailures.slice(-9) : [];
  recent.push({ at: nowIso, error: errorText.slice(0, 300) });
  const report = {
    at: nowIso,
    failed: 1,
    publishedFiles: 0,
    error: errorText.slice(0, 900),
    consecutiveFailures: streak,
    failures: [errorText.slice(0, 900)],
    recentFailures: recent.slice(-10),
    requestHandled: (prev && prev.requestHandled) || ''
  };
  if (env && env.GITHUB_TOKEN) {
    try {
      await commitFiles(env, 'chore: erreur auto (' + nowIso.slice(0, 16) + 'Z)', {
        'data/last-run.json': JSON.stringify(report, null, 2) + '\n'
      });
    } catch (err) {
      console.error('Scoop212 cron: impossible d’écrire le rapport d’erreur — ' + (err && err.message ? err.message : err));
    }
  }
  if (streak === ALERT_AFTER || (streak > ALERT_AFTER && streak % 10 === 0)) {
    await sendTelegram(env, '⚠️ Scoop212 — ' + streak + ' échecs consécutifs\n' + errorText.slice(0, 500));
  }
  return report;
}
async function reportFailure(env, label, e) {
  return recordFailure(env, label, e);
}

/* ================= réseaux sociaux (X / Facebook / Instagram) ================= */
function socialUrl(post) {
  return SITE_URL + '/article?slug=' + encodeURIComponent(post.slug) + '&lang=' + encodeURIComponent(post.lang);
}
function socialHashtags(lang) {
  if (lang === 'ar') return '#SCOOP212 #المغرب #أخبار';
  if (lang === 'en') return '#SCOOP212 #Morocco #News';
  return '#SCOOP212 #Maroc #Actu';
}
function socialCaption(post, short) {
  const url = socialUrl(post);
  if (short) {
    const title = String(post.title || '');
    const shortTitle = title.length > 110 ? title.slice(0, 107).trimEnd() + '…' : title;
    return (shortTitle + '\n\n' + url + '\n\n' + socialHashtags(post.lang)).slice(0, 280);
  }
  const lead = post.excerpt ? post.excerpt + '\n\n' : '';
  return post.title + '\n\n' + lead + '👉 ' + url + '\n\n' + socialHashtags(post.lang);
}
async function postToSocial(env, platform, post) {
  if (platform === 'x') {
    if (!env.X_ACCESS_TOKEN) return { skipped: 'X_ACCESS_TOKEN absent' };
    const res = await fetch('https://api.x.com/2/tweets', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + env.X_ACCESS_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: socialCaption(post, true) }),
      signal: AbortSignal.timeout(20000)
    });
    if (!res.ok) throw new Error('X HTTP ' + res.status + ' : ' + (await res.text()).slice(0, 200));
    return { ok: true };
  }
  if (platform === 'facebook') {
    if (!env.FB_PAGE_TOKEN || !env.FB_PAGE_ID) return { skipped: 'FB_PAGE_TOKEN / FB_PAGE_ID absents' };
    const body = new URLSearchParams({ message: socialCaption(post), link: socialUrl(post), access_token: env.FB_PAGE_TOKEN });
    const res = await fetch('https://graph.facebook.com/v21.0/' + encodeURIComponent(env.FB_PAGE_ID) + '/feed', {
      method: 'POST', body, signal: AbortSignal.timeout(20000)
    });
    if (!res.ok) throw new Error('Facebook HTTP ' + res.status + ' : ' + (await res.text()).slice(0, 200));
    return { ok: true };
  }
  if (platform === 'instagram') {
    if (!env.FB_PAGE_TOKEN || !env.IG_BUSINESS_ID) return { skipped: 'FB_PAGE_TOKEN / IG_BUSINESS_ID absents' };
    if (!post.image || !/^https?:\/\//.test(post.image)) return { skipped: 'image manquante' };
    const base = 'https://graph.facebook.com/v21.0/' + encodeURIComponent(env.IG_BUSINESS_ID);
    const cRes = await fetch(base + '/media?' + new URLSearchParams({ image_url: post.image, caption: socialCaption(post), access_token: env.FB_PAGE_TOKEN }), { method: 'POST', signal: AbortSignal.timeout(30000) });
    if (!cRes.ok) throw new Error('Instagram media HTTP ' + cRes.status + ' : ' + (await cRes.text()).slice(0, 200));
    const cj = await cRes.json();
    const pRes = await fetch(base + '/media_publish?' + new URLSearchParams({ creation_id: cj.id || '', access_token: env.FB_PAGE_TOKEN }), { method: 'POST', signal: AbortSignal.timeout(30000) });
    if (!pRes.ok) throw new Error('Instagram publish HTTP ' + pRes.status + ' : ' + (await pRes.text()).slice(0, 200));
    return { ok: true };
  }
  return { skipped: 'plateforme inconnue' };
}
async function runSocial(env, posts, log) {
  if (!posts || !posts.length) return;
  if (!env.X_ACCESS_TOKEN && !env.FB_PAGE_TOKEN) return;
  const state = (await readRepoJson(env, 'data/social.json')) || { last: {}, recent: [] };
  if (!state.last) state.last = {};
  if (!Array.isArray(state.recent)) state.recent = [];
  const now = new Date();
  const hourSlot = now.toISOString().slice(0, 13);
  let dirty = false;
  for (const platform of SOCIAL_PLATFORMS) {
    const last = state.last[platform];
    if (last && String(last.at || '').slice(0, 13) === hourSlot) continue; // déjà posté cette heure
    const prefer = last && last.lang === 'fr' ? 'ar' : 'fr';              // alterne FR / AR
    const rank = (l) => (l === prefer ? 0 : (l === 'fr' || l === 'ar' ? 1 : 2));
    const sorted = posts.slice().sort((a, b) => rank(a.lang) - rank(b.lang));
    let count = 0;
    for (const post of sorted) {
      if (count >= SOCIAL_MAX_PER_HOUR) break;
      try {
        const r = await postToSocial(env, platform, post);
        if (r && r.skipped) { log('Scoop212 social ' + platform + ': ' + r.skipped); break; }
        state.last[platform] = { at: now.toISOString(), lang: post.lang, slug: post.slug };
        state.recent.push({ at: now.toISOString(), platform, lang: post.lang, slug: post.slug });
        state.recent = state.recent.slice(-30);
        dirty = true;
        count++;
        log('Scoop212 social: ' + platform + ' ← ' + post.slug);
      } catch (e) {
        log('Scoop212 social ' + platform + ': échec — ' + (e && e.message ? e.message : e));
      }
    }
  }
  if (dirty && env.GITHUB_TOKEN) {
    try {
      await commitFiles(env, 'auto: réseaux sociaux (' + now.toISOString().slice(0, 16) + 'Z)', {
        'data/social.json': JSON.stringify(state, null, 2) + '\n'
      });
    } catch (e) { log('Scoop212 social: état non enregistré — ' + (e && e.message ? e.message : e)); }
  }
}

/* ================= FOOTBALL (classements + scores) ================= */
const FOOTBALL_LEAGUES = {
  botola: { page: '2026–27 Botola Pro', scores: 'livescore' },
  ligue1: { page: '2026–27 Ligue 1', scores: 'espn', slug: 'fra.1' },
  premier: { page: '2026–27 Premier League', scores: 'espn', slug: 'eng.1' },
  laliga: { page: '2026–27 La Liga', scores: 'espn', slug: 'esp.1' },
  seriea: { page: '2026–27 Serie A', scores: 'espn', slug: 'ita.1' },
  ucl: { page: '2026–27 UEFA Champions League', scores: 'espn', slug: 'uefa.champions' }
};
const FOOTBALL_TTL = 5 * 60 * 1000;
const footballCache = new Map();

const FOOTBALL_LEAGUE_LOGOS = {
  botola: 'https://upload.wikimedia.org/wikipedia/fr/2/2f/Botola-logo-maroc.png',
  ligue1: 'https://a.espncdn.com/i/leaguelogos/soccer/500/9.png',
  premier: 'https://a.espncdn.com/i/leaguelogos/soccer/500/23.png',
  laliga: 'https://a.espncdn.com/i/leaguelogos/soccer/500/15.png',
  seriea: 'https://a.espncdn.com/i/leaguelogos/soccer/500/12.png',
  ucl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/2.png'
};

const LIVESCORE_TEAM_IMG = 'https://storage.livescore.com/images/team/medium/';
const BOTOLA_LOGOS = {
  'kac marrakech': 'enet/102042.png', 'kacm': 'enet/102042.png',
  'cod meknes': 'enet/102032.png',
  'ir tanger': 'enet/316657.png', 'ittihad tanger': 'enet/316657.png',
  'wydad ac': 'enet/102050.png', 'wydad casablanca': 'enet/102050.png',
  'hus agadir': 'enet/102037.png', 'hassania agadir': 'enet/102037.png',
  'rs berkane': 'enet/316652.png',
  'as far': 'enet/102035.png', 'far rabat': 'enet/102035.png',
  'fus rabat': 'enet/102036.png',
  'raja ca': 'enet/102049.png', 'raja casablanca': 'enet/102049.png',
  'mas fez': 'enet/102043.png', 'mas fes': 'enet/102043.png',
  'ws temara': 'enet/570488.png', 'widad temara': 'enet/570488.png',
  'dh el jadida': 'enet/102033.png', 'difaa el jadida': 'enet/102033.png',
  'uts rabat': 'enet/320835.png', 'union touarga sport': 'enet/320835.png',
  'us amal tiznit': 'enet/1899432.png',
  'ma tetouan': 'enet/102044.png', 'mat tetouan': 'enet/102044.png',
  'rca zemamra': 'enet/950070.png', 'renaissance club zemamra': 'enet/950070.png'
};

const TEAM_ALIASES = {
  'athletic bilbao': 'athletic club'
};

function normalizeTeamName(name) {
  return String(name || '')
    .replace(/ø/gi, 'o').replace(/ł/gi, 'l').replace(/đ/gi, 'd').replace(/ß/gi, 'ss')
    .replace(/[æÆ]/g, 'ae').replace(/[œŒ]/g, 'oe')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function botolaLogo(name) {
  const key = normalizeTeamName(name);
  const img = BOTOLA_LOGOS[key];
  return img ? LIVESCORE_TEAM_IMG + img : '';
}

function teamNameAr(name) {
  const key = normalizeTeamName(name);
  return TEAM_NAMES_AR[key] || '';
}

async function getEspnTeams(slug) {
  const j = await fetchFootballJson('https://site.api.espn.com/apis/site/v2/sports/soccer/' + slug + '/teams');
  const leagues = (j && j.sports && j.sports[0] && j.sports[0].leagues) || [];
  const teams = [];
  for (const lg of leagues) {
    for (const entry of (lg.teams || [])) {
      const t = entry.team || entry;
      const logos = t.logos || [];
      const logo = t.logo || (logos[0] && logos[0].href) || '';
      if (!logo) continue;
      const names = [t.displayName, t.shortDisplayName, t.name, t.nickname, t.abbreviation, t.location]
        .map(normalizeTeamName).filter(Boolean);
      teams.push({ key: normalizeTeamName(t.displayName || t.name), names: [...new Set(names)], logo });
    }
  }
  return teams;
}

function findTeamLogo(name, teams) {
  const n = normalizeTeamName(name);
  if (!n || !teams || !teams.length) return '';
  const alias = TEAM_ALIASES[n] || n;
  const exact = teams.find(t => t.names.includes(alias));
  if (exact) return exact.logo;
  const cands = teams
    .filter(t => t.names.some(x => x.length >= 4 && (x.includes(alias) || alias.includes(x))))
    .sort((a, b) => a.key.length - b.key.length);
  return cands.length ? cands[0].logo : '';
}

function numOrZero(v) {
  const n = Number(v);
  return isFinite(n) ? n : 0;
}

async function fetchFootballJson(url, headers) {
  const r = await fetch(url, {
    headers: Object.assign({ 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept': 'application/json' }, headers || {})
  });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url.slice(0, 80));
  const t = await r.text();
  return JSON.parse(t);
}

function cellText(html) {
  return decodeEntities(String(html || '')
    .replace(/<sup[\s\S]*?<\/sup>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/&minus;/gi, '−')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseWikiTables(html) {
  const tables = [...String(html || '').matchAll(/<table[\s\S]*?<\/table>/gi)].map(m => m[0]);
  let standings = null;
  let grid = null;
  for (const t of tables) {
    const firstRow = (t.split(/<tr[^>]*>/i)[1] || '');
    const headText = cellText(firstRow);
    if (!standings && /\bPos\b/i.test(headText) && /\bPld\b/i.test(headText) && /\bPts\b/i.test(headText)) standings = t;
    if (!grid && /Home\s*\\\s*Away/i.test(headText)) grid = t;
  }
  const rows = [];
  if (standings) {
    for (const row of standings.split(/<tr[^>]*>/i).slice(1)) {
      const cells = [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(m => m[1]);
      if (cells.length < 10) continue;
      const pos = parseInt(cellText(cells[0]), 10);
      if (!isFinite(pos)) continue;
      const team = cellText(cells[1]).replace(/\s*\([A-Z]\)\s*$/, '');
      if (!team) continue;
      const vals = cells.slice(2, 10).map(c => parseInt(cellText(c).replace(/[−–]/g, '-').replace(/^\+/, ''), 10));
      if (vals.slice(0, 8).some(v => !isFinite(v))) continue;
      rows.push({
        rank: pos,
        team,
        short: '',
        logo: '',
        played: vals[0],
        win: vals[1],
        draw: vals[2],
        loss: vals[3],
        gf: vals[4],
        ga: vals[5],
        gd: vals[6],
        points: vals[7],
        note: cells[10] ? cellText(cells[10]) : ''
      });
    }
  }
  const matches = [];
  if (grid) {
    const gridRows = grid.split(/<tr[^>]*>/i).slice(1);
    const headCells = gridRows[0] ? [...gridRows[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(m => m[1]) : [];
    const awayNames = headCells.slice(1).map(c => {
      const title = (c.match(/title="([^"]+)"/i) || [])[1];
      return (title || cellText(c)).replace(/\s*\([^)]*\)\s*$/, '').replace(/_/g, ' ').trim();
    });
    for (let r = 1; r < gridRows.length; r++) {
      const cells = [...gridRows[r].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(m => m[1]);
      if (cells.length < 2) continue;
      const home = cellText(cells[0]);
      for (let c = 1; c < cells.length && c <= awayNames.length; c++) {
        const m = cellText(cells[c]).match(/(\d+)\s*[–\-−]\s*(\d+)/);
        if (!m) continue;
        const away = awayNames[c - 1];
        if (!home || !away) continue;
        matches.push({
          id: 'wiki-' + r + '-' + c,
          date: null,
          state: 'post',
          status: 'FT',
          home: { name: home, short: '', logo: '', score: m[1] },
          away: { name: away, short: '', logo: '', score: m[2] }
        });
      }
    }
  }
  return { standings: rows, matches };
}

async function getWikiStandings(league) {
  const cfg = FOOTBALL_LEAGUES[league];
  const url = 'https://en.wikipedia.org/w/api.php?action=parse&page=' + encodeURIComponent(cfg.page) + '&prop=text&format=json&formatversion=2&redirects=1';
  const j = await fetchFootballJson(url, { 'User-Agent': 'Scoop212Bot/1.0 (https://lefil-site.aimanelahroussi.workers.dev)' });
  const html = j && j.parse && j.parse.text;
  if (!html) throw new Error('Wikipédia: page introuvable');
  const parsed = parseWikiTables(html);
  if (!parsed.standings.length) throw new Error('Wikipédia: classement introuvable');
  return parsed.standings;
}

function normEspnEvent(ev) {
  const comp = (ev.competitions && ev.competitions[0]) || {};
  const st = (comp.status && comp.status.type) || (ev.status && ev.status.type) || {};
  const competitors = comp.competitors || [];
  const pick = side => competitors.find(c => c.homeAway === side) || {};
  function team(c) {
    const t = c.team || {};
    const logos = t.logos || [];
    return {
      name: t.displayName || t.name || t.shortDisplayName || '',
      short: t.abbreviation || '',
      logo: t.logo || (logos[0] && logos[0].href) || '',
      score: c.score != null ? String(c.score) : ''
    };
  }
  return {
    id: String(ev.id || ''),
    date: ev.date || null,
    state: st.state || 'pre',
    status: st.detail || st.shortDetail || st.description || '',
    home: team(pick('home')),
    away: team(pick('away'))
  };
}

function parseEspnStandings(j) {
  const entries = [];
  for (const g of ((j && j.children) || [])) {
    const st = (g.standings && g.standings.entries) || [];
    for (const e of st) entries.push(e);
  }
  return entries.map(e => {
    const stats = {};
    for (const s of (e.stats || [])) stats[s.name] = s.value;
    const t = e.team || {};
    const logos = t.logos || [];
    return {
      rank: numOrZero(stats.rank),
      team: t.displayName || t.name || '',
      short: t.abbreviation || '',
      logo: t.logo || (logos[0] && logos[0].href) || '',
      played: numOrZero(stats.gamesPlayed),
      win: numOrZero(stats.wins),
      draw: numOrZero(stats.ties),
      loss: numOrZero(stats.losses),
      gf: numOrZero(stats.pointsFor),
      ga: numOrZero(stats.pointsAgainst),
      gd: numOrZero(stats.pointDifferential),
      points: numOrZero(stats.points),
      note: e.note && e.note.description ? e.note.description : ''
    };
  }).filter(r => r.team).sort((a, b) => a.rank - b.rank);
}

function ymdUtc(d) {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function shapeMatches(list) {
  const seen = new Set();
  const all = [];
  for (const m of list) {
    if (!m || !m.home || !m.away || !m.home.name || !m.away.name) continue;
    if (m.id && seen.has(m.id)) continue;
    if (m.id) seen.add(m.id);
    all.push(m);
  }
  all.sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
  const live = all.filter(m => m.state === 'in');
  const results = all.filter(m => m.state === 'post').slice(-8).reverse();
  const upcoming = all.filter(m => m.state === 'pre').slice(0, 8);
  return [...live, ...results, ...upcoming];
}

async function getEspnMatches(slug) {
  const base = 'https://site.api.espn.com/apis/site/v2/sports/soccer/' + slug + '/scoreboard';
  const now = new Date();
  const urls = [base];
  for (let i = 4; i >= 0; i--) urls.push(base + '?dates=' + ymdUtc(new Date(now.getTime() - i * 86400000)));
  const sbs = await Promise.all(urls.map(u => fetchFootballJson(u).catch(() => null)));
  const list = [];
  for (const sb of sbs) {
    for (const ev of ((sb && sb.events) || [])) {
      if (!ev || !ev.id) continue;
      const m = normEspnEvent(ev);
      m.id = 'espn-' + m.id;
      list.push(m);
    }
  }
  return shapeMatches(list);
}

function esdToIso(v) {
  const s = String(v || '').replace(/\D/g, '');
  if (s.length < 14) return null;
  return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8) + 'T' + s.slice(8, 10) + ':' + s.slice(10, 12) + ':' + s.slice(12, 14) + 'Z';
}

const LIVESCORE_STAGES = {
  botola: { c: 'Morocco', n: 'Botola Pro' }
};

async function getLivescoreMatches(league) {
  const target = LIVESCORE_STAGES[league];
  if (!target) return [];
  const now = new Date();
  const dates = [];
  for (let i = -5; i <= 4; i++) dates.push(ymdUtc(new Date(now.getTime() + i * 86400000)));
  const days = await Promise.all(dates.map(d =>
    fetchFootballJson('https://prod-public-api.livescore.com/v1/api/app/date/soccer/' + d + '/0?MD=1').catch(() => null)
  ));
  const list = [];
  for (const day of days) {
    for (const st of ((day && day.Stages) || [])) {
      if (String(st.Cnm || '').toLowerCase() !== target.c.toLowerCase()) continue;
      if (String(st.Snm || '').toLowerCase() !== target.n.toLowerCase()) continue;
      for (const ev of (st.Events || [])) {
        if (!ev || !ev.Eid) continue;
        const eps = String(ev.Eps || '');
        if (/^(Canc\.?|Postp\.?|Aband\.?|Awarded?)$/i.test(eps)) continue;
        const state = eps === 'NS' ? 'pre' : (eps === 'FT' || eps === 'AET' || eps === 'AP') ? 'post' : 'in';
        const t1 = (ev.T1 && ev.T1[0]) || {};
        const t2 = (ev.T2 && ev.T2[0]) || {};
        list.push({
          id: 'ls-' + ev.Eid,
          date: esdToIso(ev.Esd),
          state,
          status: eps === 'FT' ? 'FT' : eps,
          home: { name: t1.Nm || '', short: t1.Abr || '', logo: t1.Img ? LIVESCORE_TEAM_IMG + t1.Img : '', score: ev.Tr1 != null ? String(ev.Tr1) : '' },
          away: { name: t2.Nm || '', short: t2.Abr || '', logo: t2.Img ? LIVESCORE_TEAM_IMG + t2.Img : '', score: ev.Tr2 != null ? String(ev.Tr2) : '' }
        });
      }
    }
  }
  return shapeMatches(list);
}

async function getFootball(league) {
  const hit = footballCache.get(league);
  if (hit && Date.now() - hit.at < FOOTBALL_TTL) return hit.data;
  const cfg = FOOTBALL_LEAGUES[league];
  const [standings, matches, teams] = await Promise.all([
    getWikiStandings(league),
    cfg.scores === 'livescore' ? getLivescoreMatches(league) : getEspnMatches(cfg.slug),
    league === 'botola' ? Promise.resolve([]) : getEspnTeams(cfg.slug).catch(() => [])
  ]);
  for (const r of standings) {
    r.logo = league === 'botola' ? botolaLogo(r.team) : findTeamLogo(r.team, teams);
    r.nameAr = teamNameAr(r.team);
  }
  for (const m of (matches || [])) {
    if (m.home) m.home.nameAr = teamNameAr(m.home.name);
    if (m.away) m.away.nameAr = teamNameAr(m.away.name);
  }
  const data = {
    league,
    leagueLogo: FOOTBALL_LEAGUE_LOGOS[league] || '',
    source: 'Wikipédia · ' + (cfg.scores === 'livescore' ? 'LiveScore' : 'ESPN'),
    updatedAt: new Date().toISOString(),
    standings,
    matches
  };
  footballCache.set(league, { at: Date.now(), data });
  return data;
}

/* ================= BASKETBALL / TENNIS (scores + classements) ================= */
const SPORT_LEAGUES = {
  nba: { sport: 'basketball', slug: 'nba', logo: 'https://a.espncdn.com/i/teamlogos/leagues/500/nba.png' },
  atp: { sport: 'tennis', slug: 'atp', logo: '' },
  wta: { sport: 'tennis', slug: 'wta', logo: '' }
};
const sportCache = new Map();

async function getNbaStandings() {
  const j = await fetchFootballJson('https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?region=us&lang=en&contentorigin=espn');
  const groups = [];
  for (const g of (j && j.children) || []) {
    const gname = String(g.name || '');
    const group = /east/i.test(gname) ? 'east' : /west/i.test(gname) ? 'west' : (g.abbreviation || gname || '');
    const entries = (g.standings && g.standings.entries) || [];
    const rows = [];
    for (const e of entries) {
      const st = {};
      for (const s of (e.stats || [])) { if (s && s.name && !(s.name in st)) st[s.name] = s.value; }
      const t = e.team || {};
      const logos = t.logos || [];
      const win = numOrZero(st.wins), loss = numOrZero(st.losses);
      const pct = numOrZero(st.winPercent);
      rows.push({
        rank: 0,
        group,
        team: t.displayName || t.name || '',
        short: t.abbreviation || '',
        logo: (logos[0] && logos[0].href) || '',
        played: win + loss,
        win,
        draw: 0,
        loss,
        gf: Math.round(numOrZero(st.pointsFor)),
        ga: Math.round(numOrZero(st.pointsAgainst)),
        gd: Math.round(numOrZero(st.differential) * 10) / 10,
        points: (pct * 100).toFixed(1) + '%',
        winPct: pct,
        note: ''
      });
    }
    rows.sort((a, b) => (b.winPct - a.winPct) || (b.win - a.win) || a.team.localeCompare(b.team));
    rows.forEach((r, i) => { r.rank = i + 1; });
    groups.push({ group, rows });
  }
  groups.sort((a, b) => (a.group === 'east' ? -1 : 1) - (b.group === 'east' ? -1 : 1));
  return groups.flatMap(g => g.rows);
}

async function getNbaMatches() {
  const base = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard';
  const now = Date.now();
  const days = [];
  for (let i = -2; i <= 4; i++) days.push(ymdUtc(new Date(now + i * 86400000)));
  const sbs = await Promise.all(days.map(d => fetchFootballJson(base + '?dates=' + d).catch(() => null)));
  const list = [];
  for (const sb of sbs) {
    for (const ev of ((sb && sb.events) || [])) {
      if (!ev || !ev.id) continue;
      const m = normEspnEvent(ev);
      m.id = 'nba-' + m.id;
      list.push(m);
    }
  }
  return shapeMatches(list);
}

function tennisFlag(a) {
  const f = a && a.flag;
  return typeof f === 'string' ? f : ((f && f.href) || '');
}

function tennisSetsWon(c) {
  const ls = c.linescores || [];
  if (ls.length) return String(ls.filter(s => s && s.winner).length);
  return c.score != null ? String(c.score) : '';
}

async function getTennisRankings(slug) {
  const j = await fetchFootballJson('https://site.api.espn.com/apis/site/v2/sports/tennis/' + slug + '/rankings');
  const ranks = (j && j.rankings && j.rankings[0] && j.rankings[0].ranks) || [];
  return ranks.slice(0, 50).map(r => {
    const a = r.athlete || {};
    return {
      rank: numOrZero(r.current),
      team: a.displayName || a.fullName || '',
      short: '',
      logo: tennisFlag(a),
      played: '', win: '', draw: '', loss: '', gf: '', ga: '', gd: '',
      points: r.points != null ? String(r.points) : '',
      note: a.flagAltText || ''
    };
  }).filter(r => r.team);
}

async function getTennisMatches(slug) {
  const base = 'https://site.api.espn.com/apis/site/v2/sports/tennis/' + slug + '/scoreboard';
  const now = Date.now();
  const [cur, rng] = await Promise.all([
    fetchFootballJson(base).catch(() => null),
    fetchFootballJson(base + '?dates=' + ymdUtc(new Date(now)) + '-' + ymdUtc(new Date(now + 45 * 86400000))).catch(() => null)
  ]);
  const compCount = ev => (ev.groupings || []).reduce((n, g) => n + ((g.competitions || []).length), 0);
  const events = new Map();
  for (const sb of [cur, rng]) {
    for (const ev of ((sb && sb.events) || [])) {
      if (!ev || !ev.id) continue;
      const old = events.get(ev.id);
      if (!old || compCount(ev) > compCount(old)) events.set(ev.id, ev);
    }
  }
  const real = [];
  const tourns = [];
  for (const ev of events.values()) {
    let realCount = 0;
    for (const g of (ev.groupings || [])) {
      const gs = (g.grouping && g.grouping.slug) || '';
      if (!/singles/i.test(gs)) continue;
      for (const c of (g.competitions || [])) {
        const comps = c.competitors || [];
        if (comps.length < 2) continue;
        const names = [0, 1].map(i => {
          const a = comps[i].athlete || {};
          return String(a.displayName || a.shortName || a.fullName || '').trim();
        });
        if (!names[0] || !names[1] || names.some(n => /^TBD$/i.test(n))) continue;
        const st = (c.status && c.status.type && c.status.type.state) || (ev.status && ev.status.type && ev.status.type.state) || 'pre';
        const mk = x => {
          const a = x.athlete || {};
          return {
            name: a.displayName || a.shortName || '',
            short: a.shortName || '',
            logo: tennisFlag(a),
            score: tennisSetsWon(x)
          };
        };
        real.push({
          id: 'ten-' + (c.id || (ev.id + '-' + real.length)),
          date: c.date || ev.date || null,
          state: st,
          status: (c.status && c.status.type && (c.status.type.detail || c.status.type.description)) || (c.round && c.round.displayName) || '',
          eventName: ev.name || '',
          round: (c.round && c.round.displayName) || '',
          home: mk(comps[0]),
          away: mk(comps[1])
        });
        realCount++;
      }
    }
    if (!realCount) {
      const st = (ev.status && ev.status.type && ev.status.type.state) || 'pre';
      if (st === 'pre') {
        tourns.push({ id: 'ten-t-' + ev.id, date: ev.date || null, endDate: ev.endDate || null, state: 'pre', event: true, title: ev.name || '', subtitle: '' });
      }
    }
  }
  const seen = new Set();
  const all = [];
  for (const m of real) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    all.push(m);
  }
  const byDate = (a, b) => new Date(a.date || 0) - new Date(b.date || 0);
  const live = all.filter(m => m.state === 'in').sort(byDate);
  const results = all.filter(m => m.state === 'post').sort(byDate).slice(-8).reverse();
  const pre = all.filter(m => m.state === 'pre').sort(byDate).slice(0, 8);
  const future = tourns.sort(byDate).slice(0, Math.max(0, 8 - pre.length));
  return [...live, ...results, ...pre, ...future];
}

async function getSport(league) {
  const hit = sportCache.get(league);
  if (hit && Date.now() - hit.at < FOOTBALL_TTL) return hit.data;
  const cfg = SPORT_LEAGUES[league];
  if (!cfg) throw new Error('Ligue inconnue');
  let standings = [], matches = [];
  if (cfg.sport === 'basketball') {
    const res = await Promise.all([getNbaStandings(), getNbaMatches()]);
    standings = res[0];
    matches = res[1];
  } else if (cfg.sport === 'tennis') {
    const res = await Promise.all([getTennisRankings(cfg.slug), getTennisMatches(cfg.slug)]);
    standings = res[0];
    matches = res[1];
  }
  const data = {
    sport: cfg.sport,
    league,
    leagueLogo: cfg.logo || '',
    source: 'ESPN',
    updatedAt: new Date().toISOString(),
    standings,
    matches
  };
  sportCache.set(league, { at: Date.now(), data });
  return data;
}

/* ================= SEO : robots.txt + sitemap.xml ================= */
const SITEMAP_TTL = 30 * 60 * 1000;
let sitemapCache = null;

function xmlEsc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function articleUrl(slug, lang) {
  return SITE_URL + '/article?slug=' + encodeURIComponent(slug) + '&lang=' + encodeURIComponent(lang);
}
function buildSitemap(posts) {
  const byHash = new Map();
  for (const p of posts || []) {
    const m = /-([a-f0-9]{6})-(fr|en|ar)$/.exec(p.slug || '');
    if (!m) continue;
    if (!byHash.has(m[1])) byHash.set(m[1], {});
    byHash.get(m[1])[m[2]] = p;
  }
  const urls = [];
  const staticPages = ['fr', 'en', 'ar'].flatMap((l) => [
    { loc: SITE_URL + '/?lang=' + l, prio: '1.0' },
    { loc: SITE_URL + '/legal?lang=' + l, prio: '0.3' }
  ]).concat([
    { loc: SITE_URL + '/football?lang=fr', prio: '0.8' },
    { loc: SITE_URL + '/sport?lang=fr&sport=basketball&league=nba', prio: '0.8' },
    { loc: SITE_URL + '/sport?lang=fr&sport=tennis&league=atp', prio: '0.8' }
  ]);
  for (const s of staticPages) urls.push('<url><loc>' + xmlEsc(s.loc) + '</loc><priority>' + s.prio + '</priority></url>');
  for (const group of byHash.values()) {
    for (const lang of Object.keys(group)) {
      const p = group[lang];
      let alternates = '';
      for (const l of ['fr', 'en', 'ar']) {
        if (group[l]) alternates += '<xhtml:link rel="alternate" hreflang="' + l + '" href="' + xmlEsc(articleUrl(group[l].slug, l)) + '"/>';
      }
      if (group.fr) alternates += '<xhtml:link rel="alternate" hreflang="x-default" href="' + xmlEsc(articleUrl(group.fr.slug, 'fr')) + '"/>';
      urls.push('<url><loc>' + xmlEsc(articleUrl(p.slug, lang)) + '</loc>' +
        (p.date ? '<lastmod>' + xmlEsc(String(p.date).slice(0, 10)) + '</lastmod>' : '') +
        '<changefreq>weekly</changefreq><priority>0.7</priority>' + alternates + '</url>');
    }
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' +
    urls.join('\n') + '\n</urlset>\n';
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/__debug') {
      const info = {
        version: 'debug-2',
        at: new Date().toISOString(),
        hasGeminiKey: !!(env && env.GEMINI_API_KEY),
        hasGithubToken: !!(env && env.GITHUB_TOKEN),
        hasAdminPassword: !!(env && env.ADMIN_PASSWORD),
        hasCronKey: !!(env && env.CRON_KEY),
        hasTelegram: !!(env && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
        hasTelegramWebhookSecret: !!(await tgWebhookSecret(env || {})),
        hasX: !!(env && env.X_ACCESS_TOKEN),
        hasFacebook: !!(env && env.FB_PAGE_TOKEN && env.FB_PAGE_ID),
        hasInstagram: !!(env && env.FB_PAGE_TOKEN && env.IG_BUSINESS_ID),
        freshSlotMin: FRESH_SLOT_MIN,
        imageEngine: 'v2 (gate + vision notée + visuels de marque)'
      };
      return new Response(JSON.stringify(info, null, 2), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
      });
    }
    if (url.pathname === '/robots.txt') {
      const body = 'User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /__cron\nDisallow: /__debug\nDisallow: /api/\n\nSitemap: ' + SITE_URL + '/sitemap.xml\n';
      return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
    }
    if (url.pathname === '/sitemap.xml') {
      try {
        if (!sitemapCache || Date.now() - sitemapCache.at > SITEMAP_TTL) {
          const idx = await readRepoJson(env, 'data/posts.json');
          const posts = Array.isArray(idx) ? idx : (idx && idx.posts) || [];
          if (!posts.length) throw new Error('index vide');
          sitemapCache = { at: Date.now(), body: buildSitemap(posts) };
        }
        return new Response(sitemapCache.body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=1800' } });
      } catch (e) {
        return new Response('sitemap indisponible : ' + (e && e.message ? e.message : e), { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
      }
    }
    if (url.pathname === '/api/football') {
      const league = String(url.searchParams.get('league') || 'botola').toLowerCase();
      if (!FOOTBALL_LEAGUES[league]) {
        return new Response(JSON.stringify({ error: 'Ligue inconnue' }), { status: 400, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      }
      try {
        const data = await getFootball(league);
        return new Response(JSON.stringify(data), {
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=120' }
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e && e.message ? e.message : e) }), {
          status: 502, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
        });
      }
    }
    if (url.pathname === '/api/sport') {
      const league = String(url.searchParams.get('league') || 'nba').toLowerCase();
      if (!SPORT_LEAGUES[league]) {
        return new Response(JSON.stringify({ error: 'Ligue inconnue' }), { status: 400, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      }
      try {
        const data = await getSport(league);
        return new Response(JSON.stringify(data), {
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=120' }
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e && e.message ? e.message : e) }), {
          status: 502, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
        });
      }
    }
    if (url.pathname === '/api/newsletter') {
      // newsletter inscription : enregistre l'email dans data/newsletter.json sur GitHub
      if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
      let body = null;
      try { body = await request.json(); } catch (e) { return new Response(JSON.stringify({ ok: false, error: 'JSON invalide' }), { status: 400, headers: { 'content-type': 'application/json; charset=utf-8' } }); }
      const email = String(body && body.email || '').trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return new Response(JSON.stringify({ ok: false, error: 'Email invalide' }), { status: 400, headers: { 'content-type': 'application/json; charset=utf-8' } });
      }
      try {
        const path = 'data/newsletter.json';
        let existing = await readRepoJson(env, path) || { emails: [], updatedAt: '' };
        if (!Array.isArray(existing.emails)) existing.emails = [];
        if (existing.emails.includes(email)) {
          return new Response(JSON.stringify({ ok: true, message: 'Déjà inscrit' }), { headers: { 'content-type': 'application/json; charset=utf-8' } });
        }
        existing.emails.push(email);
        existing.updatedAt = new Date().toISOString();
        await commitFiles(env, 'newsletter: nouvel abonné ' + email, { [path]: JSON.stringify(existing, null, 2) + '\n' });
        return new Response(JSON.stringify({ ok: true, message: 'Inscrit avec succès' }), { headers: { 'content-type': 'application/json; charset=utf-8' } });
      } catch (e) {
        return new Response(JSON.stringify({ ok: false, error: String(e && e.message ? e.message : e) }), { status: 500, headers: { 'content-type': 'application/json; charset=utf-8' } });
      }
    }

    if (url.pathname === '/api/telegram/webhook') {
      if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
      const expected = await tgWebhookSecret(env);
      const got = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
      if (!expected || got !== expected) return new Response('forbidden', { status: 403 });
      let update = null;
      try { update = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
      try {
        return await handleTelegramUpdate(env, update);
      } catch (e) {
        console.error('Scoop212 telegram webhook: ' + (e && e.stack ? e.stack : e));
        return new Response('error', { status: 500 });
      }
    }
    if (url.pathname === '/api/admin/login') {
      if (request.method !== 'POST') return adminJson({ ok: false, error: 'Method Not Allowed' }, 405);
      if (!env || !env.ADMIN_PASSWORD) {
        return adminJson({ ok: false, error: 'ADMIN_PASSWORD manquant dans les secrets du Worker.' }, 503);
      }
      let body = null;
      try { body = await request.json(); } catch (e) { return adminJson({ ok: false, error: 'JSON invalide' }, 400); }
      const pwd = String((body && body.password) || '');
      if (!pwd || !timingSafeEqual(pwd, env.ADMIN_PASSWORD)) {
        return adminJson({ ok: false, error: 'Mot de passe incorrect' }, 401);
      }
      const exp = Date.now() + ADMIN_SESSION_TTL_MS;
      const sig = await adminHmac(env, 'session:' + exp);
      return adminJson({ ok: true, expiresAt: exp }, 200, {
        'Set-Cookie': adminCookieHeader(request, exp + '.' + sig, Math.floor(ADMIN_SESSION_TTL_MS / 1000))
      });
    }
    if (url.pathname === '/api/admin/logout') {
      if (request.method !== 'POST') return adminJson({ ok: false, error: 'Method Not Allowed' }, 405);
      return adminJson({ ok: true }, 200, {
        'Set-Cookie': adminCookieHeader(request, '', 0)
      });
    }
    if (url.pathname === '/api/admin/session') {
      return adminJson({ ok: true, authenticated: await adminIsAuthed(request, env), configured: !!(env && env.ADMIN_PASSWORD) });
    }
    if (url.pathname.startsWith('/api/admin/contents/')) {
      if (!(await adminIsAuthed(request, env))) return adminJson({ ok: false, error: 'Mot de passe admin requis' }, 401);
      if (!env || !env.GITHUB_TOKEN) return adminJson({ ok: false, error: 'GITHUB_TOKEN manquant dans les secrets du Worker.' }, 503);
      if (request.method !== 'GET' && request.method !== 'PUT' && request.method !== 'DELETE') {
        return adminJson({ ok: false, error: 'Method Not Allowed' }, 405);
      }
      let path = '';
      try { path = decodeURIComponent(url.pathname.slice('/api/admin/contents/'.length)); } catch (e) { return adminJson({ ok: false, error: 'Chemin invalide' }, 400); }
      if (!adminAllowedPath(path)) return adminJson({ ok: false, error: 'Chemin non autorisé' }, 403);
      try {
        if (request.method === 'GET') {
          const r = await gh(env, 'GET', '/contents/' + path + '?ref=' + encodeURIComponent(GITHUB_BRANCH));
          // Fichiers > 1 Mo (ex. data/posts.json) : l'API Contents omet le contenu → on lit le blob Git.
          if (r && r.type === 'file' && r.sha && typeof r.content !== 'string' && Number(r.size) > 0) {
            try {
              const blob = await gh(env, 'GET', '/git/blobs/' + r.sha);
              if (blob && typeof blob.content === 'string') {
                r.content = blob.content.replace(/\s+/g, '');
                r.encoding = blob.encoding || 'base64';
              }
            } catch (e) { /* contenu illisible */ }
          }
          return adminJson(r);
        }
        let body = null;
        try { body = await request.json(); } catch (e) { return adminJson({ ok: false, error: 'JSON invalide' }, 400); }
        if (request.method === 'PUT') {
          const payload = {
            message: String((body && body.message) || 'admin: mise à jour'),
            content: String((body && body.content) || '')
          };
          if (body && body.sha) payload.sha = String(body.sha);
          const r = await gh(env, 'PUT', '/contents/' + path, payload);
          return adminJson(r);
        }
        if (!body || !body.sha) return adminJson({ ok: false, error: 'sha requis' }, 400);
        const r = await gh(env, 'DELETE', '/contents/' + path, {
          message: String(body.message || 'admin: suppression'),
          sha: String(body.sha)
        });
        return adminJson(r);
      } catch (e) {
        const st = Number(e && e.status);
        return adminJson({ ok: false, error: String(e && e.message ? e.message : e) }, st >= 400 && st < 600 ? st : 502);
      }
    }
        if (url.pathname === '/api/admin/sources') {
      if (!(await adminIsAuthed(request, env))) return adminJson({ ok: false, error: 'Mot de passe admin requis' }, 401);
      if (!env || !env.GITHUB_TOKEN) return adminJson({ ok: false, error: 'GITHUB_TOKEN manquant dans les secrets du Worker.' }, 503);
      try {
        if (request.method === 'GET') {
          const [feedsRaw, rulesRaw] = await Promise.all([readRepoJson(env, 'feeds.json'), readRepoJson(env, 'data/rules.json')]);
          const feeds = (feedsRaw && Array.isArray(feedsRaw.feeds)) ? feedsRaw.feeds : [];
          return adminJson({ ok: true, feeds, rules: normalizeRules(rulesRaw) });
        }
        if (request.method !== 'POST') return adminJson({ ok: false, error: 'Method Not Allowed' }, 405);
        let body = null;
        try { body = await request.json(); } catch (e) { return adminJson({ ok: false, error: 'JSON invalide' }, 400); }
        const files = {};
        if (Array.isArray(body.feeds)) {
          const feeds = [];
          for (const f of body.feeds) {
            if (!f || typeof f !== 'object') continue;
            const name = String(f.name || '').trim().slice(0, 80);
            const fu = String(f.url || '').trim();
            if (!name || !/^https?:\/\//i.test(fu)) continue;
            const lang = String(f.lang || '').toLowerCase();
            const pillar = String(f.pillar || '').toLowerCase();
            const item = {
              name,
              url: fu.slice(0, 400),
              lang: ['fr', 'en', 'ar'].includes(lang) ? lang : 'fr',
              pillar: PILLARS.includes(pillar) ? pillar : 'intl',
              priority: Math.max(1, Math.min(10, Number(f.priority) || 5)),
              enabled: f.enabled !== false
            };
            const cat = normalizeFeedCategory(f.category);
            if (cat) item.category = cat;
            if (f.type === 'elbotola') item.type = 'elbotola';
            feeds.push(item);
            if (feeds.length >= 150) break;
          }
          if (!feeds.length) return adminJson({ ok: false, error: 'Aucun flux valide' }, 400);
          files['feeds.json'] = JSON.stringify({ feeds }, null, 2) + '\n';
        }
        if (body.rules && typeof body.rules === 'object') {
          const rules = normalizeRules(body.rules);
          files['data/rules.json'] = JSON.stringify(rules, null, 2) + '\n';
        }
        if (!Object.keys(files).length) return adminJson({ ok: false, error: 'Rien à enregistrer' }, 400);
        const sha = await commitFiles(env, 'admin: sources & règles mises à jour', files);
        return adminJson({ ok: true, commit: sha });
      } catch (e) {
        const st = Number(e && e.status);
        return adminJson({ ok: false, error: String(e && e.message ? e.message : e) }, st >= 400 && st < 600 ? st : 502);
      }
    }
    if (url.pathname === '/api/admin/review') {
      if (!(await adminIsAuthed(request, env))) return adminJson({ ok: false, error: 'Mot de passe admin requis' }, 401);
      if (!env || !env.GITHUB_TOKEN) return adminJson({ ok: false, error: 'GITHUB_TOKEN manquant dans les secrets du Worker.' }, 503);
      try {
        const data = await reviewStoriesFromIndex(env);
        const stories = data.stories;
        const summary = { stories: stories.length, flagged: stories.filter((s) => s.badges.length).length };
        for (const b of ['manquante', 'placeholder', 'miniature-recherche', 'doublon', 'non-verifiee', 'peu-probable']) {
          summary[b] = stories.filter((s) => s.badges.includes(b)).length;
        }
        return adminJson({ ok: true, stories, summary });
      } catch (e) {
        return adminJson({ ok: false, error: String(e && e.message ? e.message : e) }, 502);
      }
    }
    if (url.pathname === '/api/admin/review/delete' || url.pathname === '/api/admin/review/candidates' || url.pathname === '/api/admin/review/apply' || url.pathname === '/api/admin/review/repair-all') {
      if (!(await adminIsAuthed(request, env))) return adminJson({ ok: false, error: 'Mot de passe admin requis' }, 401);
      if (!env || !env.GITHUB_TOKEN) return adminJson({ ok: false, error: 'GITHUB_TOKEN manquant dans les secrets du Worker.' }, 503);
      if (request.method !== 'POST') return adminJson({ ok: false, error: 'Method Not Allowed' }, 405);
      let body = null;
      try { body = await request.json(); } catch (e) { return adminJson({ ok: false, error: 'JSON invalide' }, 400); }
      try {
        const action = url.pathname.slice('/api/admin/review/'.length);
        const key = String((body && body.key) || '').trim();
        if (action === 'delete') {
          if (!key) return adminJson({ ok: false, error: 'key requis' }, 400);
          return adminJson(Object.assign({ ok: true }, await adminDeleteStory(env, key)));
        }
        if (action === 'repair-all') {
          const keys = Array.isArray(body && body.keys) ? body.keys : [];
          return adminJson(Object.assign({ ok: true }, await adminCreateJobs(env, keys)));
        }
        if (action === 'candidates') {
          if (!key) return adminJson({ ok: false, error: 'key requis' }, 400);
          return adminJson(Object.assign({ ok: true }, await adminImageCandidates(env, key)));
        }
        if (action === 'apply') {
          if (!key) return adminJson({ ok: false, error: 'key requis' }, 400);
          const imgUrl = String((body && body.url) || '').trim();
          if (!/^https?:\/\//i.test(imgUrl) && !isCardImage(imgUrl)) return adminJson({ ok: false, error: 'URL image invalide' }, 400);
          return adminJson(Object.assign({ ok: true }, await adminApplyStoryImage(env, key, imgUrl, body && body.credit)));
        }
        return adminJson({ ok: false, error: 'Action inconnue' }, 404);
      } catch (e) {
        const st = Number(e && e.status);
        return adminJson({ ok: false, error: String(e && e.message ? e.message : e) }, st >= 400 && st < 600 ? st : 502);
      }
    }
if (url.pathname === '/api/telegram/chats') {
      // protégé par le mot de passe admin (cookie de session signé)
      if (!(await adminIsAuthed(request, env))) return adminJson({ ok: false, error: 'Mot de passe admin requis' }, 401);
      try {
        const out = await telegramChats(env);
        return adminJson(out);
      } catch (e) {
        return adminJson({ ok: false, error: String(e && e.message ? e.message : e) }, 500);
      }
    }
    if (url.pathname === '/__telegram') {
      if (!env || !env.CRON_KEY || url.searchParams.get('key') !== env.CRON_KEY) {
        return new Response('403 — clé incorrecte ou CRON_KEY manquant (?key=CRON_KEY).', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
      if (url.searchParams.get('chats') === '1') {
        return new Response(JSON.stringify(await telegramChats(env), null, 2), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      }
      if (!env.TELEGRAM_BOT_TOKEN) {
        return new Response('TELEGRAM_BOT_TOKEN manquant dans les secrets du Worker.', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
      if (url.searchParams.get('set') === '1') {
        const secret = await tgWebhookSecret(env);
        if (!secret) {
          return new Response('Secret webhook introuvable : définis TELEGRAM_WEBHOOK_SECRET ou CRON_KEY dans les secrets du Worker.', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } });
        }
        const webhookUrl = SITE_URL + '/api/telegram/webhook';
        const r = await tgApi(env, 'setWebhook', { url: webhookUrl, secret_token: secret, allowed_updates: ['callback_query', 'message'] });
        return new Response(JSON.stringify({ webhook: webhookUrl, result: r }, null, 2), {
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
        });
      }
      const info = await tgApi(env, 'getWebhookInfo', {});
      return new Response(JSON.stringify(info, null, 2), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
      });
    }
    if (url.pathname === '/__cron') {
      if (!env || !env.CRON_KEY) {
        return new Response('403 — CRON_KEY manquant : ajoute le secret CRON_KEY dans Cloudflare puis clique Deploy.', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
      if (url.searchParams.get('key') !== env.CRON_KEY) {
        return new Response('403 — clé incorrecte : le paramètre ?key= ne correspond pas au secret CRON_KEY.', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
      try {
        const result = await runAutomation(env, { force: true });
        return new Response(result.logs.join('\n') + '\n\nRésultat: ' + result.summary, {
          headers: { 'content-type': 'text/plain; charset=utf-8' }
        });
      } catch (e) {
        return new Response('ERREUR: ' + (e && e.stack ? e.stack : e), {
          status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' }
        });
      }
    }
    if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }
    return new Response('Scoop212', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
  async scheduled(event, env, ctx) {
    const task = (async () => {
      // auto-configuration du webhook Telegram (boutons Publier / Rejeter) — idempotent
      try {
        const hook = await ensureTelegramWebhook(env);
        if (hook && !hook.ok && !hook.already && hook.result) console.error('Scoop212 telegram webhook: ' + JSON.stringify(hook.result).slice(0, 300));
      } catch (e) {
        console.error('Scoop212 telegram webhook: ' + (e && e.message ? e.message : e));
      }
      return runAutomation(env);
    })().catch(async (e) => {
      console.error('Scoop212 cron: erreur fatale — ' + (e && e.stack ? e.stack : e));
      await reportFailure(env, 'erreur fatale', e);
    });
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
    else await task;
  }
};

/* exports pour tests locaux */
export { parseRssItems, parseRssItem, parseStories, cleanStory, classifyCategory, classifySection, sanitizeHtml, slugify, decodeEntities, stripHtml, wordCount, buildPost, extractPageImage, extractArticleText, bingNewsCandidates, wikipediaImage, downloadImage, resolveImageUrl, decodeBingLink, parseWikiTables, parseEspnStandings, normEspnEvent, getFootball, getSport, evaluateItem, normalizeRules, DEFAULT_RULES, titleSimilarity, isSameStory, feedPillar, isIntlAllowed, imageDims, imagePrecheck, imageTechOk, imageKey, cardImageFor, reviewBadges, storyKeyOfPost, sha256Hex };
